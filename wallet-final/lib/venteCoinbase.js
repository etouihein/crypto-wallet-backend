// wallet-final/lib/venteCoinbase.js
// ─────────────────────────────────────────────────────────────────
//  Vente via Coinbase : la derniere etape, l'envoi des fonds.
//
//  Coinbase (Offramp integration guide) : apres « Cash out now », c'est
//  NOTRE application qui doit lire la vente (adresse de depot Coinbase,
//  montant, jeton, reseau) et faire signer l'envoi a l'utilisateur ; sans
//  envoi dans les 30 minutes, Coinbase annule la vente. Avant le 10/12/2026
//  rien ne le faisait : la vente expirait toujours.
//
//  Ici, sans dependance (testable en Node) :
//  - ce qu'on garde de la vente au moment de partir chez Coinbase ;
//  - la relecture prudente de ce souvenir ;
//  - la decision de pre-remplir (ou non) l'ecran Envoyer avec ce que
//    Coinbase demande. L'envoi lui-meme reste l'envoi normal de l'app,
//    avec toutes ses verifications et la confirmation de l'utilisateur.
// ─────────────────────────────────────────────────────────────────

'use strict';

const CLE_VENTE_COINBASE = 'nexia-vente-coinbase-v1';
// Coinbase annule apres 30 minutes ; 5 minutes de marge pour le retour.
const DUREE_VENTE_MS = 35 * 60 * 1000;
const REFERENCE_RE = /^nx[0-9a-f]{32}$/;
const MONTANT_RE = /^\d{1,12}(\.\d{1,18})?$/;

// Le jeton s'appelle « MATIC » dans l'app ; Coinbase peut dire « POL ».
const ALIAS = { POL: 'MATIC' };
function symboleApp(s) {
  const u = String(s || '').toUpperCase();
  return ALIAS[u] || u;
}

function venteAMemoriser({ reference, jeton, reseau, adresse, maintenant = Date.now() }) {
  if (typeof reference !== 'string' || !REFERENCE_RE.test(reference)) return null;
  return JSON.stringify({ reference, jeton: symboleApp(jeton), reseau: String(reseau || ''), adresse: String(adresse || ''), creeLe: maintenant });
}

// brut : texte lu dans le stockage. null si absent, abime ou trop vieux.
function venteMemorisee(brut, maintenant = Date.now()) {
  if (typeof brut !== 'string' || !brut) return null;
  let v;
  try { v = JSON.parse(brut); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  if (typeof v.reference !== 'string' || !REFERENCE_RE.test(v.reference)) return null;
  if (typeof v.reseau !== 'string' || typeof v.jeton !== 'string' || typeof v.adresse !== 'string') return null;
  if (!Number.isFinite(v.creeLe) || maintenant - v.creeLe > DUREE_VENTE_MS || v.creeLe - maintenant > 60 * 1000) return null;
  return { reference: v.reference, jeton: v.jeton, reseau: v.reseau, adresse: v.adresse, creeLe: v.creeLe };
}

function memeAdresse(a, b, reseau) {
  if (!a || !b) return false;
  return reseau === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase();
}

// vente : reponse du serveur (GET /payments/sell-status) ; memo : ce qu'on
// avait garde au depart ; reseauActuel : le reseau EVM choisi dans l'app ;
// adresseActuelle : l'adresse du compte ouvert sur le reseau de la vente.
// Retourne :
//   { action: 'attendre' }  rien encore chez Coinbase (l'utilisateur n'a
//                           peut-etre pas fini), on peut redemander ;
//   { action: 'oublier' }   vente terminee, echouee ou deja envoyee :
//                           ne rien proposer (jamais de double envoi) ;
//   { action: 'refuser', message }  la vente ne correspond pas a ce
//                           wallet / ce reseau : on explique, on n'envoie rien ;
//   { action: 'envoyer', jeton, adresse, montant, reseau }  pre-remplir.
function decisionEnvoiVente(vente, memo, { reseauActuel, adresseActuelle } = {}) {
  if (!memo) return { action: 'oublier' };
  if (!vente || typeof vente !== 'object') return { action: 'attendre' };
  if (vente.statut !== 'a_envoyer' || vente.dejaEnvoyee) return { action: 'oublier' };
  const { reseau, actif, montant, adresseDepot, adresseDepart } = vente;
  if (typeof reseau !== 'string' || typeof adresseDepot !== 'string' || !adresseDepot) return { action: 'oublier' };
  if (typeof montant !== 'string' || !MONTANT_RE.test(montant) || !(Number(montant) > 0)) return { action: 'oublier' };
  if (reseau !== memo.reseau || symboleApp(actif) !== memo.jeton) {
    return { action: 'refuser', message: `Coinbase attend ${montant} ${actif} sur ${reseau}, ce n'est pas la vente lancée depuis ce wallet. Rien n'a été envoyé : vérifie la vente dans ton compte Coinbase.` };
  }
  if (adresseDepart && !memeAdresse(adresseDepart, memo.adresse, reseau)) {
    return { action: 'refuser', message: "Cette vente Coinbase a été lancée pour une autre adresse que celle de ce compte. Rien n'a été envoyé : ouvre le compte qui a lancé la vente." };
  }
  if (!memeAdresse(adresseActuelle, memo.adresse, reseau)) {
    return { action: 'refuser', message: "Ta vente Coinbase a été lancée depuis un autre compte de ce wallet. Ouvre ce compte dans les 30 minutes pour finaliser l'envoi.", garder: true };
  }
  if (reseau !== 'solana' && reseau !== reseauActuel) {
    return { action: 'refuser', message: `Ta vente Coinbase attend un envoi sur ${reseau}. Choisis ce réseau dans le wallet puis rouvre l'app dans les 30 minutes pour finaliser.`, garder: true };
  }
  return { action: 'envoyer', jeton: memo.jeton, adresse: adresseDepot, montant, reseau };
}

module.exports = { CLE_VENTE_COINBASE, DUREE_VENTE_MS, venteAMemoriser, venteMemorisee, decisionEnvoiVente };
