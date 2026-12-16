// wallet-final/lib/devisPont.js
// Ecran « Pont cross-chain » : le devis LI.FI doit correspondre a la demande
// AFFICHEE au moment de signer (reseau de depart, reseau d'arrivee, montant,
// adresse). Constat du 10/12/2026 : seul le contrat vise (diamant LI.FI) etait
// controle. Un devis arrive en retard (l'utilisateur a change de reseau ou de
// montant pendant le chargement) etait signe tel quel : 1 ETH au lieu de 0,1,
// ou une transaction preparee pour Ethereum signee sur Base.
// Module pur (sans bibliotheque) : montants compares en BigInt.

'use strict';

const grand = (v) => {
  try {
    if (typeof v === 'number' && !Number.isSafeInteger(v)) return null;
    if (v === undefined || v === null || v === '') return null;
    return BigInt(v);
  } catch { return null; }
};
const minuscule = (v) => (typeof v === 'string' ? v.toLowerCase() : '');

// Renvoie la liste des problemes (vide = devis conforme a la demande).
function verifierDevisPont({ quote, fromChainId, toChainId, amountWei, walletAddr }) {
  const erreurs = [];
  if (!quote || typeof quote !== 'object') return ['Devis de pont invalide.'];
  const action = quote.action || {};
  const tx = quote.transactionRequest || {};
  const demande = grand(amountWei);
  if (demande === null || demande <= 0n) erreurs.push('Montant demandé invalide.');

  if (Number(action.fromChainId) !== Number(fromChainId)) {
    erreurs.push('Le devis part d\'un autre réseau que celui choisi.');
  }
  if (Number(action.toChainId) !== Number(toChainId)) {
    erreurs.push('Le devis arrive sur un autre réseau que celui choisi.');
  }
  if (tx.chainId !== undefined && tx.chainId !== null && Number(tx.chainId) !== Number(fromChainId)) {
    erreurs.push('La transaction du devis est préparée pour un autre réseau.');
  }
  const montantDevis = grand(action.fromAmount);
  if (demande !== null && (montantDevis === null || montantDevis !== demande)) {
    erreurs.push('Le devis porte sur un autre montant que celui saisi.');
  }
  const valeur = grand(tx.value ?? '0');
  if (valeur === null) erreurs.push('La valeur de la transaction du devis est invalide.');
  else if (demande !== null && valeur > demande) erreurs.push('Le devis enverrait plus que le montant saisi depuis ton wallet.');

  const moi = minuscule(walletAddr);
  if (!moi || minuscule(action.fromAddress) !== moi) {
    erreurs.push('Le devis est préparé pour une autre adresse que ton wallet.');
  }
  if (action.toAddress !== undefined && action.toAddress !== null && minuscule(action.toAddress) !== moi) {
    erreurs.push('Le devis enverrait les fonds à une autre adresse que ton wallet.');
  }
  return erreurs;
}

module.exports = { verifierDevisPont };
