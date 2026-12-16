'use strict';
// Envoyer en mode euros : changer de jeton recalcule la quantite de crypto.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { montantCryptoDepuisDevise } = require('../lib/montantDevise');

test('100 EUR -> quantite du jeton choisi, arrondie vers le bas', () => {
  // taux EUR = 0.92 par USD
  assert.equal(montantCryptoDepuisDevise('100', 1, 0.92, 'USDC'), '108.695652');
  assert.equal(montantCryptoDepuisDevise('100', 3000, 0.92, 'ETH'), '0.036231884057971');
  assert.equal(montantCryptoDepuisDevise('1 000,50', 1, 1, 'USDT'), '1000.5');
});

test('prix, taux ou montant inconnu : pas de montant invente', () => {
  assert.equal(montantCryptoDepuisDevise('100', 0, 0.92, 'ETH'), '');
  assert.equal(montantCryptoDepuisDevise('100', undefined, 0.92, 'ETH'), '');
  assert.equal(montantCryptoDepuisDevise('100', 3000, 0, 'ETH'), '');
  assert.equal(montantCryptoDepuisDevise('', 3000, 1, 'ETH'), '');
  assert.equal(montantCryptoDepuisDevise('abc', 3000, 1, 'ETH'), '');
});

test('App.js : toucher un jeton dans Envoyer recalcule le montant en mode devise', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  // les puces de jeton passent par choisirJetonEnvoi (plus de setSendToken seul)
  assert.match(app, /st\.tok_chip, sendToken === sym && st\.tok_chip_on\]\} onPress=\{\(\) => choisirJetonEnvoi\(sym\)\}/);
  const bloc = app.slice(app.indexOf('const choisirJetonEnvoi'), app.indexOf('const choisirJetonEnvoi') + 400);
  assert.match(bloc, /sendAmountMode === 'fiat'/);
  assert.match(bloc, /montantCryptoDepuisDevise\(sendAmountFiatInput, tokens\[sym\]\?\.price, fxRate, sym\)/);
  // "Refaire le dernier envoi" repart en saisie crypto (pas de champ euros perime)
  const repeat = app.slice(app.indexOf('const repeatLastSend'), app.indexOf('const repeatLastSend') + 300);
  assert.match(repeat, /setSendAmountMode\('crypto'\)/);
});
