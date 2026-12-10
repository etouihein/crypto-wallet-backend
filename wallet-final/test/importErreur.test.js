'use strict';
// wallet-final/test/importErreur.test.js
// Import d'un wallet (phrase ou cle privee) : une saisie invalide ne doit
// JAMAIS se retrouver dans la console (envoyee a Sentry avec la prochaine
// erreur) ni dans le message affiche. ethers v5 met la valeur saisie dans
// son message d'erreur : pour une cle privee a un caractere pres, c'est la
// cle elle-meme.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const localWallet = require('../lib/wallet');
const { messageErreurImport, MESSAGE_CLE_INVALIDE, MESSAGE_PHRASE_INVALIDE } = require('../lib/importErreur');

// Cle de test PUBLIQUE (documentation web3), jamais utilisee avec des fonds.
const CLE = '4c0883a69102937d6231471b5dbb6204fe512961708279f2e3e8a5d4b8e3b9a3';
const SAISIES_INVALIDES = [
  CLE.slice(0, 63), // un caractere oublie
  `0x${CLE.slice(0, 63)}`,
  `${CLE.slice(0, 63)}O`, // un « O » a la place d'un « 0 »
  `0x${CLE}0`, // un caractere en trop
];

test('constat : ethers met la cle saisie dans son message d erreur', () => {
  for (const saisie of SAISIES_INVALIDES) {
    let message = '';
    try { localWallet.importLocalWallet(saisie, 'privateKey'); } catch (e) { message = e.message; }
    assert.ok(message.includes(CLE.slice(0, 60)), `ethers ne contient plus la saisie : ${message}`);
  }
  assert.ok(ethers);
});

test('message affiche : fixe, ne reprend jamais la saisie', () => {
  assert.equal(messageErreurImport('privateKey'), MESSAGE_CLE_INVALIDE);
  assert.equal(messageErreurImport('mnemonic'), MESSAGE_PHRASE_INVALIDE);
  assert.equal(messageErreurImport(undefined), MESSAGE_PHRASE_INVALIDE);
  for (const m of [MESSAGE_CLE_INVALIDE, MESSAGE_PHRASE_INVALIDE]) assert.doesNotMatch(m, /[0-9a-f]{20}/i);
});

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const bloc = (debut, fin) => { const i = src.indexOf(debut); assert.ok(i >= 0, debut); return src.slice(i, src.indexOf(fin, i)); };
const catchDe = (code) => code.slice(code.lastIndexOf('} catch (err) {'));

for (const [nom, debut, fin] of [
  ['import au premier lancement', 'const importWallet = useCallback', '}, [importType, importValue'],
  ['ajout d un compte', 'const addAccountImport = useCallback', '}, [addAccountValue, addAccountType'],
]) {
  test(`${nom} : ni la console ni l ecran ne recoivent l erreur brute`, () => {
    const c = catchDe(bloc(debut, fin));
    assert.doesNotMatch(c, /err\.message|humanizeTxError\(err\)|console\.[a-z]+\([^)]*err/, c);
    assert.match(c, /messageErreurImport\(/);
  });
}
