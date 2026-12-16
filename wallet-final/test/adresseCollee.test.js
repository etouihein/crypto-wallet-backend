'use strict';
// Envoyer : « Coller » accepte l'adresse du reseau du jeton choisi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const wallet = require('../lib/wallet');
const { adresseEvmDepuisTexte } = require('../lib/adresseQr');
let adresseCollee;
try { ({ adresseCollee } = require('../lib/adresseCollee')); } catch { /* ancien code */ }

const EVM = '0x1234567890abcdef1234567890abcdef12345678';
const SOL = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
const BTC = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';

// Execute le VRAI gestionnaire du bouton « Coller », lu dans App.js.
async function coller(texte, jeton) {
  const m = /const pasteAddressFromClipboard = useCallback\((async \(\) => \{[\s\S]*?\n  \}), \[([^\]]*)\]\);/.exec(app);
  assert.ok(m, 'gestionnaire Coller introuvable');
  const vu = { adresse: null, messages: [], deps: m[2] };
  const env = {
    Clipboard: { getStringAsync: async () => texte }, sendToken: jeton, localWallet: wallet, adresseCollee, adresseEvmDepuisTexte,
    setSendAddress: (a) => { vu.adresse = a; }, showToast: (msg) => vu.messages.push(msg),
  };
  await new Function(...Object.keys(env), `return (${m[1]});`)(...Object.values(env))();
  return vu;
}

test('SOL choisi : adresse Solana collee (seule ou solana:...)', async () => {
  assert.equal((await coller(` ${SOL}\n`, 'SOL')).adresse, SOL);
  assert.equal((await coller(`solana:${SOL}?amount=1`, 'SOL')).adresse, SOL);
});

test('BTC choisi : adresse Bitcoin collee (seule ou bitcoin:...)', async () => {
  assert.equal((await coller(BTC, 'BTC')).adresse, BTC);
  assert.equal((await coller(`bitcoin:${BTC}?amount=0.1`, 'BTC')).adresse, BTC);
});

test('adresse d un autre reseau que le jeton choisi : refusee', async () => {
  for (const [texte, jeton] of [[EVM, 'SOL'], [EVM, 'BTC'], [SOL, 'BTC'], [BTC, 'SOL'], [SOL, 'ETH'], [BTC, 'USDC'], [`envoie a ${SOL}`, 'SOL'], ['', 'SOL'], ['bitcoin:', 'BTC']]) {
    const r = await coller(texte, jeton);
    assert.equal(r.adresse, null, `${texte} / ${jeton}`);
    assert.equal(r.messages.length, 1);
  }
});

test('jetons EVM : inchange, y compris la demande de paiement en jeton (PATCH-126)', async () => {
  assert.equal((await coller(EVM, 'ETH')).adresse, EVM);
  assert.equal((await coller(`ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48@1/transfer?address=${EVM}&uint256=1`, 'USDC')).adresse, EVM);
});

test('l avertissement « verifie l adresse collee » reste affiche, le jeton choisi est a jour', async () => {
  const r = await coller(SOL, 'SOL');
  assert.match(r.messages[0], /logiciel malveillant/);
  assert.match(r.deps, /\bsendToken\b/);
});
