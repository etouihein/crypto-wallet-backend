// wallet-final/lib/approbationSwap.js
// ─────────────────────────────────────────────────────────────────
//  Autorisations a signer avant un swap 0x (audit zone 3, 16/12/2026).
//  Rend la liste des montants a autoriser, dans l'ordre :
//   - [] : rien a signer (pas de contrat a autoriser, ou vente d'ETH/BNB,
//     qui ne demande jamais d'autorisation) ;
//   - [montant] : cas courant ;
//   - ['0', montant] : USDT sur Ethereum quand il reste une ancienne
//     autorisation. Son contrat refuse de passer d'un montant non nul a un
//     autre : sans remise a zero, l'autorisation echoue a chaque essai.
// ─────────────────────────────────────────────────────────────────

'use strict';

const USDT_ETHEREUM = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const JETON_NATIF = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

function montantsAAutoriser({ spender, sellAddress, montant, dejaAutorise, chainId }) {
  const jeton = String(sellAddress || '').toLowerCase();
  if (!spender || jeton === JETON_NATIF) return [];
  let reste = 0n;
  try { reste = BigInt(dejaAutorise ?? 0); } catch { reste = 0n; }
  const remiseAZero = Number(chainId) === 1 && jeton === USDT_ETHEREUM && reste > 0n;
  return remiseAZero ? ['0', montant] : [montant];
}

module.exports = { montantsAAutoriser };
