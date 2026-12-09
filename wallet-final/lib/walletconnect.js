// wallet-final/lib/walletconnect.js
// ─────────────────────────────────────────────────────────────────
//  WalletConnect côté WALLET : permet à NexiaWallet de se connecter à des
//  dApps tierces (Uniswap, OpenSea...) qui demandent une signature/tx, à la
//  place d'un MetaMask/Trust Wallet. Aucune clé privée ni mnémonique ne
//  transite par WalletConnect — seule une signature déjà calculée localement
//  (via ethers, exactement comme signNativeTx/signErc20Tx dans wallet.js)
//  est renvoyée à la dApp demandeuse.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { Core } = require('@walletconnect/core');
const { WalletKit } = require('@reown/walletkit');
const { buildApprovedNamespaces } = require('@walletconnect/utils');
const { ethers } = require('ethers');
const { Linking, Platform } = require('react-native');
const { getProvider } = require('./wallet');

const PROJECT_ID = (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID)
  || '55c2aebe65c7efd7a891664b9570c52d';

// Format CAIP-2 ("eip155:<chainId>") des chaînes EVM que ce wallet sait
// réellement signer (voir NETWORKS dans wallet.js) — Solana/Bitcoin ne sont
// pas EVM et utiliseraient un namespace CAIP différent ("solana:...") non
// géré ici pour l'instant.
const SUPPORTED_EVM_CHAINS = {
  'eip155:1': 'ethereum',
  'eip155:56': 'bsc',
  'eip155:137': 'polygon',
  'eip155:42161': 'arbitrum',
  'eip155:10': 'optimism',
  'eip155:8453': 'base',
};

// Phase 6 (audit H3) : eth_sign RETIRÉ — signer un hash brut de 32 octets
// peut équivaloir à signer une transaction ou un ordre (ex. listing NFT)
// sans que l'UI puisse l'expliquer. personal_sign suffit pour 99 % des
// dApps légitimes. Toute demande eth_sign tombe désormais sur l'erreur
// "Méthode non supportée" dans executeSessionRequest, et la modale WC/dApp
// l'affiche comme refusée avec un avertissement rouge.
const SUPPORTED_METHODS = ['personal_sign', 'eth_signTypedData', 'eth_signTypedData_v4', 'eth_sendTransaction'];
const SUPPORTED_EVENTS = ['chainChanged', 'accountsChanged'];

let walletKitInstance = null;
let walletKitInitPromise = null;

// Après une approbation de connexion ou une réponse de signature/tx réussie,
// certaines dApps annoncent dans leurs métadonnées une URL de "retour"
// (redirect.native, parfois redirect.universal) à ouvrir pour reprendre la
// main sur leur onglet/appli (comme le fait MetaMask/Trust Wallet). Ce champ
// est facultatif : silencieux si absent ou si l'ouverture échoue (jamais
// affiché à l'utilisateur, ça ne doit jamais faire échouer l'approbation).
//
// SECURITE (22/11/2026) : cette adresse est fournie par la dApp elle-meme.
// Avant, elle etait ouverte telle quelle : une dApp malveillante pouvait
// faire ouvrir "javascript:..." (code execute sur nexiawallet.com dans la
// version web), "data:", "file:"... Desormais : sur le web, https
// seulement ; sur mobile, https ou le lien vers l'app de la dApp
// ("uniswap://"), jamais un schema dangereux.
const SCHEMAS_INTERDITS = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'content:', 'intent:']);
function lienRetourSur(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  let p;
  try { p = new URL(url.trim()); } catch { return null; }
  const schema = p.protocol.toLowerCase();
  if (schema === 'https:') return url.trim();
  if (Platform && Platform.OS === 'web') return null;
  if (SCHEMAS_INTERDITS.has(schema) || schema === 'http:') return null;
  return /^[a-z][a-z0-9+.-]*:$/.test(schema) ? url.trim() : null;
}

function redirectToDappIfPossible(metadata) {
  try {
    const candidats = Platform && Platform.OS === 'web'
      ? [metadata?.redirect?.universal, metadata?.redirect?.native]
      : [metadata?.redirect?.native, metadata?.redirect?.universal];
    const url = candidats.map(lienRetourSur).find(Boolean);
    if (!url) return;
    Linking.openURL(url).catch(() => { /* dApp non joignable, rien à faire */ });
  } catch { /* pas de Linking dispo (ex: web) ou métadonnées invalides */ }
}

