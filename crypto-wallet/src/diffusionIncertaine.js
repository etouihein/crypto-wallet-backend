'use strict';

// Diffusion d'une transaction signee : le reseau l'a-t-il PEUT-ETRE recue ?
// (13/12/2026, test/routes.diffusion-incertaine.test.js)
//
// Avant, les routes /tx/broadcast* repondaient 400 « Diffusion impossible »
// pour toute erreur. L'app affichait alors « ❌ Erreur » et l'utilisateur
// renvoyait : si la premiere transaction etait en fait partie, le second envoi
// signe etait une seconde transaction (double paiement). Quand la reponse est
// incertaine, la route repond maintenant 504 : l'app affiche « Envoi
// peut-etre parti, NE RECOMMENCE PAS » et suit la transaction par son hash
// (wallet-final/lib/txErrors.js diffusionIncertaine, deja en place).
//
// Incertain = le noeud dit qu'il l'a deja, ou la reponse s'est perdue apres
// l'envoi (delai depasse, connexion coupee, panne 5xx du service). Un vrai
// refus (solde insuffisant, transaction rejetee, noeud injoignable avant tout
// envoi, limite 429 du service) reste un echec certain.

const DEJA_RECUE = /already known|known transaction|already imported|alreadyknown|already in mempool|txn-already-known|txn-already-in-mempool|already in block ?chain|already been processed/i;
const CONNEXION_JAMAIS_ETABLIE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ERR_INVALID_URL']);
const CONNEXION_PERDUE = new Set(['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

function textes(error) {
  if (!error || typeof error !== 'object') return String(error || '');
  return [error.message, error.reason, error.error && error.error.message, error.body]
    .filter((t) => typeof t === 'string').join(' | ');
}

function codeReseau(error) {
  const c = error && (error.cause || error.serverError);
  return (c && c.code) || (error && error.code) || '';
}

// Erreur levee par un appel au noeud / au service (ethers, fetch, web3.js).
function erreurIncertaine(error) {
  if (!error) return false;
  if (DEJA_RECUE.test(textes(error))) return true;
  if (error.name === 'TimeoutError' || error.name === 'AbortError' || error.code === 'TIMEOUT') return true;
  const code = codeReseau(error);
  if (CONNEXION_JAMAIS_ETABLIE.has(code)) return false;
  if (CONNEXION_PERDUE.has(code)) return true;
  // ethers v5 : « missing response » = la requete est partie, aucune reponse.
  if (error.code === 'SERVER_ERROR' && error.reason === 'missing response') return true;
  // ethers v5 : « bad response » = statut HTTP du noeud ; panne 5xx incertaine.
  if (error.code === 'SERVER_ERROR' && error.reason === 'bad response') return Number(error.status) >= 500;
  // @solana/web3.js : une panne HTTP du noeud n'a ni code ni statut, seulement
  // un message « 504 Gateway Timeout: ... » (16/12/2026). Meme regle : 5xx.
  return typeof error.message === 'string' && /^5\d\d /.test(error.message);
}

// Reponse HTTP non-OK d'un service de diffusion (Blockstream).
function reponseIncertaine(status, texte) {
  return Number(status) >= 500 || DEJA_RECUE.test(String(texte || ''));
}

const MESSAGE_INCERTAIN = "Le réseau n'a pas confirmé la réception : ta transaction est peut-être déjà partie. Ne la renvoie pas, vérifie ton historique dans quelques minutes.";

module.exports = { erreurIncertaine, reponseIncertaine, MESSAGE_INCERTAIN };
