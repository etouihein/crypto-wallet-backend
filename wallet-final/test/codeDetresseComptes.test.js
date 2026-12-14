'use strict';
// Code de detresse (un seul pour l'appareil) et comptes multiples (chacun
// son PIN) : un code de detresse egal au PIN d'un compte bloquait ce compte,
// et l'app entiere avec (voir lib/codeDetresseComptes.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeOuvreUnCompte, estLeCodeDeDetresse } = require('../lib/codeDetresseComptes');

// Dechiffrement simule : chaque "keystore" ne s'ouvre qu'avec son PIN.
const ks = (pin) => JSON.stringify({ pin });
const dechiffrer = async (json, code) => {
  if (JSON.parse(json).pin !== code) throw new Error('invalid password');
  return { address: '0x1' };
};

test('code de detresse : refuse s\'il est le PIN de N\'IMPORTE QUEL compte, pas seulement celui affiche', async () => {
  const affiche = { encryptedKeystore: ks('482917') };
  const comptes = [affiche, { encryptedKeystore: ks('736251') }];
  assert.equal(await codeOuvreUnCompte('736251', [affiche, ...comptes], dechiffrer), true);
  assert.equal(await codeOuvreUnCompte('482917', [affiche, ...comptes], dechiffrer), true);
  assert.equal(await codeOuvreUnCompte('905318', [affiche, ...comptes], dechiffrer), false);
});

test('code de detresse : comptes abimes ou absents ignores, chaque keystore essaye une seule fois', async () => {
  let essais = 0;
  const compter = async (json, code) => { essais += 1; return dechiffrer(json, code); };
  const k = ks('482917');
  assert.equal(await codeOuvreUnCompte('905318', [null, {}, { encryptedKeystore: 42 }, { encryptedKeystore: k }, { encryptedKeystore: k }], compter), false);
  assert.equal(essais, 1);
  assert.equal(await codeOuvreUnCompte('905318', undefined, dechiffrer), false);
});

test('PIN d\'un nouveau compte : reconnu quand il est egal au code de detresse enregistre', () => {
  const hacher = (pin, sel) => `${sel}:${pin}`;
  const enregistrement = { salt: 'ab', hash: 'ab:736251' };
  assert.equal(estLeCodeDeDetresse('736251', enregistrement, hacher), true);
  assert.equal(estLeCodeDeDetresse('482917', enregistrement, hacher), false);
  assert.equal(estLeCodeDeDetresse('736251', null, hacher), false);
  assert.equal(estLeCodeDeDetresse('736251', { salt: 'ab' }, hacher), false);
  assert.equal(estLeCodeDeDetresse('736251', enregistrement, () => { throw new Error('x'); }), false);
});
