'use strict';
// « Seule la derniere demande compte » (09/12/2026).
//
// Les soldes, l'historique et les jetons ajoutes sont lus sur le reseau
// choisi. Quand l'utilisateur change de reseau (ou de compte) pendant une
// lecture, l'ancienne reponse peut arriver APRES la nouvelle et l'ecraser :
// le solde ETH d'Ethereum s'affichait sous Arbitrum (meme symbole ETH), le
// solde USDT d'un reseau sous un autre, l'historique d'un reseau sous
// l'autre. Chaque lecture prend un numero ; une reponse dont le numero n'est
// plus le dernier est ignoree.

function creerSuiviDemandes() {
  let derniere = 0;
  return {
    // Nouvelle demande -> fonction qui dit si elle est toujours la derniere.
    nouvelle() {
      const numero = ++derniere;
      return () => numero === derniere;
    },
  };
}

module.exports = { creerSuiviDemandes };
