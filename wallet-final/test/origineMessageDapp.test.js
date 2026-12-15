'use strict';
// Navigateur dApp : une demande est etiquetee avec le cadre qui l'a VRAIMENT
// envoyee (event.nativeEvent.url), plus avec la page affichee.
// Faille : un cadre d'un autre site (publicite, widget) integre dans une vraie
// dApp pouvait demander une transaction annoncee au nom de la dApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { origineMessageDapp } = require('../lib/origineMessageDapp');

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const entre = (debut, fin) => { const i = src.indexOf(debut); assert.ok(i >= 0, debut); return src.slice(i, src.indexOf(fin, i + debut.length)); };

test('message de la page affichee : origine de la page', () => {
  assert.deepEqual(origineMessageDapp('https://app.uniswap.org/#/swap', 'https://app.uniswap.org/'), { ignorer: false, origine: 'https://app.uniswap.org' });
  // Android donne seulement l'origine de l'expediteur (sourceOrigin)
  assert.deepEqual(origineMessageDapp('https://app.uniswap.org', 'https://app.uniswap.org/swap?x=1'), { ignorer: false, origine: 'https://app.uniswap.org' });
});

test("cadre d'un autre site dans la page : message ignore, jamais etiquete au nom de la page", () => {
  assert.deepEqual(origineMessageDapp('https://pub-piegee.com/banniere', 'https://app.uniswap.org/'), { ignorer: true, origine: '' });
  assert.deepEqual(origineMessageDapp('https://evil.app.uniswap.org.attaque.io', 'https://app.uniswap.org/'), { ignorer: true, origine: '' });
});

test("navigation en cours : la page qui part n'est pas etiquetee avec le site d'arrivee", () => {
  // la page affichee vient de passer a uniswap, mais le message vient encore de piege.com
  assert.equal(origineMessageDapp('https://piege.com/', 'https://app.uniswap.org/').ignorer, true);
});

test('cadre ou page sans HTTPS : aucune confiance', () => {
  assert.equal(origineMessageDapp('about:blank', 'https://app.uniswap.org/').origine, '');
  assert.equal(origineMessageDapp('data:text/html,x', 'https://app.uniswap.org/').origine, '');
  assert.equal(origineMessageDapp('https://app.uniswap.org/', 'http://app.uniswap.org/').origine, '');
});

test("adresse de l'expediteur absente (ancien composant) : ancien comportement", () => {
  assert.deepEqual(origineMessageDapp(undefined, 'https://app.uniswap.org/x'), { ignorer: false, origine: 'https://app.uniswap.org' });
  assert.deepEqual(origineMessageDapp('', 'https://app.uniswap.org/x'), { ignorer: false, origine: 'https://app.uniswap.org' });
  assert.deepEqual(origineMessageDapp({ objet: 1 }, 'https://app.uniswap.org/x'), { ignorer: false, origine: 'https://app.uniswap.org' });
  assert.deepEqual(origineMessageDapp(undefined, null), { ignorer: false, origine: '' });
});

test("App.js : handleDappMessage lit l'expediteur natif (nativeEvent.url) et ignore les autres cadres avant tout traitement", () => {
  const h = entre('const handleDappMessage = useCallback', 'const handleDappBridgeApprove');
  const lecture = h.indexOf('origineMessageDapp(event?.nativeEvent?.url');
  const ignore = h.indexOf('if (ignorer) return;');
  const premiereReponse = h.indexOf('dappBridgeRespond(');
  assert.ok(lecture > 0, 'origineMessageDapp(event.nativeEvent.url, ...) utilise');
  assert.ok(ignore > lecture && premiereReponse > ignore, 'message ignore avant toute reponse (eth_accounts compris)');
  assert.doesNotMatch(h, /const origin = dappTrustedOrigin\(\)/, "l'origine ne vient plus de la seule page affichee");
});
