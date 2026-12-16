'use strict';
// wallet-final/test/swap.minimum-recu.test.js
// ─────────────────────────────────────────────────────────────────
//  Fenetre « Confirme le swap » : le « Minimum reçu » affiche ne doit jamais
//  depasser celui du devis 0x (minBuyAmount). Sans reseau : devis simules.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateZeroXQuote } = require('../lib/swapSecurity');

const WALLET = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'; // compte #0 Hardhat
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const ROUTEUR = '0xDef1C0ded9bec7F1a1670819833240f027b25EfF';
const UN_ETH = '1000000000000000000';

const minimum = (surcharge) => {
  const r = validateZeroXQuote({
    quote: { sellToken: NATIVE, buyToken: USDC, sellAmount: UN_ETH, buyAmount: '3500000000', transaction: { to: ROUTEUR, data: '0x', value: UN_ETH }, ...surcharge },
    sellAddress: NATIVE, buyAddress: USDC, taker: WALLET, chainId: 1, slippageBps: 100, sellAmount: UN_ETH,
  });
  assert.equal(r.ok, true, r.errors.join(' / '));
  return r.minBuyAmount;
};

test('devis qui garantit moins que le slippage choisi -> le vrai minimum est affiche', () => {
  assert.equal(minimum({ minBuyAmount: '2000000000' }), '2000000000');
  assert.equal(minimum({ minBuyAmount: '0' }), '0');
});

test('devis qui garantit plus que notre calcul -> on garde le plus prudent', () => {
  assert.equal(minimum({ minBuyAmount: '3490000000' }), '3465000000');
});

test('minimum absent ou illisible -> calcul local, sans planter', () => {
  for (const minBuyAmount of [undefined, null, '', 'beaucoup', {}]) assert.equal(minimum({ minBuyAmount }), '3465000000');
});
