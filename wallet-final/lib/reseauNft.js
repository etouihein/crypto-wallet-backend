'use strict';
// Reseau de chaque NFT de la galerie (09/12/2026).
//
// La galerie affiche les NFT d'Ethereum, Polygon, Arbitrum, Optimism et Base
// (un bouton par reseau), mais l'envoi d'un NFT etait toujours signe et
// diffuse sur Ethereum. Un NFT de Base envoye depuis l'app partait donc en
// transaction Ethereum vers la meme adresse de contrat : frais ETH payes pour
// rien (aucun contrat a cette adresse) avec « NFT envoye » a l'ecran, ou, si
// la collection existe a la meme adresse sur Ethereum, envoi d'un AUTRE NFT
// que celui affiche.
//
// Chaque NFT garde maintenant le reseau de la liste dont il vient, et l'envoi
// se fait sur ce reseau-la, jamais sur un reseau par defaut.

const RESEAUX_NFT = ['ethereum', 'polygon', 'arbitrum', 'optimism', 'base'];

// Liste recue du serveur pour `reseau` -> chaque NFT porte son reseau.
// Reseau inconnu ou liste abimee -> liste vide (rien d'envoyable).
function marquerReseauNft(liste, reseau) {
  if (!RESEAUX_NFT.includes(reseau) || !Array.isArray(liste)) return [];
  return liste.filter((n) => n && typeof n === 'object').map((n) => ({ ...n, reseau }));
}

// Reseau sur lequel envoyer ce NFT, ou null si on ne le sait pas (l'envoi
// doit alors etre refuse, jamais tente sur Ethereum « par defaut »).
function reseauEnvoiNft(nft) {
  const r = nft && nft.reseau;
  return RESEAUX_NFT.includes(r) ? r : null;
}

module.exports = { RESEAUX_NFT, marquerReseauNft, reseauEnvoiNft };
