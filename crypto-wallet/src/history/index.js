'use strict';

// Sources de l'historique des transactions (écran « Activité » de l'app).
//
// Etherscan V2 a retiré BNB Chain, Optimism et Base de son offre gratuite
// (« Free API access is not supported for this chain », revérifié chaîne par
// chaîne le 16/09/2026) : sur ces trois réseaux /tx/history répondait 500 et
// l'écran Activité restait vide. Chaque réseau a donc sa source :
//
//   - Ethereum, Polygon, Arbitrum : Etherscan V2, inchangé, avec Blockscout en
//     secours si Etherscan refuse (quota, clé, panne) ;
//   - Optimism, Base : Blockscout. Son API « compatible Etherscan » renvoie
//     exactement les mêmes noms de champs (hash, from, to, value, timeStamp,
//     gasUsed, gasPrice, isError, tokenSymbol, tokenDecimal), donc la mise en
//     forme de la route n'a pas bougé d'une ligne ;
//   - BNB Chain : NodeReal, qu'aucune instance Blockscout ne couvre (bsc.,
//     bnb. et binance.blockscout.com répondent 404) et que Routescan ne sert
//     pas non plus. nr_getAssetTransfers accepte une requête sans plage de
//     blocs — la limite de 2 000 000 blocs ne vaut que pour une plage
//     explicite, soit 10 jours seulement à 0,45 s/bloc — et fournit déjà
//     gasUsed, gasPrice et receiptsStatus : les frais de gaz payés et les
//     transactions échouées sont connus sans appel supplémentaire.
//
// Si l'instance publique d'un réseau tombe, un dernier niveau payant prend le
// relais : api.blockscout.com, l'API multichaîne du DevPortal, qui exige une
// clé. Elle n'est jamais appelée tant que le gratuit répond.
//
// Toutes les sources rendent la même chose : deux listes brutes au format
// Etherscan, { native, tokens }. La route reste seule responsable de la mise
// en forme envoyée à l'app.

const ETHERSCAN_CHAIN_IDS = { ethereum: 1, bsc: 56, polygon: 137, arbitrum: 42161, optimism: 10, base: 8453 };

const BLOCKSCOUT_HOSTS = {
  ethereum: 'https://eth.blockscout.com',
  polygon: 'https://polygon.blockscout.com',
  arbitrum: 'https://arbitrum.blockscout.com',
  // optimism.blockscout.com répond 301 vers explorer.optimism.io (l'explorateur
  // officiel, lui aussi propulsé par Blockscout) : on vise la destination
  // directement pour éviter un aller-retour à chaque appel.
  optimism: 'https://explorer.optimism.io',
  base: 'https://base.blockscout.com',
};

// Dernier recours, payant : l'API multichaîne du DevPortal, adressée par
// identifiant de chaîne (https://api.blockscout.com/8453/api...). Sans clé elle
// répond 402. Elle n'entre en jeu que si l'instance publique du réseau tombe —
// le jour où Blockscout mettrait ses instances gratuites derrière le même
// compteur (annoncé pour Base, Polygon et ZkSync au 1er octobre 2026 sur
// l'offre DevPortal), l'écran Activité continuerait de fonctionner.
const BLOCKSCOUT_MULTICHAIN = 'https://api.blockscout.com';

// Couverture vérifiée une chaîne à la fois le 18/09/2026. BNB Chain en est
// ABSENTE (« Network not supported ») : c'est pourquoi cette table est distincte
// d'ETHERSCAN_CHAIN_IDS, qui elle contient 56. Sans conséquence, BNB Chain passe
// par NodeReal et n'emprunte jamais ce chemin.
const BLOCKSCOUT_MULTICHAIN_CHAIN_IDS = { ethereum: 1, polygon: 137, arbitrum: 42161, optimism: 10, base: 8453 };

// Source principale par réseau. Un réseau absent de cette table (sepolia...)
// garde exactement le comportement d'avant : Etherscan, chainid 1 par défaut.
const PRIMARY_SOURCE = {
  ethereum: 'etherscan',
  polygon: 'etherscan',
  arbitrum: 'etherscan',
  optimism: 'blockscout',
  base: 'blockscout',
  bsc: 'nodereal',
};

// Temps total accordé à une demande d'historique, tous secours compris. L'app
// abandonne au bout de 20 s : répondre après ne sert plus à rien.
const DELAI_TOTAL_MS = 18_000;

