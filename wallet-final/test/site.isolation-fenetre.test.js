'use strict';
// Isolation de la fenetre du wallet (public/_headers, lu par Cloudflare Pages).
//
// Sans l'en-tete Cross-Origin-Opener-Policy, un site qui ouvre nexiawallet.com
// avec window.open() garde une "poignee" sur l'onglet du wallet. Plus tard
// (une fois le wallet deverrouille par l'utilisateur sur le VRAI domaine),
// ce site peut faire `fenetre.location = 'https://faux-wallet...'` et remplacer
// l'onglet par une page piegee qui demande la phrase de recuperation
// ("reverse tabnabbing"). Constate en ligne le 12/12/2026 : l'en-tete est absent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const texte = fs.readFileSync(path.join(__dirname, '..', 'public', '_headers'), 'utf8');

function blocToutes() {
  const lignes = texte.split('\n');
  const i = lignes.findIndex((l) => l.trim() === '/*');
  assert.ok(i >= 0, 'bloc /* present');
  const out = {};
  for (const l of lignes.slice(i + 1)) {
    if (!/^\s+\S/.test(l)) break;
    const m = /^\s+([A-Za-z-]+):\s*(.*)$/.exec(l);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

test("toutes les pages : un site qui a ouvert le wallet ne peut plus piloter son onglet (COOP same-origin)", () => {
  const h = blocToutes();
  assert.equal(h['cross-origin-opener-policy'], 'same-origin');
});

test("COOP seul : pas de COEP (bloquerait les images des jetons/NFT et les polices externes)", () => {
  const h = blocToutes();
  assert.equal(h['cross-origin-embedder-policy'], undefined);
});
