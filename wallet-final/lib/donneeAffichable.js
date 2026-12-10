// wallet-final/lib/donneeAffichable.js
// ─────────────────────────────────────────────────────────────────
//  Donnees envoyees par un site (WalletConnect ou navigateur dApp) et
//  affichees dans la fenetre de signature.
//  Audit zone 14, 10/12/2026 : le message a signer, l'adresse « Vers »,
//  les « Donnees » et le reseau demande etaient affiches tels quels. Un site
//  qui envoyait un OBJET a la place d'un texte (ex. personal_sign avec
//  { a: 1 }) faisait planter tout l'ecran (React refuse d'afficher un
//  objet) : l'app se fermait (web : page blanche) sans que l'utilisateur
//  puisse refuser la demande. Desormais, une donnee qui n'est pas du texte
//  est remplacee par un avertissement.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { ethers } = require('ethers');

const DONNEE_ILLISIBLE = '⚠️ donnée illisible : refuse cette demande';

// Texte affichable pour une valeur simple (adresse, donnees, chainId).
function texteAffichable(valeur) {
  if (valeur === undefined || valeur === null) return '';
  if (typeof valeur === 'string') return valeur;
  if (typeof valeur === 'number' && Number.isFinite(valeur)) return String(valeur);
  return DONNEE_ILLISIBLE;
}

// Message personal_sign / eth_sign : texte lisible si c'est de l'UTF-8 en
// hexadecimal (comme avant), le texte tel quel sinon, un avertissement si ce
// n'est pas une chaine (ce qui serait signe ne correspondrait pas a l'ecran).
function messageASignerLisible(message) {
  if (typeof message !== 'string') return DONNEE_ILLISIBLE;
  try { return ethers.utils.toUtf8String(message); } catch { return message; }
}

module.exports = { DONNEE_ILLISIBLE, texteAffichable, messageASignerLisible };
