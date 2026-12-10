'use strict';
// wallet-final/test/sentryMasquage.test.js : aucun secret (cle privee,
// phrase de recuperation, symKey WalletConnect) ne part chez Sentry, ni dans
// un rapport d'erreur ni dans ses « breadcrumbs » (console, adresses).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { masquerTexte, nettoyerBreadcrumb, nettoyerEvenement, MASQUE } = require('../lib/sentryMasquage');

// Valeurs de test PUBLIQUES, jamais utilisees avec des fonds.
const CLE = '4c0883a69102937d6231471b5dbb6204fe512961708279f2e3e8a5d4b8e3b9a3';
const PHRASE = 'test test test test test test test test test test test junk';
const SYMKEY = '587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303';
const ADRESSE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

test('cle privee (meme a un caractere pres) masquee dans un message d ethers', () => {
  const msg = `hex data is odd-length (argument="value", value="0x${CLE.slice(0, 63)}", code=INVALID_ARGUMENT)`;
  const r = masquerTexte(msg);
  assert.ok(!r.includes(CLE.slice(0, 50)), r);
  assert.ok(r.includes(MASQUE));
  assert.ok(r.startsWith('hex data is odd-length'));
});

test('phrase de recuperation masquee, phrase francaise normale intacte', () => {
  assert.equal(masquerTexte(`import: ${PHRASE}`), `import: ${MASQUE}`);
  const normal = "Le réseau ne répond pas — réessaie dans un instant, tes fonds ne sont pas concernés.";
  assert.equal(masquerTexte(normal), normal);
});

test('URI WalletConnect : symKey masquee', () => {
  const url = `https://nexiawallet.com/?uri=wc%3Aabc%402%3Frelay-protocol%3Dirn%26symKey%3D${SYMKEY}`;
  const brut = `wc:abc@2?relay-protocol=irn&symKey=${SYMKEY}`;
  assert.ok(!masquerTexte(url).includes(SYMKEY));
  assert.ok(!masquerTexte(brut).includes(SYMKEY));
});

test('adresse publique et texte ordinaire gardes (utiles pour corriger un bug)', () => {
  assert.equal(masquerTexte(`Balance ETH failed ${ADRESSE}`), `Balance ETH failed ${ADRESSE}`);
});

test('breadcrumb de console : message et arguments masques', () => {
  const b = nettoyerBreadcrumb({ category: 'console', level: 'error', message: `Import local échoué: value="0x${CLE}"`, data: { arguments: ['Import local échoué:', `value="0x${CLE}"`, { phrase: PHRASE }], logger: 'console' } });
  const texte = JSON.stringify(b);
  assert.ok(!texte.includes(CLE.slice(0, 50)) && !texte.includes(PHRASE), texte);
  assert.equal(b.category, 'console');
  assert.equal(b.data.logger, 'console');
});

test('breadcrumb d appel reseau / navigation : URL masquee', () => {
  const b = nettoyerBreadcrumb({ category: 'navigation', data: { from: '/', to: `/?uri=wc:x@2?symKey=${SYMKEY}` } });
  assert.ok(!JSON.stringify(b).includes(SYMKEY));
});

test('rapport d erreur : exception, URL de la page, breadcrumbs et extra masques', () => {
  const e = nettoyerEvenement({
    exception: { values: [{ type: 'Error', value: `invalid hexlify value (value="0x${CLE}")`, stacktrace: { frames: [{ filename: 'App.js' }] } }] },
    request: { url: `https://nexiawallet.com/?uri=wc:x@2?symKey=${SYMKEY}` },
    breadcrumbs: [{ category: 'console', message: PHRASE }],
    extra: { saisie: CLE },
  });
  const texte = JSON.stringify(e);
  for (const s of [CLE.slice(0, 50), PHRASE, SYMKEY]) assert.ok(!texte.includes(s), texte);
  assert.equal(e.exception.values[0].stacktrace.frames[0].filename, 'App.js');
});

test('donnees abimees : jamais de plantage', () => {
  for (const v of [null, undefined, 42, 'x', {}, { data: null }, { message: 3 }]) nettoyerBreadcrumb(v);
  for (const v of [null, undefined, {}, { exception: { values: [null, 3] } }, { request: 'x' }, { breadcrumbs: [null] }]) nettoyerEvenement(v);
  const boucle = {}; boucle.moi = boucle;
  nettoyerBreadcrumb({ data: boucle });
});

test('lib/sentry.js branche le masquage sur les rapports ET les breadcrumbs', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sentry.js'), 'utf8');
  assert.match(src, /beforeBreadcrumb:\s*\(breadcrumb\)\s*=>\s*nettoyerBreadcrumb\(breadcrumb\)/);
  assert.match(src, /beforeSend:\s*\(event\)\s*=>\s*\(isBenignThirdPartyNoise\(event\)\s*\?\s*null\s*:\s*nettoyerEvenement\(event\)\)/);
  assert.match(src, /beforeSendTransaction:\s*\(event\)\s*=>\s*nettoyerEvenement\(event\)/);
});
