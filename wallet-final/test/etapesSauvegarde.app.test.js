'use strict';
// App.js : « Phrase notee » et « Sauvegarde exportee » ne sont plus des
// drapeaux communs a tout l'appareil (12/12/2026). Avant, le compte n°2
// (ou un nouveau wallet cree apres suppression de l'ancien) heritait du
// ✓ du compte n°1 sans que sa phrase ait ete verifiee. Lecture du source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');

test('le ✓ « Phrase notee » est calcule pour le compte affiche', () => {
  assert.doesNotMatch(src, /loadFlag\(SEED_BACKED_UP_KEY\)/, 'plus de drapeau commun lu pour tout l\'appareil');
  assert.match(src, /const seedBackedUp = faitPour\(etapesSauvegarde\[SEED_BACKED_UP_KEY\], walletSession\?\.address\);/);
  assert.match(src, /noterEtapeSauvegarde\(SEED_BACKED_UP_KEY, walletSession\?\.address\)/);
});

test('le ✓ « Sauvegarde exportee » est calcule pour le compte affiche', () => {
  assert.doesNotMatch(src, /loadFlag\(KEYSTORE_EXPORTED_KEY\)/);
  assert.match(src, /const keystoreExported = faitPour\(etapesSauvegarde\[KEYSTORE_EXPORTED_KEY\], walletSession\?\.address\);/);
  assert.match(src, /noterEtapeSauvegarde\(KEYSTORE_EXPORTED_KEY, walletSession\.address\)/);
});
