'use strict';
// Adresse inconnue sur nexiawallet.com : sans public/404.html, Cloudflare
// Pages renvoie la page d'accueil avec le code 200, meme a la place d'un
// fichier de l'app (constate en ligne le 16/12/2026 sur /_expo/static/...),
// et _headers demande de garder ces fichiers un an.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');

test('public/404.html existe : une adresse inconnue repond « introuvable », pas la page d accueil', () => {
  assert.ok(fs.existsSync(path.join(PUBLIC, '404.html')));
});

test('404.html : lien vers l accueil, aucun script, aucune ressource exterieure, jamais de demande de phrase', () => {
  const html = fs.readFileSync(path.join(PUBLIC, '404.html'), 'utf8');
  assert.match(html, /<a href="\/">/);
  assert.doesNotMatch(html, /<script|<form|<input|https?:\/\//i);
});

test('aucune regle generale ne renvoie tout vers la page d accueil', () => {
  const regles = fs.readFileSync(path.join(PUBLIC, '_redirects'), 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  for (const r of regles) assert.ok(!/^\/\*\s/.test(r), r);
});
