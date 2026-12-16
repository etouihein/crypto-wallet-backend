'use strict';
// wallet-final/test/swap.minimum-inter-reseaux.test.js
// ─────────────────────────────────────────────────────────────────
//  Echange vers/depuis SOL ou BTC : l'ecran promet que la tolerance choisie
//  est respectee et que le minimum recu s'affiche a la confirmation. La
//  tolerance n'etait pas transmise et le minimum n'etait pas affiche.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const i = src.indexOf('const fetchCrossQuoteForConfirm = async');
const devis = src.slice(i, src.indexOf('const alerteEchangeIncertain', i));

test('la tolerance choisie est envoyee avec la demande de devis', () => {
  assert.ok(i > 0 && devis.length > 100, 'fetchCrossQuoteForConfirm introuvable');
  assert.match(devis.slice(0, devis.indexOf('timeout:')), /slippageBps: String\(swapSlippageBps\)/);
});

test('la confirmation recoit le minimum du devis (toAmountMin) et la tolerance', () => {
  const confirmation = devis.slice(devis.indexOf('setSwapQuoteConfirm('));
  assert.match(confirmation, /minBuyAmount: [^\n]*estimate\.toAmountMin, decimalesDuJeton\(swapTo\)/);
  assert.match(confirmation, /slippageBps: swapSlippageBps/);
});
