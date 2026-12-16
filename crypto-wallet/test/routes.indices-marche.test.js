'use strict';

// Ecran Marche (/wallet/market/overview) : l'indice Fear & Greed est garde en
// memoire, et une panne passagere d'une source rend la derniere valeur connue
// au lieu de champs vides. Sans reseau (fausses sources, horloge avancee).

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();

const realFetch = global.fetch;
let panne = true;
let appelsFng = 0;
global.fetch = async (url, options) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  if (u.includes('alternative.me')) appelsFng += 1;
  if (panne) return new Response('indisponible', { status: 503 });
  return Response.json(u.includes('alternative.me')
    ? { data: [{ value: '42', value_classification: 'Fear', timestamp: '1797379200' }] }
    : { data: { market_cap_percentage: { btc: 57.5 }, total_market_cap: { usd: 3e12 }, total_volume: { usd: 1e11 }, active_cryptocurrencies: 9 } });
};

const walletRoutes = require('../src/routes/wallet');

test('indices du marche : memoire, et derniere valeur connue pendant une panne', async () => {
  const vraiNow = Date.now;
  let decalage = 0;
  Date.now = () => vraiNow() + decalage;
  try {
    await helpers.withServer(walletRoutes, async (base) => {
      const lire = async () => {
        const r = await realFetch(`${base}/wallet/market/overview`, { headers: { 'x-api-key': 'test-app-key' } });
        assert.equal(r.status, 200);
        const d = await r.json();
        return [d.fearGreed?.value ?? null, d.btcDominance, d.stale];
      };

      // Panne des le demarrage : rien d'invente.
      assert.deepEqual(await lire(), [null, null, true]);

      // Sources revenues : visibles tout de suite, puis gardees en memoire.
      panne = false;
      assert.deepEqual(await lire(), [42, 57.5, false]);
      const apresSucces = appelsFng;
      decalage += 4 * 60_000;
      assert.deepEqual(await lire(), [42, 57.5, false]);
      assert.equal(appelsFng, apresSucces, 'indice non redemande avant 5 minutes');

      // Panne : dernieres valeurs, signalees comme differees, sans insister.
      panne = true;
      decalage += 2 * 60_000;
      assert.deepEqual(await lire(), [42, 57.5, true]);
      const pendantPanne = appelsFng;
      assert.equal(pendantPanne, apresSucces + 1);
      assert.deepEqual(await lire(), [42, 57.5, true]);
      assert.equal(appelsFng, pendantPanne, 'pas de nouvel essai avant 30 s');

      // Fin de la panne : valeurs fraiches au bout de 30 s.
      panne = false;
      decalage += 31_000;
      assert.deepEqual(await lire(), [42, 57.5, false]);

      // Longue panne : CoinGecko oublie apres 6 h, l'indice apres 24 h.
      panne = true;
      decalage += 7 * 60 * 60_000;
      assert.deepEqual(await lire(), [42, null, true]);
      decalage += 18 * 60 * 60_000;
      assert.deepEqual(await lire(), [null, null, true]);
    });
  } finally { Date.now = vraiNow; }
});
