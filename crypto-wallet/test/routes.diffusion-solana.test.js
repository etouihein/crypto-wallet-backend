'use strict';

// Diffusion Solana : noeud en panne ou muet (16/12/2026).
//
// Avant : @solana/web3.js leve une erreur sans code (« 504 Gateway Timeout:
// ... ») quand le noeud tombe en panne apres avoir recu la transaction. La
// route la classait en refus certain (400 « impossible ») : l'app affichait
// « Erreur » et l'utilisateur renvoyait, avec un risque de double paiement.
// Et sans delai propre, un noeud muet laissait la requete ouverte sans fin.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const SIGNATURE = '5'.repeat(88);
let comportement = 'ok';
const noeud = http.createServer((req, res) => {
  let corps = '';
  req.on('data', (c) => { corps += c; });
  req.on('end', () => {
    const { id, method } = JSON.parse(corps);
    assert.equal(method, 'sendTransaction');
    if (comportement === 'muet') return; // ne repond jamais
    if (comportement === 'coupe') { req.socket.destroy(); return; }
    if (comportement === '504') { res.writeHead(504); res.end('upstream timeout'); return; }
    if (comportement === '403') { res.writeHead(403); res.end('forbidden'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (comportement === 'refus') {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found', data: { logs: [] } } }));
      return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: SIGNATURE }));
  });
});

let serveur; let base;
test.before(async () => {
  await new Promise((r) => noeud.listen(0, '127.0.0.1', r));
  process.env.NEXIA_NO_LISTEN = '1';
  process.env.NODE_ENV = 'test';
  process.env.APP_API_KEYS = 'test-app-key';
  process.env.SOLANA_RPC_URL = `http://127.0.0.1:${noeud.address().port}/`;
  process.env.UPSTREAM_TIMEOUT_MS = '200'; // diffusion : 500 ms
  delete process.env.BROADCAST_RATE_LIMIT_MAX;
  const app = require('../server');
  await new Promise((r) => { serveur = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${serveur.address().port}`;
});
test.after(async () => {
  serveur.closeAllConnections?.();
  noeud.closeAllConnections?.();
  await new Promise((r) => serveur.close(r));
  await new Promise((r) => noeud.close(r));
});

async function diffuser(cas) {
  comportement = cas;
  const r = await fetch(`${base}/wallet/tx/broadcast-solana`, {
    method: 'POST',
    headers: { 'x-api-key': 'test-app-key', 'content-type': 'application/json' },
    body: JSON.stringify({ rawTx: 'AQID' }),
    signal: AbortSignal.timeout(5000),
  });
  return { status: r.status, data: await r.json() };
}

test('diffusion normale -> 200 avec la signature', async () => {
  const { status, data } = await diffuser('ok');
  assert.equal(status, 200);
  assert.equal(data.txHash, SIGNATURE);
});

test('noeud en panne (504) -> 504 incertain, pas « impossible »', async () => {
  const { status, data } = await diffuser('504');
  assert.equal(status, 504, 'un 400 fait afficher « Erreur » et pousse a renvoyer (double paiement)');
  assert.equal(data.incertain, true);
});

test('noeud muet -> le serveur abandonne et repond 504 incertain', async () => {
  const { status, data } = await diffuser('muet');
  assert.equal(status, 504);
  assert.equal(data.incertain, true);
});

test('connexion coupee pendant l envoi -> 504 incertain', async () => {
  const { status, data } = await diffuser('coupe');
  assert.equal(status, 504);
  assert.equal(data.incertain, true);
});

test('vrais refus (simulation refusee, acces interdit) -> restent des 400', async () => {
  for (const cas of ['refus', '403']) {
    const { status, data } = await diffuser(cas);
    assert.equal(status, 400, cas);
    assert.notEqual(data.incertain, true, cas);
  }
});
