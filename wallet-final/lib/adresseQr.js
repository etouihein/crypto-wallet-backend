// wallet-final/lib/adresseQr.js
// ─────────────────────────────────────────────────────────────────
//  Adresse EVM lue dans un QR code ou dans le presse-papier.
//  Sans dependance : testable en Node.
//
//  Avant le 10/12/2026, l'app prenait la PREMIERE adresse 0x du texte.
//  Or une demande de paiement en jeton au format standard EIP-681
//  (MetaMask, Coinbase Wallet...) s'ecrit :
//    ethereum:<contrat du jeton>@<chainId>/transfer?address=<destinataire>&uint256=<montant>
//  La premiere adresse est celle du CONTRAT du jeton (USDC, USDT...), pas
//  celle du destinataire : l'envoi partait vers le contrat, ou les fonds
//  sont perdus. Ici on lit le format EIP-681 en entier.
// ─────────────────────────────────────────────────────────────────

'use strict';

const ADRESSE = /^0x[a-fA-F0-9]{40}$/;

// Renvoie { adresse, chainId, contratJeton } ou null si le texte ne contient
// pas d'adresse EVM utilisable.
//  - adresse : celle a qui envoyer ;
//  - chainId : reseau demande par le QR (nombre), ou null s'il n'en dit rien ;
//  - contratJeton : contrat du jeton pour une demande "transfer", sinon null.
// Une URI ethereum: avec une autre fonction (approve, ...) est refusee : ce
// n'est pas une demande de paiement.
function adresseEvmDepuisTexte(texte) {
  if (typeof texte !== 'string') return null;
  const t = texte.trim();
  const uri = /^ethereum:(?:pay-)?(0x[a-fA-F0-9]{40})(?:@(\d+))?(?:\/([A-Za-z0-9_]+))?(?:\?(.*))?$/i.exec(t);
  if (uri) {
    const cible = uri[1];
    const chainId = uri[2] ? Number(uri[2]) : null;
    const fonction = uri[3] || null;
    if (!fonction) return { adresse: cible, chainId, contratJeton: null };
    if (fonction !== 'transfer') return null;
    const params = new URLSearchParams(uri[4] || '');
    const destinataire = (params.get('address') || '').trim();
    if (!ADRESSE.test(destinataire)) return null;
    return { adresse: destinataire, chainId, contratJeton: cible };
  }
  // Une URI ethereum: mal formee n'est pas devinee.
  if (/^ethereum:/i.test(t)) return null;
  // Texte libre (adresse seule, ou adresse dans une phrase) : comme avant.
  const m = t.match(/0x[a-fA-F0-9]{40}/);
  return m ? { adresse: m[0], chainId: null, contratJeton: null } : null;
}

module.exports = { adresseEvmDepuisTexte };
