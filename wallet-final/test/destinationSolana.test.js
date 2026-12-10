'use strict';
// wallet-final/test/destinationSolana.test.js
// ─────────────────────────────────────────────────────────────────
//  Envoi de SOL (PATCH-129) : avertir quand la destination n'est pas un
//  portefeuille (jeton USDC, compte de jeton, programme, adresse sans cle).
//  Avant le 10/12/2026, l'app ne verifiait rien pour Solana
//  (setSendDestIsContract(false) en dur) : SOL perdus sans avertissement.
//  Sans reseau.  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { risqueDestinationSolana, PROGRAMME_SYSTEME } = require('../lib/destinationSolana');

const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

test('portefeuille ordinaire (deja utilise ou vide) : aucun avertissement', () => {
  assert.equal(risqueDestinationSolana({ surCourbe: true, compte: { owner: PROGRAMME_SYSTEME, executable: false } }), null);
  assert.equal(risqueDestinationSolana({ surCourbe: true, compte: null }), null);
});

test('adresse du jeton USDC (mint) ou d\'un compte de jeton : avertissement', () => {
  for (const owner of [SPL_TOKEN, TOKEN_2022]) {
    const msg = risqueDestinationSolana({ surCourbe: true, compte: { owner, executable: false } });
    assert.match(msg, /JETON/);
    assert.match(msg, /perdus/);
  }
  // compte de jeton associe : adresse hors courbe, possedee par le programme des jetons
  assert.match(risqueDestinationSolana({ surCourbe: false, compte: { owner: SPL_TOKEN, executable: false } }), /JETON/);
});

test('programme executable : avertissement', () => {
  assert.match(risqueDestinationSolana({ surCourbe: true, compte: { owner: 'BPFLoaderUpgradeab1e11111111111111111111111', executable: true } }), /PROGRAMME/);
});

test('compte d\'un autre programme : avertissement', () => {
  assert.match(risqueDestinationSolana({ surCourbe: false, compte: { owner: 'Stake11111111111111111111111111111111111111', executable: false } }), /programme Solana/);
});

test('adresse vide sans cle privee : avertissement ; coffre multisig deja utilise : rien', () => {
  assert.match(risqueDestinationSolana({ surCourbe: false, compte: null }), /pas de clé privée/);
  assert.equal(risqueDestinationSolana({ surCourbe: false, compte: { owner: PROGRAMME_SYSTEME, executable: false } }), null);
});

test('donnees absentes ou abimees : ne plante pas', () => {
  assert.equal(risqueDestinationSolana(), null);
  assert.equal(risqueDestinationSolana({}), null);
  assert.equal(risqueDestinationSolana({ compte: 'abime' }), null);
});

test('App.js : l\'envoi de SOL verifie la destination et affiche le message', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
  const debutSol = src.indexOf("if (sendToken === 'SOL') {\n      if (!localWallet.isValidSolanaAddress(sendAddress))");
  assert.ok(debutSol > 0, 'branche SOL de prepareSend introuvable');
  const brancheSol = src.slice(debutSol, src.indexOf("if (sendToken === 'BTC')", debutSol));
  assert.doesNotMatch(brancheSol, /setSendDestIsContract\(false\)/, 'la destination SOL ne doit plus etre declaree sure sans verification');
  assert.match(brancheSol, /risqueDestinationSolana\(await localWallet\.getSolanaDestinationInfo\(sendAddress\)\)/);
  assert.match(src, /typeof sendDestIsContract === 'string' \? sendDestIsContract/);
});

test('lib/wallet.js : getSolanaDestinationInfo exporte (lecture seule)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'wallet.js'), 'utf8');
  assert.match(src, /async function getSolanaDestinationInfo\(address\)/);
  assert.match(src, /PublicKey\.isOnCurve\(cle\.toBytes\(\)\)/);
  assert.match(src, /\n  getSolanaDestinationInfo,\n/);
});
