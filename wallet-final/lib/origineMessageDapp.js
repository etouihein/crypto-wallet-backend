// wallet-final/lib/origineMessageDapp.js
// ─────────────────────────────────────────────────────────────────
//  Navigateur dApp : QUI envoie vraiment une demande ?
//
//  Faille corrigee le 15/12/2026 (audit des fonctions, zone 14) : App.js
//  etiquetait chaque demande avec l'adresse de la PAGE affichee
//  (dappDisplayUrl). Or le pont natif `ReactNativeWebView` est joignable
//  depuis TOUS les cadres de la page, pas seulement la page elle-meme :
//   - Android (react-native-webview 13.15, RNCWebView.java
//     createRNCWebViewBridge) : addWebMessageListener(..., Set.of("*"), ...)
//     injecte window.ReactNativeWebView dans chaque cadre (iframe) ;
//   - iOS (RNCWebViewImpl.m didReceiveScriptMessage) : le gestionnaire
//     window.webkit.messageHandlers.ReactNativeWebView recoit aussi les
//     messages des cadres.
//  Une publicite ou un widget d'un autre site integre dans une vraie dApp
//  (cadre « pub-piegee.com » dans app.uniswap.org) pouvait donc demander une
//  transaction ou une signature, et la fenetre de confirmation annoncait
//  « app.uniswap.org », site que l'utilisateur connait et a deja connecte.
//  Meme chose pendant une navigation : une page qui part vers un autre site
//  et envoie aussitot une demande etait etiquetee avec le site d'arrivee.
//
//  Les deux plateformes donnent pourtant l'adresse du cadre EXPEDITEUR dans
//  event.nativeEvent.url (Android : sourceOrigin du message ; iOS :
//  frameInfo.request.URL), une information native que la page ne peut pas
//  falsifier. Regle :
//   - adresse de l'expediteur connue et meme origine que la page affichee
//     -> origine de confiance ;
//   - adresse de l'expediteur connue mais origine differente (autre cadre,
//     navigation en cours) -> message ignore (aucune reponse : le cadre ne
//     peut pas la recevoir, et une reponse portant son numero pourrait
//     annuler une vraie demande de la page) ;
//   - adresse de l'expediteur absente (ancienne version du composant) ->
//     ancien comportement (adresse de la page affichee).
// ─────────────────────────────────────────────────────────────────

'use strict';

const { trustedDappOrigin } = require('./dappBrowserProvider');

// Retourne { ignorer: true } si le message ne vient pas de la page affichee,
// sinon { ignorer: false, origine } (origine = '' si la page n'est pas en
// HTTPS : App.js refuse alors connexion, signature et transaction).
function origineMessageDapp(urlExpediteur, urlAffichee) {
  const originePage = trustedDappOrigin(typeof urlAffichee === 'string' ? urlAffichee : '');
  if (typeof urlExpediteur !== 'string' || urlExpediteur.trim() === '') {
    return { ignorer: false, origine: originePage };
  }
  const origineExpediteur = trustedDappOrigin(urlExpediteur.trim());
  if (!origineExpediteur || !originePage) {
    // Expediteur ou page sans HTTPS : jamais de confiance.
    return { ignorer: false, origine: '' };
  }
  if (origineExpediteur !== originePage) return { ignorer: true, origine: '' };
  return { ignorer: false, origine: origineExpediteur };
}

module.exports = { origineMessageDapp };
