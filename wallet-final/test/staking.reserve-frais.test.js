'use strict';
// wallet-final/test/staking.reserve-frais.test.js
// ─────────────────────────────────────────────────────────────────
//  Staking Solana (lib/wallet.js createAndDelegateStake) : il doit rester
//  sur le wallet le minimum du compte + les frais pour DESACTIVER puis
//  RETIRER le stake plus tard. Avant le 09/12/2026, un stake de presque
//  tout le solde etait signe : refuse par le reseau (message
//  incomprehensible) ou, s'il vidait le wallet a 0, SOL bloque dans le
//  stake faute de pouvoir payer les frais de retrait. Reseau simule.
//
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const { verifierReserveStake, FRAIS_SIGNATURE_LAMPORTS } = require('../lib/loyerSolana');

const LOYER_COMPTE = 890_880;      // minimum d'un wallet (compte sans donnees)
const LOYER_STAKE = 2_282_880;     // reserve d'un compte de stake
const A_GARDER = LOYER_COMPTE + 2 * FRAIS_SIGNATURE_LAMPORTS;

test('reserve stake : un stake raisonnable est accepte', () => {
  assert.equal(verifierReserveStake({
    soldeLamports: 5_000_000_000, montantLamports: 1_500_000_000,
    loyerStakeLamports: LOYER_STAKE, loyerMinLamports: LOYER_COMPTE,
  }), null);
});

test('reserve stake : vider le wallet a 0 est refuse (retrait impossible ensuite)', () => {
  const solde = 2_000_000_000;
  const montant = solde - LOYER_STAKE - FRAIS_SIGNATURE_LAMPORTS; // reste exactement 0
  const msg = verifierReserveStake({ soldeLamports: solde, montantLamports: montant, loyerStakeLamports: LOYER_STAKE, loyerMinLamports: LOYER_COMPTE });
  assert.match(msg, /Garde au moins/);
});

test('reserve stake : laisser moins que le minimum + 2 frais est refuse, avec le maximum possible', () => {
  const solde = 2_000_000_000;
  const max = solde - LOYER_STAKE - FRAIS_SIGNATURE_LAMPORTS - A_GARDER;
  assert.equal(verifierReserveStake({ soldeLamports: solde, montantLamports: max, loyerStakeLamports: LOYER_STAKE, loyerMinLamports: LOYER_COMPTE }), null, 'pile le maximum : accepte');
  const msg = verifierReserveStake({ soldeLamports: solde, montantLamports: max + 1, loyerStakeLamports: LOYER_STAKE, loyerMinLamports: LOYER_COMPTE });
  assert.match(msg, /Stake au maximum 1\.996811 SOL/);
  assert.ok(msg.length < 200, 'message assez court pour etre affiche tel quel (lib/txErrors.js)');
});

test('reserve stake : solde trop petit pour tout stake -> fonds insuffisants', () => {
  const msg = verifierReserveStake({ soldeLamports: 3_000_000, montantLamports: 1, loyerStakeLamports: LOYER_STAKE, loyerMinLamports: LOYER_COMPTE });
  assert.match(msg, /insuffisants/);
});

test('reserve stake : reseau muet sur le minimum -> valeur par defaut, jamais de verification sautee', () => {
  const solde = 2_000_000_000;
  const montant = solde - LOYER_STAKE - FRAIS_SIGNATURE_LAMPORTS - 1000;
  assert.match(verifierReserveStake({ soldeLamports: solde, montantLamports: montant, loyerStakeLamports: LOYER_STAKE, loyerMinLamports: null }), /Garde au moins/);
});

// Chemin complet : createAndDelegateStake refuse AVANT de signer.
test('createAndDelegateStake : refuse de signer un stake qui viderait le wallet', async () => {
  const { Connection } = require('@solana/web3.js');
  const localWallet = require('../lib/wallet');
  const MNEMONIC = 'test test test test test test test test test test test junk';
  const VALIDATEUR = '8wyRx8JZMDqSsr55VMS3hBBDHJSuXSvrsmaXNqC3Cf9p';
  const P = Connection.prototype;
  const orig = { getBalance: P.getBalance, getLatestBlockhash: P.getLatestBlockhash, getMinimumBalanceForRentExemption: P.getMinimumBalanceForRentExemption };
  const SOLDE = 2_000_000_000;
  Connection.prototype.getBalance = async () => SOLDE;
  Connection.prototype.getLatestBlockhash = async () => ({ blockhash: 'GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi', lastValidBlockHeight: 1 });
  Connection.prototype.getMinimumBalanceForRentExemption = async (taille) => (taille === 0 ? LOYER_COMPTE : LOYER_STAKE);
  try {
    // 1,99771212 SOL : reste 0 apres loyer du compte de stake + frais.
    const tout = ((SOLDE - LOYER_STAKE - FRAIS_SIGNATURE_LAMPORTS) / 1e9).toFixed(9);
    await assert.rejects(
      localWallet.createAndDelegateStake({ mnemonic: MNEMONIC, votePubkey: VALIDATEUR, amountSol: tout }),
      /Garde au moins/);
    // Un stake raisonnable passe toujours.
    const ok = await localWallet.createAndDelegateStake({ mnemonic: MNEMONIC, votePubkey: VALIDATEUR, amountSol: '1' });
    assert.ok(ok.rawTx && ok.stakePubkey);
  } finally {
    Connection.prototype.getBalance = orig.getBalance;
    Connection.prototype.getLatestBlockhash = orig.getLatestBlockhash;
    Connection.prototype.getMinimumBalanceForRentExemption = orig.getMinimumBalanceForRentExemption;
  }
});
