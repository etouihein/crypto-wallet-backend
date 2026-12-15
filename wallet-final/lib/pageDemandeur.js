// wallet-final/lib/pageDemandeur.js
// ─────────────────────────────────────────────────────────────────
//  Navigateur dApp : la page qui a fait la demande est-elle toujours celle
//  qui est affichee au moment ou l'utilisateur appuie sur « Signer » ?
//
//  Faille corrigee le 15/12/2026 (audit des fonctions, zone 14, point « A
//  SURVEILLER » du 10/12) : pendant que l'utilisateur lit la fenetre de
//  confirmation, la page du navigateur (cachee derriere) peut changer de
//  site toute seule (redirection). handleDappBridgeApprove signait quand
//  meme, au nom du site affiche dans la fenetre, puis injectait le resultat
//  (adresse du wallet, signature, numero de transaction) dans la page
//  REELLEMENT affichee : un autre site le recevait (il lui suffit de
//  redefinir window.__nexiaRespond). Desormais, si l'origine de la page
//  affichee n'est plus celle de la demande, rien n'est signe ni envoye.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { trustedDappOrigin } = require('./dappBrowserProvider');

const MESSAGE_PAGE_CHANGEE = "La page du site a changé pendant ta lecture : rien n'a été signé ni envoyé. Refuse cette demande puis recommence depuis le site.";

// true si la page affichee a encore l'origine (HTTPS) de la demande.
function pageInchangee(origineDemande, urlAffichee) {
  if (typeof origineDemande !== 'string' || !origineDemande) return false;
  const actuelle = trustedDappOrigin(typeof urlAffichee === 'string' ? urlAffichee : '');
  return !!actuelle && actuelle === origineDemande;
}

module.exports = { pageInchangee, MESSAGE_PAGE_CHANGEE };
