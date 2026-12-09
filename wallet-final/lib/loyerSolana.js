// wallet-final/lib/loyerSolana.js
// ─────────────────────────────────────────────────────────────────
//  Regle du « loyer » Solana pour un envoi de SOL. Le reseau refuse
//  qu'un compte termine une transaction avec un solde STRICTEMENT entre
//  0 et son minimum (« rent-exempt », ~0,00089 SOL pour un compte simple,
//  valeur demandee au reseau : getMinimumBalanceForRentExemption(0)).
//  Un compte peut en revanche finir a 0 exactement (il est ferme).
//
//  Avant le 24/11/2026 :
//  - le bouton MAX laissait 0,00001 SOL - 0,000005 de frais = 5 000
//    lamports sur le compte : l'envoi etait TOUJOURS refuse par le reseau
//    (« insufficient funds for rent ») avec un message incomprehensible ;
//  - un envoi laissant quelques milliemes de SOL, ou un premier envoi de
//    moins de ~0,00089 SOL vers une adresse vide, echouait de la meme facon.
//  Ces cas sont maintenant detectes AVANT de signer, avec un message clair.
// ─────────────────────────────────────────────────────────────────

'use strict';

// Frais de base d'une transaction a une signature (5 000 lamports).
const FRAIS_SIGNATURE_LAMPORTS = 5000;
// Repli si le reseau ne repond pas : minimum d'un compte sans donnees.
const LOYER_MIN_DEFAUT_LAMPORTS = 890880;

const enSol = (lamports) => (Number(lamports) / 1e9).toFixed(6).replace(/\.?0+$/, '');

// Montant maximum envoyable (en lamports) : tout le solde moins les frais,
// le compte finit a 0 exactement, ce que le reseau accepte.
function maxSolEnvoyableLamports(soldeLamports) {
  const solde = Math.floor(Number(soldeLamports) || 0);
  return Math.max(0, solde - FRAIS_SIGNATURE_LAMPORTS);
}

// Meme calcul, depuis un solde affiche en SOL (texte ou nombre), rendu en
// TEXTE exact au lamport pres (calcul en entiers : un arrondi de virgule
// flottante qui laisserait 1 lamport retomberait dans la zone interdite).
function maxSolEnvoyableTexte(soldeSol) {
  const lamports = maxSolEnvoyableLamports(Math.round((parseFloat(soldeSol) || 0) * 1e9));
  if (lamports <= 0) return '0';
  const entier = Math.floor(lamports / 1e9);
  const fraction = String(lamports % 1e9).padStart(9, '0').replace(/0+$/, '');
  return fraction ? `${entier}.${fraction}` : String(entier);
}

// Renvoie null si l'envoi est acceptable, sinon un message clair.
// soldeDestLamports : null/undefined si inconnu (pas de verification).
function verifierLoyerSolana({ soldeLamports, montantLamports, loyerMinLamports, soldeDestLamports }) {
  const solde = Number(soldeLamports);
  const montant = Number(montantLamports);
  const loyer = Number(loyerMinLamports) > 0 ? Number(loyerMinLamports) : LOYER_MIN_DEFAUT_LAMPORTS;
  const reste = solde - montant - FRAIS_SIGNATURE_LAMPORTS;
  if (reste < 0) return 'Fonds SOL insuffisants (montant + frais du réseau).';
  if (reste > 0 && reste < loyer) {
    return `Il te resterait ${enSol(reste)} SOL : le réseau Solana refuse de laisser un compte avec moins de ${enSol(loyer)} SOL. Envoie tout (bouton MAX) ou garde au moins ${enSol(loyer)} SOL.`;
  }
  if (soldeDestLamports !== null && soldeDestLamports !== undefined && Number(soldeDestLamports) === 0 && montant < loyer) {
    return `Cette adresse Solana est vide : le réseau exige un premier envoi d'au moins ${enSol(loyer)} SOL.`;
  }
  return null;
}

// Staking (09/12/2026) : un stake qui viderait le wallet (ou le laisserait
// sous son minimum) etait accepte par l'app. Soit le reseau le refusait avec
// un message incomprehensible, soit il passait en laissant 0 SOL : le wallet
// ne pouvait alors plus payer les frais pour DESACTIVER puis RETIRER ce stake
// (SOL bloque tant qu'on n'a pas rachete du SOL). On exige donc qu'il reste
// le minimum du compte + les frais de ces deux operations.
// montantLamports : SOL delegue ; loyerStakeLamports : reserve du compte de
// stake (rendue au retrait). Renvoie null si c'est bon, sinon un message clair.
function verifierReserveStake({ soldeLamports, montantLamports, loyerStakeLamports, loyerMinLamports }) {
  const solde = Number(soldeLamports);
  const montant = Number(montantLamports);
  const loyerStake = Number(loyerStakeLamports) > 0 ? Number(loyerStakeLamports) : 0;
  const loyer = Number(loyerMinLamports) > 0 ? Number(loyerMinLamports) : LOYER_MIN_DEFAUT_LAMPORTS;
  const aGarder = loyer + 2 * FRAIS_SIGNATURE_LAMPORTS;
  const reste = solde - montant - loyerStake - FRAIS_SIGNATURE_LAMPORTS;
  if (reste >= aGarder) return null;
  const max = solde - loyerStake - FRAIS_SIGNATURE_LAMPORTS - aGarder;
  if (max <= 0) return `Fonds SOL insuffisants : il faut garder ${enSol(aGarder)} SOL sur le wallet pour pouvoir retirer ce stake plus tard.`;
  return `Garde au moins ${enSol(aGarder)} SOL sur ton wallet pour payer plus tard la désactivation et le retrait de ce stake. Stake au maximum ${enSol(Math.floor(max / 1000) * 1000)} SOL.`; // arrondi vers le bas : le maximum affiche passe toujours
}

module.exports = {
  FRAIS_SIGNATURE_LAMPORTS,
  LOYER_MIN_DEFAUT_LAMPORTS,
  maxSolEnvoyableLamports,
  maxSolEnvoyableTexte,
  verifierLoyerSolana,
  verifierReserveStake,
};
