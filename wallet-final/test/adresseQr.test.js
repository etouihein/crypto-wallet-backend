'use strict';
// QR code / presse-papier : une demande de paiement en jeton (EIP-681) doit
// remplir l'adresse du DESTINATAIRE, jamais celle du contrat du jeton.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { adresseEvmDepuisTexte } = require('../lib/adresseQr');

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const DEST = '0x1111111111111111111111111111111111111111';

test('demande de paiement USDC (EIP-681 transfer) : destinataire = parametre address', () => {
  const r = adresseEvmDepuisTexte(`ethereum:${USDC}@1/transfer?address=${DEST}&uint256=2.5e6`);
  assert.deepEqual(r, { adresse: DEST, chainId: 1, contratJeton: USDC });
  // forme "pay-" et sans chainId
  assert.equal(adresseEvmDepuisTexte(`ethereum:pay-${USDC}/transfer?uint256=1&address=${DEST}`).adresse, DEST);
});

test('QR natif (celui de l\'ecran Recevoir) : adresse et reseau gardes', () => {
  assert.deepEqual(adresseEvmDepuisTexte(`ethereum:${DEST}@56?value=1000000000000000000`), { adresse: DEST, chainId: 56, contratJeton: null });
  assert.deepEqual(adresseEvmDepuisTexte(`  ${DEST}  `), { adresse: DEST, chainId: null, contratJeton: null });
});

test('URI non reconnue : rien n\'est devine', () => {
  assert.equal(adresseEvmDepuisTexte(`ethereum:${USDC}@1/approve?address=${DEST}&uint256=1`), null);
  assert.equal(adresseEvmDepuisTexte(`ethereum:${USDC}/transfer?uint256=1`), null);
  assert.equal(adresseEvmDepuisTexte(`ethereum:${USDC}/transfer?address=0x12`), null);
  assert.equal(adresseEvmDepuisTexte('ethereum:vitalik.eth'), null);
  assert.equal(adresseEvmDepuisTexte('bonjour'), null);
  assert.equal(adresseEvmDepuisTexte(null), null);
});

test('App.js : le scanner QR et le collage passent par adresseEvmDepuisTexte', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  // QR : appel direct. Coller : via lib/adresseCollee.js (PATCH-159), qui doit
  // lire les demandes de paiement en jeton de la meme facon.
  assert.equal((app.match(/adresseEvmDepuisTexte\(/g) || []).length, 1);
  assert.equal((app.match(/adresseCollee\(/g) || []).length, 1);
  const { adresseCollee } = require('../lib/adresseCollee');
  const dest = '0x1234567890abcdef1234567890abcdef12345678';
  const lien = `ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48@1/transfer?address=${dest}&uint256=1`;
  assert.equal(adresseCollee(lien, 'USDC', {}), dest);
  // l'ancienne lecture "premiere adresse 0x du texte" a disparu
  assert.doesNotMatch(app, /\.match\(\/0x\[a-fA-F0-9\]\{40\}\/\)/);
});
