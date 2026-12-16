'use strict';
// wallet-final/test/swap.bouton-tout.test.js
// Echanger, boutons 25 % a « Tout » : le montant rempli ne doit jamais
// depasser le solde. toFixed(8) arrondissait au plus proche : avec un solde de
// 0.123456789 USDT (18 decimales sur BNB Chain), « Tout » mettait 0.12345679,
// refuse ensuite par « Solde insuffisant ».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { montantVersTexte } = require('../lib/saisie');

// Vraie expression d'App.js, evaluee avec le solde donne.
const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const bloc = src.slice(src.indexOf('const raw = pct === 1 && swapFrom === nativeSymbol'));
const expression = /setSwapAmt\((.+)\);/.exec(bloc)[1];
const remplir = new Function('raw', 'montantVersTexte', `return ${expression};`);

test('« Tout » ne depasse jamais le solde', () => {
  for (const solde of [0.123456789, 1.234567895, 25.999999999, 100, 12.5, 0.00000001]) {
    const texte = remplir(solde, montantVersTexte);
    assert.ok(parseFloat(texte) <= solde, `${texte} > ${solde}`);
  }
});

test('montants courants inchanges, solde vide -> 0', () => {
  assert.equal(remplir(100, montantVersTexte), '100');
  assert.equal(remplir(12.5, montantVersTexte), '12.5');
  assert.equal(remplir(0, montantVersTexte), '0');
});
