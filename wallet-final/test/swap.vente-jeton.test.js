'use strict';
// wallet-final/test/swap.vente-jeton.test.js
// ─────────────────────────────────────────────────────────────────
//  Vendre de l'USDC/USDT : avec /swap/allowance-holder, 0x renvoie
//  transaction.to == issues.allowance.spender == AllowanceHolder (doc 0x,
//  « Contracts » et exemple de reponse de « Swap tokens with 0x Swap API »).
//  Jusqu'au 16/12/2026 ce devis normal etait rejete « pour ta securite » :
//  aucune vente de jeton necessitant une autorisation ne pouvait aboutir.
//  Sans reseau : devis simules, a la forme de l'exemple officiel.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const { ALLOWANCE_HOLDER, validateZeroXQuote } = require('../lib/swapSecurity');

const WALLET = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'; // compte #0 Hardhat
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const SETTLER = '0xDef1C0ded9bec7F1a1670819833240f027b25EfF';
const CENT_USDC = '100000000';

const iface = new ethers.utils.Interface(['function exec(address operator, address token, uint256 amount, address target, bytes data)']);
const appel = (token = USDC, montant = CENT_USDC) => iface.encodeFunctionData('exec', [SETTLER, token, montant, SETTLER, '0x1fff991f']);

function devis({ data = appel(), to = ALLOWANCE_HOLDER, spender = ALLOWANCE_HOLDER, chainId = 1 } = {}) {
  return {
    sellToken: USDC, buyToken: NATIVE, sellAmount: CENT_USDC, buyAmount: '28000000000000000', chainId,
    issues: { allowance: spender ? { actual: '0', spender } : null },
    transaction: { to, data, gas: '250000', value: '0' },
  };
}
const verifier = (quote, extra = {}) => validateZeroXQuote({
  quote, sellAddress: USDC, buyAddress: NATIVE, taker: WALLET, chainId: 1, slippageBps: 100, sellAmount: CENT_USDC, ...extra,
});

test('exec a bien le code 0x2213bc0b de l\'exemple officiel 0x', () => {
  assert.equal(appel().slice(0, 10), '0x2213bc0b');
});

test('vente USDC, devis 0x normal (transaction.to = AllowanceHolder = spender) -> accepte', () => {
  const r = verifier(devis());
  assert.equal(r.ok, true, r.errors.join(' / '));
});

test('vente USDC deja autorisee (pas d\'approbation a faire) -> accepte', () => {
  const r = verifier(devis({ spender: null }));
  assert.equal(r.ok, true, r.errors.join(' / '));
});

test('le swap prendrait un autre jeton du wallet -> rejete, meme sans approbation', () => {
  for (const spender of [ALLOWANCE_HOLDER, null]) {
    const r = verifier(devis({ data: appel(USDT), spender }));
    assert.equal(r.ok, false);
    assert.match(r.errors.join(' '), /autre token/);
  }
});

test('le swap prendrait plus que le montant demande -> rejete', () => {
  const r = verifier(devis({ data: appel(USDC, '100000001') }));
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /plus de tokens/);
});

test('appel AllowanceHolder illisible ou autre fonction -> rejete, sans planter', () => {
  for (const data of [undefined, null, 12, '0x', '0x2213bc0b00', `0xdeadbeef${appel().slice(10)}`]) {
    const q = devis(); q.transaction.data = data;
    assert.equal(verifier(q).ok, false, `data=${String(data)}`);
  }
});

test('approuver le Settler reste interdit', () => {
  assert.equal(verifier(devis({ to: SETTLER, spender: SETTLER })).ok, false);
});
