'use strict';
// Lien de connexion WalletConnect recu par l'app (16/12/2026) : « wc:... »
// ouvert directement, ou enveloppe dans un de nos liens
// (nexiawallet://wc?uri=wc%3A..., https://nexiawallet.com/?uri=wc%3A...).
// Rend le lien « wc:... », ou null s'il n'y en a pas (ou s'il est abime).
// Sans dependance : testable en Node.

function extraireLienWalletConnect(url) {
  if (typeof url !== 'string') return null;
  const texte = url.trim();
  if (texte.startsWith('wc:')) return texte;
  const trouve = texte.match(/[?&]uri=([^&#]+)/);
  if (!trouve) return null;
  try {
    const lien = decodeURIComponent(trouve[1]).trim();
    return lien.startsWith('wc:') ? lien : null;
  } catch {
    return null; // parametre mal forme
  }
}

module.exports = { extraireLienWalletConnect };
