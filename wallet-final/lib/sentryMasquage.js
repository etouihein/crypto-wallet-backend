// wallet-final/lib/sentryMasquage.js
// ─────────────────────────────────────────────────────────────────
//  Dernier filet avant l'envoi a Sentry : masque ce qui ressemble a un
//  secret dans les rapports d'erreur et dans leurs « breadcrumbs »
//  (messages de la console, adresses appelees, URL de la page).
//
//  Pourquoi : Sentry garde par defaut les 100 derniers messages de la
//  console et les adresses appelees, et les envoie avec la prochaine
//  erreur. Une erreur d'ethers peut contenir une valeur saisie (cle
//  privee mal recopiee, voir lib/importErreur.js) ; une adresse de page
//  peut contenir une URI WalletConnect (« symKey= », la cle qui chiffre
//  la session avec le site). La page « Confidentialite » promet qu'aucune
//  cle ni phrase ne part dans ces rapports : ce filtre le garantit meme si
//  un futur console.* oublie la regle.
//
//  Masque :
//   - toute suite de 50 caracteres hexadecimaux ou plus (cle privee = 64,
//     transaction signee, hash...) ;
//   - le parametre symKey=... d'une URI WalletConnect ;
//   - toute suite de 12 mots ou plus de 3 a 8 lettres minuscules
//     (forme d'une phrase de recuperation).
//  Les adresses (40 caracteres) restent lisibles : utiles pour corriger un
//  bug, et publiques sur la blockchain.
//
//  Sans aucune dependance (testable en Node) et ne leve jamais d'erreur.
// ─────────────────────────────────────────────────────────────────

'use strict';

const MASQUE = '[masqué]';
const HEX_LONG = /(?:0x)?[0-9a-fA-F]{50,}/g;
const SYMKEY = /(symKey(?:=|%3D))[^&\s"'<>]+/gi;
const PHRASE = /\b(?:[a-z]{3,8}[\s,]+){11,}[a-z]{3,8}\b/g;

function masquerTexte(texte) {
  if (typeof texte !== 'string') return texte;
  return texte.replace(HEX_LONG, MASQUE).replace(SYMKEY, `$1${MASQUE}`).replace(PHRASE, MASQUE);
}

function masquerValeur(valeur, profondeur = 0) {
  if (typeof valeur === 'string') return masquerTexte(valeur);
  if (valeur == null || typeof valeur !== 'object') return valeur;
  if (valeur instanceof Error) return masquerTexte(`${valeur.name || 'Error'}: ${valeur.message || ''}`);
  if (profondeur >= 5) return MASQUE;
  if (Array.isArray(valeur)) return valeur.map((v) => masquerValeur(v, profondeur + 1));
  const copie = {};
  for (const cle of Object.keys(valeur)) copie[cle] = masquerValeur(valeur[cle], profondeur + 1);
  return copie;
}

function nettoyerBreadcrumb(breadcrumb) {
  try {
    if (!breadcrumb || typeof breadcrumb !== 'object') return breadcrumb;
    const copie = { ...breadcrumb };
    if ('message' in copie) copie.message = masquerTexte(copie.message);
    if (copie.data) copie.data = masquerValeur(copie.data);
    return copie;
  } catch {
    return null; // dans le doute, le message n'est pas envoye
  }
}

function nettoyerEvenement(event) {
  try {
    if (!event || typeof event !== 'object') return event;
    const copie = { ...event };
    if (typeof copie.message === 'string') copie.message = masquerTexte(copie.message);
    if (copie.message && typeof copie.message === 'object') copie.message = masquerValeur(copie.message);
    const valeurs = copie.exception && copie.exception.values;
    if (Array.isArray(valeurs)) {
      copie.exception = { ...copie.exception, values: valeurs.map((v) => (v && typeof v === 'object' ? { ...v, value: masquerTexte(v.value) } : v)) };
    }
    if (copie.request && typeof copie.request === 'object') copie.request = masquerValeur(copie.request);
    if (Array.isArray(copie.breadcrumbs)) copie.breadcrumbs = copie.breadcrumbs.map(nettoyerBreadcrumb).filter(Boolean);
    if (copie.extra) copie.extra = masquerValeur(copie.extra);
    return copie;
  } catch {
    return null; // dans le doute, le rapport n'est pas envoye
  }
}

module.exports = { masquerTexte, masquerValeur, nettoyerBreadcrumb, nettoyerEvenement, MASQUE };
