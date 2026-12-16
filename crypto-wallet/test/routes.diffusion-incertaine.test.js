'use strict';

// Diffusion d'une transaction signee : reponse « incertaine » (13/12/2026).
//
// Avant : /tx/broadcast, -solana et -bitcoin repondaient 400 « Diffusion de la
// transaction impossible » pour TOUTE erreur, y compris quand le noeud avait
// peut-etre deja recu la transaction :
//   - le noeud repond « already known » (il l'a deja dans sa file),
//   - la connexion au noeud est coupee apres l'envoi (« missing response »),
//   - Blockstream ne repond pas a temps (meme delai, 25 s, que l'app).
// L'app affichait alors « ❌ Erreur » au lieu de « Envoi peut-etre parti, NE
// RECOMMENCE PAS » : l'utilisateur renvoyait, et un second envoi signe est une
// seconde transaction (double paiement). L'app sait deja gerer ce cas quand le
// serveur repond 502/504 (lib/txErrors.js diffusionIncertaine).
//
// Maintenant : ces cas repondent 504 { incertain: true } ; un vrai refus du
// reseau (solde insuffisant, transaction rejetee) reste un 400.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { ethers } = require('ethers');

// Faux noeud Ethereum (JSON-RPC) et faux Blockstream, sur la machine du test.
let comportementEth = 'ok';
let comportementBtc = 'ok';
const noeud = http.createServer((req, res) => {
  let corps = '';
  req.on('data', (c) => { corps += c; });
  req.on('end', () => {
    if (req.url.startsWith('/btc')) {
      if (comportementBtc === 'muet') return; // ne repond jamais
      if (comportementBtc === 'refus') { res.writeHead(400); return res.end('sendrawtransaction RPC error: {"code":-25,"message":"bad-txns-inputs-missingorspent"}'); }
      if (comportementBtc === 'deja') { res.writeHead(400); return res.end('sendrawtransaction RPC error: {"code":-27,"message":"txn-already-known"}'); }
      res.writeHead(200); return res.end('ab'.repeat(32));
    }
    const demandes = JSON.parse(corps);
    const repondre = (d) => {
      if (d.method === 'eth_chainId') return { jsonrpc: '2.0', id: d.id, result: '0x1' };
      if (d.method === 'net_version') return { jsonrpc: '2.0', id: d.id, result: '1' };
      if (d.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: d.id, result: '0x10' };
      if (d.method === 'eth_sendRawTransaction') {
        if (comportementEth === 'coupe') return 'COUPE';
        if (comportementEth === 'deja') return { jsonrpc: '2.0', id: d.id, error: { code: -32000, message: 'already known' } };
        if (comportementEth === 'solde') return { jsonrpc: '2.0', id: d.id, error: { code: -32000, message: 'insufficient funds for gas * price + value' } };
        return { jsonrpc: '2.0', id: d.id, result: ethers.utils.keccak256(d.params[0]) };
      }
      return { jsonrpc: '2.0', id: d.id, error: { code: -32601, message: 'inconnu' } };
    };
    const r = Array.isArray(demandes) ? demandes.map(repondre) : repondre(demandes);
    if (r === 'COUPE' || (Array.isArray(r) && r.includes('COUPE'))) return req.socket.destroy();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r));
  });
});

let app; let serveur; let base; let rawTx; let hashAttendu;

test.before(async () => {
  await new Promise((r) => noeud.listen(0, '127.0.0.1', r));
  const port = noeud.address().port;
  process.env.NEXIA_NO_LISTEN = '1';
  process.env.NODE_ENV = 'test';
  process.env.APP_API_KEYS = 'test-app-key';
  process.env.ETHEREUM_RPC_URL = `http://127.0.0.1:${port}/eth`;
  process.env.BLOCKSTREAM_API_URL = `http://127.0.0.1:${port}/btc`;
  process.env.UPSTREAM_TIMEOUT_MS = '200'; // diffusion Bitcoin : 500 ms
  delete process.env.BROADCAST_RATE_LIMIT_MAX;
  app = require('../server');
  await new Promise((r) => { serveur = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${serveur.address().port}`;
  const w = ethers.Wallet.createRandom();
  rawTx = await w.signTransaction({ to: w.address, value: 1, nonce: 0, gasLimit: 21000, gasPrice: 1e9, chainId: 1 });
  hashAttendu = ethers.utils.keccak256(rawTx);
});
test.after(async () => {
  await new Promise((r) => serveur.close(r));
  noeud.closeAllConnections?.();
  await new Promise((r) => noeud.close(r));
});

const CLE = { 'x-api-key': 'test-app-key', 'content-type': 'application/json' };
async function diffuser(chemin, corps) {
  const r = await fetch(`${base}/wallet/${chemin}`, { method: 'POST', headers: CLE, body: JSON.stringify(corps) });
  return { status: r.status, data: await r.json() };
}

test('EVM : diffusion normale -> 200 avec le hash', async () => {
  comportementEth = 'ok';
  const { status, data } = await diffuser('tx/broadcast', { rawTx, network: 'ethereum' });
  assert.equal(status, 200);
  assert.equal(data.txHash, hashAttendu);
});

test('EVM : le noeud repond « already known » -> 504 incertain (la transaction est deja partie)', async () => {
  comportementEth = 'deja';
  const { status, data } = await diffuser('tx/broadcast', { rawTx, network: 'ethereum' });
  assert.equal(status, 504, 'un 400 fait afficher « Erreur » et pousse a renvoyer (double paiement)');
  assert.equal(data.success, false);
  assert.equal(data.incertain, true);
  assert.equal(data.txHash, hashAttendu, 'le hash permet a l app de suivre la transaction');
});

test('EVM : connexion au noeud coupee pendant l envoi -> 504 incertain', async () => {
  comportementEth = 'coupe';
  const { status, data } = await diffuser('tx/broadcast', { rawTx, network: 'ethereum' });
  assert.equal(status, 504);
  assert.equal(data.incertain, true);
});

test('EVM : vrai refus du reseau (solde insuffisant) -> reste un 400', async () => {
  comportementEth = 'solde';
  const { status, data } = await diffuser('tx/broadcast', { rawTx, network: 'ethereum' });
  assert.equal(status, 400);
  assert.notEqual(data.incertain, true);
});

test('Bitcoin : Blockstream ne repond pas a temps -> 504 incertain', async () => {
  comportementBtc = 'muet';
  const { status, data } = await diffuser('tx/broadcast-bitcoin', { rawTx: '0200' });
  assert.equal(status, 504, 'le serveur abandonne au meme moment que l app : il ne doit pas dire « impossible »');
  assert.equal(data.incertain, true);
});

test('Bitcoin : « txn-already-known » -> 504 incertain', async () => {
  comportementBtc = 'deja';
  const { status, data } = await diffuser('tx/broadcast-bitcoin', { rawTx: '0200' });
  assert.equal(status, 504);
  assert.equal(data.incertain, true);
});

test('Bitcoin : vrai refus (entrees deja depensees) -> reste un 400 ; succes -> 200', async () => {
  comportementBtc = 'refus';
  let r = await diffuser('tx/broadcast-bitcoin', { rawTx: '0200' });
  assert.equal(r.status, 400);
  comportementBtc = 'ok';
  r = await diffuser('tx/broadcast-bitcoin', { rawTx: '0200' });
  assert.equal(r.status, 200);
  assert.equal(r.data.txHash, 'ab'.repeat(32));
});