// Un seul WalletKit par process (sessions/pairings vivent tant que l'app
// tourne) — initialisé paresseusement à la première connexion demandée par
// l'utilisateur, pas au démarrage de l'app (évite un handshake réseau inutile
// pour qui n'utilise jamais WalletConnect).
async function getWalletKit() {
  if (walletKitInstance) return walletKitInstance;
  if (!walletKitInitPromise) {
    const core = new Core({ projectId: PROJECT_ID });
    walletKitInitPromise = WalletKit.init({
      core,
      metadata: {
        name: 'NexiaWallet',
        description: 'Portefeuille crypto non-custodial',
        // Vraie adresse du site (24/11/2026). Avant : l'ancienne adresse
        // Cloudflare du projet. Les sites connectes affichaient ce nom-la,
        // et WalletConnect previent en console que l'adresse declaree ne
        // correspond pas a la page (« can lead to issues »).
        url: 'https://www.nexiawallet.com',
        icons: ['https://www.nexiawallet.com/favicon.ico'],
      },
    }).then((kit) => { walletKitInstance = kit; return kit; });
  }
  return walletKitInitPromise;
}

// Enregistre les callbacks d'événements WalletConnect. Retourne une fonction
// de nettoyage (à appeler si le composant qui écoute est démonté).
async function subscribeToWalletKitEvents({ onSessionProposal, onSessionRequest, onSessionDelete }) {
  const kit = await getWalletKit();
  if (onSessionProposal) kit.on('session_proposal', onSessionProposal);
  if (onSessionRequest) kit.on('session_request', onSessionRequest);
  if (onSessionDelete) kit.on('session_delete', onSessionDelete);
  return () => {
    if (onSessionProposal) kit.off('session_proposal', onSessionProposal);
    if (onSessionRequest) kit.off('session_request', onSessionRequest);
    if (onSessionDelete) kit.off('session_delete', onSessionDelete);
  };
}

// Démarre l'appairage à partir d'une URI "wc:..." collée ou scannée par
// l'utilisateur — déclenche ensuite un événement `session_proposal`.
async function pairWithUri(uri) {
  const trimmed = (uri || '').trim();
  if (!trimmed.startsWith('wc:')) throw new Error("Ce n'est pas un lien WalletConnect valide (doit commencer par \"wc:\").");
  const kit = await getWalletKit();
  await kit.core.pairing.pair({ uri: trimmed });
}

// Accepte une proposition de session pour l'adresse actuellement déverrouillée
// — n'annonce que les chaînes/méthodes qu'on sait vraiment signer, quelles
// que soient celles demandées par la dApp (buildApprovedNamespaces rejette
// proprement si la dApp exige une chaîne qu'on ne supporte pas).
async function approveSessionProposal(proposal, address) {
  const kit = await getWalletKit();
  const namespaces = buildApprovedNamespaces({
    proposal: proposal.params,
    supportedNamespaces: {
      eip155: {
        chains: Object.keys(SUPPORTED_EVM_CHAINS),
        methods: SUPPORTED_METHODS,
        events: SUPPORTED_EVENTS,
        accounts: Object.keys(SUPPORTED_EVM_CHAINS).map(chain => `${chain}:${address}`),
      },
    },
  });
  const session = await kit.approveSession({ id: proposal.id, namespaces });
  redirectToDappIfPossible(proposal.params?.proposer?.metadata);
  return session;
}

async function rejectSessionProposal(proposal, reason = 'Refusé par l\'utilisateur') {
  const kit = await getWalletKit();
  return kit.rejectSession({ id: proposal.id, reason: { code: 5000, message: reason } });
}

async function getActiveSessions() {
  const kit = await getWalletKit();
  return Object.values(kit.getActiveSessions() || {});
}

async function disconnectSession(topic) {
  const kit = await getWalletKit();
  return kit.disconnectSession({ topic, reason: { code: 6000, message: "Déconnecté par l'utilisateur" } });
}

async function respondToSessionRequest(topic, id, result) {
  const kit = await getWalletKit();
  const response = await kit.respondSessionRequest({ topic, response: { id, jsonrpc: '2.0', result } });
  const session = (kit.getActiveSessions() || {})[topic];
  redirectToDappIfPossible(session?.peer?.metadata);
  return response;
}

async function rejectSessionRequest(topic, id, message = "Refusé par l'utilisateur") {
  const kit = await getWalletKit();
  return kit.respondSessionRequest({
    topic,
    response: { id, jsonrpc: '2.0', error: { code: 5000, message } },
  });
}

