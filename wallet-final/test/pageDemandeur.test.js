'use strict';
// Navigateur dApp : « Signer » ne fait rien si la page affichee n'est plus
// celle qui a fait la demande. Faille : la signature (ou l'adresse, ou le
// numero de transaction) etait remise a la page affichee au moment du clic,
// meme si elle appartenait a un autre site.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pageInchangee, MESSAGE_PAGE_CHANGEE } = require('../lib/pageDemandeur');

const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const entre = (debut, fin) => { const i = src.indexOf(debut); assert.ok(i >= 0, debut); return src.slice(i, src.indexOf(fin, i + debut.length)); };

test('meme site (autre chemin) : la signature peut continuer', () => {
  assert.equal(pageInchangee('https://app.uniswap.org', 'https://app.uniswap.org/#/swap?x=1'), true);
});

test('la page est partie sur un autre site : refus', () => {
  assert.equal(pageInchangee('https://app.uniswap.org', 'https://autre-site.io/'), false);
  assert.equal(pageInchangee('https://app.uniswap.org', 'https://app.uniswap.org.piege.io/'), false);
  assert.equal(pageInchangee('https://app.uniswap.org', 'about:blank'), false);
  assert.equal(pageInchangee('https://app.uniswap.org', 'http://app.uniswap.org/'), false);
  assert.equal(pageInchangee('https://app.uniswap.org', null), false);
  assert.equal(pageInchangee('', 'https://app.uniswap.org/'), false);
  assert.match(MESSAGE_PAGE_CHANGEE, /rien n'a été signé/);
});

test('App.js : handleDappBridgeApprove verifie la page AVANT toute signature, connexion ou reponse', () => {
  const h = entre('const handleDappBridgeApprove = useCallback', 'const handleDappBridgeReject');
  const garde = h.indexOf('pageInchangee(origin, dappDisplayUrl');
  const arret = h.indexOf('setDappBridgeError(MESSAGE_PAGE_CHANGEE);\n      return;');
  assert.ok(garde > 0, 'controle de la page present');
  assert.ok(arret > garde, 'arret si la page a change');
  for (const etape of ['setDappConnectedOrigins(', 'executeSessionRequest(', 'dappBridgeRespond(']) {
    assert.ok(h.indexOf(etape) > arret, `${etape} apres le controle`);
  }
});
