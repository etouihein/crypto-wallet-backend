'use strict';

// Journal du serveur sans secret ni donnee personnelle (audit de securite
// total, 24/11/2026).
//
// Avant : les routes ecrivaient l'objet d'erreur ENTIER dans le journal
// Railway (console.error('...', error)). Une erreur d'ethers v5 contient
// l'adresse complete du noeud, par exemple
//   url="https://base-mainnet.g.alchemy.com/v2/<CLE ALCHEMY>"
// -> la cle API se retrouvait en clair dans les journaux, lisibles par toute
// personne ayant acces au tableau de bord Railway ou a un export de logs.
// Le webhook MoonPay y ecrivait aussi l'adresse du wallet et le montant
// de chaque achat.
//
// erreurPourJournal(error) ne garde que le message (et le code), avec les
// secrets masques : chemin /v2/<cle> et /v3/<cle>, parametres api-key /
// apikey / key / token / access_token, identifiants dans l'URL.

// Adresse de noeud de n'importe quel fournisseur (PATCH-145) : la cle peut
// etre un morceau du chemin (QuickNode, Ankr, Chainstack, GetBlock :
// .../<cle>) ou un parametre au nom libre (dRPC : dkey=, x-api-key=...).
// Dans une adresse, on masque donc tout morceau de chemin d'au moins 20
// caracteres melant lettres et chiffres, et tout parametre dont le nom se
// termine par key / secret / pass / password, ou vaut token, access_token,
// auth..., sig, signature (sellToken=ETH reste lisible). Le nom du
// fournisseur (l'hote) et les chemins courts restent lisibles.
// PATCH-166 : le morceau s'arrete au premier caractere qui n'en fait pas
// partie. Avant, une cle suivie d'une virgule, d'une parenthese ou d'un point
// (message d'erreur ou l'adresse n'est pas entre guillemets) restait en clair.
const ADRESSE = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/gi;
const MORCEAU_SECRET = /\/(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g;
const PARAMETRE = /([?&#;])([^=&\s?#;]+)=([^&\s#;]+)/g;
const NOM_SECRET = /(?:key|secret|pass|password)$|^(?:access[-_]?)?token$|^auth|^sig(?:nature)?$/i;

function masquerAdresse(adresse) {
  return adresse
    .replace(MORCEAU_SECRET, '/***')
    .replace(PARAMETRE, (tout, sep, nom) => (NOM_SECRET.test(nom) ? `${sep}${nom}=***` : tout));
}

function masquerSecrets(texte) {
  return String(texte == null ? '' : texte)
    .slice(0, 4000)
    .replace(ADRESSE, masquerAdresse)
    .replace(/(\/v[0-9]\/)[A-Za-z0-9_-]{12,}/g, '$1***')
    .replace(/([?&](?:api[_-]?key|apikey|key|token|access[_-]?token|auth)=)[^&\s"'<>]+/gi, '$1***')
    .replace(/(https?:\/\/)[^\s"'@/]+@/gi, '$1***@')
    .slice(0, 500);
}

function erreurPourJournal(error) {
  if (error == null) return '';
  if (typeof error !== 'object') return masquerSecrets(error);
  const code = error.code ? ` [${masquerSecrets(error.code)}]` : '';
  return `${masquerSecrets(error.message || String(error))}${code}`;
}

module.exports = { masquerSecrets, erreurPourJournal };
