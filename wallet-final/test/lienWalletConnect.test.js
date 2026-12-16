'use strict';
// Lien de connexion WalletConnect (wc:...) recu au lancement de l'app ou du
// site. Ces tests executent le VRAI code lu dans App.js (handleWcConnect et
// les effets « Deep links entrants ») avec un mini-moteur d'effets.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { extraireLienWalletConnect } = require('../lib/lienWalletConnect');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = app.indexOf('  const handleWcConnect = useCallback(');
const fin = app.indexOf('  const handleWcApproveProposal', debut);
const corps = app.slice(debut, fin);

const LIEN = 'wc:aaaa@2?expiryTimestamp=1900000000&relay-protocol=irn&symKey=bbbb';
const AUTRE = 'wc:cccc@2?relay-protocol=irn&symKey=dddd';

function demarrer({ url, os = 'web' }) {
  const etat = { wcUri: '', isUnlocked: false, unlockedPrivateKey: null, walletAddr: '0xabc' };
  const cases = []; let i = 0; let arendre = false;
  const memeDeps = (a, b) => a && b && a.length === b.length && a.every((v, k) => Object.is(v, b[k]));
  const useState = (v) => { const k = i++; if (!(k in cases)) cases[k] = v; return [cases[k], (n) => { if (!Object.is(cases[k], n)) { cases[k] = n; arendre = true; } }]; };
  const useCallback = (f, d) => { const k = i++; if (!cases[k] || !memeDeps(cases[k].d, d)) cases[k] = { f, d }; return cases[k].f; };
  let aLancer = [];
  const useEffect = (f, d) => { const k = i++; if (!cases[k] || !memeDeps(cases[k].d, d)) { const avant = cases[k]; cases[k] = { d }; aLancer.push(() => { avant?.menage?.(); cases[k].menage = f(); }); } };
  const appairages = []; const historique = []; let ecouteur = null;
  const fenetre = { location: { pathname: '/' }, history: { replaceState: (_a, _b, u) => historique.push(u) } };
  const commun = {
    useState, useCallback, useEffect, extraireLienWalletConnect, Platform: { OS: os }, window: fenetre,
    walletConnect: { pairWithUri: async (u) => { appairages.push({ u, deverrouille: etat.isUnlocked }); } },
    humanizeTxError: (e) => e.message, setWcConnecting: () => {}, setWcError: () => {},
    setWcUri: (v) => { if (etat.wcUri !== v) { etat.wcUri = v; arendre = true; } },
    Linking: { getInitialURL: async () => url, addEventListener: (_n, f) => { ecouteur = f; return { remove: () => { if (ecouteur === f) ecouteur = null; } }; } },
  };
  const rendre = () => {
    i = 0; aLancer = [];
    const env = { ...commun, ...etat };
    new Function(...Object.keys(env), corps)(...Object.values(env));
    aLancer.forEach((f) => f());
  };
  const calme = async () => { for (let n = 0; n < 12; n += 1) { await new Promise((r) => setImmediate(r)); if (arendre) { arendre = false; rendre(); } } };
  const changer = async (c) => { Object.assign(etat, c); rendre(); await calme(); };
  rendre();
  return { etat, appairages, historique, calme, changer, ouvrir: async (u) => { ecouteur({ url: u }); await calme(); } };
}
const OUVERT = { isUnlocked: true, unlockedPrivateKey: '0x1' };

test('le code est trouve dans App.js', () => { assert.ok(debut > 0 && fin > debut); });

test('lien recu wallet verrouille : la connexion attend le deverrouillage (sinon la demande du site est perdue)', async () => {
  const s = demarrer({ url: `https://nexiawallet.com/?uri=${encodeURIComponent(LIEN)}` });
  await s.calme();
  assert.equal(s.appairages.length, 0);
  await s.changer(OUVERT);
  assert.deepEqual(s.appairages, [{ u: LIEN, deverrouille: true }]);
});

test("le lien ne sert qu'une fois : taper dans le champ « wc: » ou reverrouiller ne le relance pas et n'efface pas la saisie", async () => {
  const s = demarrer({ url: LIEN, os: 'ios' });
  await s.changer(OUVERT);
  await s.changer({ wcUri: 'w' });
  await s.changer({ wcUri: AUTRE });
  await s.changer({ isUnlocked: false, unlockedPrivateKey: null });
  await s.changer(OUVERT);
  assert.equal(s.appairages.length, 1);
  assert.equal(s.etat.wcUri, AUTRE);
});

test("site web : la cle de connexion est retiree de la barre d'adresse ; un autre lien n'y touche pas", async () => {
  const s = demarrer({ url: `https://nexiawallet.com/?uri=${encodeURIComponent(LIEN)}` });
  await s.calme();
  assert.deepEqual(s.historique, ['/']);
  const autre = demarrer({ url: 'https://nexiawallet.com/?ref=ABCD1234' });
  await autre.changer(OUVERT);
  assert.deepEqual([autre.historique, autre.appairages], [[], []]);
});

test('lien recu pendant que le wallet est ouvert : connexion tout de suite', async () => {
  const s = demarrer({ url: null, os: 'android' });
  await s.changer(OUVERT);
  await s.ouvrir(`nexiawallet://wc?uri=${encodeURIComponent(AUTRE)}`);
  assert.deepEqual(s.appairages.map((a) => a.u), [AUTRE]);
});

test('extraction du lien : formes acceptees et refusees', () => {
  assert.equal(extraireLienWalletConnect(` ${LIEN} `), LIEN);
  assert.equal(extraireLienWalletConnect(`nexiawallet://wc?uri=${encodeURIComponent(LIEN)}#x`), LIEN);
  for (const non of [null, undefined, 12, '', 'https://nexiawallet.com/', 'https://nexiawallet.com/?uri=https%3A%2F%2Fpiege.com', 'https://nexiawallet.com/?uri=%E0%A4%A']) {
    assert.equal(extraireLienWalletConnect(non), null, String(non));
  }
});
