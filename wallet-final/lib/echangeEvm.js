// wallet-final/lib/echangeEvm.js
// Echange entre ecosystemes (LI.FI) qui PART d'un reseau EVM : ETH/BNB/POL
// ou un jeton (USDC, USDT...) vers SOL ou BTC.
// Constat du 10/12/2026 :
//  - en partant d'un jeton, aucune autorisation (approve) n'etait signee :
//    le diamant LI.FI ne pouvait pas prendre les jetons, la transaction
//    echouait sur le reseau (frais de gas perdus) alors que l'app affichait
//    « Echange lance » ;
//  - le montant du devis et la valeur envoyee n'etaient pas compares a la
//    saisie (seul le contrat vise etait controle).
// Module pur (sans bibliotheque) : montants compares en BigInt.

'use strict';

const grand = (v) => {
  try {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'number' && !Number.isSafeInteger(v)) return null;
    return BigInt(v);
  } catch { return null; }
};
const minuscule = (v) => (typeof v === 'string' ? v.toLowerCase() : '');

// tokenAddress : adresse du jeton vendu, ou null pour ETH/BNB/POL natif.
// diamant : adresse officielle du diamant LI.FI (swapSecurity.LIFI_DIAMOND).
// Renvoie { erreurs, approbation } ; approbation = null pour un natif, sinon
// { token, spender, montant } : autorisation du SEUL montant de l'echange.
function preparerEchangeEvm({ quote, requestedUnits, walletAddr, tokenAddress, diamant }) {
  const erreurs = [];
  if (!quote || typeof quote !== 'object') return { erreurs: ['Devis LI.FI invalide.'], approbation: null };
  const action = quote.action || {};
  const tx = quote.transactionRequest || {};
  const demande = grand(requestedUnits);
  if (demande === null || demande <= 0n) erreurs.push('Montant demandé invalide.');

  const duDevis = grand(action.fromAmount);
  if (demande !== null && (duDevis === null || duDevis !== demande)) {
    erreurs.push('Le devis porte sur un autre montant que celui saisi.');
  }
  if (action.fromAddress !== undefined && action.fromAddress !== null && minuscule(action.fromAddress) !== minuscule(walletAddr)) {
    erreurs.push('Le devis est préparé pour une autre adresse que ton wallet.');
  }
  const valeur = grand(tx.value ?? '0');
  if (valeur === null) erreurs.push('La valeur de la transaction du devis est invalide.');

  if (!tokenAddress) {
    if (valeur !== null && demande !== null && valeur > demande) {
      erreurs.push('Le devis enverrait plus que le montant saisi depuis ton wallet.');
    }
    return { erreurs, approbation: null };
  }

  const jetonDevis = action.fromToken && typeof action.fromToken === 'object' ? action.fromToken.address : action.fromToken;
  if (minuscule(jetonDevis) !== minuscule(tokenAddress)) {
    erreurs.push('Le devis porte sur un autre jeton à vendre que celui demandé.');
  }
  const spender = quote.estimate && quote.estimate.approvalAddress;
  if (!spender || minuscule(spender) !== minuscule(diamant)) {
    erreurs.push("L'autorisation demandée ne vise pas le diamant LI.FI officiel.");
  }
  if (erreurs.length) return { erreurs, approbation: null };
  return { erreurs, approbation: { token: tokenAddress, spender, montant: demande.toString() } };
}

module.exports = { preparerEchangeEvm };
