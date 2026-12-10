'use strict';

// Vente Coinbase, derniere etape : GET /wallet/payments/sell-status/:reference.
// Coinbase (Offramp integration guide) : apres « Cash out now », c'est
// l'application qui lit la vente (adresse de depot, montant, reseau) et fait
// signer l'envoi ; sans envoi en 30 minutes la vente est annulee. Avant le
// 10/12/2026 la reference n'etait jamais rendue a l'app et aucune route ne
// lisait la vente : toute vente lancee depuis NexiaWallet expirait.
// generateJwt (cle CDP) et l'API Coinbase sont remplaces par des faux.

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();
process.env.PAYMENT_PROVIDER = 'coinbase';
process.env.COINBASE_CDP_API_KEY_ID = 'cdp-id-test';
process.env.COINBASE_CDP_API_KEY_SECRET = 'cdp-secret-test';
process.env.FRONTEND_URL = 'https://nexiawallet.com';
process.env.NODE_ENV = 'production';

const jwts = [];
const cheminCdp = require.resolve('@coinbase/cdp-sdk/auth');
require.cache[cheminCdp] = {
  id: cheminCdp, filename: cheminCdp, loaded: true,
  exports: { generateJwt: async (opts) => { jwts.push(opts); return 'faux-jwt'; } },
};

const ADRESSE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const DEPOT = '0x0b59d1001629c86da136a0B480Db68EDBf70e222';

const realFetch = global.fetch;
const appelsStatut = [];
let reponseStatut = () => new Response(JSON.stringify({ transactions: [] }), { status: 200 });
global.fetch = async (url, options = {}) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  if (u === 'https://api.developer.coinbase.com/onramp/v1/token') {
    return new Response(JSON.stringify({ token: 'session-123' }), { status: 200 });
  }
  if (u.startsWith('https://api.developer.coinbase.com/onramp/v1/sell/user/')) {
    appelsStatut.push({ url: u, headers: options.headers || {}, method: options.method || 'GET' });
    return reponseStatut();
  }
  throw new Error(`appel reseau inattendu : ${u}`);
};

const walletRoutes = require('../src/routes/wallet');

async function lire(base, reference) {
  const res = await realFetch(`${base}/wallet/payments/sell-status/${reference}`, { headers: { 'x-api-key': 'test-app-key' } });
  return { status: res.status, body: await res.json() };
}

test('vente puis retour : la reference rendue a l app permet de lire adresse de depot, montant et reseau', async () => {
  jwts.length = 0; appelsStatut.length = 0;
  reponseStatut = () => new Response(JSON.stringify({
    transactions: [{
      status: 'TRANSACTION_STATUS_STARTED', asset: 'ETH', network: 'base',
      sell_amount: { value: '0.005', currency: 'ETH' },
      from_address: ADRESSE, to_address: DEPOT, tx_hash: '',
    }],
  }), { status: 200 });
  await helpers.withServer(walletRoutes, async (base) => {
    const vente = await realFetch(`${base}/wallet/payments/create-sell-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'test-app-key' },
      body: JSON.stringify({ amountCrypto: '0.005', tokenSymbol: 'ETH', network: 'base', walletAddress: ADRESSE }),
    }).then((r) => r.json());
    assert.equal(vente.success, true);
    assert.match(vente.reference, /^nx[0-9a-f]{32}$/);
    assert.equal(new URL(vente.url).searchParams.get('partnerUserRef'), vente.reference);

    const r = await lire(base, vente.reference);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.vente, {
      statut: 'a_envoyer', reseau: 'base', actif: 'ETH', montant: '0.005',
      adresseDepot: DEPOT, adresseDepart: ADRESSE, dejaEnvoyee: false,
    });
    assert.equal(appelsStatut.length, 1);
    assert.equal(appelsStatut[0].url, `https://api.developer.coinbase.com/onramp/v1/sell/user/${vente.reference}/transactions`);
    assert.equal(appelsStatut[0].headers.Authorization, 'Bearer faux-jwt');
    const jwtStatut = jwts[jwts.length - 1];
    assert.equal(jwtStatut.requestMethod, 'GET');
    assert.equal(jwtStatut.requestPath, `/onramp/v1/sell/user/${vente.reference}/transactions`);
  });
});

test('deux ventes : deux references differentes (jamais devinables a partir de la date)', async () => {
  await helpers.withServer(walletRoutes, async (base) => {
    const refs = new Set();
    for (let i = 0; i < 3; i += 1) {
      const v = await realFetch(`${base}/wallet/payments/create-sell-session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': 'test-app-key' },
        body: JSON.stringify({ amountCrypto: 1, tokenSymbol: 'ETH', network: 'ethereum', walletAddress: ADRESSE }),
      }).then((r) => r.json());
      refs.add(v.reference);
    }
    assert.equal(refs.size, 3);
  });
});

test('reference piegee ou mal formee : refusee sans appel a Coinbase', async () => {
  appelsStatut.length = 0;
  await helpers.withServer(walletRoutes, async (base) => {
    for (const ref of ['nexiawallet-1733850000000', '..%2F..%2Ftoken', 'nx' + 'g'.repeat(32), 'nx' + 'a'.repeat(31)]) {
      const r = await lire(base, ref);
      assert.equal(r.status, 400, ref);
    }
    assert.equal(appelsStatut.length, 0);
  });
});

test('reponse Coinbase abimee ou erreur : jamais d envoi propose, aucun detail interne', async () => {
  const ref = 'nx' + 'a'.repeat(32);
  await helpers.withServer(walletRoutes, async (base) => {
    reponseStatut = () => new Response(JSON.stringify({ transactions: [{ status: 'TRANSACTION_STATUS_STARTED', asset: 'ETH', network: 'base', sell_amount: '0.1', to_address: 'pas-une-adresse' }] }), { status: 200 });
    let r = await lire(base, ref);
    assert.equal(r.status, 200);
    assert.equal(r.body.vente, null);

    reponseStatut = () => new Response('{}', { status: 404 });
    r = await lire(base, ref);
    assert.equal(r.status, 200);
    assert.equal(r.body.vente, null);

    const erreurs = console.error; console.error = () => {};
    try {
      reponseStatut = () => new Response('cle interne cdp-id-test refusee', { status: 401 });
      r = await lire(base, ref);
      assert.equal(r.status, 502);
      assert.doesNotMatch(JSON.stringify(r.body), /interne|cdp-id-test|401/);
    } finally { console.error = erreurs; }
  });
});
