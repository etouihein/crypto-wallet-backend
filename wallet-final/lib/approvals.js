// wallet-final/lib/approvals.js
// ─────────────────────────────────────────────────────────────────
//  Suivi + révocation des autorisations de tokens (ERC20 approve/
//  increaseAllowance, ERC721/1155 setApprovalForAll) accordées via cette
//  app — WalletConnect, navigateur dApp intégré, ou le flux de swap
//  interne. Pas d'indexeur/API tierce : on enregistre localement chaque
//  approbation que l'app elle-même a fait signer (AsyncStorage, par
//  adresse de wallet), exactement comme le suivi des comptes de stake
//  Solana (STAKE_REFS_KEY dans App.js) — une approbation accordée
//  ailleurs (site web, autre wallet) avant d'utiliser NexiaWallet
//  n'apparaîtra pas ici, seule limite connue de cette v1.
//
//  Révoquer = signer une NOUVELLE transaction (approve(spender, 0) ou
//  setApprovalForAll(operator, false)) — il n'existe pas d'autre moyen
//  d'annuler une autorisation déjà accordée on-chain.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { ethers } = require('ethers');
const AsyncStorage = require('@react-native-async-storage/async-storage').default;
const { getProvider } = require('./wallet');

const STORAGE_KEY = 'wallet-pro-approvals-v1'; // { [walletAddress]: ApprovalRecord[] }

const REVOKE_ABI = {
  approve: 'function approve(address spender, uint256 amount)',
  setApprovalForAll: 'function setApprovalForAll(address operator, bool approved)',
};

async function loadAll() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    // Stockage abime ("null", tableau, texte...) : on repart d'un objet vide
    // plutot que de planter a chaque lecture/ecriture.
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

async function saveAll(all) {
  try { await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* rien à faire */ }
}

// Liste d'un wallet, toujours un tableau : une entree abimee (objet, texte,
// nombre...) ferait sinon planter l'ecran (.map/.filter sur un non-tableau).
function listOf(all, key) {
  const list = Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
  return Array.isArray(list) ? list : [];
}

async function getApprovals(walletAddress) {
  if (!walletAddress) return [];
  const all = await loadAll();
  return listOf(all, walletAddress.toLowerCase());
}

// Enregistre une approbation qu'on vient de faire signer. `amount` doit
// rester une STRING (un uint256 dépasse Number.MAX_SAFE_INTEGER).
async function recordApproval(walletAddress, {
  network, tokenAddress, tokenSymbol, spender, amount, isNft, txHash,
}) {
  if (!walletAddress) return;
  const all = await loadAll();
  const key = walletAddress.toLowerCase();
  const list = listOf(all, key);
  const id = `${network}-${tokenAddress}-${spender}`.toLowerCase();
  const entry = {
    id, network, tokenAddress, tokenSymbol: tokenSymbol || '?', spender,
    amount: amount != null ? String(amount) : null, isNft: !!isNft, txHash,
    grantedAt: Date.now(), revoked: false,
  };
  // Une approbation ultérieure sur le même (réseau, token, spender)
  // remplace l'ancienne entrée plutôt que de s'accumuler.
  const next = [entry, ...list.filter(e => e.id !== id)];
  all[key] = next;
  await saveAll(all);
  return entry;
}

async function markRevoked(walletAddress, id) {
  if (!walletAddress) return;
  const all = await loadAll();
  const key = walletAddress.toLowerCase();
  const list = listOf(all, key);
  all[key] = list.map(e => (e.id === id ? { ...e, revoked: true, revokedAt: Date.now() } : e));
  await saveAll(all);
}

async function removeApproval(walletAddress, id) {
  if (!walletAddress) return;
  const all = await loadAll();
  const key = walletAddress.toLowerCase();
  all[key] = listOf(all, key).filter(e => e.id !== id);
  await saveAll(all);
}

// NFT « un par un » (ERC-721) : sa fonction approve(adresse, numero) a le
// MEME code que approve(adresse, montant) d'un jeton (audit zone 6,
// 12/12/2026). Une autorisation donnee a un site sur LE NFT n°1234 etait
// donc enregistree comme un jeton (montant « 1234 ») et « revoquee » par
// approve(site, 0) : ce qui AUTORISE le site sur le NFT n°0 (si on le
// possede, l'app affichait « ✓ Autorisation révoquée ») et laisse le
// n°1234 autorise. La bonne revocation d'un ERC-721 est
// approve(0x000…0, numero). On demande au contrat s'il est un ERC-721
// (ERC-165) ; reseau injoignable -> erreur, jamais de revocation au hasard.
const ERC721_INTERFACE_ID = '0x80ac58cd';
const ERC165_ABI = 'function supportsInterface(bytes4 interfaceId) view returns (bool)';
async function estNftErc721(provider, tokenAddress) {
  const iface = new ethers.utils.Interface([ERC165_ABI]);
  let reponse;
  try {
    reponse = await provider.call({ to: tokenAddress, data: iface.encodeFunctionData('supportsInterface', [ERC721_INTERFACE_ID]) });
  } catch (err) {
    if (err && (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT')) throw err;
    return false; // pas de supportsInterface : un jeton ERC-20
  }
  try { return iface.decodeFunctionResult('supportsInterface', reponse)[0] === true; } catch { return false; }
}

// Signe + diffuse la transaction de révocation, retourne le hash. Ne met
// PAS à jour le stockage local (appelant → markRevoked après confirmation).
// amount : montant enregistre (pour un ERC-721, c'est le numero du NFT).
async function revokeApproval({ privateKey, network, tokenAddress, spender, isNft, amount }) {
  const wallet = new ethers.Wallet(privateKey, getProvider(network));
  const iface = new ethers.utils.Interface([isNft ? REVOKE_ABI.setApprovalForAll : REVOKE_ABI.approve]);
  let data;
  if (isNft) {
    data = iface.encodeFunctionData('setApprovalForAll', [spender, false]);
  } else if (await estNftErc721(wallet.provider, tokenAddress)) {
    let numero;
    try { numero = ethers.BigNumber.from(amount); } catch { numero = null; }
    if (!numero) throw new Error('Numéro du NFT inconnu : révoque cette autorisation depuis le site de la collection.');
    data = iface.encodeFunctionData('approve', [ethers.constants.AddressZero, numero]);
  } else {
    data = iface.encodeFunctionData('approve', [spender, 0]);
  }
  const populated = await wallet.populateTransaction({ to: tokenAddress, data });
  const signed = await wallet.signTransaction(populated);
  const sent = await wallet.provider.sendTransaction(signed);
  return sent.hash;
}

module.exports = { getApprovals, recordApproval, markRevoked, removeApproval, revokeApproval };
