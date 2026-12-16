// wallet-final/lib/jetonsPaiement.js
// ─────────────────────────────────────────────────────────────────
//  Ecrans Acheter et Vendre : jetons proposes selon le reseau choisi.
//  Sans dependance : testable en Node.
//
//  Avant le 16/12/2026 : le jeton a vendre restait celui de l'ancien reseau
//  (ETH garde apres un passage sur Polygon ou BNB Chain : vente impossible a
//  terminer), et sur Arbitrum, Optimism et Base aucun bouton ETH n'etait
//  propose : apres un appui sur SOL, impossible de revenir a l'ETH.
// ─────────────────────────────────────────────────────────────────

'use strict';

// catalogue : jetons par reseau (BUYABLE_TOKENS). Un reseau EVM absent du
// catalogue propose au moins son jeton natif.
function jetonsDuReseau(catalogue, reseau, jetonNatif) {
  const liste = Object.prototype.hasOwnProperty.call(catalogue || {}, reseau) ? catalogue[reseau] : null;
  return Array.isArray(liste) && liste.length ? liste : [jetonNatif];
}

// Vendre passe par Coinbase, qui ne couvre ni BNB Chain ni Bitcoin ici.
function jetonsAVendre(catalogue, reseau, jetonNatif) {
  return [...(reseau === 'bsc' ? [] : jetonsDuReseau(catalogue, reseau, jetonNatif)), 'SOL'];
}

module.exports = { jetonsDuReseau, jetonsAVendre };
