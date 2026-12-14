'use strict';

// PATCH-132 : un échange entre écosystèmes (/swap/cross-quote) qui part d'un
// jeton (USDC, USDT…) était enregistré comme un pont d'ETH natif : jeton de
// départ, jeton d'arrivée et jeton de la commission attendue = ETH. La
// commission LI.FI est pourtant prélevée dans le jeton de départ : le
// rapprochement automatique (même jeton) ne trouvait jamais le devis, et le
// solde de l'adresse de collecte ne suivait pas ce jeton.

const test = require('node:test');
const assert = require('node:assert/strict');
const { openRevenueDb } = require('../src/revenue/db');
const { recordBridgeQuote } = require('../src/revenue/intents');
const { reconcile } = require('../src/revenue/reconcile');
const { NATIVE_TOKEN } = require('../src/revenue/chains');

const SECRET = 's'.repeat(40);
const USER = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
const LIFI = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const SOL_LIFI = '11111111111111111111111111111111';
const SOLANA = 1151111081099710;

// Forme d'un devis LI.FI : action.fromToken / action.toToken.
function devisCross({ fromAddress, toAddress, fromChainId = 1, toChainId = SOLANA }) {
  return {
    action: {
      fromChainId, toChainId,
      fromToken: { address: fromAddress, symbol: 'USDC', decimals: 6 },
      toToken: { address: toAddress, symbol: 'SOL', decimals: 9 },
    },
    estimate: { toAmount: '520000000' },
    transactionRequest: { to: LIFI, data: '0xcafe02' },
  };
}

test('échange USDC -> SOL : le jeton de départ et celui de la commission sont USDC, pas ETH', () => {
  const db = openRevenueDb(':memory:');
  const id = recordBridgeQuote(db, {
    fromChain: 1, toChain: SOLANA, fromAddress: USER, fromAmount: '100000000', // 100 USDC
    quote: devisCross({ fromAddress: USDC, toAddress: SOL_LIFI }), fee: 0.0025, now: 1000, secret: SECRET,
  });
  const row = db.prepare('SELECT * FROM quote_events WHERE id = ?').get(id);
  assert.equal(row.token_in, USDC.toLowerCase());
  assert.equal(row.expected_fee_token, USDC.toLowerCase());
  assert.equal(row.expected_fee_amount, '250000'); // 0,25 USDC
  // Adresse Solana : la casse fait partie de l'adresse, elle est gardée telle quelle.
  assert.equal(row.token_out, SOL_LIFI);
  db.close();
});

test('la commission USDC reçue est rattachée au devis USDC (rapprochement automatique)', () => {
  const db = openRevenueDb(':memory:');
  const quoteId = recordBridgeQuote(db, {
    fromChain: 1, toChain: SOLANA, fromAddress: USER, fromAmount: '100000000',
    quote: devisCross({ fromAddress: USDC, toAddress: SOL_LIFI }), fee: 0.0025, now: 1_000_000, secret: SECRET,
  });
  db.prepare(`INSERT INTO inbound_transfers
    (chain_id, tx_hash, kind, sub_index, block_number, block_time, from_address, token_address, token_symbol, token_decimals, amount_raw, indexed_at, classification, classification_reason)
    VALUES (1, '0xabc', 'erc20', '3', 100, ?, ?, ?, 'USDC', 6, '250000', 0, 'bridge_fee', 'lifi_diamond')`)
    .run(Math.floor(1_000_000 / 1000) + 60, LIFI.toLowerCase(), USDC.toLowerCase());
  const result = reconcile(db);
  assert.equal(result.heuristic, 1);
  assert.equal(db.prepare('SELECT quote_id FROM inbound_transfers').get().quote_id, quoteId);
  db.close();
});

test('pont ETH natif (devis sans action, ou jeton 0xeeee…) : inchangé, tout reste en natif', () => {
  const db = openRevenueDb(':memory:');
  const sansAction = recordBridgeQuote(db, {
    fromChain: 1, toChain: 42161, fromAddress: USER, fromAmount: '1000000000000000',
    quote: { estimate: { toAmount: '995000000000000' }, transactionRequest: { to: LIFI, data: '0xcafe01' } },
    fee: 0.0025, now: 1000, secret: SECRET,
  });
  const avecEeee = recordBridgeQuote(db, {
    fromChain: 1, toChain: 42161, fromAddress: USER, fromAmount: '1000000000000000',
    quote: devisCross({ fromAddress: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', toAddress: NATIVE_TOKEN, toChainId: 42161 }),
    fee: 0.0025, now: 1000, secret: SECRET,
  });
  for (const id of [sansAction, avecEeee]) {
    const row = db.prepare('SELECT * FROM quote_events WHERE id = ?').get(id);
    assert.equal(row.token_in, NATIVE_TOKEN);
    assert.equal(row.token_out, NATIVE_TOKEN);
    assert.equal(row.expected_fee_token, NATIVE_TOKEN);
    assert.equal(row.expected_fee_amount, '2500000000000');
  }
  db.close();
});

test('un devis abîmé (adresse de jeton qui n\'est pas une chaîne) retombe sur le natif sans planter', () => {
  const db = openRevenueDb(':memory:');
  const id = recordBridgeQuote(db, {
    fromChain: 1, toChain: SOLANA, fromAddress: USER, fromAmount: '1000',
    quote: { action: { fromToken: { address: { piege: true } }, toToken: null }, transactionRequest: { to: LIFI, data: '0x01' } },
    fee: 0.0025, now: 1000, secret: SECRET,
  });
  const row = db.prepare('SELECT * FROM quote_events WHERE id = ?').get(id);
  assert.equal(row.token_in, NATIVE_TOKEN);
  assert.equal(row.token_out, NATIVE_TOKEN);
  db.close();
});
