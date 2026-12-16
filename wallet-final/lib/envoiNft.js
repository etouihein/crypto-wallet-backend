'use strict';
// wallet-final/lib/envoiNft.js
// Controle de l'adresse avant l'envoi d'un NFT (12/12/2026).
//
// Avant : le bouton « Envoyer le NFT » signait et diffusait en UN appui,
// sans confirmation, sans le controle d'adresse piegee de l'envoi de crypto
// (lib/addressSafety.js). Un NFT envoye a une adresse sosie recopiee depuis
// l'Activite (technique de l'adresse piegee) etait perdu sans retour. Coller
// l'adresse du CONTRAT affichee juste au-dessus du champ, ou sa propre
// adresse, coutait des frais pour rien.
//
// verifierEnvoiNft ne signe rien : il dit si l'envoi est impossible
// ({ erreur }) ou quelle confirmation montrer ({ alerte, piegee }).

const { looksLikePoisonedAddress } = require('./addressSafety');

const ADRESSE = /^0x[0-9a-fA-F]{40}$/;

function court(a) {
  return `${a.slice(0, 8)}…${a.slice(-6)}`;
}

function verifierEnvoiNft({ destination, nft, walletAddr, adressesConnues } = {}) {
  const dest = typeof destination === 'string' ? destination.trim() : '';
  if (!ADRESSE.test(dest)) return { erreur: "L'adresse de destination n'est pas valide." };
  const d = dest.toLowerCase();
  if (walletAddr && d === String(walletAddr).toLowerCase()) {
    return { erreur: "C'est l'adresse de ce wallet : le NFT y est déjà." };
  }
  if (nft && typeof nft.contract === 'string' && d === nft.contract.toLowerCase()) {
    return { erreur: "C'est l'adresse du contrat de la collection, pas celle d'une personne : colle l'adresse du destinataire." };
  }
  const titre = nft && typeof nft.title === 'string' && nft.title.trim() ? nft.title : 'ce NFT';
  const imitee = looksLikePoisonedAddress(dest, (adressesConnues || []).filter(Boolean));
  if (imitee) {
    return {
      piegee: true,
      alerte: {
        titre: 'Adresse piégée ?',
        message: `Cette adresse (${court(dest)}) ressemble énormément à une adresse connue (${court(imitee)}) mais N'EST PAS la même. C'est la technique de l'adresse piégée : vérifie chaque caractère. Un NFT envoyé ne peut pas être récupéré.`,
        bouton: "J'ai vérifié chaque caractère, envoyer",
      },
    };
  }
  return {
    piegee: false,
    alerte: {
      titre: 'Envoyer le NFT ?',
      message: `« ${titre} » sera envoyé à ${court(dest)}. Vérifie l'adresse : un NFT envoyé ne peut pas être récupéré.`,
      bouton: 'Envoyer',
    },
  };
}

module.exports = { verifierEnvoiNft };