function createHistorySources({ fetchImpl, env = process.env, logger = console, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), retries = 3, delaiTotalMs = DELAI_TOTAL_MS } = {}) {
  const doFetch = (...args) => (fetchImpl || globalThis.fetch)(...args);

  // Avant le 16/12/2026, aucun appel d'ici n'avait de délai maximum : un
  // explorateur qui accepte la connexion sans jamais répondre bloquait l'écran
  // Activité, et le secours prévu pour les pannes n'était jamais essayé (il
  // n'attend qu'une erreur). Le temps restant est partagé à parts égales entre
  // la source essayée et les secours encore disponibles derrière elle ; une
  // source qui échoue vite laisse donc son temps aux suivantes.
  function creerPartage() {
    const fin = Date.now() + delaiTotalMs;
    return (sourcesRestantes) => AbortSignal.timeout(Math.max(1, Math.floor((fin - Date.now()) / sourcesRestantes)));
  }

  // Les explorateurs publics limitent le débit : un 429 est arrivé en essai
  // réel sur Optimism. On réessaie, en espaçant, plutôt que de renvoyer une
  // erreur à l'app pour un simple à-coup. Une vraie erreur (404, paramètre
  // refusé) remonte tout de suite, sans réessai inutile.
  async function getJson(url, signal, options = { headers: { accept: 'application/json' } }) {
    let lastError;
    for (let attempt = 0; attempt < retries; attempt++) {
      if (attempt > 0) await sleep(300 * attempt);
      const response = await doFetch(url, { ...options, signal });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }
    throw lastError;
  }

  // Etherscan et Blockscout partagent ce format. status "0" accompagné de
  // « No transactions found » n'est pas une erreur : c'est une adresse sans
  // aucune transaction, donc une liste vide.
  function readList(data, label) {
    if (Array.isArray(data.result)) return data.result;
    if (String(data.status) === '0' && /no .*(transactions|transfers).* found/i.test(String(data.message))) return [];
    throw new Error(`${label} : ${data.result || data.message || 'reponse inattendue'}`);
  }

  // Paramètres identiques à ceux d'avant, y compris endblock=99999999 :
  // Etherscan ne s'en sert pas comme d'un vrai plafond (Arbitrum, bloc
  // 505 000 000, renvoie bien ses transactions de 2026), et on ne change pas
  // une requête qui marche sur les trois réseaux qu'il couvre encore.
  async function etherscan(network, address, limit, signal) {
    const apiKey = env.ETHERSCAN_API_KEY;
    if (!apiKey) throw new Error('ETHERSCAN_API_KEY manquante dans .env');
    const chainid = ETHERSCAN_CHAIN_IDS[network] || ETHERSCAN_CHAIN_IDS.ethereum;
    const base = { chainid, address, startblock: 0, endblock: 99999999, page: 1, offset: limit, sort: 'desc', apikey: apiKey, module: 'account' };
    const call = async (action) => readList(await getJson(`https://api.etherscan.io/v2/api?${new URLSearchParams({ ...base, action })}`, signal), `Etherscan ${action}`);
    const [native, tokens] = await Promise.all([call('txlist'), call('tokentx')]);
    return { native, tokens, source: 'etherscan' };
  }

  // Aucune borne de blocs ici, volontairement. L'appel Etherscan historique
  // envoie endblock=99999999 et Etherscan s'en accommode, mais Blockscout
  // l'applique à la lettre : sur Optimism, dont la chaîne en est au bloc
  // 156 000 000, cette borne masquait la TOTALITÉ de l'historique (0 résultat),
  // et sur Arbitrum (bloc 505 000 000) elle le figeait à juin 2023. Vérifié le
  // 16/09/2026 : la même requête sans borne renvoie bien les transactions
  // récentes. Sans borne, le défaut des deux API est « toute la chaîne ».
  // Un seul lecteur pour les deux hôtes possibles : l'instance publique du
  // réseau et, en dernier recours, l'API multichaîne payante. Les deux servent
  // le même format « compatible Etherscan », seul l'hôte change.
  async function legacyAt(host, address, limit, apiKey, source, signal) {
    const base = { module: 'account', address, page: 1, offset: limit, sort: 'desc', ...(apiKey ? { apikey: apiKey } : {}) };
    const call = async (action) => readList(await getJson(`${host}/api?${new URLSearchParams({ ...base, action })}`, signal), `Blockscout ${action}`);
    const [native, tokens] = await Promise.all([call('txlist'), call('tokentx')]);
    return { native, tokens, source };
  }

  async function blockscoutLegacy(network, address, limit, signal) {
    const host = BLOCKSCOUT_HOSTS[network];
    if (!host) throw new Error(`Blockscout ne couvre pas le reseau ${network}`);
    // Vérifié le 18/09/2026 : les instances publiques acceptent le paramètre
    // apikey sans broncher (200), qu'elles s'en servent ou non.
    return legacyAt(host, address, limit, env.BLOCKSCOUT_API_KEY, 'blockscout', signal);
  }

  // Dernier recours, payant : n'est atteint que si les deux niveaux gratuits
  // ont échoué, donc ne consomme aucun crédit en temps normal.
  async function blockscoutDevPortal(network, address, limit, signal) {
    const apiKey = env.BLOCKSCOUT_API_KEY;
    if (!apiKey) throw new Error('BLOCKSCOUT_API_KEY manquante dans .env');
    const chainId = BLOCKSCOUT_MULTICHAIN_CHAIN_IDS[network];
    if (!chainId) throw new Error(`api.blockscout.com ne couvre pas le reseau ${network}`);
    return legacyAt(`${BLOCKSCOUT_MULTICHAIN}/${chainId}`, address, limit, apiKey, 'blockscout-devportal', signal);
  }

  const isoToSeconds = (v) => String(Math.floor(Date.parse(v) / 1000) || 0);

  // Secours sur la même instance : l'API REST v2. Constaté le 16/09/2026,
  // l'ancienne API /api est bridée bien plus tôt que /api/v2 — 429 sur l'une
  // et 200 sur l'autre au même instant, depuis la même adresse. Optimism et
  // Base n'ont aucune autre source possible : Etherscan les refuse en offre
  // gratuite et Routescan répond « chain not supported ». Une seule différence
  // assumée : les transferts de jetons de v2 ne portent pas le gaz, donc les
  // frais de ces lignes valent 0 tant que l'API classique ne revient pas.
  async function blockscoutRest(network, address, limit, signal) {
    const host = BLOCKSCOUT_HOSTS[network];
    if (!host) throw new Error(`Blockscout ne couvre pas le reseau ${network}`);
    const items = async (path) => {
      const data = await getJson(`${host}/api/v2/addresses/${address}/${path}`, signal);
      return Array.isArray(data.items) ? data.items.slice(0, limit) : [];
    };
    const [rawNative, rawTokens] = await Promise.all([items('transactions'), items('token-transfers')]);
    const native = rawNative.map((t) => ({
      hash: String(t.hash || ''),
      from: String((t.from && t.from.hash) || ''),
      to: String((t.to && t.to.hash) || ''),
      value: String(t.value != null ? t.value : '0'),
      timeStamp: isoToSeconds(t.timestamp),
      gasUsed: String(t.gas_used != null ? t.gas_used : '0'),
      gasPrice: String(t.gas_price != null ? t.gas_price : '0'),
      isError: t.result === 'success' || t.status === 'ok' ? '0' : '1',
    }));
    const tokens = rawTokens.map((t) => ({
      hash: String(t.transaction_hash || ''),
      from: String((t.from && t.from.hash) || ''),
      to: String((t.to && t.to.hash) || ''),
      value: String((t.total && t.total.value) != null ? t.total.value : '0'),
      timeStamp: isoToSeconds(t.timestamp),
      gasUsed: '0',
      gasPrice: '0',
      tokenSymbol: String((t.token && t.token.symbol) || ''),
      tokenDecimal: String((t.total && t.total.decimals) != null ? t.total.decimals : ((t.token && t.token.decimals) != null ? t.token.decimals : 18)),
    }));
    return { native, tokens, source: 'blockscout-v2' };
  }

  async function blockscout(network, address, limit, partage = creerPartage()) {
    const payant = env.BLOCKSCOUT_API_KEY ? 1 : 0;
    try {
      return await blockscoutLegacy(network, address, limit, partage(2 + payant));
    } catch (error) {
      logger.warn(`Historique ${network} : API Blockscout classique indisponible (${error.message}), passage à l'API REST v2.`);
      try {
        return await blockscoutRest(network, address, limit, partage(1 + payant));
      } catch (restError) {
        // Sans clé, on remonte l'erreur de l'instance publique : c'est elle qui
        // décrit la vraie panne, pas l'absence d'un secours facultatif.
        if (!env.BLOCKSCOUT_API_KEY) throw restError;
        logger.warn(`Historique ${network} : instance publique injoignable (${restError.message}), repli sur api.blockscout.com (payant).`);
        return blockscoutDevPortal(network, address, limit, partage(1));
      }
    }
  }

  const toDecimal = (v) => {
    if (v === null || v === undefined) return '0';
    const s = String(v);
    return s.startsWith('0x') ? BigInt(s).toString() : s;
  };

  // blockTimeStamp arrive en secondes, en millisecondes ou en date ISO selon
  // les réponses : on ramène toujours en secondes, comme Etherscan.
  function toSeconds(ts) {
    if (typeof ts === 'string' && !/^\d+$/.test(ts)) {
      const parsed = Math.floor(Date.parse(ts) / 1000);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    const n = Number(toDecimal(ts));
    if (!Number.isFinite(n)) return 0;
    return n > 1e12 ? Math.floor(n / 1000) : n;
  }

  function fromNodeReal(t) {
    const common = {
      hash: String(t.hash || ''),
      from: String(t.from || ''),
      to: String(t.to || ''),
      value: toDecimal(t.value),
      timeStamp: String(toSeconds(t.blockTimeStamp)),
      gasUsed: toDecimal(t.gasUsed),
      gasPrice: toDecimal(t.gasPrice),
    };
    if (t.category === '20') {
      return { ...common, tokenSymbol: String(t.asset || ''), tokenDecimal: String(t.decimal != null ? t.decimal : 18) };
    }
    return { ...common, isError: String(t.receiptsStatus) === '0' ? '1' : '0' };
  }

  async function nodereal(address, limit, signal) {
    const apiKey = env.NODEREAL_API_KEY;
    if (!apiKey) throw new Error('NODEREAL_API_KEY manquante dans .env');
    const url = `https://bsc-mainnet.nodereal.io/v1/${apiKey}`;
    let id = 0;
    // Une requête par sens : fromAddress et toAddress se combinent en ET et non
    // en OU, donc un seul des deux ne donnerait que la moitié de l'historique.
    const transfers = async (direction) => {
      // Même règle que les autres explorateurs : un 429 ou un 5xx est réessayé
      // (16/12/2026). NodeReal est la SEULE source de BNB Chain : avant, un
      // simple à-coup suffisait à afficher une erreur dans l'écran Activité.
      let data;
      try {
        data = await getJson(url, signal, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: ++id,
            method: 'nr_getAssetTransfers',
            params: [{ category: ['external', '20'], [`${direction}Address`]: address, order: 'desc', maxCount: `0x${Number(limit).toString(16)}` }],
          }),
        });
      } catch (error) {
        if (/^HTTP \d+$/.test(error.message)) throw new Error(`NodeReal ${error.message}`);
        throw error;
      }
      if (data.error) throw new Error(`NodeReal : ${data.error.message || JSON.stringify(data.error)}`);
      return (data.result && Array.isArray(data.result.transfers)) ? data.result.transfers : [];
    };

    const [sent, received] = await Promise.all([transfers('from'), transfers('to')]);
    const seen = new Set();
    const native = [];
    const tokens = [];
    for (const t of [...sent, ...received]) {
      // Un envoi à soi-même ressort dans les deux sens : on ne le garde qu'une fois.
      const key = [t.hash, t.category, t.logIndex, t.traceIndex, t.from, t.to, t.value].join(':');
      if (seen.has(key)) continue;
      seen.add(key);
      (t.category === '20' ? tokens : native).push(fromNodeReal(t));
    }
    const mostRecent = (list) => list.sort((a, b) => Number(b.timeStamp) - Number(a.timeStamp)).slice(0, limit);
    return { native: mostRecent(native), tokens: mostRecent(tokens), source: 'nodereal' };
  }

  async function fetchRawHistory({ network, address, limit = 25 }) {
    const source = PRIMARY_SOURCE[network];
    const partage = creerPartage();
    if (source === 'nodereal') return nodereal(address, limit, partage(1));
    if (source === 'blockscout') return blockscout(network, address, limit, partage);
    const secours = BLOCKSCOUT_HOSTS[network] ? (env.BLOCKSCOUT_API_KEY ? 3 : 2) : 0;
    try {
      return await etherscan(network, address, limit, partage(1 + secours));
    } catch (error) {
      if (!BLOCKSCOUT_HOSTS[network]) throw error;
      logger.warn(`Historique ${network} : Etherscan indisponible (${error.message}), repli sur Blockscout.`);
      return blockscout(network, address, limit, partage);
    }
  }

  return { fetchRawHistory, etherscan, blockscout, blockscoutLegacy, blockscoutRest, blockscoutDevPortal, nodereal };
}

module.exports = { createHistorySources, ETHERSCAN_CHAIN_IDS, BLOCKSCOUT_HOSTS, BLOCKSCOUT_MULTICHAIN, BLOCKSCOUT_MULTICHAIN_CHAIN_IDS, PRIMARY_SOURCE };
