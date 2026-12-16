'use strict';
// Envoyer : appuyer sur « Continuer » avec une adresse piegee (sosie d'une
// adresse connue) doit BLOQUER et demander une confirmation explicite.
//
// Avant le 16/12/2026, le bouton etait onPress={prepareSend} : React Native
// passe l'evenement d'appui en premier argument, donc `forcePoison` valait
// toujours « vrai » et l'alerte bloquante ne s'affichait jamais.
//
// Ces tests executent le VRAI code de prepareSend et du bouton, lus dans
// App.js, avec un ecran et un reseau simules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { looksLikePoisonedAddress } = require('../lib/addressSafety');
const fige = require('../lib/envoiFige');
const { erreurMontantEnvoi } = require('../lib/montantEnvoi');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');

const CONNUE = '0x1234567890abcdef1234567890abcdef12345678';
const SOSIE = '0x123456ffffffffffffffffffffffffffff345678';
const AUTRE = '0x9999999999999999999999999999999999999999';

// Source de prepareSend, et l'expression onPress du bouton « Continuer ».
const debut = app.indexOf('const prepareSend = async');
const fin = app.indexOf('// Étape 2 : déclenchée depuis', debut);
const source = app.slice(debut, fin);
const bouton = /onPress=\{([^\n]+)\}>\s*<Text style=\{st\.green_btn_txt\}>Continuer<\/Text>/.exec(app.slice(app.indexOf('const renderSend = ')));

function ecran({ adresse, recentes = [CONNUE] }) {
  const etat = { alertes: [], etape: 'form', confirmeePour: '' };
  const env = {
    sendAddress: adresse, sendAmount: '0.1', sendToken: 'ETH', network: 'ethereum', nativeSymbol: 'ETH',
    recentAddresses: recentes.map((address) => ({ address, label: '' })), addressBook: [],
    walletAddr: AUTRE, solanaAddr: '', bitcoinAddr: '', walletBalance: '5', tokens: {},
    sendPoisonConfirmedFor: '', setSendPoisonConfirmedFor: (v) => { etat.confirmeePour = v; },
    looksLikePoisonedAddress, erreurMontantEnvoi, ...fige,
    saisieEnvoiRef: { current: fige.photoFormulaireEnvoi({ adresse, montant: '0.1', jeton: 'ETH', reseau: 'ethereum' }) },
    showAlert: (titre, message, boutons) => etat.alertes.push({ titre, message, boutons }),
    showToast: () => {}, localWallet: { getProvider: () => ({ getCode: async () => '0x' }), estimateSendFee: async () => ({}) },
    setSendDestIsContract: () => {}, setSendNetworkLocked: () => {}, setSendStep: (v) => { etat.etape = v; },
    setSendFeeLoading: () => {}, setSendFeeEstimate: () => {}, setSendGasTier: () => {}, console: { warn: () => {} },
  };
  const f = new Function(...Object.keys(env), `${source}\nreturn { prepareSend, appuyer: ${bouton[1]} };`);
  return { etat, ...f(...Object.values(env)) };
}
// Ce que React Native passe a onPress.
const EVENEMENT = { type: 'press', nativeEvent: {}, preventDefault() {} };

test('le bouton Continuer et prepareSend sont trouves dans App.js', () => {
  assert.ok(debut > 0 && fin > debut);
  assert.ok(bouton, 'bouton Continuer introuvable');
});

test('Continuer avec une adresse piegee : alerte bloquante, pas d ecran de confirmation', async () => {
  const e = ecran({ adresse: SOSIE });
  await e.appuyer(EVENEMENT);
  assert.equal(e.etat.etape, 'form');
  assert.equal(e.etat.alertes.length, 1);
  assert.match(e.etat.alertes[0].titre, /piégée/);
});

test('un evenement recu par prepareSend ne vaut jamais une confirmation', async () => {
  const e = ecran({ adresse: SOSIE });
  await e.prepareSend(EVENEMENT);
  assert.equal(e.etat.etape, 'form');
  assert.equal(e.etat.alertes.length, 1);
});

test('« J ai verifie chaque caractere, continuer » : l envoi passe en confirmation', async () => {
  const e = ecran({ adresse: SOSIE });
  await e.appuyer(EVENEMENT);
  e.etat.alertes[0].boutons[1].onPress();
  await new Promise((r) => setImmediate(r));
  assert.equal(e.etat.confirmeePour, SOSIE);
  assert.equal(e.etat.etape, 'confirm');
});

test('adresse connue ou sans ressemblance : pas d alerte', async () => {
  for (const adresse of [CONNUE, '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd']) {
    const e = ecran({ adresse });
    await e.appuyer(EVENEMENT);
    assert.equal(e.etat.alertes.length, 0);
    assert.equal(e.etat.etape, 'confirm');
  }
});
