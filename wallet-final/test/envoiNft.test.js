'use strict';
// wallet-final/test/envoiNft.test.js
// ─────────────────────────────────────────────────────────────────
//  Envoi d'un NFT : controle d'adresse piegee et confirmation AVANT la
//  signature, comme pour l'envoi de crypto. Un NFT envoye est definitif.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { verifierEnvoiNft } = require('../lib/envoiNft');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const MOI = '0x1111111111111111111111111111111111111111';
const AMI = '0xabcdef0000000000000000000000000000123456';
const SOSIE = '0xabcdef9999999999999999999999999999123456';
const AUTRE = '0x2222222222222222222222222222222222222222';
const NFT = { contract: '0x3333333333333333333333333333333333333333', tokenId: '0x1', title: 'Chat #1' };

function corpsHandleSendNft() {
  const debut = app.indexOf('const handleSendNft = useCallback(');
  assert.ok(debut > 0, 'handleSendNft introuvable');
  return app.slice(debut, app.indexOf('}, [selectedNft', debut));
}

test('adresse sosie d une adresse connue -> alerte adresse piegee', () => {
  const r = verifierEnvoiNft({ destination: SOSIE, nft: NFT, walletAddr: MOI, adressesConnues: [AMI, MOI] });
  assert.equal(r.erreur, undefined);
  assert.equal(r.piegee, true);
  assert.match(r.alerte.titre, /piégée/);
  assert.match(r.alerte.message, /0xabcdef…123456/);
});

test('adresse ordinaire -> confirmation avec le NFT et l adresse', () => {
  const r = verifierEnvoiNft({ destination: ` ${AUTRE} `, nft: NFT, walletAddr: MOI, adressesConnues: [AMI] });
  assert.equal(r.piegee, false);
  assert.match(r.alerte.message, /Chat #1/);
  assert.match(r.alerte.message, /0x222222…222222/);
});

test('adresse du contrat, propre adresse ou invalide -> refus', () => {
  assert.match(verifierEnvoiNft({ destination: NFT.contract.toUpperCase().replace('0X', '0x'), nft: NFT, walletAddr: MOI }).erreur, /contrat/);
  assert.match(verifierEnvoiNft({ destination: MOI, nft: NFT, walletAddr: MOI }).erreur, /ce wallet/);
  assert.match(verifierEnvoiNft({ destination: '0x123', nft: NFT, walletAddr: MOI }).erreur, /pas valide/);
  assert.match(verifierEnvoiNft({ destination: undefined, nft: NFT }).erreur, /pas valide/);
});

test('handleSendNft verifie et demande confirmation avant de signer', () => {
  const corps = corpsHandleSendNft();
  const verif = corps.indexOf('verifierEnvoiNft(');
  const confirmation = corps.indexOf('confirme !== true');
  const signature = corps.indexOf('signNftTransferTx(');
  assert.ok(verif > 0, 'aucun controle de l adresse (adresse piegee, contrat)');
  assert.ok(confirmation > verif && signature > confirmation, 'la signature doit venir apres la confirmation');
  assert.match(app, /onPress=\{\(\) => handleSendNft\(false\)\}/, 'le bouton ne doit pas passer l evenement comme confirmation');
});
