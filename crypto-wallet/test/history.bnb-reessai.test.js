'use strict';

// Activite sur BNB Chain : NodeReal est la seule source de ce reseau, il n'y a
// aucun secours derriere. Un refus passager (429, 5xx) doit donc etre reessaye,
// comme pour les autres explorateurs, au lieu d'afficher une erreur.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistorySources } = require('../src/history');

const ADRESSE = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3';
const ENVOI = { hash: '0xaaa', category: 'external', from: ADRESSE, to: '0xbbb', value: '0x1', blockTimeStamp: 1787000000, gasUsed: 21000, gasPrice: 1, receiptsStatus: 1 };

// `reponse(sens, essai)` : code HTTP a rendre (200 = liste normale).
function scene(reponse) {
  const essais = { from: 0, to: 0 };
  const attentes = [];
  const sources = createHistorySources({
    env: { NODEREAL_API_KEY: 'cle-de-test' },
    sleep: async (ms) => { attentes.push(ms); },
    fetchImpl: async (url, options) => {
      assert.equal(options.method, 'POST');
      assert.ok(options.signal, 'le delai maximum reste transmis');
      const sens = JSON.parse(options.body).params[0].fromAddress ? 'from' : 'to';
      essais[sens] += 1;
      const code = reponse(sens, essais[sens]);
      const corps = code === 200 ? { result: { transfers: sens === 'from' ? [ENVOI] : [] } } : { error: 'refus' };
      return new Response(JSON.stringify(corps), { status: code });
    },
  });
  return { essais, attentes, lire: () => sources.fetchRawHistory({ network: 'bsc', address: ADRESSE, limit: 25 }) };
}

for (const code of [429, 503]) {
  test(`BNB Chain : un refus passager (${code}) est reessaye, l'historique s'affiche`, async () => {
    const s = scene((sens, essai) => (sens === 'from' && essai === 1 ? code : 200));
    const r = await s.lire();
    assert.equal(r.native[0].hash, '0xaaa');
    assert.deepEqual(s.essais, { from: 2, to: 1 }, 'seul le sens refuse est redemande');
    assert.equal(s.attentes.length, 1, 'une pause avant de redemander');
  });
}

test('BNB Chain : panne qui dure = erreur claire apres 3 essais, sans la cle', async () => {
  const s = scene((sens) => (sens === 'from' ? 503 : 200));
  await assert.rejects(s.lire, (e) => e.message === 'NodeReal HTTP 503');
  assert.equal(s.essais.from, 3);
});

test('BNB Chain : un vrai refus (403) remonte tout de suite, sans insister', async () => {
  const s = scene((sens) => (sens === 'from' ? 403 : 200));
  await assert.rejects(s.lire, (e) => e.message === 'NodeReal HTTP 403');
  assert.equal(s.essais.from, 1);
});
