'use strict';

// lib/venteCoinbase.js : derniere etape d'une vente Coinbase (l'app envoie
// les fonds a l'adresse de depot). Avant le 10/12/2026, rien ne lisait la
// vente au retour : elle expirait toujours. On verifie aussi qu'on ne
// pre-remplit JAMAIS un envoi douteux (autre compte, autre reseau, autre
// jeton, envoi deja fait, souvenir abime ou perime).

const test = require('node:test');
const assert = require('node:assert/strict');
const { venteAMemoriser, venteMemorisee, decisionEnvoiVente, DUREE_VENTE_MS } = require('../lib/venteCoinbase');

const REF = 'nx' + '0123456789abcdef'.repeat(2);
const MOI = '0x7D09655eF4664ED4D449b0d27E15AdA1D2Ae3bE5';
const AUTRE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const DEPOT = '0x0b59d1001629c86da136a0B480Db68EDBf70e222';
const SOL_MOI = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const SOL_DEPOT = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
const T0 = 1_765_000_000_000;

function memo(o = {}) {
  return venteMemorisee(venteAMemoriser({ reference: REF, jeton: 'ETH', reseau: 'base', adresse: MOI, maintenant: T0, ...o }), T0 + 60_000);
}
const enCours = { statut: 'a_envoyer', reseau: 'base', actif: 'ETH', montant: '0.005', adresseDepot: DEPOT, adresseDepart: MOI, dejaEnvoyee: false };

test('vente en cours sur le bon compte et le bon reseau : ecran Envoyer pre-rempli avec ce que Coinbase attend', () => {
  const d = decisionEnvoiVente(enCours, memo(), { reseauActuel: 'base', adresseActuelle: MOI.toLowerCase() });
  assert.deepEqual(d, { action: 'envoyer', jeton: 'ETH', adresse: DEPOT, montant: '0.005', reseau: 'base' });
});

test('Solana : pas besoin du reseau EVM choisi', () => {
  const m = memo({ jeton: 'SOL', reseau: 'solana', adresse: SOL_MOI });
  const v = { ...enCours, reseau: 'solana', actif: 'SOL', montant: '1.5', adresseDepot: SOL_DEPOT, adresseDepart: SOL_MOI };
  assert.equal(decisionEnvoiVente(v, m, { reseauActuel: 'ethereum', adresseActuelle: SOL_MOI }).action, 'envoyer');
});

test('POL chez Coinbase = MATIC dans l app', () => {
  const m = memo({ jeton: 'MATIC', reseau: 'polygon' });
  const v = { ...enCours, reseau: 'polygon', actif: 'POL' };
  const d = decisionEnvoiVente(v, m, { reseauActuel: 'polygon', adresseActuelle: MOI });
  assert.equal(d.action, 'envoyer');
  assert.equal(d.jeton, 'MATIC');
});

test('rien encore chez Coinbase : on attend, on ne propose rien', () => {
  assert.equal(decisionEnvoiVente(null, memo(), { reseauActuel: 'base', adresseActuelle: MOI }).action, 'attendre');
});

test('jamais de double envoi : envoi deja fait, vente terminee ou echouee', () => {
  for (const v of [{ ...enCours, dejaEnvoyee: true }, { ...enCours, statut: 'terminee' }, { ...enCours, statut: 'echouee' }, { ...enCours, statut: 'inconnu' }]) {
    assert.equal(decisionEnvoiVente(v, memo(), { reseauActuel: 'base', adresseActuelle: MOI }).action, 'oublier', JSON.stringify(v));
  }
  assert.equal(decisionEnvoiVente(enCours, null, { reseauActuel: 'base', adresseActuelle: MOI }).action, 'oublier');
});

test('vente qui ne correspond pas a celle lancee ici : refusee, rien de pre-rempli', () => {
  const opts = { reseauActuel: 'base', adresseActuelle: MOI };
  assert.equal(decisionEnvoiVente({ ...enCours, reseau: 'arbitrum' }, memo(), opts).action, 'refuser');
  assert.equal(decisionEnvoiVente({ ...enCours, actif: 'USDC' }, memo(), opts).action, 'refuser');
  const autreDepart = decisionEnvoiVente({ ...enCours, adresseDepart: AUTRE }, memo(), opts);
  assert.equal(autreDepart.action, 'refuser');
  assert.ok(!autreDepart.garder);
});

test('autre compte ouvert ou autre reseau choisi : on explique et on garde la vente pour plus tard', () => {
  const compte = decisionEnvoiVente(enCours, memo(), { reseauActuel: 'base', adresseActuelle: AUTRE });
  assert.equal(compte.action, 'refuser');
  assert.equal(compte.garder, true);
  const reseau = decisionEnvoiVente(enCours, memo(), { reseauActuel: 'ethereum', adresseActuelle: MOI });
  assert.equal(reseau.action, 'refuser');
  assert.equal(reseau.garder, true);
  assert.match(reseau.message, /base/);
});

test('montant ou adresse de depot abimes : jamais pre-remplis', () => {
  const opts = { reseauActuel: 'base', adresseActuelle: MOI };
  for (const v of [{ ...enCours, montant: '0' }, { ...enCours, montant: '1e3' }, { ...enCours, montant: 5 }, { ...enCours, adresseDepot: '' }, { ...enCours, adresseDepot: null }]) {
    assert.equal(decisionEnvoiVente(v, memo(), opts).action, 'oublier', JSON.stringify(v));
  }
});

test('souvenir de vente : abime, piege ou perime (plus de 35 min) = ignore', () => {
  assert.equal(venteAMemoriser({ reference: 'nexiawallet-1', jeton: 'ETH', reseau: 'base', adresse: MOI }), null);
  assert.equal(venteAMemoriser({ reference: undefined }), null);
  const brut = venteAMemoriser({ reference: REF, jeton: 'eth', reseau: 'base', adresse: MOI, maintenant: T0 });
  assert.equal(venteMemorisee(brut, T0 + 1000).jeton, 'ETH');
  assert.equal(venteMemorisee(brut, T0 + DUREE_VENTE_MS + 1), null);
  for (const x of [null, '', '{', '[]', 'null', JSON.stringify({ reference: REF }), JSON.stringify({ reference: '../x', jeton: 'ETH', reseau: 'base', adresse: MOI, creeLe: T0 })]) {
    assert.equal(venteMemorisee(x, T0), null, String(x));
  }
});
