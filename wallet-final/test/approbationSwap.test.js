'use strict';
// wallet-final/test/approbationSwap.test.js
// ─────────────────────────────────────────────────────────────────
//  Autorisations signees avant un swap 0x : combien, dans quel ordre, et
//  jamais avant la derniere verification du devis. Sans reseau.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { montantsAAutoriser } = require('../lib/approbationSwap');

const AH = '0x0000000000001fF3684f28c67538d4D072C22734';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const USDT_BSC = '0x55d398326f99059fF775485246999027B3197955';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const NATIF = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const demande = (o) => montantsAAutoriser({ spender: AH, sellAddress: USDT, montant: '100', dejaAutorise: '0', chainId: 1, ...o });

test('USDT Ethereum, ancienne autorisation restante -> remise a zero d abord', () => {
  assert.deepEqual(demande({ dejaAutorise: '50' }), ['0', '100']);
});

test('cas courants -> une seule autorisation, du montant du swap', () => {
  assert.deepEqual(demande({}), ['100']);
  assert.deepEqual(demande({ sellAddress: USDC, dejaAutorise: '50' }), ['100']);
  assert.deepEqual(demande({ sellAddress: USDT_BSC, chainId: 56, dejaAutorise: '50' }), ['100']);
  for (const dejaAutorise of [undefined, null, 'abc', {}]) assert.deepEqual(demande({ dejaAutorise }), ['100']);
});

test('vente d ETH/BNB ou aucun contrat a autoriser -> rien a signer', () => {
  assert.deepEqual(demande({ sellAddress: NATIF }), []);
  assert.deepEqual(demande({ spender: null }), []);
});

test('App.js : le devis est reverifie AVANT de signer l autorisation', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  const debut = src.indexOf('const executeZeroXFromQuote');
  const bloc = src.slice(debut, src.indexOf('const handleSwapConfirm', debut));
  const verif = bloc.indexOf('validateZeroXQuote(');
  const autorisation = bloc.indexOf('signApproveTx(');
  assert.ok(verif > 0 && autorisation > 0);
  assert.ok(verif < autorisation, 'la verification doit preceder l autorisation');
  assert.match(bloc, /for \(const amount of autorisations\)/);
});
