'use strict';

// Classement des erreurs de diffusion : incertaine (504) ou refus certain (400).
const test = require('node:test');
const assert = require('node:assert/strict');
const { erreurIncertaine, reponseIncertaine } = require('../src/diffusionIncertaine');

test('incertaines : deja recue, delai depasse, connexion perdue, panne 5xx', () => {
  assert.equal(erreurIncertaine({ code: 'SERVER_ERROR', reason: 'processing response error', error: { message: 'already known' } }), true);
  assert.equal(erreurIncertaine(new Error('This transaction has already been processed')), true, 'Solana');
  assert.equal(erreurIncertaine({ code: 'TIMEOUT' }), true);
  assert.equal(erreurIncertaine(Object.assign(new Error('t'), { name: 'TimeoutError' })), true);
  assert.equal(erreurIncertaine({ code: 'SERVER_ERROR', reason: 'missing response' }), true);
  assert.equal(erreurIncertaine({ code: 'SERVER_ERROR', reason: 'bad response', status: 502 }), true);
  assert.equal(erreurIncertaine(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })), true);
});

test('refus certains : solde, 429, noeud injoignable avant envoi, erreur inconnue', () => {
  assert.equal(erreurIncertaine({ code: 'INSUFFICIENT_FUNDS', reason: 'insufficient funds' }), false);
  assert.equal(erreurIncertaine({ code: 'NONCE_EXPIRED', reason: 'nonce has already been used' }), false);
  assert.equal(erreurIncertaine({ code: 'SERVER_ERROR', reason: 'bad response', status: 429 }), false);
  assert.equal(erreurIncertaine({ code: 'SERVER_ERROR', reason: 'missing response', serverError: { code: 'ECONNREFUSED' } }), false);
  assert.equal(erreurIncertaine(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })), false);
  assert.equal(erreurIncertaine(new Error('Transaction simulation failed: Blockhash not found')), false);
  assert.equal(erreurIncertaine(null), false);
});

test('reponse Blockstream : 5xx ou deja connue = incertaine, 400 classique = refus', () => {
  assert.equal(reponseIncertaine(503, ''), true);
  assert.equal(reponseIncertaine(400, 'sendrawtransaction RPC error: {"code":-27,"message":"Transaction already in block chain"}'), true);
  assert.equal(reponseIncertaine(400, '{"code":-26,"message":"txn-mempool-conflict"}'), false);
  assert.equal(reponseIncertaine(400, 'bad-txns-inputs-missingorspent'), false);
});
