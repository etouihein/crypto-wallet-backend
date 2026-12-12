'use strict';
// Etapes « Phrase de recuperation notee » et « Sauvegarde chiffree
// exportee » (Parametres > Securite) : retenues PAR COMPTE (12/12/2026).
//
// Avant, un seul drapeau pour tout l'appareil (« 1 ») : une fois la phrase
// du compte n°1 verifiee, TOUT autre compte (nouveau compte genere, compte
// importe, et meme un nouveau wallet cree apres avoir supprime l'ancien)
// etait affiche « Phrase de recuperation notee ✓ » et « Sauvegarde
// exportee ✓ », alors que sa phrase n'avait jamais ete verifiee (app fermee
// pendant la sauvegarde) ni son fichier exporte. L'utilisateur, rassure,
// pouvait y deposer des fonds sans sauvegarde : telephone perdu = fonds
// perdus.
//
// Valeur stockee : {"v":2,"adresses":["0xadresse en minuscules", ...]}.
// Ancienne valeur « 1 » : convertie une seule fois en la liste des comptes
// presents sur l'appareil a ce moment (rien ne change pour eux) ; les
// comptes ajoutes ensuite sont suivis chacun pour soi.

const MAX_COMPTES = 50;
const ANCIENNE_VALEUR = '1';

const cle = (adresse) => String(adresse || '').trim().toLowerCase();

function lire(valeur) {
  if (typeof valeur !== 'string' || !valeur) return [];
  try {
    const p = JSON.parse(valeur);
    if (p && p.v === 2 && Array.isArray(p.adresses)) {
      return [...new Set(p.adresses.filter((a) => typeof a === 'string' && cle(a)).map(cle))];
    }
  } catch { /* valeur abimee : rien n'est considere comme fait */ }
  return [];
}

const ecrire = (adresses) => (adresses.length ? JSON.stringify({ v: 2, adresses: adresses.slice(-MAX_COMPTES) }) : null);

// Etape faite pour CE compte ?
function faitPour(valeur, adresse) {
  const k = cle(adresse);
  return !!k && lire(valeur).includes(k);
}

// Nouvelle valeur a stocker une fois l'etape faite pour ce compte.
function marquerFait(valeur, adresse) {
  const k = cle(adresse);
  const adresses = lire(valeur).filter((a) => a !== k);
  if (k) adresses.push(k);
  return ecrire(adresses);
}

// Ancienne valeur « 1 » -> liste des comptes presents (null = rien a garder).
// Toute autre valeur est rendue telle quelle.
function migrerAncienneValeur(valeur, adressesComptes) {
  if (valeur !== ANCIENNE_VALEUR) return valeur ?? null;
  const adresses = (Array.isArray(adressesComptes) ? adressesComptes : []).map(cle).filter(Boolean);
  return ecrire([...new Set(adresses)]);
}

module.exports = { faitPour, marquerFait, migrerAncienneValeur, ANCIENNE_VALEUR };
