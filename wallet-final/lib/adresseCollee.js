// wallet-final/lib/adresseCollee.js
// ─────────────────────────────────────────────────────────────────
//  Envoyer, bouton « Coller » : adresse lue dans le presse-papier, pour le
//  jeton CHOISI. Sans dependance de bibliotheque : testable en Node.
//
//  Avant le 16/12/2026, « Coller » ne cherchait qu'une adresse 0x : avec SOL
//  ou BTC choisi, une adresse Solana ou Bitcoin valide etait refusee
//  (« Aucune adresse valide dans le presse-papier »), et une adresse 0x
//  etait acceptee dans le champ alors qu'elle ne peut pas servir.
// ─────────────────────────────────────────────────────────────────

'use strict';

const { adresseEvmDepuisTexte } = require('./adresseQr');

// valideSolana / valideBitcoin : les verifications de lib/wallet.js, les memes
// qu'au moment d'envoyer. Renvoie l'adresse, ou null si rien d'utilisable.
function adresseCollee(texte, jeton, { valideSolana, valideBitcoin }) {
  if (typeof texte !== 'string') return null;
  if (jeton !== 'SOL' && jeton !== 'BTC') {
    const lu = adresseEvmDepuisTexte(texte);
    return lu ? lu.adresse : null;
  }
  // « bitcoin:bc1...?amount=1 », « solana:... » : on garde l'adresse seule.
  // Le texte doit etre l'adresse entiere : rien n'est devine dans une phrase.
  const schema = jeton === 'SOL' ? /^solana:/i : /^bitcoin:/i;
  const adresse = texte.trim().replace(schema, '').split('?')[0].trim();
  if (!adresse) return null;
  return (jeton === 'SOL' ? valideSolana(adresse) : valideBitcoin(adresse)) ? adresse : null;
}

module.exports = { adresseCollee };
