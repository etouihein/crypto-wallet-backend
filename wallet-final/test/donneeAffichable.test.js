'use strict';
// Fenetre de signature : une donnee de site qui n'est pas du texte ne fait
// plus planter l'ecran (avant le 10/12/2026, un objet dans personal_sign,
// « Vers » ou « Donnees » etait affiche brut : React plante, l'app se ferme).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DONNEE_ILLISIBLE, texteAffichable, messageASignerLisible } = require('../lib/donneeAffichable');

test('message a signer : UTF-8 lisible, texte brut garde, objet remplace par un avertissement', () => {
  assert.equal(messageASignerLisible('0x48656c6c6f'), 'Hello');
  assert.equal(messageASignerLisible('Connexion a NexiaWallet'), 'Connexion a NexiaWallet');
  const hash = '0x' + 'ff'.repeat(32); // pas de l'UTF-8 : reste en hexadecimal
  assert.equal(messageASignerLisible(hash), hash);
  for (const piege of [{ a: 1 }, ['0x41'], 5, null, undefined, true]) {
    assert.equal(messageASignerLisible(piege), DONNEE_ILLISIBLE, JSON.stringify(piege));
  }
});

test('valeurs simples : texte et nombre gardes, objet signale, vide pour absent', () => {
  assert.equal(texteAffichable('0xabc'), '0xabc');
  assert.equal(texteAffichable(42), '42');
  assert.equal(texteAffichable(undefined), '');
  assert.equal(texteAffichable(null), '');
  assert.equal(texteAffichable({ to: '0x1' }), DONNEE_ILLISIBLE);
  assert.equal(texteAffichable([1, 2]), DONNEE_ILLISIBLE);
  assert.equal(texteAffichable(NaN), DONNEE_ILLISIBLE);
});

test("App.js : aucune donnee de site affichee brute dans les fenetres de signature", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  const blocs = [
    src.slice(src.indexOf('const renderWcRequest'), src.indexOf('const DAPP_SHORTCUTS')),
    src.slice(src.indexOf('const renderDappBridgeRequest'), src.indexOf('const renderDefiPositions')),
  ];
  for (const bloc of blocs) {
    assert.ok(bloc.length > 1000);
    assert.doesNotMatch(bloc, /\{tx\.to\}/);
    assert.doesNotMatch(bloc, /\{tx\.data\}/);
    assert.doesNotMatch(bloc, /let text = hex;/);
    assert.match(bloc, /messageASignerLisible\(hex\)/);
  }
  assert.doesNotMatch(blocs[1], /\{targetNetwork \|\| requestedHex\}/);
});
