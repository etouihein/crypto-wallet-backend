const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const crypto = require('crypto');
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const ipaddr = require('ipaddr.js');
const Stripe = require('stripe');
const rateLimit = require('express-rate-limit');
const { Connection: SolanaConnection, PublicKey: SolanaPublicKey } = require('@solana/web3.js');
const { generateJwt } = require('@coinbase/cdp-sdk/auth');
const { FRONTEND_URL, isTrustedOrigin } = require('../config/allowedOrigins');
// Suivi des revenus : appelé après chaque réponse, sans effet sur elle (voir src/revenue/hooks.js).
const revenueHooks = require('../revenue/hooks');
const { createHistorySources, PRIMARY_SOURCE: HISTORY_PRIMARY_SOURCE } = require('../history');
const { creerCache } = require('../cacheMemoire');
const { decoderEntites } = require('../texteFlux');
// Journal sans cle API ni donnee personnelle (voir src/journal.js).
const { erreurPourJournal, masquerSecrets } = require('../journal');
const { nouvelleReferenceVente, referenceVenteValide, venteDepuisReponse } = require('../venteCoinbase');

// Délai maximum de chaque appel à un service externe (0x, LI.FI, CoinGecko,
// Alternative.me, Alchemy, Coinbase, Blockstream). Sans lui, un service qui
// accepte la connexion mais ne répond jamais laissait la requête de l'app
// suspendue plusieurs minutes (écran qui tourne dans le vide). Réglable via
// UPSTREAM_TIMEOUT_MS (10 s par défaut). La diffusion d'une transaction a
// droit à 2,5 fois plus (25 s par défaut) : on préfère attendre un peu plus
// qu'annuler une diffusion qui allait réussir.
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS) > 0 ? Number(process.env.UPSTREAM_TIMEOUT_MS) : 10_000;
const BROADCAST_TIMEOUT_MS = Math.round(UPSTREAM_TIMEOUT_MS * 2.5);

function upstreamFetch(url, options = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

function isUpstreamTimeout(error) {
  return error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

const stripe = process.env.STRIPE_SECRET_KEY ? Stripe(process.env.STRIPE_SECRET_KEY) : null;
// demo | stripe | moonpay | coinbase
const PAYMENT_PROVIDER = (process.env.PAYMENT_PROVIDER || 'demo').toLowerCase();
const APP_API_KEYS = new Set(
  (process.env.APP_API_KEYS || '')
    .split(',')
    .map(k => k.trim())
    .filter(Boolean)
);

// Limites plus strictes que le rate-limit global de server.js, PAR FAMILLE de
// routes. Avant le 24/11/2026, une seule limite (20 / 15 min / IP) etait
// partagee par toutes les routes sensibles : ouvrir une galerie de 15 NFT
// (1 requete par image) ou demander quelques devis de swap suffisait a
// bloquer la DIFFUSION de la transaction suivante (429), par exemple le swap
// juste apres son approbation. Chaque famille a maintenant son propre
// compteur. SENSITIVE_RATE_LIMIT_MAX (reglage existant) releve toutes les
// limites s'il est plus grand ; chaque famille a aussi son propre reglage.
const LIMITE_FENETRE_MS = 15 * 60 * 1000;
const LIMITE_SENSIBLE_ENV = parseInt(process.env.SENSITIVE_RATE_LIMIT_MAX, 10) || 0;
// IPv6 : une adresse compte pour son bloc /56 (voir src/cleClient.js).
const { cleClient } = require('../cleClient');
function limiteur(nomEnv, parDefaut) {
  const max = parseInt(process.env[nomEnv], 10) || Math.max(parDefaut, LIMITE_SENSIBLE_ENV);
  return rateLimit({
    windowMs: LIMITE_FENETRE_MS,
    max,
    keyGenerator: cleClient,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Trop de requêtes sensibles depuis cette IP — réessaie dans quelques minutes.' },
  });
}
// paiements, e-mail, liste des NFT : 20 / 15 min (comme avant)
const sensitiveLimiter = limiteur('SENSITIVE_RATE_LIMIT_MAX', 20);
// devis de swap, d'echange et de pont (l'ecran de swap en demande souvent)
const devisLimiter = limiteur('QUOTE_RATE_LIMIT_MAX', 60);
// diffusion des transactions signees : jamais bloquee par la navigation
const diffusionLimiter = limiteur('BROADCAST_RATE_LIMIT_MAX', 30);
// images NFT (une requete par image affichee ; le navigateur les garde 1 jour)
const imagesLimiter = limiteur('IMAGE_RATE_LIMIT_MAX', 300);

// Profil léger optionnel (email lié à une adresse de wallet) — pour
// notifications futures et acquisition, PAS un compte : aucune clé, aucun
// mot de passe, le wallet reste 100% non-custodial. DATA_DIR doit pointer
// vers un Volume Railway monté (sinon écrit sur le disque éphémère du
// conteneur, effacé au prochain déploiement — voir .env.example).
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const EMAIL_PROFILES_FILE = path.join(DATA_DIR, 'email-profiles.json');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Lecture PRUDENTE : fichier absent = aucun profil ; fichier present mais
// illisible (ecriture coupee, disque plein...) = ERREUR, jamais "{}". Sinon
// le prochain enregistrement reecrivait le fichier avec un seul profil et
// effacait les e-mails de tous les autres utilisateurs.
function loadEmailProfiles() {
  let brut;
  try { brut = fs.readFileSync(EMAIL_PROFILES_FILE, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return {};
    throw e;
  }
  const profiles = JSON.parse(brut);
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) throw new Error('email-profiles.json illisible');
  return profiles;
}

// Ecriture en deux temps (fichier temporaire puis remplacement) : une
// coupure pendant l'ecriture laisse l'ancien fichier intact.
function writeEmailProfiles(profiles) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${EMAIL_PROFILES_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(profiles, null, 2));
  fs.renameSync(tmp, EMAIL_PROFILES_FILE);
}

// "__proto__", "constructor"... ne sont pas des adresses de wallet.
const RESERVED_PROFILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function saveEmailProfile(address, email) {
  const profiles = loadEmailProfiles();
  profiles[address.toLowerCase()] = { email, updatedAt: new Date().toISOString() };
  writeEmailProfiles(profiles);
}

function deleteEmailProfile(address) {
  const profiles = loadEmailProfiles();
  const key = address.toLowerCase();
  const existed = Object.prototype.hasOwnProperty.call(profiles, key);
  if (existed) {
    delete profiles[key];
    writeEmailProfiles(profiles);
  }
  return existed;
}

// M12 (audit 2026-10-26) puis audit de securite total (24/11/2026) : preuve
// de possession OBLIGATOIRE. Avant, la signature etait facultative et
// n'importe qui pouvait lier son e-mail a l'adresse d'un autre, ou effacer
// celui d'un autre. Le message signe contient l'action, l'e-mail, l'adresse
// et un horodatage (10 min de validite, contre la reutilisation) ; c'est le
// meme texte que wallet-final/lib/profilEmail.js. Adresse EVM uniquement
// (c'est l'adresse que l'app lie). L'email reste stocke en clair : aucun
// chiffrement avec une cle inventee sans vraie gestion de cle.
const EMAIL_SIGNATURE_VALIDITE_S = 600;
function messageProfilEmail(action, adresse, email, horodatage) {
  const a = String(adresse || '').toLowerCase();
  if (action === 'supprimer') return `NexiaWallet: supprimer l'email du wallet ${a} (horodatage ${horodatage})`;
  return `NexiaWallet: lier l'email ${String(email || '').trim().toLowerCase()} au wallet ${a} (horodatage ${horodatage})`;
}

function verifierSignatureEmail({ action, address, email, signature, horodatage, maintenantMs = Date.now() }) {
  if (!ethers.utils.isAddress(address || '')) return { ok: false, error: 'Adresse de wallet EVM requise.' };
  if (typeof signature !== 'string' || !signature) return { ok: false, error: "Signature du wallet requise (mets l'app à jour)." };
  const t = typeof horodatage === 'number' ? horodatage : (typeof horodatage === 'string' && /^\d{9,11}$/.test(horodatage) ? Number(horodatage) : NaN);
  if (!Number.isInteger(t) || Math.abs(maintenantMs / 1000 - t) > EMAIL_SIGNATURE_VALIDITE_S) {
    return { ok: false, error: 'Signature expirée : réessaie.' };
  }
  try {
    const recovered = ethers.utils.verifyMessage(messageProfilEmail(action, address, email, t), signature);
    if (recovered.toLowerCase() !== String(address).toLowerCase()) return { ok: false, error: 'Signature invalide pour cette adresse.' };
  } catch {
    return { ok: false, error: 'Signature invalide pour cette adresse.' };
  }
  return { ok: true };
}

// MoonPay — achat de crypto par carte, livré directement à l'adresse du wallet.
// Le wallet a une adresse EVM (0x...) et, depuis l'ajout du support Solana,
// une adresse Solana dérivée de la même mnémonique (voir getSolanaAddress
// dans wallet-final/lib/wallet.js) : on ne propose MoonPay que pour les
// tokens qui ont réellement une adresse de destination correspondante.
// Acheter du BTC vers une adresse 0x perdrait les fonds — pas question.
// .trim() : un copier-coller depuis le dashboard MoonPay ou l'interface
// Railway peut laisser un espace/retour à la ligne final invisible, qui
// change silencieusement la clé HMAC et fait échouer la vérification de
// signature côté MoonPay ("Signature check failed") sans qu'aucune erreur
// ne remonte ici (la signature calculée est juste... fausse).
const MOONPAY_API_KEY = (process.env.MOONPAY_API_KEY || '').trim();
const MOONPAY_SECRET_KEY = (process.env.MOONPAY_SECRET_KEY || '').trim();
const MOONPAY_BASE_URL = process.env.MOONPAY_ENV === 'production'
  ? 'https://buy.moonpay.com'
  : 'https://buy-sandbox.moonpay.com';
// Widget de VENTE (off-ramp) — chemin /v2/sell, mais TOUJOURS sur le domaine
// buy.moonpay.com (production), jamais buy-sandbox.moonpay.com, contrairement
// à l'achat ci-dessus. Vérifié en chargeant les deux pour de vrai avec la
// clé de test (pk_test_...) : buy-sandbox.moonpay.com/v2/sell plante côté
// MoonPay ("Cannot read properties of undefined (reading 'TenantFeatures')",
// bug/limitation de LEUR bac à sable sur ce produit) alors que
// buy.moonpay.com/v2/sell charge sans erreur avec la MÊME clé de test —
// MoonPay détecte le mode sandbox/production via le préfixe de la clé
// (pk_test_ vs pk_live_), pas via le domaine, pour ce produit précis.
const MOONPAY_SELL_BASE_URL = 'https://buy.moonpay.com/v2/sell';
const MOONPAY_CURRENCY_CODES = {
  ethereum: { ETH: 'eth', USDT: 'usdt_eth', USDC: 'usdc_eth' },
  bsc:      { BNB: 'bnb_bsc', USDT: 'usdt_bsc', USDC: 'usdc_bsc' },
  polygon:  { MATIC: 'matic_polygon' },
  solana:   { SOL: 'sol' },
  bitcoin:  { BTC: 'btc' },
};

// Coinbase Onramp — API non-custodiale, gratuite, aucune verification
// business requise (contrairement a MoonPay/Ramp qui exigent un KYB complet
// avec preuve d'incorporation de societe). Cle CDP recuperee sur
// portal.cdp.coinbase.com > Coinbase APIs > API Keys (Secret API Key).
const COINBASE_CDP_API_KEY_ID = (process.env.COINBASE_CDP_API_KEY_ID || '').trim();
const COINBASE_CDP_API_KEY_SECRET = (process.env.COINBASE_CDP_API_KEY_SECRET || '').trim();

// ── MONÉTISATION ──────────────────────────────────────────────────
// Adresse qui reçoit les commissions (frais de swap 0x, etc.). Ce n'est
// qu'une adresse publique de réception — aucun secret — donc codée en dur
// comme repli, surchargeable par FEE_RECIPIENT_ADDRESS (Railway). Compte
// "Revenus" de NexiaWallet, contrôlé par Pablo. Vérifiée EIP-55.
const FEE_RECIPIENT_ADDRESS = (() => {
  const raw = (process.env.FEE_RECIPIENT_ADDRESS || '0xFD749d841FFF1f87e81D58e4a186261e62FbcbCC').trim();
  try { return ethers.utils.getAddress(raw); } catch { return null; }
})();
// Commission prélevée sur chaque swap, en points de base (75 = 0,75 %).
// Repère marché : MetaMask ~87,5 pb, Rabby ~25 pb. 0x prélève en plus sa
// propre part côté protocole, sans réduire la nôtre.
const SWAP_FEE_BPS = Math.min(Math.max(parseInt(process.env.SWAP_FEE_BPS || '75', 10) || 0, 0), 300);

// Pont cross-chain via LI.FI. LIFI_API_KEY est un vrai secret (rate-limit +
// analytics) — il DOIT rester côté serveur, jamais dans le bundle client :
// c'est la raison d'être du proxy /bridge/quote (avant, le client appelait
// li.quest directement, sans clé et sans commission). LIFI_INTEGRATOR est la
// chaîne enregistrée sur portal.li.fi qui route les frais vers l'adresse de
// collecte de Pablo (Default EVM = FEE_RECIPIENT_ADDRESS, couvre toutes les
// chaînes EVM). LIFI_FEE = part intégrateur, float (0.0025 = 0,25 %), doit
// coller au réglage "Fees" de l'intégration ; LI.FI ajoute 0,25 % de service
// par-dessus, sans réduire notre part.
const LIFI_API_KEY = (process.env.LIFI_API_KEY || '').trim();
const LIFI_INTEGRATOR = (process.env.LIFI_INTEGRATOR || 'nexiawallet').trim();
const LIFI_FEE = (() => {
  const n = parseFloat(process.env.LIFI_FEE || '0.0025');
  return Number.isFinite(n) && n >= 0 && n < 0.1 ? n : 0.0025;
})();

// Reseaux dont l'identifiant "blockchains" officiel est confirme dans la doc
// CDP (docs.cdp.coinbase.com/onramp/additional-resources/layer-2-networks).
// BSC et Bitcoin sont volontairement exclus tant que leur identifiant exact
// n'est pas verifie individuellement — un mauvais identifiant ferait
// silencieusement echouer/ignorer l'adresse de destination, meme risque que
// les contrats ERC20 non verifies ailleurs dans ce fichier.
const COINBASE_ONRAMP_NETWORKS = {
  ethereum: 'ethereum',
  base: 'base',
  polygon: 'polygon',
  arbitrum: 'arbitrum',
  optimism: 'optimism',
  solana: 'solana',
};

async function buildCoinbaseOnrampUrl({ walletAddress, network, clientIp, amountEur, tokenSymbol }) {
  const chain = COINBASE_ONRAMP_NETWORKS[normalizeNetwork(network)];
  if (!chain) return null;
  const jwt = await generateJwt({
    apiKeyId: COINBASE_CDP_API_KEY_ID,
    apiKeySecret: COINBASE_CDP_API_KEY_SECRET,
    requestMethod: 'POST',
    requestHost: 'api.developer.coinbase.com',
    requestPath: '/onramp/v1/token',
    expiresIn: 120,
  });
  const response = await upstreamFetch('https://api.developer.coinbase.com/onramp/v1/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      addresses: [{ address: walletAddress, blockchains: [chain] }],
      clientIp,
    }),
  });
  if (!response.ok) {
    throw new Error(`Coinbase Onramp session token error: ${response.status} ${await response.text()}`);
  }
  const data = await response.json();
  const params = new URLSearchParams({ sessionToken: data.token, fiatCurrency: 'EUR' });
  // presetFiatAmount/defaultAsset/defaultNetwork sont juste des presets pour
  // l'ecran d'accueil du widget Coinbase — l'utilisateur reste libre de tout
  // changer sur leur page, contrairement a l'adresse/reseau ci-dessus qui
  // conditionnent ou la crypto est reellement livree.
  if (amountEur > 0) params.set('presetFiatAmount', String(amountEur));
  if (tokenSymbol) params.set('defaultAsset', tokenSymbol.toUpperCase());
  params.set('defaultNetwork', chain);
  return `https://pay.coinbase.com/buy/select-asset?${params.toString()}`;
}

