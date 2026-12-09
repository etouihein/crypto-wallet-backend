'use strict';

// Fiche et graphique d'une crypto (/wallet/coin/:id et /candles) : l'id vient
// du client. Avant le 09/12/2026, une crypto inconnue de CoinGecko (404)
// repondait 500 « Erreur serveur » et refaisait l'appel CoinGecko a chaque
// requete : un meme lien casse ou une boucle suffisait a user le quota
// partage (429 -> prix differes pour tous les utilisateurs).

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();
const realFetch = global.fetch;
const appels = [];
global.fetch = async (url, options) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  if (u.includes('api.coingecko.com/api/v3/coins/')) {
    appels.push(u);
    return new Response(JSON.stringify({ error: 'coin not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }
  return new Response('indisponible', { status: 503 });
};
const walletRoutes = require('../src/routes/wallet');
const get = async (base, chemin) => {
  const r = await realFetch(`${base}/wallet${chemin}`, { headers: { 'x-api-key': 'test-app-key' } });
  return { status: r.status, body: await r.json() };
};

test('crypto inconnue : 404 clair, et CoinGecko appele une seule fois', async () => {
  await helpers.withServer(walletRoutes, async (base) => {
    appels.length = 0;
    for (let i = 0; i < 3; i += 1) {
      const r = await get(base, '/coin/pas-une-crypto-xyz');
      assert.equal(r.status, 404);
      assert.equal(r.body.success, false);
      assert.match(r.body.error, /inconnue/i);
    }
    assert.equal(appels.length, 1, `appels CoinGecko : ${appels.length}`);
  });
});

test('graphique d\'une crypto inconnue : 404, un seul appel CoinGecko', async () => {
  await helpers.withServer(walletRoutes, async (base) => {
    appels.length = 0;
    for (let i = 0; i < 3; i += 1) {
      const r = await get(base, '/coin/pas-une-crypto-xyz/candles?timeframe=1S');
      assert.equal(r.status, 404);
    }
    assert.equal(appels.length, 1);
  });
});

test('identifiant au mauvais format : refuse sans appeler CoinGecko', async () => {
  await helpers.withServer(walletRoutes, async (base) => {
    appels.length = 0;
    for (const id of ['BITCOIN', 'bit%20coin', '-bitcoin', `${'a'.repeat(101)}`, 'bit%3Fcoin']) {
      assert.equal((await get(base, `/coin/${id}`)).status, 400, id);
      assert.equal((await get(base, `/coin/${id}/candles`)).status, 400, id);
    }
    assert.equal(appels.length, 0);
  });
});