// Diffusion d'une transaction demandee par un site (25/11/2026). Avant, si
// le noeud ne repondait pas (delai depasse, connexion coupee) APRES avoir
// peut-etre recu la transaction, l'app affichait « Le réseau ne répond pas —
// réessaie dans un instant » : en recommencant, l'utilisateur signait une
// SECONDE transaction (nouveau numero), donc pouvait payer deux fois.
// Desormais : seul un refus explicite du noeud (solde insuffisant, numero
// deja utilise...) reste une erreur normale ; tout le reste est annonce
// comme un envoi INCERTAIN, avec la reference de la transaction, et sans
// jamais inviter a recommencer.
const REFUS_DU_NOEUD = new Set(['INSUFFICIENT_FUNDS', 'NONCE_EXPIRED', 'REPLACEMENT_UNDERPRICED', 'UNPREDICTABLE_GAS_LIMIT', 'CALL_EXCEPTION', 'INVALID_ARGUMENT']);
function refusCertainDuNoeud(err) {
  if (!err) return false;
  const texte = String(err.message || '') + ' ' + String(err.error?.message || '');
  if (/already known|known transaction/i.test(texte)) return false; // le noeud l'a deja : elle est partie
  if (REFUS_DU_NOEUD.has(err.code)) return true;
  // ethers : le noeud a repondu par une erreur JSON-RPC (« processing response error »)
  return err.code === 'SERVER_ERROR' && !!err.error;
}

async function diffuserSansDoublon(provider, signed) {
  const hash = ethers.utils.keccak256(signed);
  try {
    const sent = await provider.sendTransaction(signed);
    return sent.hash;
  } catch (err) {
    if (refusCertainDuNoeud(err)) throw err;
    const incertain = new Error(`Envoi incertain : ta transaction est peut-être partie (réf. ${hash}). Ne recommence pas : vérifie d'abord ton historique.`);
    incertain.code = 'ENVOI_INCERTAIN';
    incertain.hash = hash;
    throw incertain;
  }
}

// Exécute réellement la demande (signature ou envoi de transaction) avec la
// clé privée déjà déverrouillée en mémoire — jamais persistée, jamais
// envoyée au relais WalletConnect. Lève une erreur pour toute méthode/chaîne
// non supportée, à charge de l'appelant de répondre par rejectSessionRequest.
// Le compte demande par la dApp doit etre le compte actif (jamais signer
// "pour" une autre adresse que celle affichee a l'utilisateur).
function verifierCompte(adresseDemandee, wallet) {
  if (typeof adresseDemandee !== 'string' || adresseDemandee.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error('Adresse demandée différente du compte actif.');
  }
}

// Limite de gas d'une transaction demandee par un site (25/11/2026).
// Avant, la limite fournie par le site (tx.gas) etait reprise telle quelle,
// sans aucune verification : la transaction etait alors signee SANS
// l'estimation du reseau, celle qui refuse une transaction vouee a l'echec.
// Un site malveillant pouvait demander 30 000 000 de gas vers un contrat qui
// consomme tout le gas puis echoue : l'utilisateur payait des frais enormes
// (plusieurs centaines d'euros sur Ethereum) pour rien, sans que l'ecran de
// confirmation n'affiche ces frais. Desormais, comme quand le site ne donne
// pas de limite : estimation par le reseau depuis le compte de
// l'utilisateur (transaction qui echouerait -> refusee, rien n'est paye) ;
// la limite du site est gardee seulement entre l'estimation et 2 fois
// l'estimation (marge normale des sites), sinon ramenee dans cet intervalle.
async function limiteDeGas(wallet, demande, gasDuSite) {
  let estimation;
  try {
    estimation = await wallet.estimateGas(demande);
  } catch (err) {
    const echec = err && (err.code === 'UNPREDICTABLE_GAS_LIMIT' || err.code === 'CALL_EXCEPTION' || /revert/i.test(String(err.message || '')));
    if (echec) throw new Error("Cette transaction échouerait sur la blockchain : envoi refusé (aucun frais payé). Vérifie sur le site ce que tu essaies de faire.");
    throw err;
  }
  let gasSite = null;
  try { gasSite = gasDuSite ? ethers.BigNumber.from(gasDuSite) : null; } catch { gasSite = null; }
  if (!gasSite || gasSite.lte(estimation)) return estimation;
  const plafond = estimation.mul(2);
  return gasSite.gt(plafond) ? plafond : gasSite;
}

