'use strict';
// wallet-final/test/verificationSite.test.js
// ─────────────────────────────────────────────────────────────────
//  WalletConnect « Verify » (audit zone 6, 12/12/2026, PATCH-136).
//  Le nom et l'adresse affiches a la connexion sont declares par le site :
//  un site d'hameconnage pouvait se presenter comme « app.uniswap.org ».
//  WalletConnect donne l'adresse reelle (verifyContext) : elle doit etre
//  utilisee, et un site signale comme arnaque ne doit jamais etre connecte.
//  Aucune bibliotheque : node --test suffit.
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { verificationSite } = require('../lib/verificationSite');

const vc = (verified) => ({ verified: { verifyUrl: 'https://verify.walletconnect.org', ...verified } });

test('site qui ment sur son adresse : alerte avec la VRAIE adresse', () => {
  const r = verificationSite(vc({ origin: 'https://uniswap-recompenses.xyz', validation: 'INVALID' }), 'https://app.uniswap.org');
  assert.equal(r.etat, 'faux');
  assert.equal(r.domaineReel, 'uniswap-recompenses.xyz');
  assert.match(r.alerte, /app\.uniswap\.org/);
  assert.match(r.alerte, /uniswap-recompenses\.xyz/);
  assert.match(r.alerte, /hameçonnage/);
});

test('site signale comme arnaque : bloque, meme si l adresse correspond', () => {
  const r = verificationSite(vc({ origin: 'https://app.uniswap.org', validation: 'VALID', isScam: true }), 'https://app.uniswap.org');
  assert.equal(r.etat, 'arnaque');
  assert.equal(r.bloquer, true);
  assert.match(r.alerte, /ARNAQUE/);
});

test('adresse verifiee : pas d alerte, mention verifiee', () => {
  const r = verificationSite(vc({ origin: 'https://app.uniswap.org', validation: 'VALID' }), 'https://app.uniswap.org');
  assert.equal(r.etat, 'verifie');
  assert.equal(r.alerte, null);
  assert.equal(r.bloquer, false);
  assert.match(r.note, /vérifiée/);
});

test('verification impossible ou absente : pas de blocage, mention non verifiee', () => {
  for (const ctx of [vc({ origin: 'https://app.uniswap.org', validation: 'UNKNOWN' }), undefined, null, 'abc', { verified: 42 }, {}]) {
    const r = verificationSite(ctx, 'https://app.uniswap.org');
    assert.equal(r.etat, 'inconnu');
    assert.equal(r.bloquer, false);
    assert.equal(r.alerte, null);
    assert.match(r.note, /non vérifiée/);
  }
});

test('donnees abimees : jamais d exception', () => {
  assert.doesNotThrow(() => verificationSite(vc({ origin: { x: 1 }, validation: 'INVALID' }), 42));
  const r = verificationSite(vc({ origin: 'pas une url', validation: 'INVALID' }), undefined);
  assert.equal(r.etat, 'faux');
  assert.match(r.alerte, /adresse inconnue/);
});

test('App.js : les fenetres WalletConnect utilisent la verification et bloquent une arnaque', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  // Fenetre de connexion : verification de la proposition + bouton Connecter desactive si arnaque.
  assert.match(src, /verificationSite\(wcProposal\?\.verifyContext, meta\.url\)/);
  assert.match(src, /onPress=\{handleWcApproveProposal\} disabled=\{verifSite\.bloquer\}/);
  // Fenetre de signature : verification de la demande + bouton Signer desactive si arnaque.
  assert.match(src, /verificationSite\(wcRequest\?\.verifyContext\)\.bloquer \|\| \(method === 'eth_sendTransaction'[^\n]*onPress=\{handleWcApproveRequest\}/);
  // Et refus dans les fonctions elles-memes (double appui, bouton contourne).
  const approbProp = src.slice(src.indexOf('const handleWcApproveProposal'), src.indexOf('const handleWcRejectProposal'));
  assert.match(approbProp, /verificationSite\(wcProposal\.verifyContext[^\n]*\.bloquer\) return;/);
  const approbDem = src.slice(src.indexOf('const handleWcApproveRequest'), src.indexOf('const handleWcRejectRequest'));
  assert.match(approbDem, /verificationSite\(wcRequest\.verifyContext\)\.bloquer\) return;/);
});
