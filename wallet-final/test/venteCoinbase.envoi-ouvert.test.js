'use strict';
// Retour d'une vente Coinbase : l'ecran Envoyer est pre-rempli, mais JAMAIS
// par-dessus un envoi deja ouvert. Avant le 16/12/2026, la lecture de la vente
// (jusqu'a une minute apres l'ouverture) remplacait l'adresse, le montant et le
// jeton de l'ecran « Verifie et confirme » sous le doigt de l'utilisateur.
//
// Ces tests executent le VRAI code de l'effet, lu dans App.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vente = require('../lib/venteCoinbase');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = app.indexOf('useEffect(() => {\n    if (!isUnlocked || isDuressMode || !walletAddr) return undefined;');
const fin = app.indexOf('  }, [isUnlocked, isDuressMode, walletAddr, solanaAddr, network]);', debut);
const corps = app.slice(app.indexOf('{', debut) + 1, fin);

const MOI = '0x7D09655eF4664ED4D449b0d27E15AdA1D2Ae3bE5';
const DEPOT = '0x0b59d1001629c86da136a0B480Db68EDBf70e222';
const AMI = '0x9999999999999999999999999999999999999999';
const REF = `nx${'a'.repeat(32)}`;
const REPONSE = { statut: 'a_envoyer', reseau: 'base', actif: 'ETH', montant: '0.1', adresseDepot: DEPOT, adresseDepart: MOI, dejaEnvoyee: false };

function ecran({ ouvert }) {
  const stockage = new Map([[vente.CLE_VENTE_COINBASE, vente.venteAMemoriser({ reference: REF, jeton: 'ETH', reseau: 'base', adresse: MOI })]]);
  const e = { adresse: ouvert ? AMI : '', montant: ouvert ? '2' : '', etape: ouvert ? 'confirm' : 'form', affiche: ouvert, alertes: 0, infos: 0 };
  const minuteurs = [];
  const envoiOuvertRef = { current: ouvert };
  const env = {
    isUnlocked: true, isDuressMode: false, walletAddr: MOI, solanaAddr: '', network: 'base',
    ...vente, API_BASE: '', API_HEADERS: {}, envoiOuvertRef,
    AsyncStorage: { getItem: async (k) => stockage.get(k) ?? null, removeItem: async (k) => { stockage.delete(k); } },
    axios: { get: async () => ({ data: { success: true, vente: REPONSE } }) },
    setTimeout: (f) => { minuteurs.push(f); return minuteurs.length; }, clearTimeout: () => { minuteurs.length = 0; },
    showAlert: () => { e.alertes += 1; }, showToast: () => { e.infos += 1; },
    setSendToken: () => {}, setSendAmountMode: () => {}, setSendStep: (v) => { e.etape = v; },
    setSendAmount: (v) => { e.montant = v; }, setSendAddress: (v) => { e.adresse = v; }, setShowSend: (v) => { e.affiche = v; },
  };
  const demonter = new Function(...Object.keys(env), corps)(...Object.values(env));
  const laisserFaire = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
  const avancer = async () => { minuteurs.splice(0).forEach((f) => f()); await laisserFaire(); };
  return { e, stockage, minuteurs, envoiOuvertRef, laisserFaire, avancer, demonter };
}

test('le code de retour de vente est trouve dans App.js', () => {
  assert.ok(debut > 0 && fin > debut);
});

test('aucun envoi ouvert : l ecran Envoyer est pre-rempli, au formulaire', async () => {
  const s = ecran({ ouvert: false });
  await s.laisserFaire();
  assert.deepEqual([s.e.adresse, s.e.montant, s.e.etape, s.e.affiche], [DEPOT, '0.1', 'form', true]);
  assert.equal(s.stockage.size, 0);
});

test('confirmation deja affichee : ni l adresse ni le montant ne changent, la vente est gardee', async () => {
  const s = ecran({ ouvert: true });
  await s.laisserFaire();
  await s.avancer();
  await s.avancer();
  assert.deepEqual([s.e.adresse, s.e.montant, s.e.etape], [AMI, '2', 'confirm']);
  assert.equal(s.stockage.size, 1);
  assert.equal(s.e.infos, 1, 'prevenu une seule fois');
});

test('une fois l envoi ferme, la vente est preparee', async () => {
  const s = ecran({ ouvert: true });
  await s.laisserFaire();
  s.envoiOuvertRef.current = false;
  await s.avancer();
  assert.deepEqual([s.e.adresse, s.e.montant, s.e.etape], [DEPOT, '0.1', 'form']);
  assert.equal(s.stockage.size, 0);
});

test('verrouillage ou changement de compte pendant l attente : plus rien ne se passe', async () => {
  const s = ecran({ ouvert: true });
  await s.laisserFaire();
  const enAttente = s.minuteurs.slice();
  s.demonter();
  s.envoiOuvertRef.current = false;
  enAttente.forEach((f) => f());
  await s.laisserFaire();
  assert.equal(s.e.adresse, AMI);
});

test('« envoi ouvert » couvre l ecran affiche et l envoi en cours', () => {
  assert.match(app, /envoiOuvertRef\.current = showSend \|\| sendLoading;/);
});
