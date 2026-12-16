'use strict';
// wallet-final/test/sortieSolana.test.js
// ─────────────────────────────────────────────────────────────────
//  Echange qui part de SOL (LI.FI) : les SOL qui quittent le wallet sont
//  mesures par simulation et compares a la saisie AVANT d'afficher/signer.
//  Sans reseau : le noeud Solana est simule.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, Transaction } = require('@solana/web3.js');

const MOI = 'oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96';
const AUTRE = '8wyRx8JZMDqSsr55VMS3hBBDHJSuXSvrsmaXNqC3Cf9p';
const BLOCKHASH = 'GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi';
const SYSTEME = '11111111111111111111111111111111';
const SOL = 1_000_000_000;

// Charge a l'interieur des tests : sur l'ancien code, chaque test echoue
// pour sa propre raison.
const lib = () => require('../lib/sortieSolana');
const sim = (avant, apres, owner = SYSTEME) => ({ soldeAvant: avant, erreur: null, compte: { lamports: apres, owner } });

function devisBase64({ ancien = false } = {}) {
  const payeur = new PublicKey(MOI);
  const ix = SystemProgram.transfer({ fromPubkey: payeur, toPubkey: new PublicKey(AUTRE), lamports: SOL });
  if (ancien) return new Transaction({ recentBlockhash: BLOCKHASH, feePayer: payeur }).add(ix).serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  const message = new TransactionMessage({ payerKey: payeur, recentBlockhash: BLOCKHASH, instructions: [ix] }).compileToV0Message();
  return Buffer.from(new VersionedTransaction(message).serialize()).toString('base64');
}

// Lecture du code de l'app.
const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const i = src.indexOf('const fetchCrossQuoteForConfirm = async');
const devis = src.slice(i, src.indexOf('const alerteEchangeIncertain', i));

test('app : un depart SOL est simule et compare a la saisie avant d\'afficher le devis', () => {
  assert.ok(i > 0 && devis.length > 100, 'fetchCrossQuoteForConfirm introuvable');
  const verif = devis.indexOf('verifierSortieSolana(');
  assert.ok(verif > 0, 'aucun controle des SOL qui sortent du wallet');
  assert.ok(devis.indexOf('if (errors.length) throw') > verif, 'le rejet doit suivre le controle');
  assert.ok(devis.indexOf('setSwapQuoteConfirm(') > verif, 'le controle doit preceder l\'affichage');
  assert.match(devis.slice(verif), /requestedLamports: montantUnites/);
});

test('devis normal : 1 SOL + frais et loyer -> accepte, montant exact', () => {
  const r = lib().verifierSortieSolana({ simulation: sim(5 * SOL, 4 * SOL - 4_100_000), requestedLamports: String(SOL) });
  assert.deepEqual(r, { errors: [], verifie: true, sortieLamports: SOL + 4_100_000 });
});

test('devis qui ferait sortir 5 SOL au lieu de 1 -> refuse', () => {
  const { verifierSortieSolana } = lib();
  assert.match(verifierSortieSolana({ simulation: sim(5 * SOL, 0), requestedLamports: String(SOL) }).errors.join(' '), /5 SOL .* demandé 1 SOL/);
  // Compte entierement vide : le noeud rend null.
  assert.equal(verifierSortieSolana({ simulation: { soldeAvant: 5 * SOL, erreur: null, compte: null }, requestedLamports: String(SOL) }).errors.length, 1);
});

test('limite exacte de la marge (3 % + 0,03 SOL)', () => {
  const { verifierSortieSolana } = lib();
  const plafond = SOL + 30_000_000 + 30_000_000;
  assert.equal(verifierSortieSolana({ simulation: sim(5 * SOL, 5 * SOL - plafond), requestedLamports: String(SOL) }).errors.length, 0);
  assert.equal(verifierSortieSolana({ simulation: sim(5 * SOL, 5 * SOL - plafond - 1), requestedLamports: String(SOL) }).errors.length, 1);
});

test('compte confie a un programme (assign) -> refuse meme si le montant est bon', () => {
  const r = lib().verifierSortieSolana({ simulation: sim(5 * SOL, 4 * SOL, AUTRE), requestedLamports: String(SOL) });
  assert.match(r.errors.join(' '), /contrôle de ton compte/);
});

test('simulation en echec -> refuse ; noeud muet ou reponse incomplete -> « non verifie », pas de blocage', () => {
  const { verifierSortieSolana } = lib();
  assert.match(verifierSortieSolana({ simulation: { soldeAvant: SOL, erreur: { InstructionError: [0, 'Custom'] } }, requestedLamports: '1000' }).errors.join(' '), /échouerait/);
  for (const simulation of [null, { soldeAvant: SOL, erreur: null, compte: undefined }, { soldeAvant: 'x', erreur: null, compte: { lamports: 1 } }]) {
    const r = verifierSortieSolana({ simulation, requestedLamports: '1000' });
    assert.deepEqual([r.errors, r.verifie], [[], false]);
  }
  assert.equal(verifierSortieSolana({ simulation: null, requestedLamports: 'abc' }).errors.length, 1);
});

test('simulation : la transaction recue est envoyee au noeud sans signature, pour les deux formats', async () => {
  for (const ancien of [false, true]) {
    const vus = [];
    const connection = {
      getBalance: async (cle) => { vus.push(cle.toBase58()); return 5 * SOL; },
      simulateTransaction: async (tx, options) => { vus.push(tx.message.staticAccountKeys.length, options); return { value: { err: null, accounts: [{ lamports: 4 * SOL, owner: SYSTEME }] } }; },
    };
    const r = await lib().simulerSortieSolana({ connection, base64Tx: devisBase64({ ancien }), address: MOI });
    assert.deepEqual(r, { soldeAvant: 5 * SOL, erreur: null, compte: { lamports: 4 * SOL, owner: SYSTEME } });
    assert.equal(vus[0], MOI);
    assert.equal(vus[2].sigVerify, false);
    assert.deepEqual(vus[2].accounts.addresses, [MOI]);
  }
});

test('simulation : noeud en erreur, bloque, ou devis illisible -> null, jamais d\'exception', async () => {
  const { simulerSortieSolana } = lib();
  const base64Tx = devisBase64();
  const enErreur = { getBalance: async () => { throw new Error('503'); } };
  const bloque = { getBalance: () => new Promise(() => {}) };
  assert.equal(await simulerSortieSolana({ connection: enErreur, base64Tx, address: MOI }), null);
  assert.equal(await simulerSortieSolana({ connection: bloque, base64Tx, address: MOI, delaiMs: 20 }), null);
  assert.equal(await simulerSortieSolana({ connection: bloque, base64Tx: 'zz', address: MOI }), null);
});
