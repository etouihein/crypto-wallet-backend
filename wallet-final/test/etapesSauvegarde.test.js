'use strict';
// « Phrase notee » / « Sauvegarde exportee » : retenues par compte, plus
// pour tout l'appareil (lib/etapesSauvegarde.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { faitPour, marquerFait, migrerAncienneValeur } = require('../lib/etapesSauvegarde');

const C1 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const C2 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

test('etape faite pour le compte n°1 seulement : le compte n°2 reste « a faire »', () => {
  const v = marquerFait(null, C1);
  assert.equal(faitPour(v, C1), true);
  assert.equal(faitPour(v, C1.toLowerCase()), true);
  assert.equal(faitPour(v, C2), false);
  const v2 = marquerFait(v, C2);
  assert.equal(faitPour(v2, C1), true);
  assert.equal(faitPour(v2, C2), true);
  assert.equal(marquerFait(v2, C2), v2, 'pas de doublon');
});

test('ancien drapeau commun « 1 » : garde les comptes presents, pas ceux ajoutes ensuite', () => {
  const v = migrerAncienneValeur('1', [C1]);
  assert.equal(faitPour(v, C1), true);
  assert.equal(faitPour(v, C2), false);
  assert.equal(migrerAncienneValeur('1', []), null, 'plus aucun compte : le drapeau disparait');
  assert.equal(migrerAncienneValeur(v, [C1, C2]), v, 'valeur deja convertie : inchangee');
  assert.equal(migrerAncienneValeur(null, [C1]), null);
});

test('valeur abimee ou absente : rien n\'est considere comme fait, rien ne plante', () => {
  for (const v of [null, undefined, '', '1', 'pas du json', '{"v":2,"adresses":"x"}', '{"v":1,"adresses":["0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"]}', 42]) {
    assert.equal(faitPour(v, C1), false, String(v));
  }
  assert.equal(faitPour(marquerFait(null, C1), ''), false);
  assert.equal(faitPour(marquerFait('{"v":2,"adresses":[1,null,"",""]}', C1), C1), true);
});
