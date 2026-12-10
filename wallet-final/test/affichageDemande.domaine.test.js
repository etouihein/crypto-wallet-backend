'use strict';
// Fenetres de connexion et de signature : le VRAI domaine reste visible.
// Avant le 10/12/2026, un domaine long etait coupe a la fin sur une ligne
// (« https://app.uniswap.org.session-4f9a… ») : on ne voyait jamais le
// domaine reel qui demande la signature.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { siteDemandeur, domaineVisible, domaineDe, siteDeConnexion } = require('../lib/affichageDemande');

const PIEGE = 'https://app.uniswap.org.session-4f9a2c71b3e8d5a6f1.verification-recompenses.io';

test('domaine long : la fin (le vrai domaine) est toujours affichee, 40 caracteres max', () => {
  const d = domaineVisible(domaineDe(PIEGE));
  assert.ok(d.length <= 40, d);
  assert.ok(d.endsWith('verification-recompenses.io'), d);
  assert.ok(d.startsWith('…'), d);
  assert.equal(domaineVisible('app.uniswap.org'), 'app.uniswap.org');
  assert.equal(domaineVisible(undefined), '');
  assert.equal(domaineDe('pas une url'), '');
  assert.equal(domaineDe({ pas: 'une url' }), '');
});

test('WalletConnect, signature : un domaine piege long montre sa vraie fin', () => {
  const r = siteDemandeur([{ topic: 't', peer: { metadata: { name: 'Uniswap', url: PIEGE } } }], 't');
  assert.match(r.texte, /^….*verification-recompenses\.io \(se présente comme « Uniswap »\)$/);
});

test('WalletConnect, connexion : domaine reel et nom affichables meme si les donnees sont abimees', () => {
  assert.deepEqual(siteDeConnexion({ name: 'Uniswap', url: 'https://app.uniswap.org/swap' }), { nom: 'Uniswap', domaine: 'app.uniswap.org' });
  assert.ok(siteDeConnexion({ name: 'Uniswap', url: PIEGE }).domaine.endsWith('verification-recompenses.io'));
  assert.deepEqual(siteDeConnexion({ name: { x: 1 }, url: 42 }), { nom: 'Une dApp', domaine: 'Adresse du site inconnue' });
  assert.deepEqual(siteDeConnexion(undefined), { nom: 'Une dApp', domaine: 'Adresse du site inconnue' });
});

test('App.js : les fenetres affichent le domaine raccourci par la fin, et le reseau dans le navigateur dApp', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  // Navigateur dApp : plus d'origine brute coupee a la fin, domaine + reseau affiches.
  assert.doesNotMatch(src, /numberOfLines=\{1\}>\{origin\}<\/Text>/);
  assert.match(src, /Demandé par : \{domaineVisible\(domaineDe\(origin\)\)/);
  const bloc = src.slice(src.indexOf('const renderDappBridgeRequest'), src.indexOf('const renderDefiPositions'));
  assert.match(bloc, /Réseau : \{network\}/);
  // Proposition WalletConnect : plus d'URL brute ni de nom brut.
  assert.doesNotMatch(src, /\{meta\.url\}<\/Text>/);
  assert.match(src, /siteDeConnexion\(meta\)/);
  // Le texte ne promet plus 3 reseaux alors que la connexion en couvre 6.
  assert.doesNotMatch(src, /sur Ethereum, BNB Smart Chain et Polygon avec/);
});
