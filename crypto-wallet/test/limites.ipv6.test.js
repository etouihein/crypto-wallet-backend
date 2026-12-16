'use strict';

// Limites anti-abus et adresses IPv6 (13/12/2026).
//
// Avant : chaque limite (globale 100 / 15 min, devis, diffusion, paiements,
// images, connexion admin, /stats) comptait par adresse IP EXACTE. Une box ou
// un telephone en IPv6 recoit un bloc entier d'adresses (/64 = 18 milliards de
// milliards) : en changeant d'adresse a chaque requete, un abuseur n'etait
// jamais limite (quota CoinGecko partage use -> prix differes pour tous, devis
// 0x/LI.FI, galerie NFT...). Maintenant une adresse IPv6 compte pour son bloc
// /56 (meme regle que la version 8 d'express-rate-limit) ; IPv4 inchange.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NEXIA_NO_LISTEN = '1';
process.env.NODE_ENV = 'production'; // « trust proxy » : vraie IP lue dans X-Forwarded-For
process.env.HTTPS_TERMINATED_BY_PROXY = '1';
process.env.APP_API_KEYS = 'test-app-key';
delete process.env.RATE_LIMIT_MAX;
delete process.env.ADMIN_PATH;
delete process.env.ADMIN_PASSWORD_HASH;

const app = require('../server');
let serveur; let base;

test.before(async () => {
  await new Promise((r) => { serveur = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${serveur.address().port}`;
});
test.after(async () => { await new Promise((r) => serveur.close(r)); });

// Consultation sans appel exterieur (nom de crypto invalide -> 400).
const consulter = (ip) => fetch(`${base}/wallet/coin/NOM%20INVALIDE`, {
  headers: { 'x-api-key': 'test-app-key', 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' },
}).then((r) => r.status);

test('changer d adresse dans son bloc IPv6 ne contourne plus la limite globale', async () => {
  for (let i = 1; i <= 100; i++) assert.notEqual(await consulter(`2001:db8:aa:1::${i.toString(16)}`), 429);
  assert.equal(await consulter('2001:db8:aa:1::ffff'), 429, '101e requete du meme abonne IPv6');
  assert.equal(await consulter('2001:db8:aa:2a::1'), 429, 'autre /64 du meme /56');
  assert.equal(await consulter('2001:db8:bb:1::1'), 400, 'un autre abonne n est pas touche');
  assert.equal(await consulter('203.0.113.7'), 400, 'IPv4 inchange');
});

test('cleClient : IPv4 et IPv4 dans IPv6 identiques, IPv6 regroupe par /56', () => {
  const { cleClient } = require('../src/cleClient');
  assert.equal(cleClient({ ip: '203.0.113.7' }), '203.0.113.7');
  assert.equal(cleClient({ ip: '::ffff:203.0.113.7' }), '203.0.113.7');
  assert.equal(cleClient({ ip: '2001:db8:aa:1::5' }), cleClient({ ip: '2001:db8:aa:ff:1234::9' }));
  assert.notEqual(cleClient({ ip: '2001:db8:aa:100::1' }), cleClient({ ip: '2001:db8:aa:1::1' }));
  assert.equal(typeof cleClient({}), 'string');
  assert.equal(cleClient({ ip: 'pas une ip' }), 'pas une ip');
});
