'use strict';

// Cache memoire des routes /wallet : demandes SIMULTANEES (09/12/2026).
//
// Avant : quand une entree expirait (prix du marche toutes les 30 s), chaque
// requete arrivee pendant le rechargement lancait SON propre appel a
// CoinGecko. Avec N utilisateurs, N appels en meme temps -> quota gratuit
// epuise (429) -> prix differes pour tout le monde. Pire quand CoinGecko est
// lent : toutes les requetes des 10 s d'attente s'empilent.
// Attendu : une seule demande au service exterieur, partagee par tous.

const test = require('node:test');
const assert = require('node:assert/strict');
const { creerCache } = require('../src/cacheMemoire');

function differe() {
  let resoudre; let rejeter;
  const promesse = new Promise((ok, ko) => { resoudre = ok; rejeter = ko; });
  return { promesse, resoudre, rejeter };
}

test('10 demandes simultanees de la meme cle = 1 seul appel exterieur', async () => {
  const cache = creerCache({ max: 10 });
  let appels = 0;
  const d = differe();
  const charger = () => { appels += 1; return d.promesse; };
  const demandes = Array.from({ length: 10 }, () => cache.obtenir('market:50', 30_000, charger));
  d.resoudre({ prix: 1 });
  const resultats = await Promise.all(demandes);
  assert.equal(appels, 1, 'un seul appel a CoinGecko');
  for (const r of resultats) assert.deepEqual(r, { prix: 1 });
  assert.deepEqual(cache.lire('market:50').data, { prix: 1 }, 'resultat garde en cache');
});

test('un echec est transmis a toutes les demandes en attente, puis un nouvel essai est possible', async () => {
  const cache = creerCache({ max: 10 });
  let appels = 0;
  const d = differe();
  const demandes = Array.from({ length: 3 }, () => cache.obtenir('k', 1000, () => { appels += 1; return d.promesse; }));
  d.rejeter(new Error('CoinGecko 429'));
  const issues = await Promise.allSettled(demandes);
  assert.equal(appels, 1);
  for (const i of issues) {
    assert.equal(i.status, 'rejected');
    assert.equal(i.reason.message, 'CoinGecko 429');
  }
  assert.equal(cache.lire('k'), undefined, 'un echec n est jamais garde');
  assert.equal(await cache.obtenir('k', 1000, async () => { appels += 1; return 'ok'; }), 'ok', 'rechargement apres l echec');
  assert.equal(appels, 2);
});

test('des cles differentes ne sont pas regroupees', async () => {
  const cache = creerCache({ max: 10 });
  let appels = 0;
  const charger = async () => { appels += 1; return appels; };
  await Promise.all([cache.obtenir('a', 1000, charger), cache.obtenir('b', 1000, charger)]);
  assert.equal(appels, 2);
});

test('duree de vie choisie selon la valeur recue (crypto inconnue gardee plus longtemps)', async () => {
  let t = 1_000_000;
  const cache = creerCache({ max: 10, maintenant: () => t });
  const INCONNUE = { inconnue: true };
  const duree = (v) => (v === INCONNUE ? 600_000 : 60_000);
  assert.equal(await cache.obtenir('coin:x', duree, async () => INCONNUE), INCONNUE);
  assert.equal(await cache.obtenir('coin:y', duree, async () => 'prix'), 'prix');
  t += 60_000;
  assert.equal(cache.lire('coin:y'), undefined, 'valeur normale expiree apres 60 s');
  assert.equal(cache.lire('coin:x').data, INCONNUE, 'inconnue encore gardee');
});

test('un chargement qui plante sans promesse (exception directe) ne bloque pas la cle', async () => {
  const cache = creerCache({ max: 10 });
  await assert.rejects(cache.obtenir('k', 1000, () => { throw new Error('boom'); }), /boom/);
  assert.equal(await cache.obtenir('k', 1000, async () => 'ok'), 'ok');
});
