'use strict';
// Les parcours e2e creent un wallet avec un PIN de test : si l'app le refuse
// (regle isWeakPin d'App.js), ils restent tous bloques sur l'ecran du PIN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = app.indexOf('const WEAK_PINS = new Set(');
const source = app.slice(debut, app.indexOf('\n};', app.indexOf('const isWeakPin = ', debut)) + 3);
const isWeakPin = new Function(`${source}\nreturn isWeakPin;`)();
const dossier = path.join(__dirname, '..', 'e2e');

test('le PIN des parcours e2e est accepte par la vraie regle de l app', () => {
  assert.equal(isWeakPin('123456'), true, 'la regle lue dans App.js est bien la vraie');
  assert.equal(isWeakPin(require('../e2e/pinDeTest').TEST_PIN), false);
});

test('aucun parcours e2e ne definit son propre PIN', () => {
  for (const f of fs.readdirSync(dossier).filter((n) => n !== 'pinDeTest.js')) {
    assert.doesNotMatch(fs.readFileSync(path.join(dossier, f), 'utf8'), /TEST_PIN\s*=\s*['"]/, f);
  }
});
