'use strict';
// Envoyer : montant illisible ou avec trop de decimales refuse AVANT la
// confirmation, en francais (avant : erreur anglaise d'ethers a la signature).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { erreurMontantEnvoi } = require('../lib/montantEnvoi');

test('montants signables : aucun message', () => {
  for (const [m, s] of [['0.5', 'ETH'], ['.5', 'ETH'], ['12', 'USDC'], ['0.123456', 'USDT'], ['0.00000001', 'BTC'], ['1.000000001', 'SOL'], ['0.' + '1'.repeat(18), 'BNB']]) {
    assert.equal(erreurMontantEnvoi(m, s), null, `${m} ${s}`);
  }
});

test('trop de decimales pour le jeton : message clair', () => {
  assert.match(erreurMontantEnvoi('0.1234567', 'USDC'), /6 chiffres après la virgule au maximum pour USDC/);
  assert.match(erreurMontantEnvoi('0.000000001', 'BTC'), /8 chiffres/);
  assert.match(erreurMontantEnvoi('0.' + '1'.repeat(19), 'ETH'), /18 chiffres/);
});

test('montant illisible (deux virgules, lettres, signe) : message clair', () => {
  for (const m of ['1.2.3', '1e3', '-1', '0x10', '', '.', 'abc', '1..2']) {
    assert.match(erreurMontantEnvoi(m, 'ETH'), /Montant invalide/, m);
  }
});

test('App.js : prepareSend controle le montant avant toute confirmation (EVM, SOL, BTC)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  const prepare = app.slice(app.indexOf('const prepareSend = async'), app.indexOf('const alerteEnvoiIncertain'));
  const controle = prepare.indexOf('erreurMontantEnvoi(sendAmount, sendToken)');
  assert.ok(controle > 0, 'controle du montant absent de prepareSend');
  assert.ok(controle < prepare.indexOf("if (sendToken === 'SOL')"), 'doit preceder la branche Solana');
  assert.ok(controle < prepare.indexOf("setSendStep('confirm')"), 'doit preceder la confirmation');
  assert.match(prepare.slice(controle, controle + 200), /if \(erreurMontant\) \{ showAlert\('Montant invalide', erreurMontant\); return; \}/);
});
