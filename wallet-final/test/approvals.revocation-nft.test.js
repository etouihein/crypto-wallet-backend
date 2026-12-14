'use strict';
// wallet-final/test/approvals.revocation-nft.test.js
// ─────────────────────────────────────────────────────────────────
//  Revocation d'une autorisation (lib/approvals.js, revokeApproval) :
//  audit zone 6, 12/12/2026, PATCH-137.
//  Un NFT ERC-721 autorise un par un (approve(site, numero)) a le meme code
//  d'appel qu'un jeton : l'ancienne revocation envoyait approve(site, 0),
//  ce qui AUTORISE le site sur le NFT n°0 et laisse le NFT vise autorise.
//  Sans reseau : le noeud, la signature et l'envoi sont simules.
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');

const cheminStockage = require.resolve('@react-native-async-storage/async-storage');
require.cache[cheminStockage] = {
  id: cheminStockage, filename: cheminStockage, loaded: true,
  exports: { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
};

// Faux noeud : repond a supportsInterface selon le scenario du test.
let scenario = 'erc20';
let envoyees = [];
const fauxNoeud = {
  _isProvider: true,
  async call({ data }) {
    if (!data.toLowerCase().startsWith('0x01ffc9a7')) throw new Error('appel inattendu');
    if (scenario === 'reseau') { const e = new Error('could not detect network'); e.code = 'NETWORK_ERROR'; throw e; }
    if (scenario === 'erc20') { const e = new Error('execution reverted'); e.code = 'CALL_EXCEPTION'; throw e; }
    const oui = scenario === 'erc721' && data.toLowerCase().includes('80ac58cd');
    return '0x' + (oui ? '1' : '0').padStart(64, '0');
  },
  async sendTransaction(signee) { envoyees.push(signee); return { hash: '0x' + 'ab'.repeat(32) }; },
};
const cheminWallet = require.resolve('../lib/wallet');
require.cache[cheminWallet] = {
  id: cheminWallet, filename: cheminWallet, loaded: true,
  exports: { getProvider: () => fauxNoeud },
};

const { ethers } = require('ethers');
// Signature simulee : on garde la transaction preparee pour la verifier.
let preparees = [];
ethers.Wallet.prototype.populateTransaction = async function (tx) { preparees.push(tx); return tx; };
ethers.Wallet.prototype.signTransaction = async function () { return '0xsignee'; };

const { revokeApproval } = require('../lib/approvals');

const CLE = '0x' + '11'.repeat(32); // cle de test, sans fonds
const COLLECTION = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const SITE = '0x1E0049783F008A0085193E00003D00cd54003c71';
const iface = new ethers.utils.Interface(['function approve(address spender, uint256 amount)', 'function setApprovalForAll(address operator, bool approved)']);

test.beforeEach(() => { preparees = []; envoyees = []; });

test('NFT ERC-721 autorise un par un : revocation = approve(0x0, numero du NFT), jamais approve(site, 0)', async () => {
  scenario = 'erc721';
  await revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: COLLECTION, spender: SITE, isNft: false, amount: '1234' });
  assert.equal(preparees.length, 1);
  const appel = iface.parseTransaction({ data: preparees[0].data });
  assert.equal(appel.name, 'approve');
  assert.equal(appel.args[0], ethers.constants.AddressZero, 'le site ne doit recevoir aucune nouvelle autorisation');
  assert.equal(appel.args[1].toString(), '1234', 'c est le NFT n°1234 qui doit etre revoque, pas le n°0');
  assert.equal(preparees[0].to, COLLECTION);
});

test('NFT ERC-721 sans numero connu : refus, rien n est envoye', async () => {
  scenario = 'erc721';
  await assert.rejects(
    revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: COLLECTION, spender: SITE, isNft: false, amount: null }),
    /Numéro du NFT inconnu/,
  );
  assert.equal(envoyees.length, 0);
});

test('jeton ERC-20 (pas de supportsInterface) : revocation approve(site, 0), inchangee', async () => {
  scenario = 'erc20';
  await revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: USDC, spender: SITE, isNft: false, amount: '1000000' });
  const appel = iface.parseTransaction({ data: preparees[0].data });
  assert.equal(appel.name, 'approve');
  assert.equal(appel.args[0], SITE);
  assert.equal(appel.args[1].toString(), '0');
});

test('contrat qui repond « pas ERC-721 » : revocation ERC-20 normale', async () => {
  scenario = 'non';
  await revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: USDC, spender: SITE, isNft: false, amount: '5' });
  const appel = iface.parseTransaction({ data: preparees[0].data });
  assert.equal(appel.args[0], SITE);
  assert.equal(appel.args[1].toString(), '0');
});

test('reseau injoignable pendant la verification : erreur, aucune revocation au hasard', async () => {
  scenario = 'reseau';
  await assert.rejects(revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: COLLECTION, spender: SITE, isNft: false, amount: '1234' }));
  assert.equal(preparees.length, 0);
  assert.equal(envoyees.length, 0);
});

test('collection entiere (setApprovalForAll) : revocation setApprovalForAll(site, false), inchangee', async () => {
  scenario = 'erc721';
  await revokeApproval({ privateKey: CLE, network: 'ethereum', tokenAddress: COLLECTION, spender: SITE, isNft: true, amount: null });
  const appel = iface.parseTransaction({ data: preparees[0].data });
  assert.equal(appel.name, 'setApprovalForAll');
  assert.equal(appel.args[0], SITE);
  assert.equal(appel.args[1], false);
});

test('App.js transmet le montant enregistre (numero du NFT) a la revocation', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'App.js'), 'utf8');
  assert.match(src, /isNft: entry\.isNft, amount: entry\.amount,/);
});
