'use strict';
// wallet-final/test/wallet.adresse-taproot.test.js
// ─────────────────────────────────────────────────────────────────
//  Envoi BTC vers une adresse taproot (bc1p...). Avant le 16/12/2026, l'app
//  les refusait toutes (« Ce n'est pas une adresse Bitcoin valide »), dans
//  Envoyer, Coller et le carnet : bitcoinjs-lib n'etait pas initialisee.
//  Reseau simule, phrase de test publique.  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const bitcoin = require('bitcoinjs-lib');
const localWallet = require('../lib/wallet');

const MNEMONIC = 'test test test test test test test test test test test junk';
// Exemple officiel du standard BIP-350.
const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0';

test('une adresse taproot correcte est acceptee', () => {
  assert.equal(localWallet.isValidBitcoinAddress(TAPROOT), true);
});

test('une adresse taproot abimee reste refusee', () => {
  for (const mauvaise of [
    TAPROOT.slice(0, -1),
    TAPROOT.replace('0xlx', '0xlq'),
    `${TAPROOT.slice(0, -1)}q`,
    TAPROOT.replace(/^bc1p/, 'tb1p'),
    // Somme de controle correcte mais cle impossible (aucun proprietaire).
    bitcoin.address.toBech32(Buffer.alloc(32, 0xff), 1, 'bc'),
  ]) assert.equal(localWallet.isValidBitcoinAddress(mauvaise), false, mauvaise);
});

test('les autres adresses : inchange', () => {
  assert.equal(localWallet.isValidBitcoinAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), true);
  assert.equal(localWallet.isValidBitcoinAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), false);
  assert.equal(localWallet.isValidBitcoinAddress(''), false);
});

test('l\'envoi signe paie bien l\'adresse taproot demandee', async () => {
  const vrai = global.fetch;
  global.fetch = async (url) => new Response(JSON.stringify(
    String(url).endsWith('/utxo') ? [{ txid: 'ab'.repeat(32), vout: 0, value: 500000 }] : { 6: 10 },
  ));
  try {
    const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: TAPROOT, amountBtc: '0.001' });
    const tx = bitcoin.Transaction.fromHex(rawTx);
    assert.equal(bitcoin.address.fromOutputScript(tx.outs[0].script, bitcoin.networks.bitcoin), TAPROOT);
    assert.equal(tx.outs[0].value, 100000n);
    assert.equal(bitcoin.address.fromOutputScript(tx.outs[1].script, bitcoin.networks.bitcoin), localWallet.getBitcoinAddress(MNEMONIC), 'la monnaie revient au wallet');
  } finally { global.fetch = vrai; }
});
