'use strict';
// wallet-final/test/destinationSolana.lecture.test.js
// ─────────────────────────────────────────────────────────────────
//  PATCH-129 : getSolanaDestinationInfo (lib/wallet.js) + message de
//  lib/destinationSolana.js, de bout en bout, avec un reseau Solana simule.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const { Connection, PublicKey, Keypair } = require('@solana/web3.js');
const localWallet = require('../lib/wallet');
const { risqueDestinationSolana } = require('../lib/destinationSolana');

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

async function avecComptes(comptes, fn) {
  const vrai = Connection.prototype.getAccountInfo;
  Connection.prototype.getAccountInfo = async (cle) => comptes[cle.toBase58()] || null;
  try { return await fn(); } finally { Connection.prototype.getAccountInfo = vrai; }
}

test('SOL vers l\'adresse du jeton USDC : avertissement JETON', async () => {
  await avecComptes({ [USDC_MINT]: { owner: new PublicKey(SPL_TOKEN), executable: false, lamports: 1, data: Buffer.alloc(82) } }, async () => {
    const info = await localWallet.getSolanaDestinationInfo(USDC_MINT);
    assert.equal(info.compte.owner, SPL_TOKEN);
    assert.match(risqueDestinationSolana(info), /JETON/);
  });
});

test('portefeuille vide ordinaire : aucun avertissement', async () => {
  const dest = Keypair.generate().publicKey.toBase58();
  await avecComptes({}, async () => {
    const info = await localWallet.getSolanaDestinationInfo(dest);
    assert.deepEqual(info, { surCourbe: true, compte: null });
    assert.equal(risqueDestinationSolana(info), null);
  });
});

test('compte de jeton associe pas encore cree (adresse hors courbe) : avertissement', async () => {
  const proprietaire = Keypair.generate().publicKey;
  const [ata] = PublicKey.findProgramAddressSync(
    [proprietaire.toBuffer(), new PublicKey(SPL_TOKEN).toBuffer(), new PublicKey(USDC_MINT).toBuffer()],
    new PublicKey(ATA_PROGRAM),
  );
  await avecComptes({}, async () => {
    const info = await localWallet.getSolanaDestinationInfo(ata.toBase58());
    assert.equal(info.surCourbe, false);
    assert.match(risqueDestinationSolana(info), /pas de clé privée/);
  });
});
