// wallet-final/lib/importErreur.js
// ─────────────────────────────────────────────────────────────────
//  Message d'erreur de l'IMPORT d'un wallet (phrase ou cle privee).
//
//  Avant le 10/12/2026, l'ecran d'import ecrivait l'erreur brute d'ethers
//  dans la console ET l'affichait. Pour une cle privee mal recopiee (un
//  caractere en moins, un « O » a la place d'un « 0 »...), ethers v5 met
//  la valeur saisie DANS son message :
//    hex data is odd-length (argument="value", value="0x<la cle>", ...)
//    invalid hexlify value (argument="value", value="0x<la cle>", ...)
//  -> 63 ou 64 caracteres de la cle privee dans la console. Sentry garde
//  les messages de la console (« breadcrumbs ») et les envoie avec la
//  prochaine erreur de la session : la cle (a un caractere pres, donc
//  retrouvable en quelques essais) partait chez un service exterieur.
//
//  Ici : un message fixe, qui ne reprend JAMAIS la saisie.
// ─────────────────────────────────────────────────────────────────

'use strict';

const MESSAGE_CLE_INVALIDE =
  'Clé privée invalide : elle doit contenir 64 caractères (chiffres 0-9 et lettres a-f), avec ou sans 0x au début.';
const MESSAGE_PHRASE_INVALIDE =
  'Phrase de récupération invalide : vérifie le nombre de mots (12 ou 24), leur orthographe et leur ordre.';

function messageErreurImport(type) {
  return type === 'privateKey' ? MESSAGE_CLE_INVALIDE : MESSAGE_PHRASE_INVALIDE;
}

module.exports = { messageErreurImport, MESSAGE_CLE_INVALIDE, MESSAGE_PHRASE_INVALIDE };