// Coinbase Offramp (VENTE) — meme produit CDP, meme cle API, meme endpoint de
// session token que l'achat ci-dessus ; seule l'URL finale change
// (pay.coinbase.com/v3/sell/input). AUCUNE verification business / KYB /
// preuve d'incorporation requise cote partenaire (au contraire de MoonPay et
// Ramp qui ont refuse le compte auto-entrepreneur de Pablo) — Onramp comme
// Offramp sont actifs par defaut en "trial mode" sur tout projet CDP.
// L'utilisateur final, lui, doit avoir un compte Coinbase + KYC pour
// encaisser en fiat (SEPA en zone euro), il n'y a pas de "guest checkout"
// pour la vente comme il y en a un pour l'achat. Verifie en reel le
// 2026-09-10 : /onramp/v1/token -> 200, l'URL /v3/sell/input se charge avec
// initErrors:{} depuis une IP FR, EUR, sans restriction de pays.
async function buildCoinbaseOfframpUrl({ walletAddress, network, clientIp, amountCrypto, tokenSymbol, redirectURL, reference }) {
  const chain = COINBASE_ONRAMP_NETWORKS[normalizeNetwork(network)];
  if (!chain) return null;
  const jwt = await generateJwt({
    apiKeyId: COINBASE_CDP_API_KEY_ID,
    apiKeySecret: COINBASE_CDP_API_KEY_SECRET,
    requestMethod: 'POST',
    requestHost: 'api.developer.coinbase.com',
    requestPath: '/onramp/v1/token',
    expiresIn: 120,
  });
  const response = await upstreamFetch('https://api.developer.coinbase.com/onramp/v1/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      addresses: [{ address: walletAddress, blockchains: [chain] }],
      assets: tokenSymbol ? [tokenSymbol.toUpperCase()] : undefined,
      clientIp,
    }),
  });
  if (!response.ok) {
    throw new Error(`Coinbase Offramp session token error: ${response.status} ${await response.text()}`);
  }
  const data = await response.json();
  const params = new URLSearchParams({ sessionToken: data.token, fiatCurrency: 'EUR' });
  // redirectUrl est OBLIGATOIRE pour l'Offramp (sans lui la page renvoie
  // initErrors:{missingParams:["redirectUrl"]}) — c'est la ou Coinbase renvoie
  // l'utilisateur une fois la vente confirmee. partnerUserRef = reference
  // aleatoire rendue a l'app : c'est elle qui permet ensuite de lire la
  // vente (adresse de depot, montant) via GET /payments/sell-status.
  if (redirectURL) params.set('redirectUrl', redirectURL);
  params.set('partnerUserRef', reference);
  if (amountCrypto > 0) params.set('presetCryptoAmount', String(amountCrypto));
  if (tokenSymbol) params.set('defaultAsset', tokenSymbol.toUpperCase());
  params.set('defaultNetwork', chain);
  return `https://pay.coinbase.com/v3/sell/input?${params.toString()}`;
}

const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
// Seul usage : diffuser une transaction signee. Meme delai que Bitcoin : sans
// lui, un noeud muet laissait la requete ouverte sans fin (16/12/2026). Delai
// depasse = envoi incertain (504), voir src/diffusionIncertaine.js.
const solanaConnection = new SolanaConnection(SOLANA_RPC_URL, {
  commitment: 'confirmed',
  fetch: (url, options) => upstreamFetch(url, options, BROADCAST_TIMEOUT_MS),
});

const BLOCKSTREAM_API_URL = process.env.BLOCKSTREAM_API_URL || 'https://blockstream.info/api';

function isValidSolanaAddress(address) {
  try { new SolanaPublicKey(address); return true; } catch { return false; }
}

// Vérification par regex (pas de librairie Bitcoin côté backend — la vraie
// validation avec vérification de checksum se fait déjà côté client avant
// signature, voir isValidBitcoinAddress dans wallet-final/lib/wallet.js).
// Couvre legacy (1...), P2SH (3...) et bech32/bech32m natif segwit (bc1...).
function isValidBitcoinAddress(address) {
  return /^(bc1[a-z0-9]{25,90}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address || '');
}

function buildMoonPayUrl({ currencyCode, walletAddress, baseCurrencyAmount, redirectURL }) {
  const fields = {
    apiKey: MOONPAY_API_KEY,
    currencyCode,
    baseCurrencyCode: 'usd',
    baseCurrencyAmount: String(baseCurrencyAmount),
    redirectURL,
  };
  // La signature est obligatoire dès qu'on préremplit walletAddress. Sans clé
  // secrète configurée, on laisse le champ vide : le widget MoonPay marche
  // quand même, l'utilisateur colle juste son adresse à la main.
  if (MOONPAY_SECRET_KEY) fields.walletAddress = walletAddress;

  const params = new URLSearchParams(fields);
  const url = `${MOONPAY_BASE_URL}?${params.toString()}`;
  if (!MOONPAY_SECRET_KEY) return url;

  const signature = crypto
    .createHmac('sha256', MOONPAY_SECRET_KEY)
    .update(new URL(url).search)
    .digest('base64');
  return `${url}&signature=${encodeURIComponent(signature)}`;
}

// Widget de vente : `refundWalletAddress` (où MoonPay renvoie les fonds en
// cas d'échec KYC/mauvais actif envoyé) exige une signature HMAC dès qu'il
// est présent — contrairement à l'achat, on ne peut donc PAS proposer de
// mode "sans clé secrète" ici : la clé secrète MoonPay est obligatoire.
function buildMoonPaySellUrl({ currencyCode, refundWalletAddress, baseCurrencyAmount, redirectURL }) {
  const fields = {
    apiKey: MOONPAY_API_KEY,
    baseCurrencyCode: currencyCode,
    quoteCurrencyCode: 'usd',
    baseCurrencyAmount: String(baseCurrencyAmount),
    refundWalletAddress,
    redirectURL,
  };
  const params = new URLSearchParams(fields);
  const url = `${MOONPAY_SELL_BASE_URL}?${params.toString()}`;
  const signature = crypto
    .createHmac('sha256', MOONPAY_SECRET_KEY)
    .update(new URL(url).search)
    .digest('base64');
  return `${url}&signature=${encodeURIComponent(signature)}`;
}

// Webhook MoonPay — LA vraie confirmation qu'un achat a abouti. MoonPay livre
// la crypto directement on-chain à walletAddress ; ce webhook nous notifie
// côté serveur (utile pour logs/support), le solde réel reste vérifiable sur
// la blockchain via /wallet/info comme pour n'importe quelle transaction.
// Clé distincte de MOONPAY_SECRET_KEY — dashboard.moonpay.com > Developers > Webhooks.
const MOONPAY_WEBHOOK_KEY = (process.env.MOONPAY_WEBHOOK_KEY || '').trim();

const MOONPAY_WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

function verifyMoonPayWebhook(req) {
  const header = req.header('moonpay-signature-v2');
  const match = header && /t=([^,]+),s=(.+)/.exec(header);
  if (!match) return false;
  const [, timestamp, signature] = match;
  // Fraicheur du message (recommandation MoonPay) : sans elle, un vrai
  // message intercepte pouvait etre rejoue indefiniment. 5 minutes d'ecart
  // tolerees dans les deux sens (horloges) ; date en secondes ou en ms.
  const t = Number(timestamp);
  if (!Number.isFinite(t)) return false;
  const tMs = t > 1e12 ? t : t * 1000;
  if (Math.abs(Date.now() - tMs) > MOONPAY_WEBHOOK_TOLERANCE_MS) return false;
  const signedPayload = `${timestamp}.${req.rawBody || ''}`;
  const expected = crypto.createHmac('sha256', MOONPAY_WEBHOOK_KEY).update(signedPayload).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

const NETWORKS = {
  ethereum: {
    chainId: 1,
    nativeSymbol: 'ETH',
    rpcUrl: process.env.ETHEREUM_RPC_URL || process.env.RPC_URL || 'https://ethereum-rpc.publicnode.com',
  },
  sepolia: {
    chainId: 11155111,
    nativeSymbol: 'ETH',
    rpcUrl: process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
  },
  bsc: {
    chainId: 56,
    nativeSymbol: 'BNB',
    rpcUrl: process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com',
  },
  polygon: {
    chainId: 137,
    nativeSymbol: 'MATIC',
    rpcUrl: process.env.POLYGON_RPC_URL || 'https://polygon-bor-rpc.publicnode.com',
  },
  // Gardé synchronisé à la main avec wallet-final/lib/wallet.js — mêmes
  // endpoints RPC, vérifiés directement (eth_chainId).
  arbitrum: {
    chainId: 42161,
    nativeSymbol: 'ETH',
    rpcUrl: process.env.ARBITRUM_RPC_URL || 'https://arbitrum-one-rpc.publicnode.com',
  },
  optimism: {
    chainId: 10,
    nativeSymbol: 'ETH',
    rpcUrl: process.env.OPTIMISM_RPC_URL || 'https://optimism-rpc.publicnode.com',
  },
  base: {
    chainId: 8453,
    nativeSymbol: 'ETH',
    // Le noeud public de Base refuse les serveurs (HTTP 403, constate le 20/11/2026) :
    // avec la cle Alchemy deja configuree, Base passe par Alchemy.
    rpcUrl: process.env.BASE_RPC_URL || (process.env.ALCHEMY_API_KEY ? `https://base-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}` : 'https://base-rpc.publicnode.com'),
  },
};

const NETWORK_ALIASES = {
  mainnet: 'ethereum',
  eth: 'ethereum',
  ethereum: 'ethereum',
  bnb: 'bsc',
  bsc: 'bsc',
  polygon: 'polygon',
  matic: 'polygon',
  arbitrum: 'arbitrum',
  optimism: 'optimism',
  base: 'base',
  sepolia: 'sepolia',
  solana: 'solana',
  sol: 'solana',
  bitcoin: 'bitcoin',
  btc: 'bitcoin',
};

const providers = Object.fromEntries(
  Object.entries(NETWORKS).map(([name, cfg]) => [name, new ethers.providers.JsonRpcProvider(cfg.rpcUrl)])
);

function normalizeNetwork(network = 'ethereum') {
  return NETWORK_ALIASES[network?.toLowerCase()] || network?.toLowerCase() || 'ethereum';
}

// Hygiène basse (audit 2026-10-26) — l'ancien getProvider retombait
// silencieusement sur Ethereum pour un réseau inconnu : une transaction
// signée pour une autre chaîne aurait pu être diffusée sur Ethereum.
// Désormais il échoue proprement (throw) ; son seul appelant est
// /tx/broadcast, qui valide le réseau AVANT l'appel (voir cette route),
// donc aucun appelant existant ne dépend du repli.
// getNetworkConfig, lui, CONSERVE son repli Ethereum, délibérément et
// documenté ici plutôt que cassé : ses deux appelants sont des affichages
// déjà validés en amont — /swap/quote restreint network à
// ['ethereum', 'bsc'] avant l'appel, et fetchTxHistory affiche juste le
// symbole natif (l'historique lui-même a son propre repli dans
// src/history/). Ne pas utiliser getNetworkConfig pour décider où
// diffuser une transaction : passer par la validation explicite de
// /tx/broadcast.
function getProvider(network = 'ethereum') {
  const provider = providers[normalizeNetwork(network)];
  if (!provider) throw new Error(`Réseau inconnu : ${network}`);
  return provider;
}

function getNetworkConfig(network = 'ethereum') {
  return NETWORKS[normalizeNetwork(network)] || NETWORKS.ethereum;
}

const FALLBACK_MARKET_DATA = [
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', current_price: 3500, market_cap: 420000000000, price_change_percentage_24h: 1.2, image: 'https://assets.coingecko.com/coins/images/279/large/ethereum.png' },
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', current_price: 64000, market_cap: 1260000000000, price_change_percentage_24h: 0.8, image: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png' },
  { id: 'binancecoin', symbol: 'BNB', name: 'BNB', current_price: 600, market_cap: 89000000000, price_change_percentage_24h: 1.7, image: 'https://assets.coingecko.com/coins/images/825/large/bnb-icon2_2x.png' },
  { id: 'solana', symbol: 'SOL', name: 'Solana', current_price: 150, market_cap: 68000000000, price_change_percentage_24h: -0.6, image: 'https://assets.coingecko.com/coins/images/4128/large/solana.png' },
  { id: 'tether', symbol: 'USDT', name: 'Tether', current_price: 1, market_cap: 110000000000, price_change_percentage_24h: 0.1, image: 'https://assets.coingecko.com/coins/images/325/large/Tether.png' },
  { id: 'cardano', symbol: 'ADA', name: 'Cardano', current_price: 0.65, market_cap: 23000000000, price_change_percentage_24h: -0.4, image: 'https://assets.coingecko.com/coins/images/975/large/cardano.png' },
  { id: 'polygon-ecosystem-token', symbol: 'POL', name: 'POL (ex-MATIC)', current_price: 0.11, market_cap: 1100000000, price_change_percentage_24h: 0.2, image: 'https://coin-images.coingecko.com/coins/images/32440/large/pol.png' },
];

