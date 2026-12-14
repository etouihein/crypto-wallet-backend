'use strict';
// wallet-final/test/attenteTransaction.statut.test.js
// ─────────────────────────────────────────────────────────────────
//  waitForTx (lib/wallet.js) : une transaction incluse dans un bloc mais
//  ÉCHOUÉE (reçu au statut 0) doit être une erreur.
//
//  Constat (audit zone 3, 10/12/2026) : ethers v5
//  provider.waitForTransaction rend le reçu SANS erreur quand la
//  transaction a échoué. Les deux appelants de l'app continuaient donc
//  comme si tout allait bien :
//   - swap 0x (App.js executeZeroXFromQuote) : approbation échouée ->
//     le swap était quand même signé et diffusé (il échoue à son tour,
//     frais de réseau perdus) et une fausse autorisation était enregistrée ;
//   - révocation (App.js handleRevokeApproval) : révocation échouée ->
//     « ✓ Autorisation révoquée » affiché alors que le site garde le droit
//     de dépenser les jetons.
//
//  Aucun réseau : le fournisseur JSON-RPC d'ethers est simulé.
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const { ethers } = require('ethers');

const localWallet = require('../lib/wallet');

const HASH = '0x' + 'ab'.repeat(32);

function simulerRecu(recu) {
  const original = ethers.providers.JsonRpcProvider.prototype.waitForTransaction;
  ethers.providers.JsonRpcProvider.prototype.waitForTransaction = async () => recu;
  return () => { ethers.providers.JsonRpcProvider.prototype.waitForTransaction = original; };
}

test('reçu au statut 0 (transaction échouée) : waitForTx lève une erreur claire', async () => {
  const retablir = simulerRecu({ status: 0, transactionHash: HASH, blockNumber: 1 });
  try {
    await assert.rejects(
      () => localWallet.waitForTx(HASH, 'ethereum'),
      (e) => e.code === 'TX_ECHOUEE' && /refusée par la blockchain/.test(e.message),
    );
  } finally { retablir(); }
});

test('reçu au statut 1 (réussie) : waitForTx rend le reçu', async () => {
  const recu = { status: 1, transactionHash: HASH, blockNumber: 1 };
  const retablir = simulerRecu(recu);
  try {
    assert.equal(await localWallet.waitForTx(HASH, 'bsc'), recu);
  } finally { retablir(); }
});

test('aucun reçu : waitForTx ne fait pas comme si la transaction était confirmée', async () => {
  const retablir = simulerRecu(null);
  try {
    await assert.rejects(() => localWallet.waitForTx(HASH, 'ethereum'));
  } finally { retablir(); }
});

test('message sans « réessaie » (les frais sont déjà payés)', () => {
  assert.ok(localWallet.MESSAGE_TX_ECHOUEE);
  assert.doesNotMatch(localWallet.MESSAGE_TX_ECHOUEE, /réessaie/i);
});
