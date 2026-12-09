'use strict';

// Limite anti-abus GLOBALE (100 requetes / 15 min / IP, server.js) et
// diffusion des transactions (09/12/2026).
//
// Avant : la limite globale comptait TOUTES les requetes de l'app, y compris
// le rafraichissement automatique des prix (/wallet/market toutes les 30 s,
// soit 30 requetes / 15 min par onglet ouvert) et la navigation (fiches,
// graphiques, actualites). Une fois 100 atteint, l'ENVOI de la transaction
// signee etait refuse (429) au moment de payer, alors que la diffusion a sa
// propre limite (30 / 15 min, routes/wallet.js) justement pour ne jamais etre
// bloquee par la navigation. Plusieurs telephones derriere la meme adresse IP
// (box familiale, operateur mobile qui partage les IP) l'atteignaient vite.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NEXIA_NO_LISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.APP_API_KEYS = 'test-app-key';
delete process.env.SENSITIVE_RATE_LIMIT_MAX;
delete process.env.BROADCAST_RATE_LIMIT_MAX;
delete process.env.RATE_LIMIT_MAX;

const app = require('../server');
let serveur; let base;

test.before(async () => {
  await new Promise((r) => { serveur = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${serveur.address().port}`;
});
test.after(async () => { await new Promise((r) => serveur.close(r)); });

const CLE = { 'x-api-key': 'test-app-key', 'content-type': 'application/json' };
// Consultation sans appel exterieur : une fiche crypto au nom invalide (400).
const navigation = () => fetch(`${base}/wallet/coin/NOM%20INVALIDE`, { headers: CLE }).then((r) => r.status);
const diffusion = (chemin) => fetch(`${base}/wallet/${chemin}`, { method: 'POST', headers: CLE, body: '{}' }).then((r) => r.status);

test('apres 100 consultations, la diffusion des transactions passe toujours', async () => {
  for (let i = 0; i < 100; i++) assert.notEqual(await navigation(), 429);
  assert.equal(await navigation(), 429, 'la navigation reste limitee a 100');
  for (const chemin of ['tx/broadcast', 'tx/broadcast-solana', 'tx/broadcast-bitcoin']) {
    const s = await diffusion(chemin);
    assert.notEqual(s, 429, `${chemin} bloquee par la navigation`);
    assert.equal(s, 400, `${chemin} : corps vide refuse pour sa vraie raison`);
  }
});

test('la diffusion garde sa propre limite (30 / 15 min)', async () => {
  // 3 diffusions deja faites au test precedent
  const statuts = [];
  for (let i = 0; i < 28; i++) statuts.push(await diffusion('tx/broadcast'));
  assert.equal(statuts.filter((s) => s === 429).length, 1, 'la 31e diffusion est refusee');
});
