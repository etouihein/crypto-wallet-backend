'use strict';

// Rapports du bot de trading personnel (POST /bot/rapport) et page admin /bot.
// Vrai serveur Express, vraie base SQLite en mémoire, aucun réseau extérieur.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const { openRevenueDb } = require('../src/revenue/db');
const bot = require('../src/admin/tradingBot');
const { createAdminRouter } = require('../src/admin/router');
const { hashPassword } = require('../src/admin/auth');
const views = require('../src/admin/views');

const JETON = 'jeton-de-test-du-bot-0123456789abcdef-XYZ';
const EMPREINTE = crypto.createHash('sha256').update(JETON).digest('hex');
const ADMIN_PATH = '/Xy7_aB3kLm9QpR2sTu';
const PASSWORD = 'mot-de-passe-de-test-solide';

function rapport(extra = {}) {
  return {
    v: 1,
    mode: 'live',
    envoye_le: '2026-12-16T03:00:00+00:00',
    etat: { heartbeat: '2026-12-16T02:59:30+00:00', arret_urgence: null, ip_bloquee: false, pause: false },
    capital: { total: 42.8, disponible: 40.1, plus_haut: 46.67, baisse_pct: 8.3, devise: 'USDC' },
    resultats: { jour: -0.5, semaine: 1.2, mois: 3.4, total: -0.89, levier_realise: 11.14 },
    positions: [{ crypto: 'BTC', type: 'levier', sens: 'baisse', levier: 10, entree: 47628, prix: 47100.5, stop: 48530.9, objectif: 35654.4, resultat: 4.6, resultat_pct: 11, mise: 41.91 }],
    derniers_trades: [{ crypto: 'SOL', type: 'levier', date: '2026-12-13T00:08:33+00:00', resultat: 2.8 }],
    ...extra,
  };
}

async function demarrer({ env = { BOT_REPORT_TOKEN_SHA256: EMPREINTE } } = {}) {
  const db = openRevenueDb(':memory:');
  const app = express();
  const logger = { log() {}, warn() {} };
  const monte = bot.monterRapportBot(app, { env, getDb: () => db, logger });
  app.use(ADMIN_PATH, createAdminRouter({ passwordHash: hashPassword(PASSWORD), getServices: () => ({ db }) }));
  app.use((req, res) => res.status(404).json({ success: false }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const envoyer = (corps, { jeton = JETON, brut } = {}) => fetch(`${origin}/bot/rapport`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) },
    body: brut !== undefined ? brut : JSON.stringify(corps),
  });
  const cookie = async () => {
    const res = await fetch(`${origin}${ADMIN_PATH}/login`, { method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: `password=${encodeURIComponent(PASSWORD)}` });
    return res.headers.get('set-cookie').split(';')[0];
  };
  const page = async (c) => fetch(`${origin}${ADMIN_PATH}/bot`, { redirect: 'manual', headers: c ? { cookie: c } : {} });
  const nb = () => db.prepare('SELECT COUNT(*) AS n FROM trading_bot_reports').get().n;
  return { db, monte, envoyer, cookie, page, nb, close: () => new Promise((r) => server.close(r)) };
}

test("sans BOT_REPORT_TOKEN_SHA256 valide, la route n'existe pas", async () => {
  for (const env of [{}, { BOT_REPORT_TOKEN_SHA256: 'abc' }]) {
    const s = await demarrer({ env });
    try {
      assert.equal(s.monte, false);
      assert.equal((await s.envoyer(rapport())).status, 404);
    } finally { await s.close(); }
  }
});

test('jeton absent ou faux : 401, rien enregistré', async () => {
  const s = await demarrer();
  try {
    assert.equal((await s.envoyer(rapport(), { jeton: null })).status, 401);
    assert.equal((await s.envoyer(rapport(), { jeton: 'x'.repeat(40) })).status, 401);
    assert.equal(s.nb(), 0);
  } finally { await s.close(); }
});

test('rapport valide : enregistré, visible sur la page admin seulement une fois connecté', async () => {
  const s = await demarrer();
  try {
    const res = await s.envoyer(rapport());
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(s.nb(), 1);
    const anonyme = await s.page();
    assert.equal(anonyme.status, 303);                      // redirigé vers la connexion
    const html = await (await s.page(await s.cookie())).text();
    assert.match(html, /Bot de trading/);
    assert.match(html, /42,80 USDC/);
    assert.match(html, /BTC/);
    assert.match(html, /baisse/);
    assert.match(html, /en marche/);
  } finally { await s.close(); }
});

