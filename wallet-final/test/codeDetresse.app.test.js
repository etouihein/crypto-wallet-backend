'use strict';
// App.js : le code de detresse et les PIN des comptes ne peuvent plus se
// confondre (12/12/2026). Avant : choisir comme code de detresse le PIN d'un
// AUTRE compte, ou donner a un nouveau compte le code de detresse comme PIN,
// bloquait ce compte (et l'app, l'ecran PIN ne permettant pas de changer de
// compte). Lecture du code source, sans dependance.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const bloc = (debut, fin) => {
  const i = src.indexOf(debut);
  assert.ok(i >= 0, debut);
  const j = src.indexOf(fin, i);
  assert.ok(j > i, fin);
  return src.slice(i, j);
};

test('reglage du code de detresse : teste contre TOUS les comptes de l\'appareil', () => {
  const b = bloc('const handleSaveDuressPin = async', 'const handleRemoveDuressPin');
  assert.match(b, /codeOuvreUnCompte\(duressSetupInput, \[walletSession, \.\.\.accounts\]/,
    'le code de detresse doit etre compare au PIN de chaque compte, pas seulement du compte affiche');
  assert.ok(b.indexOf('codeOuvreUnCompte(') < b.indexOf('saveDuressPin('), 'verification avant enregistrement');
});

test('choix du PIN d\'un compte : refuse s\'il est le code de detresse, avant tout chiffrement', () => {
  const b = bloc('const finalizePinSetup = useCallback', 'const attemptUnlock = useCallback');
  const controle = b.indexOf('estLeCodeDeDetresse(pin, await loadDuressPinRecord(), hashDuressPin)');
  assert.ok(controle >= 0, 'le PIN choisi doit etre compare au code de detresse enregistre');
  assert.ok(controle < b.indexOf('encryptWalletKeystore('), 'avant le chiffrement et l\'enregistrement du compte');
});
