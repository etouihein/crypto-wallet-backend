// wallet-final/lib/montantDevise.js
// ─────────────────────────────────────────────────────────────────
//  Envoyer, saisie en euros (ou autre devise) : montant en crypto
//  correspondant, pour le jeton CHOISI. Sans dependance : testable en Node.
//
//  Avant le 10/12/2026, changer de jeton en mode devise gardait la quantite
//  calculee pour l'ANCIEN jeton : on tapait 100 EUR en USDC (~108 USDC),
//  on touchait ETH, le champ affichait toujours "100 EUR" mais l'envoi
//  preparait 108 ETH (plusieurs centaines de milliers d'euros).
// ─────────────────────────────────────────────────────────────────

'use strict';

const { normalizeDecimalInput, montantVersTexte, decimalesEnvoi } = require('./saisie');

// Texte en devise -> texte en crypto (arrondi vers le bas aux decimales
// d'envoi du jeton). Prix ou taux inconnu -> '' (pas de montant invente).
function montantCryptoDepuisDevise(texteDevise, prixUsd, tauxDevise, symbole) {
  const devise = parseFloat(normalizeDecimalInput(texteDevise)) || 0;
  const prix = Number(prixUsd) || 0;
  const taux = Number(tauxDevise) || 0;
  if (!(devise > 0) || !(prix > 0) || !(taux > 0)) return '';
  const crypto = (devise / taux) / prix;
  return Number.isFinite(crypto) && crypto > 0 ? montantVersTexte(crypto, decimalesEnvoi(symbole)) : '';
}

module.exports = { montantCryptoDepuisDevise };
