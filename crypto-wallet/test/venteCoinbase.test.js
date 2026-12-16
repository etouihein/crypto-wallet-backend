'use strict';

// src/venteCoinbase.js : reference de vente et lecture prudente de la
// reponse « Offramp Transaction Status » de Coinbase. Sans dependance.

const test = require('node:test');
const assert = require('node:assert/strict');
const { nouvelleReferenceVente, referenceVenteValide, venteDepuisReponse } = require('../src/venteCoinbase');

const EVM_DEPART = '0x7D09655eF4664ED4D449b0d27E15AdA1D2Ae3bE5';
const EVM_DEPOT = '0x0b59d1001629c86da136a0B480Db68EDBf70e222';
const SOL_DEPOT = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

test('reference : aleatoire, format fixe, verifiee', () => {
  const a = nouvelleReferenceVente();
  const b = nouvelleReferenceVente();
  assert.match(a, /^nx[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.equal(referenceVenteValide(a), true);
  for (const x of [undefined, null, 12, {}, 'nexiawallet-1', `${a}x`, a.toUpperCase(), '../token']) {
    assert.equal(referenceVenteValide(x), false, String(x));
  }
});

test('vente en cours (forme de l exemple Coinbase : camelCase, montant objet)', () => {
  const v = venteDepuisReponse({ transactions: [{
    status: 'TRANSACTION_STATUS_STARTED', asset: 'eth', network: 'Base',
    sell_amount: { value: '0.005', currency: 'ETH' }, fromAddress: EVM_DEPART, toAddress: EVM_DEPOT,
  }] });
  assert.deepEqual(v, { statut: 'a_envoyer', reseau: 'base', actif: 'ETH', montant: '0.005', adresseDepot: EVM_DEPOT, adresseDepart: EVM_DEPART, dejaEnvoyee: false });
});

test('vente en cours (forme du schema : snake_case, montant texte), Solana', () => {
  const v = venteDepuisReponse({ transactions: [{
    status: 'TRANSACTION_STATUS_STARTED', asset: 'SOL', network: 'solana', sell_amount: '1.25', to_address: SOL_DEPOT,
  }] });
  assert.equal(v.reseau, 'solana');
  assert.equal(v.montant, '1.25');
  assert.equal(v.adresseDepot, SOL_DEPOT);
  assert.equal(v.adresseDepart, null);
});

test('statut CREATED (vente creee, envoi attendu) : a envoyer, sauf si un envoi est deja connu', () => {
  const base = { status: 'TRANSACTION_STATUS_CREATED', asset: 'ETH', network: 'base', sell_amount: { value: '0.1', currency: 'ETH' }, to_address: EVM_DEPOT };
  const v = venteDepuisReponse({ transactions: [base] });
  assert.equal(v.statut, 'a_envoyer');
  assert.equal(v.dejaEnvoyee, false);
  assert.equal(v.adresseDepot, EVM_DEPOT);
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, tx_hash: '0xabc' }] }).dejaEnvoyee, true);
  // Sans adresse de depot lisible : rien n'est propose.
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, to_address: '' }] }), null);
});

test('statut EXPIRED ou UNSPECIFIED : jamais a envoyer', () => {
  const base = { asset: 'ETH', network: 'base', sell_amount: '0.1', to_address: EVM_DEPOT };
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: 'TRANSACTION_STATUS_EXPIRED' }] }).statut, 'expiree');
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: 'TRANSACTION_STATUS_UNSPECIFIED' }] }).statut, 'inconnu');
});

test('envoi deja fait (tx_hash) ou vente terminee/echouee : signale', () => {
  const base = { asset: 'ETH', network: 'base', sell_amount: '0.1', to_address: EVM_DEPOT };
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: 'TRANSACTION_STATUS_STARTED', tx_hash: '0xabc' }] }).dejaEnvoyee, true);
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: 'TRANSACTION_STATUS_SUCCESS' }] }).statut, 'terminee');
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: 'TRANSACTION_STATUS_FAILED' }] }).statut, 'echouee');
  assert.equal(venteDepuisReponse({ transactions: [{ ...base, status: { x: 1 } }] }).statut, 'inconnu');
});

test('reponse abimee ou inattendue : null (aucun envoi propose)', () => {
  const ok = { status: 'TRANSACTION_STATUS_STARTED', asset: 'ETH', network: 'base', sell_amount: '0.1', to_address: EVM_DEPOT };
  for (const r of [
    null, {}, { transactions: 'x' }, { transactions: [] }, { transactions: [null] },
    { transactions: [{ ...ok, network: 'bsc' }] },
    { transactions: [{ ...ok, network: 'constructor' }] },
    { transactions: [{ ...ok, asset: '<script>' }] },
    { transactions: [{ ...ok, sell_amount: '0' }] },
    { transactions: [{ ...ok, sell_amount: '-1' }] },
    { transactions: [{ ...ok, sell_amount: '1e3' }] },
    { transactions: [{ ...ok, sell_amount: { value: 12 } }] },
    { transactions: [{ ...ok, to_address: SOL_DEPOT }] },
    { transactions: [{ ...ok, network: 'solana', to_address: EVM_DEPOT }] },
    { transactions: [{ ...ok, to_address: `${EVM_DEPOT}00` }] },
  ]) {
    assert.equal(venteDepuisReponse(r), null, JSON.stringify(r));
  }
});
