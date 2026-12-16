'use strict';

// Actualites (/wallet/news) : si les 4 flux echouent en meme temps, la liste
// vide ne doit ni remplacer les derniers articles connus, ni rester 5 minutes
// en memoire. Sans reseau (faux flux, horloge avancee).

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();

const realFetch = global.fetch;
let fluxEnPanne = true;
let appels = 0;
const RSS = '<rss><channel><item><title>Article</title><link>https://www.coindesk.com/a</link><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
global.fetch = async (url, options) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  appels += 1;
  return fluxEnPanne ? new Response('indisponible', { status: 503 }) : new Response(RSS);
};

const walletRoutes = require('../src/routes/wallet');

test('actualites : une panne de tous les flux ne vide pas l ecran', async () => {
  const vraiNow = Date.now;
  let decalage = 0;
  Date.now = () => vraiNow() + decalage;
  try {
    await helpers.withServer(walletRoutes, async (base) => {
      const titres = async () => {
        const r = await realFetch(`${base}/wallet/news`, { headers: { 'x-api-key': 'test-app-key' } });
        assert.equal(r.status, 200);
        return (await r.json()).items.map((i) => i.title);
      };

      // Panne des le demarrage : rien a montrer, et on n'insiste pas.
      assert.deepEqual(await titres(), []);
      const apresPanne = appels;
      decalage += 10_000;
      assert.deepEqual(await titres(), []);
      assert.equal(appels, apresPanne, 'pas de nouvel appel avant 30 s');

      // Les flux reviennent : visibles des 30 s, sans attendre 5 minutes.
      fluxEnPanne = false;
      decalage += 25_000;
      assert.deepEqual(await titres(), ['Article']);

      // Une liste reussie reste 5 minutes en memoire, comme avant.
      const apresSucces = appels;
      decalage += 4 * 60_000;
      assert.deepEqual(await titres(), ['Article']);
      assert.equal(appels, apresSucces);

      // Nouvelle panne : les derniers articles restent affiches...
      fluxEnPanne = true;
      decalage += 2 * 60_000;
      assert.deepEqual(await titres(), ['Article']);
      assert.ok(appels > apresSucces, 'les flux ont bien ete redemandes');

      // ... mais pas au-dela de 12 h.
      decalage += 13 * 60 * 60_000;
      assert.deepEqual(await titres(), []);
    });
  } finally { Date.now = vraiNow; }
});
