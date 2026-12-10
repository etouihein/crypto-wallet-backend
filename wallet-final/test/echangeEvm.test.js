'use strict';
// wallet-final/test/echangeEvm.test.js
// ─────────────────────────────────────────────────────────────────
//  Echange EVM -> SOL/BTC via LI.FI. En partant d'un jeton (USDC...),
//  l'autorisation du montant au diamant LI.FI doit etre signee AVANT la
//  transaction d'echange, sinon celle-ci echoue sur le reseau (gas perdu)
//  alors que l'app annonce « Echange lance ». Le montant du devis et la
//  valeur envoyee sont compares a la saisie.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { preparerEchangeEvm } = require('../lib/echangeEvm');

const DIAMANT = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae';
const MOI = '0xAbCdEf0000000000000000000000000000000001';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const devisJeton = (m = {}) => ({
  action: { fromChainId: 1, fromAmount: '25000000', fromAddress: MOI.toLowerCase(), fromToken: { address: USDC.toLowerCase(), symbol: 'USDC' }, ...(m.action || {}) },
  estimate: { approvalAddress: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE', toAmount: '123', ...(m.estimate || {}) },
  transactionRequest: { to: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE', chainId: 1, value: '0x0', ...(m.tx || {}) },
});
const devisNatif = (m = {}) => ({
  action: { fromChainId: 1, fromAmount: '1000000000000000000', fromAddress: MOI, fromToken: { address: '0x0000000000000000000000000000000000000000' }, ...(m.action || {}) },
  estimate: { approvalAddress: DIAMANT },
  transactionRequest: { to: DIAMANT, chainId: 1, value: '0xde0b6b3a7640000', ...(m.tx || {}) },
});

test('jeton (25 USDC -> SOL) : autorisation du seul montant, vers le diamant LI.FI', () => {
  const r = preparerEchangeEvm({ quote: devisJeton(), requestedUnits: '25000000', walletAddr: MOI, tokenAddress: USDC, diamant: DIAMANT });
  assert.deepEqual(r.erreurs, []);
  assert.equal(r.approbation.token, USDC);
  assert.equal(r.approbation.spender.toLowerCase(), DIAMANT);
  assert.equal(r.approbation.montant, '25000000');
});

test('natif (ETH -> SOL) : pas d\'autorisation, devis conforme', () => {
  const r = preparerEchangeEvm({ quote: devisNatif(), requestedUnits: '1000000000000000000', walletAddr: MOI, tokenAddress: null, diamant: DIAMANT });
  assert.deepEqual(r.erreurs, []);
  assert.equal(r.approbation, null);
});

test('autorisation vers un autre contrat que le diamant -> refuse', () => {
  const r = preparerEchangeEvm({ quote: devisJeton({ estimate: { approvalAddress: '0x3333333333333333333333333333333333333333' } }), requestedUnits: '25000000', walletAddr: MOI, tokenAddress: USDC, diamant: DIAMANT });
  assert.ok(r.erreurs.some((m) => /diamant LI.FI officiel/.test(m)));
  assert.equal(r.approbation, null);
});

test('autre jeton ou autre montant que la saisie -> refuse', () => {
  const autreJeton = preparerEchangeEvm({ quote: devisJeton({ action: { fromToken: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' } } }), requestedUnits: '25000000', walletAddr: MOI, tokenAddress: USDC, diamant: DIAMANT });
  assert.ok(autreJeton.erreurs.some((m) => /autre jeton/.test(m)));
  const autreMontant = preparerEchangeEvm({ quote: devisJeton({ action: { fromAmount: '250000000' } }), requestedUnits: '25000000', walletAddr: MOI, tokenAddress: USDC, diamant: DIAMANT });
  assert.ok(autreMontant.erreurs.some((m) => /autre montant/.test(m)));
  assert.equal(autreMontant.approbation, null);
});

test('natif : valeur envoyee superieure a la saisie -> refuse', () => {
  const r = preparerEchangeEvm({ quote: devisNatif({ tx: { value: '2000000000000000000' } }), requestedUnits: '1000000000000000000', walletAddr: MOI, tokenAddress: null, diamant: DIAMANT });
  assert.ok(r.erreurs.some((m) => /plus que le montant/.test(m)));
});

test('devis abime -> refuse sans planter', () => {
  assert.ok(preparerEchangeEvm({ quote: null, requestedUnits: '1', walletAddr: MOI, tokenAddress: null, diamant: DIAMANT }).erreurs.length > 0);
  assert.ok(preparerEchangeEvm({ quote: { transactionRequest: { value: 'zz' } }, requestedUnits: '1', walletAddr: MOI, tokenAddress: USDC, diamant: DIAMANT }).erreurs.length > 0);
});

// Lecture du code de l'app.
const src = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const tranche = (debut, fin) => { const i = src.indexOf(debut); return i < 0 ? '' : src.slice(i, src.indexOf(fin, i)); };
const devis = tranche('const fetchCrossQuoteForConfirm = async', 'const alerteEchangeIncertain');
const execution = tranche('const executeCrossFromQuote = async', 'const fetchZeroXQuoteForConfirm');

test('app : le devis EVM d\'un echange entre ecosystemes passe par preparerEchangeEvm', () => {
  assert.ok(devis.length > 100, 'fetchCrossQuoteForConfirm introuvable');
  assert.match(devis, /preparerEchangeEvm\(/);
  assert.match(devis, /approbation/);
});

test('app : l\'autorisation du jeton est signee, diffusee et confirmee AVANT la transaction d\'echange', () => {
  assert.ok(execution.length > 100, 'executeCrossFromQuote introuvable');
  const approbation = execution.indexOf('localWallet.signApproveTx(');
  const attente = execution.indexOf('localWallet.waitForTx(');
  const echange = execution.indexOf('localWallet.signRawTx(');
  assert.ok(approbation > 0, 'aucune autorisation signee pour un echange qui part d\'un jeton');
  assert.ok(attente > approbation && echange > attente, 'ordre attendu : autorisation, confirmation, echange');
  assert.match(execution.slice(attente, echange), /status === 0/);
});
