// wallet-final/lib/destinationSolana.js
// ─────────────────────────────────────────────────────────────────
//  Envoi de SOL : la destination est-elle bien un PORTEFEUILLE ?
//
//  Pour ETH/BNB/POL, l'app previent deja quand la destination est un
//  contrat (getCode). Pour Solana, rien n'etait verifie (10/12/2026) :
//  un utilisateur qui collait l'adresse du jeton USDC (« l'adresse USDC
//  sur Solana » trouvee sur un site), celle d'un compte de jeton copie
//  depuis un explorateur, ou celle d'un programme, envoyait ses SOL sans
//  aucun avertissement. Le reseau accepte le virement ; les SOL envoyes a
//  un jeton (mint) ou a un programme sont perdus pour de bon.
//
//  Avertissement seulement (comme pour EVM) : certains cas sont
//  legitimes (coffre d'un multisig, qui n'a pas de cle privee).
//
//  Entree : surCourbe = l'adresse a une cle privee possible (ed25519),
//           compte    = null (adresse vide) ou { owner, executable }.
//  Sortie : null si c'est un portefeuille normal, sinon un message clair.
// ─────────────────────────────────────────────────────────────────

'use strict';

const PROGRAMME_SYSTEME = '11111111111111111111111111111111';
const PROGRAMMES_JETONS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // SPL Token
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022
]);

function risqueDestinationSolana({ surCourbe, compte } = {}) {
  if (compte && typeof compte === 'object') {
    const proprietaire = String(compte.owner || '');
    if (compte.executable) {
      return "⚠️ Cette adresse est un PROGRAMME Solana, pas un portefeuille. Des SOL envoyés ici sont perdus — annule si tu voulais envoyer à une personne.";
    }
    if (PROGRAMMES_JETONS.has(proprietaire)) {
      return "⚠️ Cette adresse est celle d'un JETON (ou d'un compte de jeton), pas d'un portefeuille. Des SOL envoyés ici sont en général perdus — demande au destinataire son adresse de portefeuille Solana.";
    }
    if (proprietaire && proprietaire !== PROGRAMME_SYSTEME) {
      return "⚠️ Cette adresse appartient à un programme Solana, pas à un portefeuille. Les SOL envoyés ici peuvent être perdus — annule si tu voulais envoyer à une personne.";
    }
    // Compte du programme systeme : portefeuille ordinaire (ou coffre de
    // multisig deja utilise) -> rien a signaler.
    return null;
  }
  if (surCourbe === false) {
    return "⚠️ Cette adresse n'a pas de clé privée (adresse de programme) : personne ne peut la contrôler directement. Des SOL envoyés ici peuvent être perdus — vérifie-la avec le destinataire.";
  }
  return null;
}

module.exports = { risqueDestinationSolana, PROGRAMME_SYSTEME, PROGRAMMES_JETONS };
