// wallet-final/lib/montantEnvoi.js
// ─────────────────────────────────────────────────────────────────
//  Envoyer : montant tape controle AVANT l'ecran de confirmation, avec un
//  message clair. Sans dependance : testable en Node.
//
//  Avant le 16/12/2026, « 0.1234567 » USDC ou « 1.2.3 » ETH passaient
//  « Continuer » (parseFloat lit 0.1234567 et 1.2) : l'ecran de confirmation
//  affichait le montant, puis la signature echouait avec un message anglais
//  d'ethers (« fractional component exceeds decimals », « invalid decimal
//  value »). Rien n'etait envoye, mais l'utilisateur ne comprenait pas.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { decimalesEnvoi } = require('./saisie');

// Texte deja normalise (virgules -> points, sans espaces : saisie.js).
// Renvoie un message en francais, ou null si le montant est signable.
function erreurMontantEnvoi(texte, symbole) {
  const txt = String(texte == null ? '' : texte).trim();
  const m = /^(\d*)(?:\.(\d*))?$/.exec(txt);
  if (!m || (m[1] === '' && (m[2] || '') === '')) {
    return 'Montant invalide : utilise seulement des chiffres et une seule virgule (ex. 0,5).';
  }
  const max = decimalesEnvoi(symbole);
  if ((m[2] || '').length > max) {
    return `Montant invalide : ${max} chiffres après la virgule au maximum pour ${symbole}.`;
  }
  return null;
}

module.exports = { erreurMontantEnvoi };
