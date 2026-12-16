'use strict';
// Adresse piegee : les contacts du carnet sont aussi des adresses connues.
//
// Avant le 16/12/2026, l'adresse saisie n'etait comparee qu'aux 8 dernieres
// adresses utilisees et a celles du wallet. Une adresse sosie d'un contact
// enregistre dans le carnet (mais pas paye recemment) passait sans alerte.
//
// Les listes d'adresses connues sont lues dans App.js et evaluees telles quelles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { looksLikePoisonedAddress } = require('../lib/addressSafety');
const { verifierEnvoiNft } = require('../lib/envoiNft');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');

const CONTACT = '0x1234567890abcdef1234567890abcdef12345678';
const SOSIE = '0x123456ffffffffffffffffffffffffffff345678';
const CONTACT_BTC = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const SOSIE_BTC = 'bc1qcr8tq9w2h7x5yu3ne4ld6kfp0sgm2ac8zv06fyu';

// Evalue une liste ecrite dans App.js avec un carnet donne (aucun envoi recent).
function liste(expression, carnet) {
  return new Function('recentAddresses', 'addressBook', 'walletAddr', 'solanaAddr', 'bitcoinAddr', `return (${expression});`)(
    [], carnet, '0x9999999999999999999999999999999999999999', '', '');
}
const LISTES = {
  'bouton Continuer (prepareSend)': /const knownAddrs = (\[[\s\S]*?\]\.filter\(Boolean\));/,
  'cadre rouge du formulaire': /const poisonedMatch = looksLikePoisonedAddress\(sendAddress, (\[.*\]\.filter\(Boolean\))\);/,
  'envoi de NFT': /adressesConnues: (\[.*\]),\n/,
};

for (const [nom, motif] of Object.entries(LISTES)) {
  test(`${nom} : sosie d un contact du carnet reperee`, () => {
    const m = motif.exec(app);
    assert.ok(m, 'liste des adresses connues introuvable dans App.js');
    const connues = liste(m[1], [{ label: 'Alice', address: CONTACT, network: 'ethereum' }, { label: 'Bob', address: CONTACT_BTC, network: 'bitcoin' }]);
    assert.equal(looksLikePoisonedAddress(SOSIE, connues), CONTACT);
    assert.equal(looksLikePoisonedAddress(SOSIE_BTC, connues), CONTACT_BTC);
    // le contact lui-meme ne declenche rien
    assert.equal(looksLikePoisonedAddress(CONTACT, connues), null);
  });

  test(`${nom} : une entree abimee du carnet ne fait rien planter`, () => {
    const connues = liste(motif.exec(app)[1], [null, {}, { address: 12 }]);
    assert.equal(looksLikePoisonedAddress(SOSIE, connues), null);
  });
}

test('envoi de NFT vers la sosie d un contact : alerte « Adresse piegee »', () => {
  const connues = liste(LISTES['envoi de NFT'].exec(app)[1], [{ label: 'Alice', address: CONTACT, network: 'ethereum' }]);
  const r = verifierEnvoiNft({ destination: SOSIE, nft: { contract: '0x1111111111111111111111111111111111111111', title: 'X' }, walletAddr: '0x9999999999999999999999999999999999999999', adressesConnues: connues });
  assert.equal(r.piegee, true);
});

test('envoi de NFT : le carnet a jour est utilise (dependance de handleSendNft)', () => {
  const debut = app.indexOf('const handleSendNft = useCallback');
  const deps = /\n  \}, \[([^\]]*)\]\);/.exec(app.slice(debut))[1];
  assert.match(deps, /\baddressBook\b/);
});
