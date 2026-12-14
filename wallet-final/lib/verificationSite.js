// wallet-final/lib/verificationSite.js
// ─────────────────────────────────────────────────────────────────
//  Verification du site par WalletConnect (« Verify », audit zone 6,
//  12/12/2026).
//
//  Le nom, l'adresse (url) et le logo affiches dans les fenetres de
//  connexion et de signature WalletConnect sont DECLARES par le site
//  lui-meme : un site d'hameconnage peut se presenter comme
//  « Uniswap / app.uniswap.org » avec le logo d'Uniswap, et l'ecran le
//  croyait. WalletConnect fournit pourtant, avec chaque demande, l'adresse
//  REELLE de la page qui l'a envoyee (verifyContext.verified) :
//    - validation 'VALID'   : adresse declaree = adresse reelle ;
//    - validation 'INVALID' : le site ment sur son adresse (hameconnage) ;
//    - validation 'UNKNOWN' : verification impossible (adresse declaree) ;
//    - isScam === true      : site signale comme arnaque.
//  Avant, cette information etait ignoree. Ce module la traduit pour
//  l'ecran. Aucune dependance : testable en Node seul.
// ─────────────────────────────────────────────────────────────────

'use strict';

function domaine(url) {
  try { return url ? new URL(String(url)).host : ''; } catch { return ''; }
}

// verifyContext : champ de l'evenement WalletConnect (proposition ou demande).
// urlDeclaree : adresse annoncee par le site (metadata.url).
// Retour : { etat: 'arnaque'|'faux'|'verifie'|'inconnu', domaineReel, bloquer, alerte, note }
function verificationSite(verifyContext, urlDeclaree) {
  const v = verifyContext && typeof verifyContext === 'object' ? verifyContext.verified : null;
  const declare = domaine(urlDeclaree);
  const reel = v && typeof v === 'object' ? domaine(v.origin) : '';
  if (v && v.isScam === true) {
    return {
      etat: 'arnaque',
      domaineReel: reel,
      bloquer: true,
      alerte: `⛔ WalletConnect signale ce site${reel ? ` (${reel})` : ''} comme une ARNAQUE connue. NexiaWallet refuse de le connecter ou de signer pour lui.`,
      note: '',
    };
  }
  if (v && v.validation === 'INVALID') {
    return {
      etat: 'faux',
      domaineReel: reel,
      bloquer: false,
      alerte: `⚠️ Ce site se présente comme « ${declare || 'un autre site'} » mais la demande vient en réalité de « ${reel || 'une adresse inconnue'} ». C'est le signe d'un site d'hameçonnage : refuse, sauf si tu es absolument sûr de toi.`,
      note: '',
    };
  }
  if (v && v.validation === 'VALID' && reel) {
    return { etat: 'verifie', domaineReel: reel, bloquer: false, alerte: null, note: '✓ Adresse vérifiée par WalletConnect' };
  }
  return { etat: 'inconnu', domaineReel: '', bloquer: false, alerte: null, note: 'Adresse annoncée par le site, non vérifiée : vérifie que tu es bien sur le site voulu.' };
}

module.exports = { verificationSite };