test('rapports invalides : 400 et rien enregistré', async () => {
  const s = await demarrer();
  try {
    const mauvais = [
      rapport({ v: 2 }),
      rapport({ mode: 'admin' }),
      rapport({ capital: { total: 'beaucoup' } }),
      rapport({ capital: { total: 1e300 } }),
      rapport({ positions: [{ ...rapport().positions[0], crypto: '<script>' }] }),
      rapport({ positions: Array.from({ length: 21 }, () => rapport().positions[0]) }),
      rapport({ derniers_trades: [{ crypto: 'SOL', type: 'levier', date: 'hier', resultat: 1 }] }),
      [rapport()],
    ];
    for (const r of mauvais) assert.equal((await s.envoyer(r)).status, 400, JSON.stringify(r).slice(0, 80));
    assert.equal((await s.envoyer(null, { brut: '{pas du json' })).status, 400);
    assert.equal((await s.envoyer(null, { brut: JSON.stringify(rapport({ bourrage: 'x'.repeat(20000) })) })).status, 413);
    assert.equal(s.nb(), 0);
  } finally { await s.close(); }
});

test('validation : champs inconnus ignorés, texte nettoyé (pas de balise ni de lien)', () => {
  const r = bot.validerRapport(rapport({
    secret: 'ne-doit-pas-etre-garde',
    etat: { arret_urgence: '<img src=x onerror=alert(1)> voir https://evil.example/x', ip_bloquee: 'oui' },
  }));
  assert.equal(r.secret, undefined);
  assert.equal(r.etat.ip_bloquee, false);                  // seul le vrai booléen true compte
  assert.doesNotMatch(r.etat.arret_urgence, /[<>]|https?:/);
  assert.match(r.etat.arret_urgence, /\(lien\)/);
});

test("la page échappe tout ce qui vient du rapport (défense en profondeur)", () => {
  const brut = { ...rapport(), recu_le: Date.now(), etat: { arret_urgence: '<script>alert(1)</script>' } };
  brut.positions = [{ ...brut.positions[0], crypto: '<b>X</b>' }];
  const html = views.botPage({ base: ADMIN_PATH, nonce: 'n', rapport: brut, points: [], nowMs: Date.now() });
  assert.doesNotMatch(html, /<script>alert|<b>X<\/b>/);
  assert.match(html, /&lt;script&gt;/);
});

test("état : plus de 5 minutes sans rapport = bot arrêté ; IP refusée signalée", () => {
  const vieux = { ...bot.validerRapport(rapport()), recu_le: Date.now() - 11 * 60000 };
  assert.match(views.botPage({ base: '', nonce: 'n', rapport: vieux, points: [], nowMs: Date.now() }), /depuis 11 min/);
  const ip = { ...bot.validerRapport(rapport({ etat: { ip_bloquee: true } })), recu_le: Date.now() };
  assert.match(views.botPage({ base: '', nonce: 'n', rapport: ip, points: [], nowMs: Date.now() }), /adresse IP/);
  assert.match(views.botPage({ base: '', nonce: 'n', rapport: null, points: [], nowMs: Date.now() }), /Aucun rapport/);
});

test('seuls les derniers rapports sont gardés ; courbe du capital', () => {
  const db = openRevenueDb(':memory:');
  const r = bot.validerRapport(rapport());
  const t0 = Date.now() - 3600 * 1000;
  for (let i = 0; i < bot.MAX_RAPPORTS + 25; i++) bot.enregistrerRapport(db, { ...r, capital: { ...r.capital, total: 40 + i / 1000 } }, t0 + i * 1000);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM trading_bot_reports').get().n, bot.MAX_RAPPORTS);
  assert.equal(bot.dernierRapport(db).capital.total, 40 + (bot.MAX_RAPPORTS + 24) / 1000);
  const pts = bot.courbeCapital(db, t0 + 4 * 3600 * 1000);
  assert.ok(pts.length <= 301 && pts.length > 100);
  const svg = views.botPage({ base: '', nonce: 'n', rapport: bot.dernierRapport(db), points: pts, nowMs: Date.now() });
  assert.match(svg, /<path class="line" d="M/);
});
