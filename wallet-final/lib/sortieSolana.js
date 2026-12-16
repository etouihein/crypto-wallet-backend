// wallet-final/lib/sortieSolana.js
// Echange qui PART de SOL (LI.FI) : combien de SOL quittent vraiment le wallet ?
// Constat du 16/12/2026 : pour un depart Bitcoin, le montant qui sort est
// controle avant d'afficher et de signer ; pour un depart Solana, RIEN ne
// l'etait (seule la liste des programmes etait affichee). Un devis faux
// pouvait donc vider le compte alors que l'ecran affichait « Tu paies 1 SOL ».
//
// La transaction est SIMULEE par un noeud Solana (rien n'est signe ni envoye),
// et la baisse du solde est comparee au montant saisi.
// Limites : un noeud muet -> « non verifie » affiche en rouge (pas de blocage) ;
// un programme malveillant peut se comporter autrement en vrai qu'en simulation.

'use strict';

const PROGRAMME_SYSTEME = '11111111111111111111111111111111';
// Au-dela du montant saisi : frais de reseau et de priorite, loyer des comptes
// temporaires ouverts par le pont (~0,002 SOL chacun).
const MARGE_LAMPORTS = 30_000_000; // 0,03 SOL
const MARGE_BPS = 300; // 3 %
const DELAI_MS = 12_000;

const entier = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const enSol = (lamports) => String(Math.round(lamports / 1e3) / 1e6);

// simulation = { soldeAvant, erreur, compte } ; compte = etat du wallet apres
// la transaction ({ lamports, owner }), null s'il est vide, undefined si inconnu.
// Renvoie { errors, verifie, sortieLamports }.
function verifierSortieSolana({ simulation, requestedLamports }) {
  const demande = entier(Number(requestedLamports));
  if (!demande) return { errors: ['Montant demandé invalide.'], verifie: false, sortieLamports: null };
  if (!simulation) return { errors: [], verifie: false, sortieLamports: null };
  if (simulation.erreur) {
    return { errors: ["D'après une simulation, cet échange échouerait sur le réseau Solana (solde trop juste pour les frais, ou devis périmé)."], verifie: false, sortieLamports: null };
  }
  const avant = entier(simulation.soldeAvant);
  const apres = simulation.compte === null ? 0 : entier(simulation.compte?.lamports);
  if (avant === null || apres === null) return { errors: [], verifie: false, sortieLamports: null };

  const errors = [];
  const sortieLamports = Math.max(0, avant - apres);
  const plafond = demande + Math.floor((demande * MARGE_BPS) / 10000) + MARGE_LAMPORTS;
  if (sortieLamports > plafond) {
    errors.push(`Le devis ferait sortir ${enSol(sortieLamports)} SOL de ton wallet alors que tu as demandé ${enSol(demande)} SOL.`);
  }
  if (simulation.compte && simulation.compte.owner !== undefined && String(simulation.compte.owner) !== PROGRAMME_SYSTEME) {
    errors.push('Le devis donnerait le contrôle de ton compte Solana à un programme.');
  }
  return { errors, verifie: true, sortieLamports };
}

// Lecture seule. Renvoie null si le noeud ne repond pas (jamais d'exception).
async function simulerSortieSolana({ connection, base64Tx, address, delaiMs = DELAI_MS }) {
  let minuterie;
  try {
    const { VersionedTransaction, PublicKey } = require('@solana/web3.js');
    const tx = VersionedTransaction.deserialize(Buffer.from(base64Tx, 'base64'));
    const travail = (async () => {
      const soldeAvant = await connection.getBalance(new PublicKey(address));
      const { value } = await connection.simulateTransaction(tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
        accounts: { encoding: 'base64', addresses: [address] },
      });
      return { soldeAvant, erreur: value.err || null, compte: value.accounts ? value.accounts[0] : undefined };
    })();
    const delai = new Promise((resolve) => { minuterie = setTimeout(() => resolve(null), delaiMs); });
    return await Promise.race([travail, delai]);
  } catch {
    return null;
  } finally {
    clearTimeout(minuterie);
  }
}

module.exports = { verifierSortieSolana, simulerSortieSolana, enSol, MARGE_LAMPORTS };
