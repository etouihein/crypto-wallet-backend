'use strict';
// Envoyer : une saisie modifiee pendant la verification (« Continuer ») ne
// passe jamais en confirmation sans etre verifiee a son tour.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { photoFormulaireEnvoi, formulaireEnvoiModifie } = require('../lib/envoiFige');

const A = '0x1111111111111111111111111111111111111111';
const B = '0x2222222222222222222222222222222222222222';
const base = { adresse: A, montant: '100', jeton: 'USDC', reseau: 'ethereum' };

test('saisie identique (casse et espaces de l adresse ignores) : pas de reverification', () => {
  const avant = photoFormulaireEnvoi(base);
  const apres = photoFormulaireEnvoi({ ...base, adresse: `  ${A.toUpperCase().replace('0X', '0x')} ` });
  assert.equal(formulaireEnvoiModifie(avant, apres), false);
});

test('adresse, montant, jeton ou reseau change : reverification obligatoire', () => {
  const avant = photoFormulaireEnvoi(base);
  for (const changement of [{ adresse: B }, { montant: '1000' }, { jeton: 'ETH' }, { reseau: 'bsc' }]) {
    assert.equal(formulaireEnvoiModifie(avant, photoFormulaireEnvoi({ ...base, ...changement })), true, JSON.stringify(changement));
  }
  assert.equal(formulaireEnvoiModifie(null, avant), true);
  assert.equal(formulaireEnvoiModifie(avant, undefined), true);
});

// App.js : apres chaque verification qui attend le reseau, la saisie est
// comparee AVANT de passer a l'ecran de confirmation.
const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = app.indexOf('const prepareSend = async');
const fin = app.indexOf('const alerteEnvoiIncertain');
const prepare = app.slice(debut, fin);

test('App.js : envoi EVM, adresse changee pendant la recherche de contrat = pas de confirmation', () => {
  assert.ok(debut > 0 && fin > debut);
  const getCode = prepare.indexOf('.getCode(sendAddress)');
  const confirm = prepare.indexOf("setSendStep('confirm')", getCode);
  assert.ok(getCode > 0 && confirm > getCode);
  assert.match(prepare.slice(getCode, confirm), /formulaireEnvoiModifie\(saisieVerifiee, saisieEnvoiRef\.current\)\)\s*\{[^}]*return;/);
});

test('App.js : envoi SOL, adresse changee pendant le controle de destination = pas de confirmation', () => {
  const info = prepare.indexOf('getSolanaDestinationInfo(sendAddress)');
  const confirm = prepare.indexOf("setSendStep('confirm')", info);
  assert.ok(info > 0 && confirm > info);
  assert.match(prepare.slice(info, confirm), /formulaireEnvoiModifie\(saisieVerifiee, saisieEnvoiRef\.current\)\)\s*\{[^}]*return;/);
});

test('App.js : la saisie verifiee est photographiee au debut, la saisie actuelle a chaque rendu', () => {
  assert.match(prepare, /const saisieVerifiee = photoFormulaireEnvoi\(\{ adresse: sendAddress, montant: sendAmount, jeton: sendToken, reseau: network \}\)/);
  assert.match(app, /saisieEnvoiRef\.current = photoFormulaireEnvoi\(\{ adresse: sendAddress, montant: sendAmount, jeton: sendToken, reseau: network \}\)/);
  // frais estimes pour une saisie depuis modifiee : ignores
  assert.match(prepare, /if \(!formulaireEnvoiModifie\(saisieVerifiee, saisieEnvoiRef\.current\)\) setSendFeeEstimate\(est\)/);
});