// Ids qui doivent TOUJOURS apparaître dans /market, qu'ils soient ou non
// dans le top ${limit} par capitalisation -- doit rester synchronisé à la
// main avec WALLET_TOKENS dans wallet-final/App.js (mêmes tokens dont le
// wallet a besoin du prix pour calculer les soldes en $). Ajouté après avoir
// découvert en audit que 'polygon-ecosystem-token' (POL, ex-MATIC depuis la
// migration de Polygon en 2024) est classé ~68e par capitalisation -- hors
// du top 50 -- donc silencieusement absent de la réponse générale, ce qui
// gelait le prix affiché de MATIC/POL côté client (jamais mis à jour).
const ALWAYS_INCLUDED_COIN_IDS = [
  'ethereum', 'bitcoin', 'binancecoin', 'solana', 'tether', 'usd-coin', 'cardano', 'polygon-ecosystem-token',
];

// 'x-api-key' n'est PAS le bon nom d'en-tête pour CoinGecko -- vérifié en
// direct : CoinGecko l'ignore silencieusement (200 OK, requête traitée comme
// anonyme, peu importe la valeur envoyée), alors que 'x-cg-demo-api-key'
// (plan Demo gratuit, à récupérer sur coingecko.com/en/api) est bien reconnu
// et validé (401 explicite si la clé est absente/invalide). Avec l'ancien
// nom, une clé configurée dans .env/Railway n'aurait jamais eu d'effet.
function coingeckoHeaders() {
  return process.env.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': process.env.COINGECKO_API_KEY } : {};
}

// Cache mémoire partagé entre TOUS les appelants — sans lui, chaque client qui
// rafraîchit sa page (et chaque utilisateur une fois public) déclenche son
// propre appel CoinGecko, ce qui épuise très vite le quota gratuit (429 Too
// Many Requests, déjà observé en test). Un cache de quelques dizaines de
// secondes suffit largement pour des prix crypto affichés côté wallet.
// Taille bornee (voir src/cacheMemoire.js) : avant le 24/11/2026, les
// entrees expirees n'etaient jamais retirees et la memoire montait sans fin.
const geckoCache = creerCache({ max: 2000 });

async function cachedFetch(key, ttlMs, loader) {
  return geckoCache.obtenir(key, ttlMs, loader);
}

// Top N cryptos par capitalisation — alimente l'onglet Marché avec un vrai
// marché large (façon Trust Wallet), pas juste les quelques tokens du wallet.
// Les tokens du wallet (WALLET_TOKENS) sont de toute façon dans ce top N,
// donc l'écran d'accueil continue de trouver ses prix dans la même réponse.
function mapCoinGeckoMarketItem(item) {
  return {
    id: item.id,
    symbol: item.symbol?.toUpperCase(),
    name: item.name,
    current_price: item.current_price,
    market_cap: item.market_cap,
    price_change_percentage_24h: item.price_change_percentage_24h,
    price_change_percentage_7d: item.price_change_percentage_7d_in_currency,
    price_change_percentage_30d: item.price_change_percentage_30d_in_currency,
    image: item.image,
  };
}

// Derniers prix REELS recus de CoinGecko (par taille de liste). Si CoinGecko
// tombe quelques minutes, on renvoie ces prix (marques stale:true) plutot que
// les prix codes en dur ci-dessus, qui peuvent dater de plusieurs mois :
// avant le 24/11/2026, une simple panne de CoinGecko faisait afficher un
// solde faux (prix figes) au lieu d'un solde a peine differe.
const dernierMarcheReel = new Map();
const AGE_MAX_DERNIER_MARCHE_MS = 6 * 60 * 60 * 1000;

async function fetchCoinGeckoMarket(limit = 50) {
  return cachedFetch(`market:${limit}`, 30_000, async () => {
    const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${limit}&page=1&sparkline=false&price_change_percentage=24h,7d,30d`;
    try {
      const response = await upstreamFetch(url, { headers: coingeckoHeaders() });
      if (!response.ok) throw new Error(`CoinGecko error ${response.status}`);
      const data = await response.json();
      const mapped = data.map(mapCoinGeckoMarketItem);

      // Complète avec les ids garantis absents du top N (voir
      // ALWAYS_INCLUDED_COIN_IDS) — un seul appel supplémentaire groupé,
      // jamais un par id manquant.
      const missingIds = ALWAYS_INCLUDED_COIN_IDS.filter(id => !mapped.some(t => t.id === id));
      if (missingIds.length) {
        try {
          const extraUrl = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${missingIds.join(',')}&sparkline=false&price_change_percentage=24h,7d,30d`;
          const extraResponse = await upstreamFetch(extraUrl, { headers: coingeckoHeaders() });
          if (extraResponse.ok) {
            const extraData = await extraResponse.json();
            mapped.push(...extraData.map(mapCoinGeckoMarketItem));
          } else {
            console.warn(`CoinGecko: impossible de récupérer les ids manquants (${missingIds.join(',')}), statut ${extraResponse.status}`);
          }
        } catch (extraError) {
          console.warn('CoinGecko: appel complémentaire pour ids manquants échoué:', extraError.message);
        }
      }
      dernierMarcheReel.set(limit, { data: mapped, recuLe: Date.now() });
      return mapped;
    } catch (error) {
      const dernier = dernierMarcheReel.get(limit);
      if (dernier && Date.now() - dernier.recuLe < AGE_MAX_DERNIER_MARCHE_MS) {
        console.warn('CoinGecko unavailable, using last real market data:', error.message);
        return dernier.data.map((item) => ({ ...item, stale: true }));
      }
      console.warn('CoinGecko unavailable, using fallback market data:', error.message);
      // M11 (audit 2026-10-26) — ces prix sont codés en dur et FIGÉS, pas
      // des prix live : chaque entrée porte stale:true (copies, jamais
      // l'original FALLBACK_MARKET_DATA muté) et /market expose aussi
      // stale:true au niveau de la réponse, pour que le client affiche
      // « prix différés » au lieu de prix présentés comme frais. Les
      // données live, elles, ne portent aucun drapeau stale.
      return FALLBACK_MARKET_DATA.map((item) => ({ ...item, stale: true }));
    }
  });
}

// Jours d'historique demandés à CoinGecko selon le zoom choisi dans l'app —
// la granularité des bougies (30min/4h/4j) est décidée par CoinGecko selon `days`.
const CANDLE_DAYS_BY_TIMEFRAME = { '1H': 1, '1J': 7, '1S': 90, '1M': 180 };

// Identifiant CoinGecko (ex. 'bitcoin', 'usd-coin', 'polygon-ecosystem-token').
// Avant le 09/12/2026, une crypto inconnue repondait 500 « Erreur serveur »
// et refaisait l'appel CoinGecko a CHAQUE requete (rien n'etait garde) :
// de quoi user le quota partage (429 -> prix differes pour tout le monde).
// Format controle avant tout appel, et « inconnue » gardee 10 minutes.
const COIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const CRYPTO_INCONNUE = Object.freeze({ inconnue: true });
const DUREE_CRYPTO_INCONNUE_MS = 10 * 60_000;
// (demandes simultanees regroupees par le cache : un seul appel CoinGecko)
async function lireCrypto(cle, ttlMs, charger) {
  return geckoCache.obtenir(cle, (data) => (data === CRYPTO_INCONNUE ? DUREE_CRYPTO_INCONNUE_MS : ttlMs), charger);
}

async function fetchCoinOhlc(cgId, timeframe) {
  return lireCrypto(`ohlc:${cgId}:${timeframe}`, 60_000, async () => {
    const days = CANDLE_DAYS_BY_TIMEFRAME[timeframe] || 7;
    const url = `https://api.coingecko.com/api/v3/coins/${cgId}/ohlc?vs_currency=usd&days=${days}`;
    const response = await upstreamFetch(url, { headers: coingeckoHeaders() });
    if (response.status === 404) return CRYPTO_INCONNUE;
    if (!response.ok) throw new Error(`CoinGecko OHLC error ${response.status}`);
    const raw = await response.json(); // [ [time, open, high, low, close], ... ]
    return raw.map(([time, o, h, l, c]) => ({ time, o, h, l, c }));
  });
}

async function fetchCoinDetail(cgId) {
  return lireCrypto(`coin:${cgId}`, 120_000, () => fetchCoinDetailUncached(cgId));
}

async function fetchCoinDetailUncached(cgId) {
  const url = `https://api.coingecko.com/api/v3/coins/${cgId}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`;
  const response = await upstreamFetch(url, { headers: coingeckoHeaders() });
  if (response.status === 404) return CRYPTO_INCONNUE;
  if (!response.ok) throw new Error(`CoinGecko coin error ${response.status}`);
  const d = await response.json();
  const md = d.market_data || {};
  return {
    id: d.id,
    symbol: d.symbol?.toUpperCase(),
    name: d.name,
    // Première phrase de la description CoinGecko : mentionne en général qui/quelle
    // fondation a créé le projet et son objectif — pas de donnée inventée.
    description: (d.description?.en || '').split(/(?<=\.)\s+/)[0] || '',
    homepage: lienExterneSur(d.links?.homepage?.find(Boolean) || ''),
    genesisDate: d.genesis_date || null,
    categories: (d.categories || []).filter(Boolean),
    marketCapRank: d.market_cap_rank ?? null,
    marketCap: md.market_cap?.usd ?? null,
    fullyDilutedValuation: md.fully_diluted_valuation?.usd ?? null,
    totalVolume: md.total_volume?.usd ?? null,
    circulatingSupply: md.circulating_supply ?? null,
    totalSupply: md.total_supply ?? null,
    maxSupply: md.max_supply ?? null,
    ath: md.ath?.usd ?? null,
    athDate: md.ath_date?.usd ?? null,
    atl: md.atl?.usd ?? null,
    atlDate: md.atl_date?.usd ?? null,
  };
}

router.use((req, res, next) => {
  const apiKey = req.header('x-api-key');
  // MoonPay appelle ce endpoint directement — il ne connaît pas notre clé API,
  // sa légitimité est prouvée par la signature HMAC vérifiée dans le handler.
  // /nft/image-proxy : chargé depuis <Image source={{uri}}> côté client, qui
  // ne peut pas joindre d'en-tête personnalisé sur le web (limite de <img>,
  // pas de cette app) — sa protection vient de ses propres garde-fous SSRF/
  // taille/type de contenu et du rate-limit, pas de cette clé (qui n'est de
  // toute façon pas un vrai secret, voir commentaire sur APP_API_KEYS).
  if (req.path === '/' || req.path === '/webhooks/moonpay' || req.path === '/nft/image-proxy' || req.method === 'OPTIONS') return next();
  if (!apiKey || !APP_API_KEYS.has(apiKey)) {
    return res.status(401).json({ success: false, error: 'Clé API invalide ou absente.' });
  }
  next();
});

