'use strict';

// Galerie NFT : Alchemy rend les NFT par pages de 100. Toutes les pages
// doivent etre lues (dans une limite raisonnable), et une suite en panne ne
// doit pas faire perdre les NFT deja recus. Sans reseau (faux Alchemy).

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();
process.env.ALCHEMY_API_KEY = 'alchemy-test-key';

const realFetch = global.fetch;
let pages = []; // page = tableau de numeros, ou code HTTP d'erreur
let appels = [];
let lenteurMs = 0; // temps (simule) pris par chaque page
let decalage = 0;
const vraiNow = Date.now;
Date.now = () => vraiNow() + decalage;
global.fetch = async (url, options) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  const cle = new URL(u).searchParams.get('pageKey');
  appels.push(cle);
  decalage += lenteurMs;
  const i = cle ? Number(cle.split('=')[1]) : 0;
  if (typeof pages[i] === 'number') return new Response('indisponible', { status: pages[i] });
  return new Response(JSON.stringify({
    ownedNfts: pages[i].map((n) => ({ contract: { address: '0xabc' }, id: { tokenId: String(n), tokenMetadata: { tokenType: 'ERC721' } }, title: `NFT ${n}` })),
    // « & » et « = » : la cle doit etre encodee dans l'adresse.
    ...(i + 1 < pages.length ? { pageKey: `a&b=${i + 1}` } : {}),
  }));
};
const walletRoutes = require('../src/routes/wallet');

async function galerie(p) {
  pages = p;
  appels = [];
  const avertir = console.warn;
  console.warn = () => {};
  try {
    return await helpers.withServer(walletRoutes, async (base) => {
      const r = await realFetch(`${base}/wallet/nft/owned/0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, { headers: { 'x-api-key': 'test-app-key' } });
      const corps = await r.json();
      return { status: r.status, ids: (corps.nfts || []).map((n) => Number(n.tokenId)) };
    });
  } finally { console.warn = avertir; }
}
const centaine = (debut) => Array.from({ length: 100 }, (_, i) => debut + i);

test('plus de 100 NFT : les pages suivantes sont lues aussi', async () => {
  const r = await galerie([centaine(0), centaine(100), [200, 201]]);
  assert.equal(r.status, 200);
  assert.equal(r.ids.length, 202);
  assert.equal(r.ids.at(-1), 201);
  assert.deepEqual(appels, [null, 'a&b=1', 'a&b=2']);
});

test('une seule page : un seul appel, comme avant', async () => {
  const r = await galerie([[1, 2]]);
  assert.deepEqual(r.ids, [1, 2]);
  assert.equal(appels.length, 1);
});

test('page suivante en panne : les NFT deja recus restent affiches', async () => {
  const r = await galerie([centaine(0), 503, [200]]);
  assert.equal(r.status, 200);
  assert.equal(r.ids.length, 100);
});

test('collection enorme : 5 pages au plus', async () => {
  const r = await galerie(Array.from({ length: 12 }, (_, i) => [i]));
  assert.deepEqual(r.ids, [0, 1, 2, 3, 4]);
  assert.equal(appels.length, 5);
});

test('Alchemy lent : on s arrete avant les 25 s ou l app abandonne', async () => {
  lenteurMs = 9_000;
  try {
    const r = await galerie(Array.from({ length: 5 }, (_, i) => [i]));
    assert.equal(r.status, 200);
    assert.deepEqual(r.ids, [0, 1], 'page 1 (9 s) + page 2 (9 s) = 18 s, pas de page 3');
  } finally { lenteurMs = 0; }
});
