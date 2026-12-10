'use strict';
// wallet-final/test/reseauNft.test.js
// ─────────────────────────────────────────────────────────────────
//  Galerie NFT multi-reseaux : un NFT de Base (Polygon, Arbitrum,
//  Optimism) doit etre envoye sur SON reseau, jamais sur Ethereum.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { RESEAUX_NFT, marquerReseauNft, reseauEnvoiNft } = require('../lib/reseauNft');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');

function corpsDe(nom) {
  const debut = app.indexOf(`const ${nom} = useCallback(`);
  assert.ok(debut > 0, `${nom} introuvable dans App.js`);
  const fin = app.indexOf('}, [', debut);
  return app.slice(debut, fin);
}

test("l'envoi d'un NFT ne part jamais sur Ethereum par defaut", () => {
  const envoi = corpsDe('handleSendNft');
  assert.doesNotMatch(envoi, /network:\s*'ethereum'/, "signature ou diffusion forcee sur Ethereum");
  assert.match(envoi, /reseauEnvoiNft\(selectedNft\)/, "le reseau doit venir du NFT choisi");
});

test('la galerie note le reseau de chaque NFT recu', () => {
  const galerie = corpsDe('openNftGallery');
  assert.match(galerie, /marquerReseauNft\(/);
});

test('chaque NFT garde le reseau de sa liste', () => {
  const l = marquerReseauNft([{ contract: '0xabc', tokenId: '0x1' }, null, 'x'], 'base');
  assert.deepEqual(l, [{ contract: '0xabc', tokenId: '0x1', reseau: 'base' }]);
  assert.equal(reseauEnvoiNft(l[0]), 'base');
});

test('reseau inconnu ou absent : aucun envoi possible', () => {
  assert.deepEqual(marquerReseauNft([{ contract: '0xabc' }], 'solana'), []);
  assert.deepEqual(marquerReseauNft('pas une liste', 'base'), []);
  assert.equal(reseauEnvoiNft({ contract: '0xabc', tokenId: '0x1' }), null);
  assert.equal(reseauEnvoiNft({ reseau: '__proto__' }), null);
  assert.equal(reseauEnvoiNft(null), null);
});

test('les reseaux de la galerie sont ceux du serveur', () => {
  const serveur = fs.readFileSync(path.join(__dirname, '..', '..', 'crypto-wallet', 'src', 'routes', 'wallet.js'), 'utf8');
  const bloc = serveur.slice(serveur.indexOf('const ALCHEMY_NFT_SUBDOMAINS'), serveur.indexOf('};', serveur.indexOf('const ALCHEMY_NFT_SUBDOMAINS')));
  for (const r of RESEAUX_NFT) assert.match(bloc, new RegExp(`\\b${r}:`), `${r} absent du serveur`);
});
