// wallet-final/lib/affichageDemande.js
// ─────────────────────────────────────────────────────────────────
//  Ce que la fenetre de signature affiche (WalletConnect, navigateur dApp).
//  Audit de securite total, 24/11/2026 :
//  - siteDemandeur : la fenetre WalletConnect n'indiquait PAS quel site
//    demandait la signature (seulement le reseau). Un site connecte pouvait
//    faire passer sa demande pour celle d'un autre. On affiche le domaine
//    (tire de l'URL declaree a la connexion) et le nom, et on le dit quand
//    le site est inconnu.
//  - montantNatifLisible : un montant illisible ("abc") faisait planter la
//    fenetre au lieu d'etre signale.
//  - domaineVisible (audit zone 14, 10/12/2026) : un domaine tres long
//    (« app.uniswap.org.session-4f9a2c71b3.recompenses.io ») etait coupe a
//    la FIN sur une ligne : l'utilisateur ne voyait que « app.uniswap.org… »
//    et jamais le vrai domaine. On garde maintenant la fin, qui est le
//    domaine reel (« …recompenses.io »).
// ─────────────────────────────────────────────────────────────────

'use strict';

const { ethers } = require('ethers');

const DOMAINE_MAX = 40;

// Domaine raccourci en gardant sa FIN (le vrai proprietaire du site).
function domaineVisible(host, max = DOMAINE_MAX) {
  const h = typeof host === 'string' ? host : '';
  return h.length <= max ? h : '…' + h.slice(-(max - 1));
}

// Domaine d'une origine ou d'une URL (« https://app.uniswap.org » -> « app.uniswap.org »).
function domaineDe(url) {
  try { return url ? new URL(String(url)).host : ''; } catch { return ''; }
}

// Site qui demande une connexion WalletConnect (proposition) : domaine et nom
// toujours affichables (une metadonnee qui n'est pas du texte ne fait pas
// planter l'ecran).
function siteDeConnexion(meta) {
  const domaine = domaineVisible(domaineDe(meta && meta.url));
  const nom = meta && typeof meta.name === 'string' && meta.name.trim() ? meta.name.slice(0, 60) : 'Une dApp';
  return { nom, domaine: domaine || 'Adresse du site inconnue' };
}

function siteDemandeur(sessions, topic) {
  const session = Array.isArray(sessions) ? sessions.find((s) => s && s.topic === topic) : null;
  const meta = session && session.peer && session.peer.metadata;
  const domaine = domaineVisible(domaineDe(meta && meta.url));
  const nom = meta && typeof meta.name === 'string' ? meta.name.slice(0, 60) : '';
  if (!domaine) return { connu: false, texte: 'Site inconnu : vérifie que tu as bien lancé cette action toi-même.' };
  return { connu: true, texte: nom ? `${domaine} (se présente comme « ${nom} »)` : domaine };
}

function montantNatifLisible(value) {
  if (value === undefined || value === null || value === '') return '0';
  try { return ethers.utils.formatEther(ethers.BigNumber.from(value)); } catch { return '⚠️ montant illisible : refuse cette demande'; }
}

module.exports = { siteDemandeur, montantNatifLisible, domaineVisible, domaineDe, siteDeConnexion };
