// wallet-final/lib/envoiFige.js
// ─────────────────────────────────────────────────────────────────
//  Envoyer : les verifications de « Continuer » valent pour le formulaire
//  tel qu'il etait quand on a appuye. Sans dependance : testable en Node.
//
//  Avant le 16/12/2026, pendant que l'app verifiait la destination (le noeud
//  repond parfois en plusieurs secondes), le formulaire restait modifiable.
//  Une adresse collee ou un jeton touche a ce moment arrivait sur l'ecran de
//  confirmation SANS avoir ete verifie (adresse piegee, format), avec
//  l'avertissement « contrat » et le solde de l'ANCIENNE saisie. Maintenant,
//  si la saisie a change pendant la verification, on reste sur le formulaire
//  et l'utilisateur appuie a nouveau sur Continuer.
// ─────────────────────────────────────────────────────────────────

'use strict';

// Ce qui decide de la transaction : destinataire, montant, jeton, reseau.
function photoFormulaireEnvoi({ adresse, montant, jeton, reseau } = {}) {
  return {
    adresse: String(adresse == null ? '' : adresse).trim().toLowerCase(),
    montant: String(montant == null ? '' : montant).trim(),
    jeton: String(jeton == null ? '' : jeton),
    reseau: String(reseau == null ? '' : reseau),
  };
}

// true si la saisie actuelle n'est plus celle qui a ete verifiee (ou si
// l'une des deux photos manque : dans le doute, on reverifie).
function formulaireEnvoiModifie(avant, maintenant) {
  if (!avant || !maintenant) return true;
  return avant.adresse !== maintenant.adresse
    || avant.montant !== maintenant.montant
    || avant.jeton !== maintenant.jeton
    || avant.reseau !== maintenant.reseau;
}

const MESSAGE_FORMULAIRE_MODIFIE = "Tu as modifié l'envoi pendant la vérification : vérifie-le puis appuie à nouveau sur Continuer.";

module.exports = { photoFormulaireEnvoi, formulaireEnvoiModifie, MESSAGE_FORMULAIRE_MODIFIE };
