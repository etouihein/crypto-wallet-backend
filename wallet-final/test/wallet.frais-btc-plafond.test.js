'use strict';
// wallet-final/test/wallet.frais-btc-plafond.test.js
// ─────────────────────────────────────────────────────────────────
//  Envoi BTC (PATCH-128) : les frais montres dans l'ecran de confirmation
//  sont un PLAFOND. Le taux du reseau est redemande au moment de signer ;
//  s'il a monte entre-temps (ou si l'API avait echoue a l'affichage), la
//  transaction ne doit PAS payer plus que les frais montres : rien n'est
//  signe et l'app affiche les nouveaux frais.
//  Reseau simule, phrase de test publique.  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const bitcoin = require('bitcoinjs-lib');
const localWallet = require('../lib/wallet');

const MNEMONIC = 'test test test test test test test test test test test junk';
const DEST = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const UTXOS = [{ txid: 'ab'.repeat(32), vout: 0, value: 500000 }];

// Taux successifs renvoyes par /fee-estimates (un par appel).
async function avecTaux(taux, fn) {
  const vrai = global.fetch;
  let i = 0;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/utxo')) return new Response(JSON.stringify(UTXOS));
    if (u.endsWith('/fee-estimates')) {
      const t = taux[Math.min(i, taux.length - 1)]; i += 1;
      return new Response(JSON.stringify({ 6: t }));
    }
    throw new Error(`appel inattendu ${u}`);
  };
  try { return await fn(); } finally { global.fetch = vrai; }
}

function fraisPayes(rawTx) {
  const tx = bitcoin.Transaction.fromHex(rawTx);
  return UTXOS[0].value - tx.outs.reduce((s, o) => s + Number(o.value), 0);
}

test('taux monte entre l\'affichage et la signature : rien n\'est signe au-dela des frais montres', async () => {
  await avecTaux([10, 40], async () => {
    const est = await localWallet.estimateBitcoinTransferFee({ fromAddress: 'bc1qtest', to: DEST, amountBtc: '0.001' });
    assert.equal(est.ok, true);
    let rawTx = null;
    let erreur = null;
    try {
      ({ rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: DEST, amountBtc: '0.001', fraisMaxSats: est.feeSats }));
    } catch (e) { erreur = e; }
    if (rawTx) {
      assert.fail(`transaction signee avec ${fraisPayes(rawTx)} sats de frais pour ${est.feeSats} sats affiches`);
    }
    assert.equal(erreur.code, 'FRAIS_BTC_AUGMENTES');
    assert.equal(erreur.fraisSats, Math.ceil((11 + 68 + 62) * 40));
    assert.match(erreur.message, /Rien n'a été envoyé/);
  });
});

test('taux inchange : les frais payes sont exactement ceux affiches', async () => {
  await avecTaux([12, 12], async () => {
    const est = await localWallet.estimateBitcoinTransferFee({ fromAddress: 'bc1qtest', to: DEST, amountBtc: '0.001' });
    const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: DEST, amountBtc: '0.001', fraisMaxSats: est.feeSats });
    assert.equal(fraisPayes(rawTx), est.feeSats);
  });
});

test('taux en baisse : signature acceptee, frais payes inferieurs aux frais affiches', async () => {
  await avecTaux([20, 8], async () => {
    const est = await localWallet.estimateBitcoinTransferFee({ fromAddress: 'bc1qtest', to: DEST, amountBtc: '0.001' });
    const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: DEST, amountBtc: '0.001', fraisMaxSats: est.feeSats });
    assert.ok(fraisPayes(rawTx) < est.feeSats);
  });
});

test('les nouveaux frais renvoyes permettent de reconfirmer et d\'envoyer', async () => {
  await avecTaux([10, 40, 40], async () => {
    const est = await localWallet.estimateBitcoinTransferFee({ fromAddress: 'bc1qtest', to: DEST, amountBtc: '0.001' });
    const e = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: DEST, amountBtc: '0.001', fraisMaxSats: est.feeSats }).catch(x => x);
    const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to: DEST, amountBtc: '0.001', fraisMaxSats: e.fraisSats });
    assert.equal(fraisPayes(rawTx), e.fraisSats);
  });
});

test('App.js passe les frais affiches a la signature BTC', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'App.js'), 'utf8');
  assert.match(src, /signBitcoinTransferTx\(\{[^}]*fraisMaxSats: sendFeeEstimate\?\.feeSats/);
  assert.match(src, /FRAIS_BTC_AUGMENTES/);
});
