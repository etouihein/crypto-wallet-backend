'use strict';
// wallet-final/test/wallet.taille-btc.test.js
// ─────────────────────────────────────────────────────────────────
//  Envoi BTC : la transaction signee paie AU MOINS le taux demande, quel
//  que soit le type d'adresse du destinataire. Avant le 16/12/2026, la
//  taille etait sous-estimee : a 1 sat/vB, 140 sats pour 141 a 153 vB, donc
//  sous le minimum de 1 sat/vB exige par beaucoup de noeuds (envoi refuse).
//  Reseau simule, phrase de test publique.  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bitcoin = require('bitcoinjs-lib');
const localWallet = require('../lib/wallet');
const { montantVersTexte } = require('../lib/saisie');

const MNEMONIC = 'test test test test test test test test test test test junk';
// Adresses construites depuis leur script (aucune n'appartient a quelqu'un).
const adresse = (hex) => bitcoin.address.fromOutputScript(Buffer.from(hex, 'hex'), bitcoin.networks.bitcoin);
const DESTS = {
  'bc1q (portefeuille)': 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  'bc1q long (multisig)': adresse(`0020${'11'.repeat(32)}`),
  '1... (ancien format)': adresse(`76a914${'22'.repeat(20)}88ac`),
  '3... (script)': adresse(`a914${'33'.repeat(20)}87`),
};

const pieces = (n, valeur) => Array.from({ length: n }, (_, i) => ({ txid: String(i + 1).padStart(2, '0').repeat(32), vout: 0, value: valeur }));

async function avecReseau(utxos, taux, fn) {
  const vrai = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/utxo')) return new Response(JSON.stringify(utxos));
    if (u.endsWith('/fee-estimates')) return new Response(JSON.stringify({ 6: taux }));
    throw new Error(`appel inattendu ${u}`);
  };
  try { return await fn(); } finally { global.fetch = vrai; }
}

function lire(rawTx, utxos) {
  const tx = bitcoin.Transaction.fromHex(rawTx);
  const entrees = tx.ins.length * utxos[0].value;
  return { tx, frais: entrees - tx.outs.reduce((s, o) => s + Number(o.value), 0), vB: tx.virtualSize() };
}

for (const [type, to] of Object.entries(DESTS)) {
  test(`vers ${type} : frais >= taux demande, affiches = payes, sans exces`, async () => {
    assert.ok(localWallet.isValidBitcoinAddress(to));
    for (const n of [1, 2, 6]) {
      for (const taux of [1, 25]) {
        const utxos = pieces(n, 100000);
        await avecReseau(utxos, taux, async () => {
          const amountBtc = ((n * 100000 - 30000) / 1e8).toFixed(8);
          const est = await localWallet.estimateBitcoinTransferFee({ fromAddress: 'bc1qtest', to, amountBtc });
          const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to, amountBtc, fraisMaxSats: est.feeSats });
          const { tx, frais, vB } = lire(rawTx, utxos);
          assert.equal(tx.outs.length, 2);
          assert.ok(frais >= vB * taux, `${n} piece(s) a ${taux} sat/vB : ${frais} sats pour ${vB} vB`);
          assert.ok(frais <= (vB + 1 + n) * taux, `trop paye : ${frais} sats pour ${vB} vB`);
          assert.equal(est.feeSats, frais);
        });
      }
    }
  });

  test(`MAX vers ${type} : envoyable tel quel, meme si l'adresse est saisie apres`, async () => {
    const utxos = pieces(1, 300000);
    await avecReseau(utxos, 60, async () => {
      for (const connue of [to, '', undefined]) {
        const max = await localWallet.getBitcoinMaxSendable(MNEMONIC, connue);
        const { rawTx } = await localWallet.signBitcoinTransferTx({ mnemonic: MNEMONIC, to, amountBtc: montantVersTexte(max, 8) });
        const { tx, frais, vB } = lire(rawTx, utxos);
        if (connue) assert.equal(tx.outs.length, 1, 'adresse connue : tout part, pas de monnaie');
        assert.ok(frais >= vB * 60);
      }
    });
  });
}

test('App.js : adresse du destinataire transmise au calcul des frais et au MAX', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  assert.match(src, /estimateBitcoinTransferFee\(\{ fromAddress: bitcoinAddr, to: sendAddress, amountBtc: sendAmount \}\)/);
  assert.match(src, /getBitcoinMaxSendable\(unlockedMnemonic, sendAddress\)/);
});
