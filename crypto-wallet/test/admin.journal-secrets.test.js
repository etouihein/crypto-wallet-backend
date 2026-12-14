'use strict';

// Page d'administration des revenus : ses deux journaux d'erreur (indexeur
// lance a la main, gestionnaire d'erreur de la page) passent par
// erreurPourJournal comme le reste du serveur. Avant (PATCH-146), ils
// ecrivaient error.message tel quel : une erreur d'ethers ou d'un noeud
// recopiant l'adresse du noeud (https://.../v2/<CLE>) mettait la cle API en
// clair dans le journal Railway.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createAdminRouter } = require('../src/admin/router');
const { hashPassword } = require('../src/admin/auth');
const { openRevenueDb } = require('../src/revenue/db');

const ADMIN_PATH = '/Xy7_aB3kLm9QpR2sTu';
const PASSWORD = 'mot-de-passe-de-test-solide';
const CLE = 'CleAlchemyFactice0123456789';
const MESSAGE = `missing response (requestBody="{}", requestMethod="POST", url="https://eth-mainnet.g.alchemy.com/v2/${CLE}", code=SERVER_ERROR)`;

async function demarrer(services) {
  const app = express();
  app.use(ADMIN_PATH, createAdminRouter({ passwordHash: hashPassword(PASSWORD), getServices: () => services }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const requete = (chemin, { method = 'GET', cookie, body } = {}) => fetch(`${origin}${chemin}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(method !== 'GET' ? { origin } : {}),
      ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body,
  });
  const fermer = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  const res = await requete(`${ADMIN_PATH}/login`, { method: 'POST', body: `password=${encodeURIComponent(PASSWORD)}` });
  if (res.status !== 303) { await fermer(); assert.fail(`connexion admin impossible (HTTP ${res.status})`); }
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { requete, cookie, fermer };
}

function capturer(methode) {
  const lignes = [];
  const vrai = console[methode];
  console[methode] = (...a) => { lignes.push(a.map(String).join(' ')); };
  return { texte: () => lignes.join('\n'), remettre: () => { console[methode] = vrai; } };
}

test("indexeur lance a la main qui echoue : la cle du noeud n'apparait pas dans le journal", async () => {
  let fini;
  const termine = new Promise((r) => { fini = r; });
  const services = { db: openRevenueDb(':memory:'), indexer: { runOnce: () => { setImmediate(fini); return Promise.reject(new Error(MESSAGE)); } } };
  const s = await demarrer(services);
  const journal = capturer('warn');
  try {
    const res = await s.requete(`${ADMIN_PATH}/indexer/run`, { method: 'POST', cookie: s.cookie });
    assert.equal(res.status, 303);
    await termine;
    await new Promise((r) => setImmediate(r));
  } finally {
    journal.remettre();
    await s.fermer();
  }
  assert.match(journal.texte(), /Indexeur des revenus \(manuel\)/);
  assert.match(journal.texte(), /missing response/);
  assert.ok(!journal.texte().includes(CLE), `cle visible : ${journal.texte()}`);
});

test("erreur dans une page d'administration : la cle du noeud n'apparait pas dans le journal", async () => {
  const db = openRevenueDb(':memory:');
  db.backup = async () => { throw new Error(MESSAGE); };
  const services = { db };
  const s = await demarrer(services);
  const journal = capturer('error');
  let res;
  try {
    res = await s.requete(`${ADMIN_PATH}/backup.db`, { cookie: s.cookie });
  } finally {
    journal.remettre();
    await s.fermer();
  }
  assert.equal(res.status, 500);
  const page = await res.text();
  assert.ok(!page.includes(CLE) && !/alchemy/.test(page), 'la page ne montre pas le detail');
  assert.match(journal.texte(), /Admin revenus/);
  assert.ok(!journal.texte().includes(CLE), `cle visible : ${journal.texte()}`);
});