router.post('/webhooks/moonpay', (req, res) => {
  if (MOONPAY_WEBHOOK_KEY) {
    if (!verifyMoonPayWebhook(req)) {
      return res.status(401).json({ success: false, error: 'Signature webhook invalide.' });
    }
  } else {
    console.warn('⚠️  Webhook MoonPay reçu sans MOONPAY_WEBHOOK_KEY configurée — signature NON vérifiée, événement ignoré.');
    return res.json({ received: true, verified: false });
  }
  const { type, data } = req.body || {};
  // Ni adresse de wallet ni montant dans le journal (donnees personnelles) :
  // seulement le type d'evenement et le statut.
  console.log(`💳 MoonPay [${masquerSecrets(type)}] statut=${masquerSecrets(data?.status)}`);
  res.json({ received: true, verified: true });
});

router.get('/market', async (req, res) => {
  try {
    const tokens = await fetchCoinGeckoMarket();
    // M11 : stale:true si au moins un prix vient du fallback codé en dur.
    res.json({ success: true, tokens, stale: tokens.some((t) => t.stale === true) });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// ── Phase 7, étape 1/2 : vue d'ensemble du marché ───────────────────
//  GET /market/overview — protégée comme /market par le middleware
//  router.use ci-dessus (x-api-key), aucune exception ajoutée.
//  Sources (toutes gratuites, sans clé) :
//    - Fear & Greed Index : https://api.alternative.me/fng/?limit=1
//    - Dominance BTC + capitalisation totale : CoinGecko /global, via
//      les en-têtes coingeckoHeaders() existants.
//  Gestion d'échec PAR SOURCE (Promise.allSettled) : si une source
//  tombe, l'autre est quand même renvoyée et la réponse reste HTTP 200
//  (jamais d'échec total) ; `stale: true` signale alors au client
//  d'afficher « données partielles / différées ». Si les DEUX sources
//  tombent, la réponse contient des champs null + stale:true, toujours
//  en 200 — le client peut afficher son dernier cache (voir
//  MARKET_OVERVIEW_CACHE_KEY dans wallet-final/lib/phase7.js).
//
//  Derniere valeur reelle de chaque source (16/12/2026) : avant, une panne
//  de quelques secondes renvoyait des champs vides, que l'app enregistrait
//  a la place de ses derniers chiffres (« — » a l'ecran). Et l'indice Fear &
//  Greed, qui ne change qu'une fois par jour, etait redemande a chaque
//  ouverture de l'ecran Marche. Desormais : memoire (5 min pour l'indice,
//  60 s pour CoinGecko), et en cas de panne la derniere valeur recue, marquee
//  `differe`, avec un nouvel essai au bout de 30 s.
const derniersIndices = new Map(); // cle -> { valeur, recueLe }

function indiceAvecSecours(cle, ttlMs, ageMaxMs, charger) {
  return cachedFetch(cle, ({ differe }) => (differe ? 30_000 : ttlMs), async () => {
    try {
      const valeur = await charger();
      derniersIndices.set(cle, { valeur, recueLe: Date.now() });
      return { valeur, differe: false };
    } catch (error) {
      const dernier = derniersIndices.get(cle);
      if (!dernier || Date.now() - dernier.recueLe > ageMaxMs) throw error;
      return { valeur: dernier.valeur, differe: true };
    }
  });
}

function fetchFearGreed() {
  return indiceAvecSecours('fng', 5 * 60_000, 24 * 60 * 60_000, async () => {
    const response = await upstreamFetch('https://api.alternative.me/fng/?limit=1');
    if (!response.ok) throw new Error(`Fear & Greed error ${response.status}`);
    const data = await response.json();
    const item = data && data.data && data.data[0];
    if (!item) throw new Error('Fear & Greed: réponse vide');
    return {
      value: Number(item.value),
      classification: item.value_classification || null,
      timestamp: Number(item.timestamp) * 1000 || null,
    };
  });
}

function fetchCoinGeckoGlobal() {
  return indiceAvecSecours('global', 60_000, AGE_MAX_DERNIER_MARCHE_MS, async () => {
    const response = await upstreamFetch('https://api.coingecko.com/api/v3/global', { headers: coingeckoHeaders() });
    if (!response.ok) throw new Error(`CoinGecko global error ${response.status}`);
    const data = await response.json();
    const g = data && data.data;
    if (!g) throw new Error('CoinGecko global: réponse vide');
    return {
      btcDominance: g.market_cap_percentage ? g.market_cap_percentage.btc : null,
      totalMarketCapUsd: g.total_market_cap ? g.total_market_cap.usd : null,
      totalVolume24hUsd: g.total_volume ? g.total_volume.usd : null,
      activeCryptocurrencies: g.active_cryptocurrencies ?? null,
    };
  });
}

router.get('/market/overview', async (req, res) => {
  try {
    const [fng, global] = await Promise.allSettled([fetchFearGreed(), fetchCoinGeckoGlobal()]);
    const fearGreed = fng.status === 'fulfilled' ? fng.value.valeur : null;
    const globalData = global.status === 'fulfilled' ? global.value.valeur : null;
    res.json({
      success: true,
      fearGreed,
      btcDominance: globalData ? globalData.btcDominance : null,
      totalMarketCapUsd: globalData ? globalData.totalMarketCapUsd : null,
      totalVolume24hUsd: globalData ? globalData.totalVolume24hUsd : null,
      activeCryptocurrencies: globalData ? globalData.activeCryptocurrencies : null,
      sources: {
        fearGreed: fearGreed ? 'api.alternative.me' : null,
        global: globalData ? 'coingecko' : null,
      },
      fetchedAt: new Date().toISOString(),
      stale: !fearGreed || !globalData || fng.value.differe || global.value.differe,
    });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

router.get('/coin/:cgId', async (req, res) => {
  try {
    // Hygiène basse (audit 2026-10-26) — cgId encodé avant tout usage
    // (clé de cache + URL CoinGecko) : un id contenant des caractères
    // spéciaux ne peut plus polluer le cache ni sortir du segment d'URL
    // prévu. Pour les ids normaux (ex. 'ethereum'), c'est une no-op.
    if (!COIN_ID_RE.test(req.params.cgId)) return res.status(400).json({ success: false, error: 'Identifiant de crypto invalide.' });
    const coin = await fetchCoinDetail(encodeURIComponent(req.params.cgId));
    if (coin === CRYPTO_INCONNUE) return res.status(404).json({ success: false, error: 'Crypto inconnue.' });
    res.json({ success: true, coin });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

router.get('/coin/:cgId/candles', async (req, res) => {
  try {
    // Seules les periodes connues entrent dans la cle du cache : avant le
    // 24/11/2026, un timeframe invente (?timeframe=a, b, c...) creait a
    // chaque fois une entree en memoire et un nouvel appel CoinGecko, de
    // quoi epuiser le quota (429) et faire passer tout le monde en prix
    // differes. Valeur inconnue = graphique 1J, comme avant.
    if (!COIN_ID_RE.test(req.params.cgId)) return res.status(400).json({ success: false, error: 'Identifiant de crypto invalide.' });
    const demande = String(req.query.timeframe || '1J').toUpperCase();
    const timeframe = Object.prototype.hasOwnProperty.call(CANDLE_DAYS_BY_TIMEFRAME, demande) ? demande : '1J';
    // Même encodage que /coin/:cgId (voir commentaire là-bas).
    const candles = await fetchCoinOhlc(encodeURIComponent(req.params.cgId), timeframe);
    if (candles === CRYPTO_INCONNUE) return res.status(404).json({ success: false, error: 'Crypto inconnue.' });
    res.json({ success: true, candles });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// Actus — agrégation multi-sources, flux RSS publics et gratuits, pas de clé.
// Crypto : CoinDesk, CoinTelegraph. Économie mondiale : BBC Business, Le Monde
// Économie. Cache 5 min côté backend, rafraîchissement 5 min côté client.
// Une source en panne ne casse pas les autres : chaque flux est récupéré
// séparément, les échecs sont ignorés, le tri se fait par date décroissante.
// Lien venant d'une source exterieure (flux RSS, CoinGecko) et ouvert tel
// quel par l'app : seuls http(s) passent. Un flux pirate ne doit jamais
// pouvoir glisser "javascript:..." ou "data:..." dans la version web.
function lienExterneSur(url) {
  if (typeof url !== 'string') return '';
  const u = url.trim();
  try {
    const p = new URL(u);
    return p.protocol === 'https:' || p.protocol === 'http:' ? u : '';
  } catch { return ''; }
}

const NEWS_SOURCES = [
  { name: 'CoinDesk', category: 'crypto', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { name: 'CoinTelegraph', category: 'crypto', url: 'https://cointelegraph.com/rss' },
  { name: 'BBC Business', category: 'economy', url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
  { name: 'Le Monde Économie', category: 'economy', url: 'https://www.lemonde.fr/economie/rss_full.xml' },
];

// Derniere liste NON VIDE d'actualites. Avant le 16/12/2026, si les 4 flux
// echouaient au meme moment (coupure reseau de quelques secondes), la liste
// vide etait gardee 5 minutes : l'ecran Actus restait vide pour tout le monde
// alors que les flux remarchaient deja. Desormais on rend la derniere liste
// connue (12 h au plus) et on reessaie au bout de 30 s.
let dernieresActus = null; // { items, recuLe }
const AGE_MAX_DERNIERES_ACTUS_MS = 12 * 60 * 60 * 1000;

async function fetchCryptoNews() {
  const { items } = await cachedFetch('news', ({ reussi }) => (reussi ? 5 * 60_000 : 30_000), async () => {
    const recus = await fetchCryptoNewsUncached();
    if (recus.length > 0) {
      dernieresActus = { items: recus, recuLe: Date.now() };
      return { items: recus, reussi: true };
    }
    const secours = dernieresActus && Date.now() - dernieresActus.recuLe < AGE_MAX_DERNIERES_ACTUS_MS;
    return { items: secours ? dernieresActus.items : [], reussi: false };
  });
  return items;
}

async function fetchCryptoNewsUncached() {
  const pick = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`));
    return m ? decoderEntites(m[1].trim()) : '';
  };
  // Phase 12 — couverture images élargie, dans cet ordre (url acceptée
  // n'importe où dans la balise, pas seulement en première position) :
  // 1) <media:content url="..."> (CoinDesk, CoinTelegraph, et Le Monde dont
  //    le url suit width/height) ; 2) <media:thumbnail url="..."> (BBC
  //    Business, qui n'utilise que cette balise) ; 3) <enclosure url="...">
  //    si le type contient image ou si l'URL a une extension d'image ;
  // 4) <img src="..."> dans la description / le contenu.
  const pickImage = (block) => {
    const tagUrl = (tag) => {
      const m = block.match(new RegExp(`<${tag}[^>]*?\\surl="([^"]+)"`));
      return m ? m[1] : '';
    };
    const enclosure = block.match(/<enclosure[^>]*?url="([^"]+)"[^>]*?>/);
    const enclosureUrl = enclosure ? enclosure[1] : '';
    const enclosureIsImage = /type="image\//.test(enclosure ? enclosure[0] : '')
      || /\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(enclosureUrl);
    const imgFromContent = () => {
      const body = pick(block, 'description') || pick(block, 'content:encoded') || '';
      const m = body.match(/<img[^>]*?src="([^"]+)"/);
      return m ? m[1] : '';
    };
    return decoderEntites(
      tagUrl('media:content')
      || tagUrl('media:thumbnail')
      || (enclosureIsImage ? enclosureUrl : '')
      || imgFromContent()
      || ''
    );
  };
  const fetchOne = async (source) => {
    const response = await upstreamFetch(source.url);
    if (!response.ok) throw new Error(`RSS error ${response.status} for ${source.name}`);
    const xml = await response.text();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
      .slice(0, 15)
      .map(([, block]) => ({
        title: pick(block, 'title'),
        link: lienExterneSur(pick(block, 'link')),
        pubDate: pick(block, 'pubDate'),
        description: pick(block, 'description').replace(/<[^>]+>/g, '').slice(0, 220),
        image: lienExterneSur(pickImage(block)),
        source: source.name,
        category: source.category,
      }))
      .filter((item) => item.title && item.link);
  };
  const settled = await Promise.allSettled(NEWS_SOURCES.map(fetchOne));
  const items = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const seen = new Set();
  return items
    .filter((item) => {
      if (seen.has(item.link)) return false;
      seen.add(item.link);
      return true;
    })
    .sort((a, b) => (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0))
    .slice(0, 30);
}

router.get('/news', async (req, res) => {
  try {
    const items = await fetchCryptoNews();
    res.json({ success: true, items });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// Historique des transactions. Clés côté serveur uniquement, jamais exposées
// au client, comme pour CoinGecko/MoonPay.
//
// Le choix de la source par réseau vit dans src/history : Etherscan V2 ne
// couvre plus gratuitement BNB Chain, Optimism et Base (« Free API access is
// not supported for this chain »), ces trois réseaux répondaient donc 500 et
// l'écran Activité restait vide. Blockscout et NodeReal prennent le relais là
// où il le faut ; les listes rendues gardent les noms de champs d'Etherscan,
// donc la mise en forme ci-dessous n'a pas changé.
//
// Histoire ancienne, à ne pas refaire : avant l'audit du 28/08/2026, seuls
// ethereum et bsc étaient déclarés. Un utilisateur sur Polygon, Arbitrum,
// Optimism ou Base retombait silencieusement sur chainid=1 et voyait
// l'historique ETHEREUM de son adresse -- même adresse EVM partout, donc
// aucune erreur, juste des données trompeuses. D'où la table explicite,
// réseau par réseau, dans src/history.
const historySources = createHistorySources();

async function fetchTxHistory(address, network = 'ethereum', limit = 25) {
  return cachedFetch(`txhistory:${network}:${address.toLowerCase()}`, 20_000, async () => {
    const { native, tokens } = await historySources.fetchRawHistory({
      network: normalizeNetwork(network),
      address,
      limit,
    });

    // gasUsed * gasPrice (en wei, natif) -- seul l'expéditeur paie le gas,
    // donc n'a de sens que pour les tx sortantes ; utilisé côté client pour
    // la page "Mes stats" (frais totaux payés).
    const feeWei = (tx) => {
      try { return ethers.BigNumber.from(tx.gasUsed || '0').mul(ethers.BigNumber.from(tx.gasPrice || '0')).toString(); }
      catch { return '0'; }
    };

    const addrLower = address.toLowerCase();
    // Transactions natives RECUES a 0 (24/11/2026) : n'importe qui peut
    // appeler ton adresse avec 0 ETH, depuis une adresse sosie, pour la faire
    // apparaitre dans ton Activite (« Recu +0.00000 ETH »). Aucun argent ne
    // bouge : elles ne sont plus affichees. Tes propres transactions a 0
    // (approbations, appels de contrat) restent, elles t'ont coute des frais.
    const recueANul = (tx) => {
      if (tx.from?.toLowerCase() === addrLower) return false;
      try { return ethers.BigNumber.from(tx.value || '0').isZero(); } catch { return false; }
    };
    const nativeItems = native.filter((tx) => !recueANul(tx)).map(tx => ({
      hash: tx.hash,
      type: 'native',
      // Même bug que la table des réseaux ci-dessus : un ternaire bsc/ETH
      // codait en dur "ETH" pour Polygon aussi, alors que son token natif
      // est MATIC/POL -- utilise la config réseau déjà correcte partout
      // ailleurs dans ce fichier plutôt qu'une deuxième liste à maintenir.
      symbol: getNetworkConfig(network).nativeSymbol,
      direction: tx.from?.toLowerCase() === addrLower ? 'out' : 'in',
      amount: ethers.utils.formatEther(tx.value || '0'),
      timestamp: Number(tx.timeStamp) * 1000,
      from: tx.from,
      to: tx.to,
      failed: tx.isError === '1',
      feeWei: feeWei(tx),
    }));
    // Audit de securite total (24/11/2026) : un transfert de jeton de
    // MONTANT ZERO est la technique de l'« adresse piegee » : n'importe qui
    // peut faire apparaitre dans TON historique un faux "Envoye 0 USDT" vers
    // une adresse qui ressemble a celle d'un de tes contacts, en esperant que
    // tu la recopies depuis l'Activite au prochain envoi. Ces lignes ne
    // representent aucun mouvement d'argent : elles ne sont plus affichees.
    const montantNul = (v) => { try { return ethers.BigNumber.from(v || '0').isZero(); } catch { return false; } };
    // Decimales du jeton : « 0 » est une vraie valeur (jetons indivisibles) ;
    // avant le 24/11/2026, `Number('0') || 18` affichait 1 jeton comme
    // 0,000000000000000001. Seule une valeur absente ou illisible retombe sur 18.
    const decimalesJeton = (d) => (/^\d{1,2}$/.test(String(d ?? '').trim()) ? Number(String(d).trim()) : 18);
    // Frais : une transaction n'est payee qu'une fois. Un envoi de jeton
    // apparait aussi dans la liste native (meme hash), et un swap donne
    // plusieurs lignes de jeton pour un seul hash : avant, « Mes stats »
    // additionnait les frais 2 ou 3 fois. On ne les garde que sur la
    // premiere ligne de chaque hash (la ligne native d'abord).
    const hashesFrais = new Set(native.map((tx) => String(tx.hash || '').toLowerCase()));
    const fraisUneFois = (tx) => {
      const h = String(tx.hash || '').toLowerCase();
      if (!h || hashesFrais.has(h)) return '0';
      hashesFrais.add(h);
      return feeWei(tx);
    };
    const tokenItems = tokens.filter((tx) => !montantNul(tx.value)).map(tx => ({
      hash: tx.hash,
      type: 'erc20',
      symbol: tx.tokenSymbol,
      direction: tx.from?.toLowerCase() === addrLower ? 'out' : 'in',
      amount: ethers.utils.formatUnits(tx.value || '0', decimalesJeton(tx.tokenDecimal)),
      timestamp: Number(tx.timeStamp) * 1000,
      from: tx.from,
      to: tx.to,
      failed: false,
      feeWei: fraisUneFois(tx),
    }));

    return [...nativeItems, ...tokenItems]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);
  });
}

router.get('/tx/history', async (req, res) => {
  try {
    const { address, network = 'ethereum' } = req.query;
    if (typeof address !== 'string' || !ethers.utils.isAddress(address)) {
      return res.status(400).json({ success: false, error: 'Adresse invalide.' });
    }
    // Seuls les 6 reseaux de l'app ont un historique. Avant le 24/11/2026,
    // un autre nom (sepolia, solana, faute de frappe...) recevait en silence
    // l'historique d'ETHEREUM (repli d'Etherscan sur la chaine 1), et chaque
    // nom invente creait un nouvel appel Etherscan et une nouvelle entree en
    // memoire (cle de cache = nom brut). Le nom est maintenant normalise
    // ('ETH', 'eth' et 'ethereum' partagent le meme cache) et verifie.
    const reseau = typeof network === 'string' ? normalizeNetwork(network) : '';
    if (!Object.prototype.hasOwnProperty.call(HISTORY_PRIMARY_SOURCE, reseau)) {
      return res.status(400).json({ success: false, error: 'Historique indisponible pour ce réseau.' });
    }
    const items = await fetchTxHistory(address, reseau, 25);
    res.json({ success: true, items });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// Swap réel — agrégateur DEX 0x, clé côté serveur uniquement. Le backend ne
// fait QUE demander un devis chiffré (prix + transaction à exécuter) ; la
// construction, la signature et la diffusion restent 100% côté client, comme
// n'importe quel envoi (aucune clé privée ne transite jamais par ici).
router.get('/swap/quote', devisLimiter, async (req, res) => {
  try {
    const apiKey = process.env.ZEROX_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ success: false, error: 'Swap non configuré (ZEROX_API_KEY manquante dans .env).' });
    }
    const { network = 'ethereum', sellToken, buyToken, sellAmount, taker, slippageBps } = req.query;
    const isValidTokenAddress = (addr) => typeof addr === 'string' && ethers.utils.isAddress(addr);
    const isValidAmount = typeof sellAmount === 'string' && /^[1-9][0-9]*$/.test(sellAmount);
    // Slippage optionnel (complément mission 2026-10-26, volet M8 de
    // l'audit : aucun slippage n'était transmis à 0x) : entier en points
    // de base, 0 à 5000 (0 % à 50 %), défaut 100 (1 %) si absent. Un
    // slippage invalide est rejeté ici, comme les autres paramètres ;
    // si 0x rejette la valeur malgré tout, son erreur remonte par le
    // chemin existant ci-dessous, inchangé. Paramètres existants intacts.
    let slippageBpsValue = 100;
    if (slippageBps !== undefined) {
      if (typeof slippageBps !== 'string' || !/^\d+$/.test(slippageBps)) {
        return res.status(400).json({ success: false, error: 'Paramètres de swap invalides.' });
      }
      slippageBpsValue = parseInt(slippageBps, 10);
      if (slippageBpsValue < 0 || slippageBpsValue > 5000) {
        return res.status(400).json({ success: false, error: 'Paramètres de swap invalides.' });
      }
    }
    if (
      !isValidTokenAddress(sellToken) ||
      !isValidTokenAddress(buyToken) ||
      !isValidAmount ||
      !ethers.utils.isAddress(taker || '') ||
      !['ethereum', 'bsc'].includes(network)
    ) {
      return res.status(400).json({ success: false, error: 'Paramètres de swap invalides.' });
    }

    const chainId = getNetworkConfig(network).chainId;
    const quoteParams = { chainId, sellToken, buyToken, sellAmount, taker, slippageBps: String(slippageBpsValue) };
    // Commission NexiaWallet : 0x prélève swapFeeBps sur le buyToken et
    // l'envoie directement on-chain à swapFeeRecipient à chaque swap réglé
    // (aucune custody de notre côté). N'est ajouté que si l'adresse de
    // réception est valide et le taux > 0. Divulgué à l'utilisateur côté app.
    if (FEE_RECIPIENT_ADDRESS && SWAP_FEE_BPS > 0) {
      quoteParams.swapFeeRecipient = FEE_RECIPIENT_ADDRESS;
      quoteParams.swapFeeBps = String(SWAP_FEE_BPS);
      quoteParams.swapFeeToken = buyToken;
    }
    const qs = new URLSearchParams(quoteParams).toString();
    const response = await upstreamFetch(`https://api.0x.org/swap/allowance-holder/quote?${qs}`, {
      headers: { '0x-api-key': apiKey, '0x-version': 'v2' },
    });
    const data = await response.json();
    if (!response.ok) {
      return res.status(400).json({ success: false, error: data?.reason || data?.validationErrors?.[0]?.reason || data?.message || 'Devis de swap impossible.' });
    }
    res.json({ success: true, quote: data, feeBps: (FEE_RECIPIENT_ADDRESS && SWAP_FEE_BPS > 0) ? SWAP_FEE_BPS : 0 });
    revenueHooks.onSwapQuote({ chainId, sellToken, buyToken, sellAmount, taker, quote: data, feeBps: (FEE_RECIPIENT_ADDRESS && SWAP_FEE_BPS > 0) ? SWAP_FEE_BPS : 0 });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    if (isUpstreamTimeout(error)) {
      return res.status(504).json({ success: false, error: 'Le service de devis ne répond pas, réessaie dans un instant.' });
    }
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// Proxy du devis de pont LI.FI — sert deux buts : (1) garder LIFI_API_KEY
// côté serveur, (2) injecter integrator + fee côté serveur pour que la
// commission NexiaWallet soit toujours appliquée (un client ne peut pas la
// retirer). Scope volontairement restreint à l'ETH natif entre Ethereum /
// Arbitrum / Optimism / Base, comme la v1 client (voir wallet-final/lib/
// bridge.js) : bridger un ERC20 imposerait de revérifier son adresse sur
// chaque chaîne de destination. La transaction reste signée + diffusée
// 100 % côté client, LI.FI ne voit jamais la clé privée.
const BRIDGE_CHAIN_IDS = [1, 42161, 10, 8453];
const NATIVE_TOKEN_PLACEHOLDER = '0x0000000000000000000000000000000000000000';

router.get('/bridge/quote', devisLimiter, async (req, res) => {
  try {
    const { fromChain, toChain, fromAddress, fromAmount } = req.query;
    const fc = parseInt(fromChain, 10);
    const tc = parseInt(toChain, 10);
    if (!BRIDGE_CHAIN_IDS.includes(fc) || !BRIDGE_CHAIN_IDS.includes(tc) || fc === tc) {
      return res.status(400).json({ success: false, error: 'Chaînes de pont invalides.' });
    }
    if (!ethers.utils.isAddress(fromAddress || '')) {
      return res.status(400).json({ success: false, error: 'Adresse invalide.' });
    }
    if (typeof fromAmount !== 'string' || !/^[1-9][0-9]*$/.test(fromAmount)) {
      return res.status(400).json({ success: false, error: 'Montant invalide.' });
    }

    const params = new URLSearchParams({
      fromChain: String(fc),
      toChain: String(tc),
      fromToken: NATIVE_TOKEN_PLACEHOLDER,
      toToken: NATIVE_TOKEN_PLACEHOLDER,
      fromAddress,
      fromAmount,
      integrator: LIFI_INTEGRATOR,
    });
    if (LIFI_FEE > 0) params.set('fee', String(LIFI_FEE));

    const response = await upstreamFetch(`https://li.quest/v1/quote?${params.toString()}`, {
      headers: LIFI_API_KEY ? { 'x-lifi-api-key': LIFI_API_KEY } : {},
    });
    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status === 404 ? 404 : 400).json({
        success: false,
        error: data?.message || 'Aucune route de pont disponible pour ce montant.',
      });
    }
    res.json({ success: true, quote: data, feePct: LIFI_FEE * 100 });
    revenueHooks.onBridgeQuote({ fromChain: fc, toChain: tc, fromAddress, fromAmount, quote: data, fee: LIFI_FEE });
  } catch (error) {
    console.error('Bridge quote error:', erreurPourJournal(error));
    if (isUpstreamTimeout(error)) {
      return res.status(504).json({ success: false, error: 'Le service de pont ne répond pas, réessaie dans un instant.' });
    }
    res.status(500).json({ success: false, error: 'Erreur serveur lors du devis de pont.' });
  }
});

// ── ÉCHANGE ENTRE ÉCOSYSTÈMES (EVM ↔ Solana ↔ Bitcoin) ──────────────────
// L'échange « classique » (/swap/quote, agrégateur 0x) ne sait faire que de
// l'EVM, sur une seule chaîne à la fois : impossible d'échanger du BTC ou du
// SOL. LI.FI, déjà utilisé pour le pont, couvre les trois écosystèmes — on
// passe donc par lui, avec des identifiants de chaîne qui lui sont propres.
//
// Ce que l'app doit signer diffère selon l'écosystème de DÉPART, et c'est
// elle qui signe, toujours en local (le backend ne relaie que du signé) :
//   - EVM     : une transaction classique (to / data / value) ;
//   - Solana  : une transaction sérialisée en base64 ;
//   - Bitcoin : un PSBT (transactionRequest.data commence par 70736274ff).
const CROSS_NETWORKS = {
  ethereum: { id: 1,                ecosysteme: 'evm' },
  bsc:      { id: 56,               ecosysteme: 'evm' },
  polygon:  { id: 137,              ecosysteme: 'evm' },
  arbitrum: { id: 42161,            ecosysteme: 'evm' },
  optimism: { id: 10,               ecosysteme: 'evm' },
  base:     { id: 8453,             ecosysteme: 'evm' },
  solana:   { id: 1151111081099710, ecosysteme: 'solana' },
  bitcoin:  { id: 20000000000001,   ecosysteme: 'bitcoin' },
};

const EST_ADRESSE_SOLANA = (v) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v || '');
const EST_ADRESSE_BITCOIN = (v) => /^(bc1[ac-hj-np-z02-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(v || '');

function adresseValidePour(ecosysteme, adresse) {
  if (ecosysteme === 'evm') return ethers.utils.isAddress(adresse || '');
  if (ecosysteme === 'solana') return EST_ADRESSE_SOLANA(adresse);
  return EST_ADRESSE_BITCOIN(adresse);
}

// Un jeton se désigne par son symbole (SOL, BTC, USDC…), par une adresse de
// contrat EVM, ou par une adresse de mint Solana.
function jetonValide(v) {
  const s = String(v || '').trim();
  return /^[A-Za-z0-9]{2,12}$/.test(s) || ethers.utils.isAddress(s) || EST_ADRESSE_SOLANA(s);
}

router.get('/swap/cross-quote', devisLimiter, async (req, res) => {
  try {
    const { fromNetwork, toNetwork, fromToken, toToken, fromAmount, fromAddress, toAddress, slippageBps } = req.query;
    // Entree PROPRE seulement (24/11/2026) : « constructor », « __proto__ »
    // ou « toString » trouvaient avant une valeur heritee d'Object et la
    // demande partait chez LI.FI avec un reseau « undefined ».
    const reseauCross = (v) => {
      const cle = String(v || '').toLowerCase();
      return Object.prototype.hasOwnProperty.call(CROSS_NETWORKS, cle) ? CROSS_NETWORKS[cle] : undefined;
    };
    const depart = reseauCross(fromNetwork);
    const arrivee = reseauCross(toNetwork);
    if (!depart || !arrivee) {
      return res.status(400).json({ success: false, error: 'Réseaux d\'échange invalides.' });
    }
    if (!jetonValide(fromToken) || !jetonValide(toToken)) {
      return res.status(400).json({ success: false, error: 'Jetons invalides.' });
    }
    if (typeof fromAmount !== 'string' || !/^[1-9][0-9]*$/.test(fromAmount)) {
      return res.status(400).json({ success: false, error: 'Montant invalide.' });
    }
    if (!adresseValidePour(depart.ecosysteme, fromAddress)) {
      return res.status(400).json({ success: false, error: 'Adresse de départ invalide pour ce réseau.' });
    }
    if (!adresseValidePour(arrivee.ecosysteme, toAddress)) {
      return res.status(400).json({ success: false, error: 'Adresse de destination invalide pour ce réseau.' });
    }
    if (depart.id === arrivee.id && String(fromToken).toLowerCase() === String(toToken).toLowerCase()) {
      return res.status(400).json({ success: false, error: 'Choisis deux jetons différents.' });
    }
    // Tolérance choisie dans l'app, en points de base (100 = 1 %), facultative :
    // absente, LI.FI applique la sienne, comme avant (anciennes versions).
    if (slippageBps !== undefined && (typeof slippageBps !== 'string' || !/^\d{1,4}$/.test(slippageBps) || Number(slippageBps) > 5000)) {
      return res.status(400).json({ success: false, error: 'Tolérance de prix invalide.' });
    }

    const base = {
      fromChain: String(depart.id),
      toChain: String(arrivee.id),
      fromToken: String(fromToken).trim(),
      toToken: String(toToken).trim(),
      fromAddress,
      toAddress,
      fromAmount,
      integrator: LIFI_INTEGRATOR,
      ...(slippageBps === undefined ? {} : { slippage: String(Number(slippageBps) / 10000) }),
    };

    const demander = async (avecCommission) => {
      const params = new URLSearchParams(avecCommission && LIFI_FEE > 0 ? { ...base, fee: String(LIFI_FEE) } : base);
      const reponse = await upstreamFetch(`https://li.quest/v1/quote?${params.toString()}`, {
        headers: LIFI_API_KEY ? { 'x-lifi-api-key': LIFI_API_KEY } : {},
      });
      return { reponse, data: await reponse.json().catch(() => null) };
    };

    let commissionAppliquee = LIFI_FEE > 0;
    let { reponse, data } = await demander(commissionAppliquee);

    // LI.FI refuse la commission tant qu'aucune adresse de collecte n'est
    // configurée pour CETTE chaîne sur portal.li.fi (le cas aujourd'hui pour
    // Solana et Bitcoin). Plutôt que de priver l'utilisateur de l'échange, on
    // redemande sans commission — et on le signale dans la réponse.
    if (!reponse.ok && commissionAppliquee && /not configured for collecting fees/i.test(JSON.stringify(data || ''))) {
      console.warn(`LI.FI : commission non collectée sur ${fromNetwork} (adresse de collecte à configurer sur portal.li.fi)`);
      commissionAppliquee = false;
      ({ reponse, data } = await demander(false));
    }

    if (!reponse.ok || !data?.transactionRequest) {
      return res.status(400).json({
        success: false,
        error: data?.message || 'Aucune route disponible pour cet échange.',
      });
    }

    res.json({
      success: true,
      quote: data,
      ecosystemeDepart: depart.ecosysteme,
      feePct: commissionAppliquee ? LIFI_FEE * 100 : 0,
      commissionAppliquee,
    });
    revenueHooks.onBridgeQuote({
      fromChain: depart.id, toChain: arrivee.id, fromAddress, fromAmount,
      quote: data, fee: commissionAppliquee ? LIFI_FEE : 0,
    });
  } catch (error) {
    console.error('Cross swap quote error:', erreurPourJournal(error));
    if (isUpstreamTimeout(error)) {
      return res.status(504).json({ success: false, error: 'Le service d\'échange ne répond pas, réessaie dans un instant.' });
    }
    res.status(500).json({ success: false, error: 'Erreur serveur lors du devis d\'échange.' });
  }
});

// Galerie NFT (lecture seule) — clé Alchemy côté serveur uniquement, même
// principe que ZEROX_API_KEY ci-dessus : évite d'exposer une clé liée au
// compte/quota personnel de Pablo dans le bundle client public (visible par
// n'importe qui via les DevTools). L'envoi d'un NFT reste 100% côté client
// (signature locale + POST /tx/broadcast existant, comme un envoi ERC20) —
// cette route ne fait QUE lire les NFT déjà possédés, aucune clé privée ici.
// Sous-domaines Alchemy par réseau — la clé (process.env.ALCHEMY_API_KEY)
// est la MÊME pour tous, mais chaque réseau doit être activé séparément sur
// le tableau de bord Alchemy (Settings > Networks) pour cette clé, sinon
// Alchemy répond 403 "XXX_MAINNET is not enabled for this app". Vérifié en
// direct : seul ethereum est activé sur la clé actuelle (2026-08-18) — les
// autres réseaux fonctionneront dès qu'ils seront activés côté dashboard,
// aucun changement de code nécessaire à ce moment-là.
const ALCHEMY_NFT_SUBDOMAINS = {
  ethereum: 'eth-mainnet',
  polygon: 'polygon-mainnet',
  arbitrum: 'arb-mainnet',
  optimism: 'opt-mainnet',
  base: 'base-mainnet',
};

// Alchemy rend les NFT par pages de 100, avec une `pageKey` pour demander la
// suite. Avant le 16/12/2026, seule la premiere page etait lue : au-dela de
// 100 NFT (vite atteint avec les NFT publicitaires envoyes a tout le monde),
// les autres n'apparaissaient nulle part dans la galerie. Au plus 5 pages
// (500 NFT) et 20 s en tout : l'app abandonne au bout de 25 s.
const NFT_PAGES_MAX = 5;
const NFT_DELAI_TOTAL_MS = 20_000;

// `debut` = avant la premiere page. Une page peut prendre UPSTREAM_TIMEOUT_MS :
// on n'en demande plus quand elle risquerait de depasser le delai total.
async function lireSuiteNft(url, premierePage, debut) {
  const fin = debut + NFT_DELAI_TOTAL_MS - UPSTREAM_TIMEOUT_MS;
  const nfts = [...(premierePage.ownedNfts || [])];
  let cle = premierePage.pageKey;
  for (let page = 2; cle && page <= NFT_PAGES_MAX && Date.now() < fin; page++) {
    try {
      const response = await upstreamFetch(`${url}&pageKey=${encodeURIComponent(cle)}`);
      if (!response.ok) throw new Error(`Alchemy NFT HTTP ${response.status}`);
      const data = await response.json();
      nfts.push(...(data.ownedNfts || []));
      cle = data.pageKey;
    } catch (error) {
      // Une suite illisible ne fait pas perdre les NFT deja recus.
      console.warn('NFT : page suivante illisible :', erreurPourJournal(error));
      break;
    }
  }
  return nfts;
}

router.get('/nft/owned/:address', sensitiveLimiter, async (req, res) => {
  try {
    const apiKey = process.env.ALCHEMY_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ success: false, error: 'NFT non configuré (ALCHEMY_API_KEY manquante dans .env).' });
    }
    const { address } = req.params;
    if (!ethers.utils.isAddress(address)) {
      return res.status(400).json({ success: false, error: 'Adresse invalide.' });
    }
    const requestedNetwork = normalizeNetwork(req.query.network || 'ethereum');
    const subdomain = ALCHEMY_NFT_SUBDOMAINS[requestedNetwork];
    if (!subdomain) {
      return res.status(400).json({ success: false, error: `Galerie NFT non supportée sur ${requestedNetwork}.` });
    }
    const url = `https://${subdomain}.g.alchemy.com/v2/${apiKey}/getNFTs?owner=${address}&withMetadata=true`;
    const debut = Date.now();
    const response = await upstreamFetch(url);
    // Alchemy répond parfois en texte brut (pas du JSON) sur certaines
    // erreurs — ex. 403 "XXX_MAINNET is not enabled for this app" — .json()
    // planterait dessus (vu en vrai : "Unexpected token 'M'..."). Lit le
    // texte d'abord, ne parse en JSON que si ça y ressemble.
    const rawBody = await response.text();
    let data = null;
    try { data = JSON.parse(rawBody); } catch { /* réponse non-JSON, on garde rawBody */ }
    if (!response.ok) {
      const notEnabled = response.status === 403 && /not enabled for this app/i.test(data?.message || rawBody || '');
      return res.status(400).json({
        success: false,
        error: notEnabled
          ? `Réseau ${requestedNetwork} pas encore activé sur le tableau de bord Alchemy pour cette clé.`
          : (data?.message || 'Impossible de récupérer les NFT.'),
      });
    }
    const nfts = (await lireSuiteNft(url, data, debut))
      .filter((n) => (n.id?.tokenMetadata?.tokenType || 'ERC721') === 'ERC721')
      .map((n) => ({
        contract: n.contract?.address,
        tokenId: n.id?.tokenId,
        title: n.title || n.metadata?.name || 'NFT',
        image: (n.media?.[0]?.gateway || n.metadata?.image || '').replace('ipfs://', 'https://ipfs.io/ipfs/'),
      }));
    res.json({ success: true, nfts });
  } catch (error) {
    console.error('Wallet route error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
  }
});

// Proxy d'image NFT — le client ne charge JAMAIS directement une URL d'image
// tirée des métadonnées d'un NFT. Un NFT peut être envoyé à N'IMPORTE QUELLE
// adresse sans consentement (spam/phishing bien connu : "NFT airdrop"), et son
// champ `image` pointe vers un serveur entièrement contrôlé par l'attaquant —
// le charger directement depuis l'app révélerait l'IP (et l'horodatage précis
// d'ouverture de la galerie) de l'utilisateur à cet attaquant, reliant son
// adresse de wallet à son IP. En relayant l'image depuis ce backend, c'est
// l'IP de Railway que voit l'attaquant, jamais celle de l'utilisateur.
//
// resolvePublicImageHost bloque toute IP privée/loopback/link-local/réservée
// AVANT la requête, pour empêcher qu'une métadonnée malveillante
// (ex. image pointant vers 169.254.169.254 ou un service interne) ne
// transforme ce proxy en SSRF vers le réseau interne de la plateforme
// d'hébergement. maxRedirects désactivé (une redirection pourrait repointer
// vers une IP interne sans revalidation), taille et type de contenu limités.
//
// IMPORTANT : l'IP validée ici est ensuite FIXÉE pour la requête réelle
// (voir fetchImagePinned) — on ne se contente pas de vérifier le nom
// d'hôte puis de laisser une deuxième résolution DNS indépendante avoir
// lieu au moment de la requête. Un attaquant contrôlant le domaine (toute
// métadonnée NFT peut pointer où il veut) pourrait sinon faire répondre
// une IP publique à la vérification puis une IP interne à la requête
// réelle quelques millisecondes plus tard (DNS rebinding / TOCTOU),
// contournant entièrement la protection.
const IMAGE_PROXY_MAX_BYTES = 5 * 1024 * 1024; // 5 Mo — largement suffisant pour une image NFT
const IMAGE_PROXY_TIMEOUT_MS = 8000;

async function resolvePublicImageHost(hostname) {
  const { address } = await dns.promises.lookup(hostname);
  const range = ipaddr.parse(address).range();
  if (range !== 'unicast') throw new Error(`Hôte non autorisé (${range}).`);
  return address;
}

// Se connecte directement à `pinnedIp` (déjà validée) tout en envoyant le
// Host d'origine et, en HTTPS, le bon SNI/`servername` pour que la
// vérification du certificat porte sur le VRAI nom d'hôte — jamais sur
// l'IP. Aucune deuxième résolution DNS n'a lieu : c'est précisément ce qui
// empêche le rebinding.
function fetchImagePinned(parsed, pinnedIp, timeoutMs) {
  return new Promise((resolve, reject) => {
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const req = transport.request({
      host: pinnedIp,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'GET',
      servername: isHttps ? parsed.hostname : undefined,
      headers: {
        Host: parsed.hostname,
        'User-Agent': 'NexiaWallet-ImageProxy/1.0',
      },
    }, resolve);
    req.on('error', reject);
    const timer = setTimeout(() => req.destroy(new Error('Délai dépassé.')), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

router.get('/nft/image-proxy', imagesLimiter, async (req, res) => {
  try {
    const rawUrl = req.query.url;
    if (!rawUrl || typeof rawUrl !== 'string') {
      return res.status(400).json({ success: false, error: 'Paramètre url requis.' });
    }
    let parsed;
    try { parsed = new URL(rawUrl); } catch { return res.status(400).json({ success: false, error: 'URL invalide.' }); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return res.status(400).json({ success: false, error: 'Seuls http/https sont autorisés.' });
    }

    let pinnedIp;
    try {
      pinnedIp = await resolvePublicImageHost(parsed.hostname);
    } catch {
      return res.status(400).json({ success: false, error: 'Cette image ne peut pas être chargée.' });
    }

    let upstream;
    try {
      upstream = await fetchImagePinned(parsed, pinnedIp, IMAGE_PROXY_TIMEOUT_MS);
    } catch {
      return res.status(400).json({ success: false, error: 'Impossible de charger cette image.' });
    }

    if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
      upstream.destroy();
      return res.status(400).json({ success: false, error: 'Impossible de charger cette image.' });
    }
    const contentType = upstream.headers['content-type'] || '';
    if (!contentType.startsWith('image/')) {
      upstream.destroy();
      return res.status(400).json({ success: false, error: "Ce contenu n'est pas une image." });
    }
    const declaredLength = parseInt(upstream.headers['content-length'] || '0', 10);
    if (declaredLength > IMAGE_PROXY_MAX_BYTES) {
      upstream.destroy();
      return res.status(400).json({ success: false, error: 'Image trop volumineuse.' });
    }

    // Lecture en flux avec plafond dur — un Content-Length absent ou mensonger
    // ne doit jamais permettre de faire lire au serveur un corps arbitrairement
    // grand (déni de service mémoire).
    const chunks = [];
    let total = 0;
    try {
      for await (const chunk of upstream) {
        total += chunk.length;
        if (total > IMAGE_PROXY_MAX_BYTES) {
          upstream.destroy();
          return res.status(400).json({ success: false, error: 'Image trop volumineuse.' });
        }
        chunks.push(chunk);
      }
    } catch {
      return res.status(400).json({ success: false, error: 'Impossible de charger cette image.' });
    }

    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    // L'app web (nexiawallet.com) affiche ces images depuis un AUTRE domaine
    // que ce serveur : avec le "same-origin" mis par defaut par helmet, le
    // navigateur refusait de les afficher (galerie NFT vide sur le web).
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    // Une image SVG peut contenir du script. Affichee par <img>, il ne
    // s'execute jamais ; mais ouverte DIRECTEMENT (lien piege), elle
    // tournerait sur le domaine du serveur, celui de la page d'administration,
    // avec la politique globale qui autorise les scripts integres. Pour ces
    // reponses : rien d'actif, et document isole (sandbox).
    res.set('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.concat(chunks));
  } catch (error) {
    res.status(400).json({ success: false, error: 'Impossible de charger cette image.' });
  }
});

// Validation stricte des paiements (audit de securite total, 24/11/2026) :
// avant, un symbole non textuel ({}, 12) ou un reseau non textuel faisait
// planter la route (500), « 0.05abc » etait lu comme 0,05 (parseFloat) et un
// achat de 0,01 passait malgre le message « entre 1 et 5000 ».
const SYMBOLE_PAIEMENT_RE = /^[A-Za-z0-9]{1,12}$/;
function montantPaiement(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(v.trim())) return Number(v.trim());
  return NaN;
}
function parametresPaiementInvalides({ tokenSymbol, network }) {
  if (typeof tokenSymbol !== 'string' || !SYMBOLE_PAIEMENT_RE.test(tokenSymbol)) return 'Token invalide.';
  if (network !== undefined && (typeof network !== 'string' || network.length > 20)) return 'Réseau invalide.';
  return null;
}

router.post('/payments/create-checkout-session', sensitiveLimiter, async (req, res) => {
  try {
    const { amountUsd, tokenSymbol, network = 'ethereum', returnUrl, walletAddress } = req.body || {};
    if (!amountUsd || !tokenSymbol) {
      return res.status(400).json({ success: false, error: 'Montant et token requis.' });
    }
    const invalide = parametresPaiementInvalides({ tokenSymbol, network });
    if (invalide) return res.status(400).json({ success: false, error: invalide });
    const normalizedBuyNetwork = normalizeNetwork(network);
    const walletAddressValid = normalizedBuyNetwork === 'solana'
      ? isValidSolanaAddress(walletAddress || '')
      : normalizedBuyNetwork === 'bitcoin'
      ? isValidBitcoinAddress(walletAddress || '')
      : ethers.utils.isAddress(walletAddress || '');
    if ((PAYMENT_PROVIDER === 'moonpay' || PAYMENT_PROVIDER === 'coinbase') && !walletAddressValid) {
      return res.status(400).json({ success: false, error: 'Adresse de wallet (walletAddress) invalide ou manquante.' });
    }

    const intAmount = Math.round(montantPaiement(amountUsd) * 100);
    if (!Number.isFinite(intAmount) || intAmount < 1_00 || intAmount > 5_000_00) {
      return res.status(400).json({ success: false, error: 'Montant invalide (entre 1 et 5000).' });
    }

    // returnUrl/Origin ne sont acceptés comme cible de redirection QUE s'ils
    // correspondent à une origine de confiance connue (voir
    // src/config/allowedOrigins.js) — sinon on retombe sur FRONTEND_URL.
    // Sans ce garde-fou, n'importe qui peut appeler cette route directement
    // (x-api-key n'est pas un vrai secret, il est dans le bundle public) avec
    // un returnUrl arbitraire et obtenir une URL de paiement MoonPay/Stripe
    // légitime qui redirige ensuite la victime vers un site de phishing.
    const frontendBase = (() => {
      if (returnUrl && typeof returnUrl === 'string' && returnUrl.startsWith('http')) {
        try {
          const candidate = new URL(returnUrl).origin;
          if (isTrustedOrigin(candidate)) return candidate;
        } catch (err) {
          // ignore invalid URL
        }
      }
      if (req.headers.origin && isTrustedOrigin(req.headers.origin)) {
        try {
          return new URL(req.headers.origin).origin;
        } catch (err) {
          // ignore invalid origin
        }
      }
      return FRONTEND_URL;
    })();

    if (PAYMENT_PROVIDER === 'coinbase') {
      if (!COINBASE_CDP_API_KEY_ID || !COINBASE_CDP_API_KEY_SECRET) {
        return res.status(503).json({ success: false, error: 'Coinbase Onramp non configuré (clé CDP manquante dans .env).' });
      }
      let url;
      try {
        url = await buildCoinbaseOnrampUrl({ walletAddress, network, clientIp: req.ip, amountEur: intAmount / 100, tokenSymbol });
      } catch (err) {
        console.error('Coinbase Onramp error:', erreurPourJournal(err));
        return res.status(502).json({ success: false, error: 'Impossible de générer la session Coinbase Onramp.' });
      }
      if (!url) {
        return res.status(400).json({ success: false, error: `Achat sur le réseau "${network}" non supporté par Coinbase Onramp pour l'instant — choisis Ethereum, Base, Polygon, Arbitrum, Optimism ou Solana.` });
      }
      return res.json({ success: true, provider: 'coinbase', url });
    }

    if (PAYMENT_PROVIDER === 'moonpay') {
      if (!MOONPAY_API_KEY) {
        return res.status(503).json({ success: false, error: 'MoonPay non configuré (MOONPAY_API_KEY manquante dans .env).' });
      }
      const currencyCode = MOONPAY_CURRENCY_CODES[normalizeNetwork(network)]?.[tokenSymbol.toUpperCase()];
      if (!currencyCode) {
        return res.status(400).json({ success: false, error: `Achat de ${tokenSymbol} non supporté sur ce wallet (une seule adresse EVM) — choisis ETH, BNB, USDT ou USDC.` });
      }
      const url = buildMoonPayUrl({
        currencyCode,
        walletAddress,
        baseCurrencyAmount: (intAmount / 100).toFixed(2),
        redirectURL: frontendBase,
      });
      return res.json({
        success: true,
        provider: 'moonpay',
        url,
        message: MOONPAY_SECRET_KEY ? undefined : 'Adresse non pré-remplie (clé secrète MoonPay absente) — colle ton adresse dans le widget.',
      });
    }

    if (!stripe || PAYMENT_PROVIDER !== 'stripe') {
      const demoUrl = `${frontendBase}?payment=demo&token=${encodeURIComponent(tokenSymbol)}&amount=${encodeURIComponent(amountUsd)}`;
      return res.json({
        success: true,
        provider: 'demo',
        demo: true,
        url: demoUrl,
        message: 'Flux d’achat prêt en mode test. Configure PAYMENT_PROVIDER (coinbase/moonpay/stripe) pour un paiement réel.',
      });
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: { name: `Achat ${tokenSymbol} sur Wallet Pro` },
          unit_amount: intAmount,
        },
        quantity: 1,
      }],
      success_url: `${frontendBase}?payment=success&token=${encodeURIComponent(tokenSymbol)}`,
      cancel_url: `${frontendBase}?payment=cancel`,
    });

    res.json({ success: true, provider: 'stripe', url: session.url });
  } catch (error) {
    console.error('Checkout error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur de paiement.' });
  }
});

// Vente de crypto (off-ramp) — l'utilisateur envoie lui-même les fonds depuis
// son wallet vers l'adresse de dépôt affichée par le widget (aucun accès à sa
// clé privée requis côté backend, cohérent avec l'architecture non-custodiale).
// Fournisseur : Coinbase Offramp si PAYMENT_PROVIDER=coinbase (aucune KYB
// partenaire requise), sinon repli sur MoonPay (clés sandbox uniquement tant
// que la vérification business MoonPay n'est pas validée).
router.post('/payments/create-sell-session', sensitiveLimiter, async (req, res) => {
  try {
    const { amountCrypto, tokenSymbol, network = 'ethereum', returnUrl, walletAddress } = req.body || {};
    if (!amountCrypto || !tokenSymbol) {
      return res.status(400).json({ success: false, error: 'Montant et token requis.' });
    }
    const invalide = parametresPaiementInvalides({ tokenSymbol, network });
    if (invalide) return res.status(400).json({ success: false, error: invalide });
    const normalizedSellNetwork = normalizeNetwork(network);
    const walletAddressValid = normalizedSellNetwork === 'solana'
      ? isValidSolanaAddress(walletAddress || '')
      : normalizedSellNetwork === 'bitcoin'
      ? isValidBitcoinAddress(walletAddress || '')
      : ethers.utils.isAddress(walletAddress || '');
    if (!walletAddressValid) {
      return res.status(400).json({ success: false, error: 'Adresse de wallet (walletAddress) invalide ou manquante.' });
    }
    const amount = montantPaiement(amountCrypto);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ success: false, error: 'Montant invalide.' });
    }

    // Même garde-fou que create-checkout-session — voir le commentaire
    // au-dessus de son frontendBase.
    const frontendBase = (() => {
      if (returnUrl && typeof returnUrl === 'string' && returnUrl.startsWith('http')) {
        try {
          const candidate = new URL(returnUrl).origin;
          if (isTrustedOrigin(candidate)) return candidate;
        } catch (err) { /* ignore invalid URL */ }
      }
      if (req.headers.origin && isTrustedOrigin(req.headers.origin)) {
        try { return new URL(req.headers.origin).origin; } catch (err) { /* ignore invalid origin */ }
      }
      return FRONTEND_URL;
    })();

    if (PAYMENT_PROVIDER === 'coinbase') {
      if (!COINBASE_CDP_API_KEY_ID || !COINBASE_CDP_API_KEY_SECRET) {
        return res.status(503).json({ success: false, error: 'Coinbase Offramp non configuré (clé CDP manquante dans .env).' });
      }
      let url;
      const reference = nouvelleReferenceVente();
      try {
        url = await buildCoinbaseOfframpUrl({
          walletAddress,
          network,
          clientIp: req.ip,
          amountCrypto: amount,
          tokenSymbol,
          redirectURL: frontendBase,
          reference,
        });
      } catch (err) {
        console.error('Coinbase Offramp error:', erreurPourJournal(err));
        return res.status(502).json({ success: false, error: 'Impossible de générer la session Coinbase Offramp.' });
      }
      if (!url) {
        return res.status(400).json({ success: false, error: `Vente sur le réseau "${network}" non supportée par Coinbase pour l'instant — choisis Ethereum, Base, Polygon, Arbitrum, Optimism ou Solana.` });
      }
      return res.json({ success: true, provider: 'coinbase', url, reference });
    }

    // Repli MoonPay (clés sandbox uniquement pour l'instant).
    if (!MOONPAY_API_KEY || !MOONPAY_SECRET_KEY) {
      return res.status(503).json({ success: false, error: 'MoonPay non configuré (clé API/secrète manquante dans .env).' });
    }
    const currencyCode = MOONPAY_CURRENCY_CODES[normalizedSellNetwork]?.[tokenSymbol.toUpperCase()];
    if (!currencyCode) {
      return res.status(400).json({ success: false, error: `Vente de ${tokenSymbol} non supportée sur ce wallet.` });
    }
    const url = buildMoonPaySellUrl({
      currencyCode,
      refundWalletAddress: walletAddress,
      baseCurrencyAmount: amount,
      redirectURL: frontendBase,
    });
    res.json({ success: true, provider: 'moonpay', url });
  } catch (error) {
    console.error('Sell session error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Erreur lors de la création de la session de vente.' });
  }
});

// Vente Coinbase, derniere etape (voir src/venteCoinbase.js) : au retour de
// Coinbase, l'app lit ici la vente lancee avec SA reference (aleatoire,
// impossible a deviner) pour connaitre l'adresse de depot Coinbase, le
// montant, le jeton et le reseau. Le serveur ne fait que lire : l'envoi est
// prepare dans l'app et signe par l'utilisateur, avec toutes les
// verifications habituelles de l'ecran Envoyer.
router.get('/payments/sell-status/:reference', sensitiveLimiter, async (req, res) => {
  const { reference } = req.params;
  if (!referenceVenteValide(reference)) {
    return res.status(400).json({ success: false, error: 'Référence de vente invalide.' });
  }
  if (PAYMENT_PROVIDER !== 'coinbase' || !COINBASE_CDP_API_KEY_ID || !COINBASE_CDP_API_KEY_SECRET) {
    return res.status(503).json({ success: false, error: 'Vente Coinbase non configurée.' });
  }
  try {
    const chemin = `/onramp/v1/sell/user/${reference}/transactions`;
    const jwt = await generateJwt({
      apiKeyId: COINBASE_CDP_API_KEY_ID,
      apiKeySecret: COINBASE_CDP_API_KEY_SECRET,
      requestMethod: 'GET',
      requestHost: 'api.developer.coinbase.com',
      requestPath: chemin,
      expiresIn: 120,
    });
    const response = await upstreamFetch(`https://api.developer.coinbase.com${chemin}`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (response.status === 404) return res.json({ success: true, vente: null });
    if (!response.ok) throw new Error(`Coinbase Offramp status error: ${response.status}`);
    return res.json({ success: true, vente: venteDepuisReponse(await response.json()) });
  } catch (err) {
    console.error('Coinbase Offramp status error:', erreurPourJournal(err));
    return res.status(502).json({ success: false, error: 'Impossible de lire la vente Coinbase pour le moment.' });
  }
});

// Relais de diffusion — wallet non-custodial : reçoit une transaction DÉJÀ
// signée côté client (jamais de clé privée ici) et la relaie telle quelle au
// réseau. Cette route ne construit ni ne signe rien ; une transaction signée
// est de toute façon une donnée publique dès l'instant où elle est diffusée.
// Diffusion dont la reponse est perdue ou « deja recue » : 504, l'app dit
// « envoi peut-etre parti » au lieu de « erreur » (voir src/diffusionIncertaine.js).
const { erreurIncertaine, reponseIncertaine, MESSAGE_INCERTAIN } = require('../diffusionIncertaine');
router.post('/tx/broadcast', diffusionLimiter, async (req, res) => {
  try {
    const { rawTx, network = 'ethereum' } = req.body;
    if (!rawTx || typeof rawTx !== 'string') {
      return res.status(400).json({ success: false, error: 'Transaction signée (rawTx) requise.' });
    }
    // Hygiène basse (audit 2026-10-26) — plus de repli silencieux sur
    // Ethereum : (1) un réseau inconnu est rejeté proprement au lieu
    // d'être diffusé sur Ethereum ; (2) le chainId décodé de la rawTx
    // signée (EIP-155, ethers v5 parseTransaction) doit correspondre au
    // réseau demandé, sinon rejet — une tx signée pour une autre chaîne
    // ne doit jamais partir sur celle-ci. Si la rawTx n'est pas décodable
    // (ou sans chainId exploitable, ex. legacy pré-EIP-155), rejet propre
    // également : on ne diffuse pas ce qu'on ne peut pas vérifier.
    // Le client signe toujours en EIP-155, donc ce rejet ne concerne que
    // des rawTx malformées ou inter-chaînes.
    const requestedNetwork = normalizeNetwork(network);
    const networkConfig = NETWORKS[requestedNetwork];
    if (!networkConfig) {
      return res.status(400).json({ success: false, error: 'Réseau inconnu.' });
    }
    let decodedChainId;
    try {
      // Number() : parseTransaction peut rendre chainId sous forme
      // numérique ou BigNumber selon le type de transaction — la
      // comparaison avec le chainId attendu (nombre) doit être homogène.
      decodedChainId = Number(ethers.utils.parseTransaction(rawTx).chainId);
    } catch {
      return res.status(400).json({ success: false, error: 'Transaction invalide ou réseau incompatible.' });
    }
    if (!decodedChainId || decodedChainId !== networkConfig.chainId) {
      return res.status(400).json({ success: false, error: 'Transaction invalide ou réseau incompatible.' });
    }
    const transactionResponse = await getProvider(network).sendTransaction(rawTx);
    res.json({ success: true, txHash: transactionResponse.hash, network });
    revenueHooks.onBroadcast({ rawTx, txHash: transactionResponse.hash });
  } catch (error) {
    // Message générique côté client : le message brut du provider (RPC)
    // ne remonte plus dans la réponse (il reste dans les logs serveur).
    console.error('Broadcast error:', erreurPourJournal(error));
    if (erreurIncertaine(error)) {
      let txHash;
      try { txHash = ethers.utils.parseTransaction(req.body.rawTx).hash; } catch { txHash = undefined; }
      return res.status(504).json({ success: false, incertain: true, txHash, error: MESSAGE_INCERTAIN });
    }
    res.status(400).json({ success: false, error: 'Diffusion de la transaction impossible.' });
  }
});

// Même principe que /tx/broadcast mais pour Solana : la transaction est
// signée en local (client) et sérialisée en base64 (voir signSolanaTransferTx
// dans wallet-final/lib/wallet.js) ; ce backend ne fait que la relayer au
// RPC Solana. Route distincte car le format de transaction (et le client
// RPC) n'a rien à voir avec une rawTx EVM.
router.post('/tx/broadcast-solana', diffusionLimiter, async (req, res) => {
  try {
    const { rawTx } = req.body;
    if (!rawTx || typeof rawTx !== 'string') {
      return res.status(400).json({ success: false, error: 'Transaction signée (rawTx) requise.' });
    }
    const signature = await solanaConnection.sendRawTransaction(Buffer.from(rawTx, 'base64'));
    res.json({ success: true, txHash: signature, network: 'solana' });
  } catch (error) {
    // Phase 6 : message générique au client, détail dans les logs serveur
    // uniquement (comme /tx/broadcast) — pas de fuite d'infra.
    console.error('Solana broadcast error:', erreurPourJournal(error));
    if (erreurIncertaine(error)) return res.status(504).json({ success: false, incertain: true, error: MESSAGE_INCERTAIN });
    res.status(400).json({ success: false, error: 'Diffusion de la transaction Solana impossible.' });
  }
});

// Même principe que /tx/broadcast-solana mais pour Bitcoin : la transaction
// est construite et signée en local (client, format hex — voir
// signBitcoinTransferTx dans wallet-final/lib/wallet.js) ; ce backend relaie
// juste le hex à l'API publique Blockstream, aucune librairie Bitcoin
// nécessaire ici (évite de répéter l'incident uuid/@solana/web3.js sur une
// dépendance backend supplémentaire).
router.post('/tx/broadcast-bitcoin', diffusionLimiter, async (req, res) => {
  try {
    const { rawTx } = req.body;
    if (!rawTx || typeof rawTx !== 'string') {
      return res.status(400).json({ success: false, error: 'Transaction signée (rawTx) requise.' });
    }
    const response = await upstreamFetch(`${BLOCKSTREAM_API_URL}/tx`, { method: 'POST', body: rawTx }, BROADCAST_TIMEOUT_MS);
    const text = await response.text();
    if (!response.ok) {
      // Phase 6 : message générique au client, détail dans les logs serveur
      // uniquement (comme /tx/broadcast) — pas de fuite d'infra.
      console.error('Bitcoin broadcast error (Blockstream):', masquerSecrets(text));
      if (reponseIncertaine(response.status, text)) return res.status(504).json({ success: false, incertain: true, error: MESSAGE_INCERTAIN });
      return res.status(400).json({ success: false, error: 'Diffusion de la transaction Bitcoin impossible.' });
    }
    res.json({ success: true, txHash: text.trim(), network: 'bitcoin' });
  } catch (error) {
    console.error('Bitcoin broadcast error:', erreurPourJournal(error));
    if (erreurIncertaine(error)) return res.status(504).json({ success: false, incertain: true, error: MESSAGE_INCERTAIN });
    res.status(400).json({ success: false, error: 'Diffusion de la transaction Bitcoin impossible.' });
  }
});

// Profil leger optionnel : associe un email a une adresse de wallet, pour
// notifications futures / acquisition. Seul le proprietaire de l'adresse
// peut le faire (signature obligatoire, voir verifierSignatureEmail).
router.post('/profile/email', sensitiveLimiter, (req, res) => {
  const { address, email, signature, horodatage } = req.body || {};
  if (!address || typeof address !== 'string' || address.length > 100 || RESERVED_PROFILE_KEYS.has(address.toLowerCase())) {
    return res.status(400).json({ success: false, error: 'Adresse de wallet requise.' });
  }
  if (!email || typeof email !== 'string' || !EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ success: false, error: 'Adresse email invalide.' });
  }
  const ownership = verifierSignatureEmail({ action: 'lier', address, email, signature, horodatage });
  if (!ownership.ok) {
    return res.status(400).json({ success: false, error: ownership.error });
  }
  try {
    saveEmailProfile(address, email.trim().toLowerCase());
    res.json({ success: true });
  } catch (error) {
    console.error('Email profile save error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Impossible d\'enregistrer l\'email pour le moment.' });
  }
});

// M12 — suppression RGPD du profil email lié à une adresse. Adresse lue
// dans le corps JSON ou, à défaut, dans la query (?address=...) car
// certains clients HTTP envoient mal un corps avec DELETE. Idempotente :
// { success: true, deleted: false } si aucun profil n'existait, sans
// erreur. Meme preuve de possession OBLIGATOIRE que pour POST (message
// "supprimer l'email du wallet ...").
router.delete('/profile/email', sensitiveLimiter, (req, res) => {
  const body = req.body || {};
  const address = body.address || req.query.address;
  const signature = body.signature !== undefined ? body.signature : req.query.signature;
  const horodatage = body.horodatage !== undefined ? body.horodatage : req.query.horodatage;
  if (!address || typeof address !== 'string' || address.length > 100 || RESERVED_PROFILE_KEYS.has(address.toLowerCase())) {
    return res.status(400).json({ success: false, error: 'Adresse de wallet requise.' });
  }
  const ownership = verifierSignatureEmail({ action: 'supprimer', address, signature, horodatage });
  if (!ownership.ok) {
    return res.status(400).json({ success: false, error: ownership.error });
  }
  try {
    const deleted = deleteEmailProfile(address);
    res.json({ success: true, deleted });
  } catch (error) {
    console.error('Email profile delete error:', erreurPourJournal(error));
    res.status(500).json({ success: false, error: 'Impossible de supprimer l\'email pour le moment.' });
  }
});

module.exports = router;