'use strict';
// Code PIN de detresse et comptes multiples (12/12/2026).
//
// Le code de detresse est UNIQUE pour tout l'appareil, alors que chaque
// compte a SON propre PIN. Avant, deux trous :
//  - au reglage du code de detresse, seul le PIN du compte AFFICHE etait
//    teste : on pouvait choisir comme code de detresse le PIN d'un AUTRE
//    compte ;
//  - en ajoutant un compte (creation, import), on pouvait lui donner comme
//    PIN le code de detresse deja enregistre.
// Dans les deux cas, ce compte ne s'ouvrait plus jamais : son PIN etait
// reconnu comme code de detresse, puis refuse (« Ce code est ton vrai PIN...
// change ton code de detresse dans Parametres »). Or Parametres n'est
// accessible qu'une fois deverrouille, et l'ecran PIN ne permet pas de
// changer de compte : l'app entiere restait bloquee sur ce compte, et il ne
// restait qu'a tout effacer et reimporter chaque compte avec sa phrase.
//
// Ces fonctions ne dechiffrent rien d'autre que ce que l'app dechiffrait deja
// (meme fonction de dechiffrement, fournie par l'app) et ne gardent aucune
// cle : elles repondent seulement oui / non.

// Vrai si `code` ouvre au moins un des comptes enregistres sur l'appareil.
// `comptes` : liste d'objets { encryptedKeystore } ; `dechiffrer(json, code)`
// echoue (exception) quand le code n'est pas le bon.
async function codeOuvreUnCompte(code, comptes, dechiffrer) {
  const vus = new Set();
  for (const compte of Array.isArray(comptes) ? comptes : []) {
    const keystore = compte && typeof compte.encryptedKeystore === 'string' ? compte.encryptedKeystore : '';
    if (!keystore || vus.has(keystore)) continue;
    vus.add(keystore);
    try {
      await dechiffrer(keystore, code);
      return true;
    } catch { /* pas le PIN de ce compte */ }
  }
  return false;
}

// Vrai si `pin` est le code de detresse enregistre ({ salt, hash }).
// `hacher(pin, salt)` : la fonction de hachage du code de detresse de l'app.
function estLeCodeDeDetresse(pin, enregistrement, hacher) {
  if (!enregistrement || typeof enregistrement.salt !== 'string' || typeof enregistrement.hash !== 'string') return false;
  try {
    return hacher(String(pin || ''), enregistrement.salt) === enregistrement.hash;
  } catch {
    return false;
  }
}

module.exports = { codeOuvreUnCompte, estLeCodeDeDetresse };