async function executeSessionRequest({ chainId, method, params }, privateKey) {
  // Entree PROPRE seulement : "constructor" ou "__proto__" ne sont pas des chaines.
  const network = Object.prototype.hasOwnProperty.call(SUPPORTED_EVM_CHAINS, chainId) ? SUPPORTED_EVM_CHAINS[chainId] : undefined;
  if (!network) throw new Error(`Chaîne non supportée : ${chainId}`);
  const chainIdNumerique = Number(String(chainId).split(':')[1]);
  const wallet = new ethers.Wallet(privateKey, getProvider(network));

  if (method === 'personal_sign') {
    const [messageHex, address] = params;
    verifierCompte(address, wallet);
    const message = ethers.utils.isHexString(messageHex) ? ethers.utils.arrayify(messageHex) : messageHex;
    return wallet.signMessage(message);
  }

  // eth_sign : retiré en Phase 6 (voir SUPPORTED_METHODS) — on laisse
  // tomber dans l'erreur "Méthode non supportée" ci-dessous, jamais signer.
  if (method === 'eth_signTypedData' || method === 'eth_signTypedData_v4') {
    const [address, typedDataJson] = params;
    // Meme garde que personal_sign (absente avant le 22/11/2026).
    verifierCompte(address, wallet);
    const typedData = typeof typedDataJson === 'string' ? JSON.parse(typedDataJson) : typedDataJson;
    const { domain, types, message } = typedData;
    // Un message EIP-712 (Permit, ordre...) porte son reseau dans
    // domain.chainId : s'il differe du reseau de la session (celui que
    // l'utilisateur voit), la signature servirait sur un autre reseau que
    // celui affiche (ex. dApp sur Polygon qui fait signer un Permit valable
    // sur Ethereum). Refuse, comme MetaMask. Sans chainId : signable.
    if (domain && domain.chainId !== undefined && domain.chainId !== null) {
      let chainDuMessage;
      try { chainDuMessage = ethers.BigNumber.from(domain.chainId).toNumber(); } catch { chainDuMessage = NaN; }
      if (chainDuMessage !== chainIdNumerique) {
        throw new Error(`Ce message est prévu pour un autre réseau (chainId ${domain.chainId}) que celui de la connexion : signature refusée.`);
      }
    }
    const typesWithoutDomain = { ...types };
    delete typesWithoutDomain.EIP712Domain;
    return wallet._signTypedData(domain, typesWithoutDomain, message);
  }

  if (method === 'eth_sendTransaction') {
    const [tx] = params;
    // Une transaction demandee pour un autre compte n'est jamais envoyee
    // depuis le compte actif a sa place.
    if (tx && tx.from !== undefined && tx.from !== null) verifierCompte(tx.from, wallet);
    // Une transaction qui annonce son reseau (tx.chainId) n'est jamais signee
    // sur un AUTRE reseau. Avant le 24/11/2026, ce champ etait ignore : une
    // dApp restee sur Ethereum (l'utilisateur ayant change de reseau dans
    // l'app) faisait signer sur Polygon une transaction preparee pour
    // Ethereum -- montant et adresse sans rapport avec ce reseau. Refuse,
    // comme MetaMask. Sans chainId : signee sur le reseau affiche.
    if (tx && tx.chainId !== undefined && tx.chainId !== null) {
      let chainDeLaTx;
      try { chainDeLaTx = ethers.BigNumber.from(tx.chainId).toNumber(); } catch { chainDeLaTx = NaN; }
      if (chainDeLaTx !== chainIdNumerique) {
        throw new Error(`Cette transaction est prévue pour un autre réseau (chainId ${tx.chainId}) que celui affiché : envoi refusé.`);
      }
    }
    const value = tx.value ? ethers.BigNumber.from(tx.value) : undefined;
    const data = tx.data || '0x';
    const populated = await wallet.populateTransaction({
      to: tx.to,
      value,
      data,
      gasLimit: await limiteDeGas(wallet, { to: tx.to, value, data }, tx.gas),
    });
    const signed = await wallet.signTransaction(populated);
    return diffuserSansDoublon(wallet.provider, signed);
  }

  throw new Error(`Méthode non supportée : ${method}`);
}

module.exports = {
  SUPPORTED_EVM_CHAINS,
  getWalletKit,
  subscribeToWalletKitEvents,
  pairWithUri,
  approveSessionProposal,
  rejectSessionProposal,
  getActiveSessions,
  disconnectSession,
  respondToSessionRequest,
  rejectSessionRequest,
  executeSessionRequest,
};
