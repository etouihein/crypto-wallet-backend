// crypto-wallet/src/venteCoinbase.js
// ─────────────────────────────────────────────────────────────────
//  Vente via Coinbase Offramp : la derniere etape.
//
//  Fonctionnement documente par Coinbase (Offramp integration guide) :
//  apres « Cash out now » sur Coinbase, l'utilisateur revient sur
//  NexiaWallet ; c'est a l'APPLICATION de lire la vente (API « Offramp
//  Transaction Status », par partnerUserRef) pour connaitre l'adresse de
//  depot Coinbase (to_address), le montant, le jeton et le reseau, puis
//  de faire signer l'envoi a l'utilisateur. Sans envoi dans les 30 minutes,
//  Coinbase annule la vente.
//
//  Avant le 10/12/2026 : la reference de vente etait « nexiawallet-<date> »,
//  jamais rendue a l'app, et rien ne lisait la vente au retour. Toute vente
//  lancee depuis NexiaWallet expirait donc sans que l'utilisateur sache ou
//  envoyer ses fonds.
//
//  Ce module est SANS dependance (testable seul). Il fabrique une reference
//  impossible a deviner (une reference sert a lire la vente : elle ne doit
//  pas pouvoir etre devinee par un tiers) et ne garde d'une reponse de
//  Coinbase que des champs propres et verifies.
// ─────────────────────────────────────────────────────────────────

'use strict';

const crypto = require('crypto');

// Memes reseaux que la creation de la vente (COINBASE_ONRAMP_NETWORKS).
const RESEAUX_VENTE = ['ethereum', 'base', 'polygon', 'arbitrum', 'optimism', 'solana'];
const REFERENCE_RE = /^nx[0-9a-f]{32}$/;
const MONTANT_RE = /^\d{1,12}(\.\d{1,18})?$/;
const ACTIF_RE = /^[A-Z0-9]{1,12}$/;
const ADRESSE_EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const ADRESSE_SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function nouvelleReferenceVente() {
  return `nx${crypto.randomBytes(16).toString('hex')}`;
}

function referenceVenteValide(reference) {
  return typeof reference === 'string' && REFERENCE_RE.test(reference);
}

function texte(v) {
  return typeof v === 'string' ? v.trim() : '';
}

// sell_amount : texte (schema) ou { value, currency } (exemple de la doc).
function montantPropre(v) {
  const brut = v && typeof v === 'object' ? v.value : v;
  const s = texte(brut);
  if (!MONTANT_RE.test(s) || !(Number(s) > 0)) return null;
  return s;
}

function adresseValide(adresse, reseau) {
  return reseau === 'solana' ? ADRESSE_SOLANA_RE.test(adresse) : ADRESSE_EVM_RE.test(adresse);
}

// Statuts de la reference officielle (OfframpTransaction.status). CREATED =
// vente creee, envoi pas encore fait ; EXPIRED = delai de 30 min depasse.
// Avant le 16/12/2026, CREATED etait « inconnu » : l'app oubliait la vente
// et l'ecran Envoyer n'etait jamais prepare.
const STATUTS = {
  TRANSACTION_STATUS_CREATED: 'a_envoyer',
  TRANSACTION_STATUS_STARTED: 'a_envoyer',
  TRANSACTION_STATUS_SUCCESS: 'terminee',
  TRANSACTION_STATUS_FAILED: 'echouee',
  TRANSACTION_STATUS_EXPIRED: 'expiree',
};

// reponse : JSON de GET /onramp/v1/sell/user/{ref}/transactions (la plus
// recente en premier). Retourne null si rien d'exploitable, sinon
// { statut, reseau, actif, montant, adresseDepot, adresseDepart, dejaEnvoyee }.
// Une donnee abimee ou inattendue (reseau inconnu, adresse au mauvais
// format, montant illisible) donne null : on ne propose jamais un envoi
// a partir d'une reponse qu'on ne comprend pas.
function venteDepuisReponse(reponse) {
  const liste = reponse && Array.isArray(reponse.transactions) ? reponse.transactions : [];
  const tx = liste[0];
  if (!tx || typeof tx !== 'object') return null;
  const statutBrut = texte(tx.status);
  const statut = Object.prototype.hasOwnProperty.call(STATUTS, statutBrut) ? STATUTS[statutBrut] : 'inconnu';
  const reseau = texte(tx.network).toLowerCase();
  if (!RESEAUX_VENTE.includes(reseau)) return null;
  const actif = texte(tx.asset).toUpperCase();
  if (!ACTIF_RE.test(actif)) return null;
  const montant = montantPropre(tx.sell_amount);
  if (!montant) return null;
  const adresseDepot = texte(tx.to_address) || texte(tx.toAddress);
  if (!adresseValide(adresseDepot, reseau)) return null;
  const depart = texte(tx.from_address) || texte(tx.fromAddress);
  const adresseDepart = depart && adresseValide(depart, reseau) ? depart : null;
  const dejaEnvoyee = !!(texte(tx.tx_hash) || texte(tx.txHash));
  return { statut, reseau, actif, montant, adresseDepot, adresseDepart, dejaEnvoyee };
}

module.exports = {
  RESEAUX_VENTE,
  nouvelleReferenceVente,
  referenceVenteValide,
  venteDepuisReponse,
};
