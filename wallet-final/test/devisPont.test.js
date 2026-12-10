'use strict';
// wallet-final/test/devisPont.test.js
// ─────────────────────────────────────────────────────────────────
//  Pont cross-chain : le devis LI.FI est compare a la demande affichee
//  AVANT la signature (reseaux, montant, valeur envoyee, adresse).
//  Avant le 10/12/2026, un devis arrive en retard (reseau ou montant
//  change pendant le chargement) etait signe tel quel.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verifierDevisPont } = require('../lib/devisPont');

const MOI = '0xAbCdEf0000000000000000000000000000000001';
const UN_ETH = '1000000000000000000';
const DIXIEME = '100000000000000000';

const devis = (modif = {}) => ({
  action: { fromChainId: 1, toChainId: 42161, fromAmount: UN_ETH, fromAddress: MOI.toLowerCase(), toAddress: MOI, ...(modif.action || {}) },
  transactionRequest: { to: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE', chainId: 1, value: '0xde0b6b3a7640000', data: '0x', ...(modif.tx || {}) },
});
const demande = (modif = {}) => ({ fromChainId: 1, toChainId: 42161, amountWei: UN_ETH, walletAddr: MOI, ...modif });

test('devis conforme : aucune erreur (casse des adresses ignoree)', () => {
  assert.deepEqual(verifierDevisPont({ quote: devis(), ...demande() }), []);
});

test('montant change pendant le chargement : devis de 1 ETH alors que 0,1 est affiche -> refuse', () => {
  const e = verifierDevisPont({ quote: devis(), ...demande({ amountWei: DIXIEME }) });
  assert.ok(e.some((m) => /autre montant/.test(m)));
  assert.ok(e.some((m) => /plus que le montant/.test(m)));
});

test('reseau de depart change pendant le chargement : devis Ethereum signe sur Base -> refuse', () => {
  const e = verifierDevisPont({ quote: devis(), ...demande({ fromChainId: 8453 }) });
  assert.ok(e.some((m) => /autre réseau que celui choisi/.test(m)));
  assert.ok(e.some((m) => /préparée pour un autre réseau/.test(m)));
});

test('reseau d\'arrivee different -> refuse', () => {
  const e = verifierDevisPont({ quote: devis(), ...demande({ toChainId: 10 }) });
  assert.ok(e.some((m) => /arrive sur un autre réseau/.test(m)));
});

test('valeur envoyee superieure au montant saisi -> refuse', () => {
  const e = verifierDevisPont({ quote: devis({ tx: { value: '2000000000000000000' } }), ...demande() });
  assert.ok(e.some((m) => /plus que le montant/.test(m)));
});

test('destinataire ou expediteur different du wallet -> refuse', () => {
  const autre = '0x2222222222222222222222222222222222222222';
  assert.ok(verifierDevisPont({ quote: devis({ action: { toAddress: autre } }), ...demande() }).some((m) => /autre adresse que ton wallet/.test(m)));
  assert.ok(verifierDevisPont({ quote: devis({ action: { fromAddress: autre } }), ...demande() }).some((m) => /préparé pour une autre adresse/.test(m)));
});

test('devis abime (sans action, valeur illisible, montant absent) -> refuse sans planter', () => {
  assert.ok(verifierDevisPont({ quote: null, ...demande() }).length > 0);
  assert.ok(verifierDevisPont({ quote: { transactionRequest: { value: 'abc' } }, ...demande() }).length > 0);
  assert.ok(verifierDevisPont({ quote: devis({ action: { fromAmount: undefined } }), ...demande() }).length > 0);
});

// Lecture du code de l'app : la verification est faite dans
// handleExecuteBridge, contre l'etat AFFICHE, AVANT la signature.
const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = src.indexOf('const handleExecuteBridge = async');
const corps = debut < 0 ? '' : src.slice(debut, src.indexOf('// Résolution ENS', debut));

test('app : handleExecuteBridge compare le devis a la demande affichee avant de signer', () => {
  assert.ok(corps.length > 100, 'handleExecuteBridge introuvable');
  const verif = corps.indexOf('verifierDevisPont(');
  const signature = corps.indexOf('localWallet.signRawTx(');
  assert.ok(verif > 0, 'verifierDevisPont absent de handleExecuteBridge');
  assert.ok(signature > verif, 'la verification doit preceder la signature');
  assert.match(corps.slice(verif, signature), /bridgeFromNetwork/);
  assert.match(corps.slice(verif, signature), /bridgeToNetwork/);
  assert.match(corps.slice(0, signature), /parseEther\(bridgeAmount\)/);
});
