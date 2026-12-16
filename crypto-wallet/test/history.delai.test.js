'use strict';

// Historique (écran « Activité ») : un explorateur qui accepte la connexion
// mais ne répond JAMAIS ne doit ni bloquer l'écran ni empêcher le secours.
//
// Avant le 16/12/2026, les appels de src/history n'avaient aucun délai
// maximum : seul un refus (429, 500...) déclenchait le secours. Un explorateur
// muet laissait la demande suspendue ; l'app abandonnait au bout de 20 s.
//
// Vrai serveur local et vrai fetch : c'est bien l'annulation réelle qui est
// vérifiée, pas une simulation. Aucun accès à Internet.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createHistorySources } = require('../src/history');

const ADRESSE = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3';
const TX = { hash: '0xabc', from: ADRESSE, to: ADRESSE, value: '1', timeStamp: '1700000000', gasUsed: '21000', gasPrice: '1', isError: '0' };

// `muet(url)` : true = connexion acceptée, jamais de réponse ;
// 'corps' = en-têtes envoyés puis plus rien ; false = réponse normale.
async function scene({ muet, env = {}, delaiTotalMs = 900 }, action) {
  const serveur = http.createServer((req, res) => {
    const silence = muet(decodeURIComponent(req.url.slice(1)));
    if (silence === true) return;
    res.writeHead(200, { 'content-type': 'application/json' });
    if (silence === 'corps') { res.write('{"status":"1",'); return; }
    const u = decodeURIComponent(req.url.slice(1));
    res.end(JSON.stringify(u.includes('/api/v2/') ? { items: [] } : { status: '1', message: 'OK', result: u.includes('action=txlist') ? [TX] : [] }));
  });
  serveur.listen(0, '127.0.0.1');
  await new Promise((r) => serveur.once('listening', r));
  const appels = [];
  const sources = createHistorySources({
    env,
    delaiTotalMs,
    logger: { warn() {} },
    sleep: async () => {},
    fetchImpl: (url, options) => {
      appels.push(String(url));
      return fetch(`http://127.0.0.1:${serveur.address().port}/${encodeURIComponent(url)}`, options);
    },
  });
  // Garde-fou : sans délai dans le code testé, on échoue au lieu d'attendre.
  let garde;
  const bloque = new Promise((_, rejeter) => { garde = setTimeout(() => rejeter(new Error('BLOQUE : aucune réponse')), delaiTotalMs + 2500); });
  try {
    return await action((demande) => Promise.race([sources.fetchRawHistory({ address: ADRESSE, limit: 25, ...demande }), bloque]), appels);
  } finally {
    clearTimeout(garde);
    serveur.closeAllConnections();
    await new Promise((r) => serveur.close(r));
  }
}

test('Etherscan muet : le secours Blockscout répond à sa place', async () => {
  await scene({ env: { ETHERSCAN_API_KEY: 'x' }, muet: (u) => u.includes('etherscan.io') }, async (lire) => {
    const r = await lire({ network: 'ethereum' });
    assert.equal(r.source, 'blockscout');
    assert.equal(r.native[0].hash, '0xabc');
  });
});

test('Etherscan qui commence à répondre puis se tait : le secours prend aussi le relais', async () => {
  await scene({ env: { ETHERSCAN_API_KEY: 'x' }, muet: (u) => (u.includes('etherscan.io') ? 'corps' : false) }, async (lire) => {
    assert.equal((await lire({ network: 'polygon' })).source, 'blockscout');
  });
});

test('Etherscan et Blockscout classique muets : l\'API REST v2 a encore le temps de répondre', async () => {
  await scene({ env: { ETHERSCAN_API_KEY: 'x' }, muet: (u) => !u.includes('/api/v2/') }, async (lire) => {
    assert.equal((await lire({ network: 'ethereum' })).source, 'blockscout-v2');
  });
});

test('avec la clé payante, le dernier recours a lui aussi sa part de temps', async () => {
  await scene({ env: { ETHERSCAN_API_KEY: 'x', BLOCKSCOUT_API_KEY: 'y' }, delaiTotalMs: 1200, muet: (u) => !u.includes('api.blockscout.com') }, async (lire) => {
    assert.equal((await lire({ network: 'ethereum' })).source, 'blockscout-devportal');
  });
});

test('tout est muet : erreur dans le temps prévu, sur chaque réseau', async () => {
  const env = { ETHERSCAN_API_KEY: 'x', NODEREAL_API_KEY: 'z' };
  for (const network of ['ethereum', 'base', 'bsc']) {
    await scene({ env, muet: () => true, delaiTotalMs: 600 }, async (lire) => {
      await assert.rejects(lire({ network }), (e) => !/BLOQUE/.test(e.message), `${network} : doit échouer proprement`);
    });
  }
});

test('délai par défaut : plus court que les 20 s accordées par l\'app', () => {
  const source = require('fs').readFileSync(require.resolve('../src/history'), 'utf8');
  const ms = Number(source.match(/DELAI_TOTAL_MS = ([\d_]+)/)[1].replace(/_/g, ''));
  assert.ok(ms >= 10_000 && ms < 20_000, `délai total ${ms} ms`);
});
