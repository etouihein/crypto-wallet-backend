'use strict';

// Journal de server.js : les erreurs « attrapees en dernier recours »
// (route qui plante, promesse rejetee non geree) ne doivent jamais ecrire
// une cle API dans le journal Railway.
//
// Une erreur d'ethers v5 recopie l'adresse du noeud dans son message, par
// exemple : missing response (... url="https://eth-mainnet.g.alchemy.com/v2/<CLE>").
// Les routes passaient deja par erreurPourJournal (src/journal.js), mais les
// trois journaux de secours de server.js ecrivaient err.message tel quel.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NEXIA_NO_LISTEN = '1';
process.env.NODE_ENV = 'test';
// On ne garde que l'ecouteur ajoute par server.js (node:test a peut-etre
// les siens, qu'il ne faut pas declencher).
const avant = new Set(process.listeners('unhandledRejection'));
const app = require('../server');
const ecouteursServeur = process.listeners('unhandledRejection').filter((f) => !avant.has(f));

const CLE = 'CleAlchemyFactice0123456789';
const messageEthers = `missing response (requestBody="{}", requestMethod="POST", url="https://eth-mainnet.g.alchemy.com/v2/${CLE}", code=SERVER_ERROR, version=web/5.7.1)`;

function capturerConsoleError(fn) {
  const lignes = [];
  const original = console.error;
  console.error = (...args) => { lignes.push(args.map(String).join(' ')); };
  try { fn(); } finally { console.error = original; }
  return lignes.join('\n');
}

test('route qui plante : la cle du noeud est masquee dans le journal, reponse 500 generique', () => {
  const pile = app._router.stack;
  const gestionnaire = pile[pile.length - 1];
  assert.equal(gestionnaire.handle.length, 4, 'le dernier middleware est le gestionnaire d erreurs');

  let statut;
  let corps;
  const res = {
    headersSent: false,
    status(s) { statut = s; return this; },
    json(c) { corps = c; return this; },
  };
  const journal = capturerConsoleError(() => {
    gestionnaire.handle(new Error(messageEthers), {}, res, () => {});
  });

  assert.equal(statut, 500);
  assert.doesNotMatch(JSON.stringify(corps), /alchemy/);
  assert.match(journal, /Erreur non gérée sur une route/);
  assert.match(journal, /\/v2\/\*\*\*/, 'la cle est remplacee par ***');
  assert.ok(!journal.includes(CLE), 'la cle API ne doit pas apparaitre dans le journal');
});

test('promesse rejetee non geree : la cle du noeud est masquee dans le journal', () => {
  const ecouteurs = ecouteursServeur;
  assert.equal(ecouteurs.length, 1, 'server.js installe un ecouteur unhandledRejection');
  const journal = capturerConsoleError(() => {
    for (const ecouteur of ecouteurs) ecouteur(new Error(messageEthers), Promise.resolve());
  });
  assert.match(journal, /Promesse rejetée non gérée/);
  assert.ok(!journal.includes(CLE), 'la cle API ne doit pas apparaitre dans le journal');
});

test('promesse rejetee avec un simple texte : toujours journalisee, cle masquee', () => {
  const ecouteurs = ecouteursServeur;
  const journal = capturerConsoleError(() => {
    for (const ecouteur of ecouteurs) ecouteur(`echec https://rpc.exemple.org/?apikey=${CLE}`, Promise.resolve());
  });
  assert.match(journal, /apikey=\*\*\*/);
  assert.ok(!journal.includes(CLE));
});
