'use strict';
// Acheter / Vendre : les jetons proposes et le jeton choisi suivent le reseau.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const catalogue = new Function(`${/const BUYABLE_TOKENS = \{[\s\S]*?\n\};/.exec(app)[0]} return BUYABLE_TOKENS;`)();
const natif = (r) => ({ bsc: 'BNB', polygon: 'MATIC' }[r] || 'ETH');
const RESEAUX = ['ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base'];
const charger = () => require('../lib/jetonsPaiement');

// Execute le VRAI effet de changement de reseau, lu dans App.js.
function changerReseau(reseau, avant) {
  const fin = app.indexOf('  }, [network, nativeSymbol]);');
  const debut = app.lastIndexOf('useEffect(() => {', fin);
  const etat = { ...avant };
  let outils = {};
  try { outils = charger(); } catch { /* ancien code : module absent */ }
  const env = {
    network: reseau, nativeSymbol: natif(reseau), BUYABLE_TOKENS: catalogue,
    jetonsAVendre: outils.jetonsAVendre,
    setSendToken: () => {}, setSwapFrom: () => {}, setSwapTo: () => {}, setBuyToken: () => {},
    setSellToken: (v) => { etat.jeton = v; }, setSellAmount: (v) => { etat.montant = v; },
  };
  new Function(...Object.keys(env), app.slice(app.indexOf('{', debut) + 1, fin))(...Object.values(env));
  return etat;
}

test('changer de reseau : le jeton et le montant a vendre ne restent pas ceux de l ancien', () => {
  assert.deepEqual(changerReseau('polygon', { jeton: 'ETH', montant: '1' }), { jeton: 'MATIC', montant: '' });
  assert.deepEqual(changerReseau('bsc', { jeton: 'ETH', montant: '1' }), { jeton: 'SOL', montant: '' });
  assert.deepEqual(changerReseau('base', { jeton: 'MATIC', montant: '500' }), { jeton: 'ETH', montant: '' });
});

test('le jeton choisi par defaut a toujours son bouton, sur chaque reseau', () => {
  const { jetonsDuReseau, jetonsAVendre } = charger();
  for (const r of RESEAUX) {
    const vente = jetonsAVendre(catalogue, r, natif(r));
    assert.ok(vente.includes(changerReseau(r, {}).jeton), r);
    assert.equal(new Set(vente).size, vente.length, r);
    assert.ok(jetonsDuReseau(catalogue, r, natif(r)).includes(natif(r)), r);
  }
});

test('rien de propose a la vente que Coinbase ne couvre pas (BNB Chain, Bitcoin)', () => {
  const { jetonsAVendre } = charger();
  assert.deepEqual(jetonsAVendre(catalogue, 'bsc', 'BNB'), ['SOL']);
  for (const r of RESEAUX) assert.ok(!jetonsAVendre(catalogue, r, natif(r)).includes('BTC'), r);
  assert.deepEqual(jetonsAVendre(catalogue, 'constructor', 'ETH'), ['ETH', 'SOL']);
});

test('les ecrans Acheter, Vendre et Achat recurrent utilisent ces listes', () => {
  assert.doesNotMatch(app, /BUYABLE_TOKENS\[network\]/);
  assert.equal(app.match(/jetonsDuReseau\(BUYABLE_TOKENS, network, nativeSymbol\)/g)?.length, 2);
});
