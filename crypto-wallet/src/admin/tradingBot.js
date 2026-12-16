'use strict';

// Suivi du bot de trading PERSONNEL de Pablo dans la page d'administration.
//
// Sens unique : le bot (sur le PC de Pablo) ENVOIE un résumé ; ce serveur ne lui
// envoie jamais rien et ne peut lui donner aucun ordre. Il ne touche ni aux
// fonds ni aux clés des utilisateurs de NexiaWallet.
//
//   POST /bot/rapport  — en-tête « Authorization: Bearer <jeton> », dont
//   l'empreinte SHA-256 (64 caractères hexadécimaux) est dans la variable
//   BOT_REPORT_TOKEN_SHA256. Sans cette variable, la route n'existe pas (404).
//   Corps JSON de 16 Ko au plus, validé champ par champ : tout champ inconnu est
//   ignoré, tout texte est limité à un jeu de caractères sûr, tout nombre doit
//   être fini et borné. Un rapport invalide est refusé (400) sans être stocké.
//
// La page /bot (sous ADMIN_PATH, derrière le mot de passe admin) affiche le
// dernier rapport et la courbe du capital (src/admin/views.js, botPage).

const express = require('express');
const rateLimit = require('express-rate-limit');
const { cleClient } = require('../cleClient');
const { empreinteValide } = require('../stats/agentStats');

const MAX_RAPPORTS = 3000;
const LIMITE = 1e12;               // aucun montant légitime n'approche ce chiffre
const CRYPTO_RE = /^[A-Z0-9]{1,15}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

function nombre(v, { requis = false, min = -LIMITE, max = LIMITE } = {}) {
  if (v === null || v === undefined) {
    if (requis) throw new Error('nombre manquant');
    return null;
  }
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < min || n > max) throw new Error('nombre invalide');
  return n;
}

function date(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || v.length > 40 || !ISO_RE.test(v) || Number.isNaN(Date.parse(v))) throw new Error('date invalide');
  return new Date(Date.parse(v)).toISOString();
}

// Texte libre court (raison d'un arrêt d'urgence) : lettres, chiffres, ponctuation
// simple, sans balise ni lien. Échappé de toute façon à l'affichage.
function texte(v, max = 160) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') throw new Error('texte invalide');
  return v.replace(/https?:\/\/\S+/g, '(lien)').replace(/[^\p{L}\p{N} .,:;'()%/+\-_]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null;
}

function symbole(v) {
  const s = String(v ?? '').toUpperCase();
  if (!CRYPTO_RE.test(s)) throw new Error('crypto invalide');
  return s;
}

function choix(v, valeurs) {
  if (!valeurs.includes(v)) throw new Error('valeur invalide');
  return v;
}

function liste(v, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max) throw new Error('liste invalide');
  return v;
}

// Rend un rapport propre (uniquement les champs connus), ou lève une erreur.
function validerRapport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('rapport invalide');
  if (body.v !== 1) throw new Error('version de rapport inconnue');
  const etat = body.etat || {};
  const cap = body.capital || {};
  const res = body.resultats || {};
  if (typeof etat !== 'object' || typeof cap !== 'object' || typeof res !== 'object') throw new Error('rapport invalide');
  return {
    v: 1,
    mode: choix(body.mode, ['live', 'paper']),
    envoye_le: date(body.envoye_le),
    etat: {
      heartbeat: date(etat.heartbeat),
      arret_urgence: texte(etat.arret_urgence),
      ip_bloquee: etat.ip_bloquee === true,
      pause: etat.pause === true,
    },
    capital: {
      total: nombre(cap.total, { requis: true, min: 0 }),
      disponible: nombre(cap.disponible, { min: -LIMITE }),
      plus_haut: nombre(cap.plus_haut, { min: 0 }),
      baisse_pct: nombre(cap.baisse_pct, { min: 0, max: 100 }),
      devise: choix(cap.devise || 'USDC', ['USDC', 'USDT', 'EUR', 'USD']),
    },
    resultats: {
      jour: nombre(res.jour), semaine: nombre(res.semaine), mois: nombre(res.mois), total: nombre(res.total),
      levier_realise: nombre(res.levier_realise),
    },
    positions: liste(body.positions, 20).map((p) => ({
      crypto: symbole(p.crypto),
      type: choix(p.type, ['levier', 'bot']),
      sens: choix(p.sens, ['hausse', 'baisse']),
      levier: nombre(p.levier, { min: 0, max: 200 }),
      entree: nombre(p.entree, { requis: true, min: 0 }),
      prix: nombre(p.prix, { min: 0 }),
      stop: nombre(p.stop, { min: 0 }),
      objectif: nombre(p.objectif, { min: 0 }),
      resultat: nombre(p.resultat),
      resultat_pct: nombre(p.resultat_pct, { min: -10000, max: 100000 }),
      mise: nombre(p.mise, { min: 0 }),
    })),
    derniers_trades: liste(body.derniers_trades, 30).map((t) => ({
      crypto: symbole(t.crypto),
      type: choix(t.type, ['levier', 'bot']),
      date: date(t.date),
      resultat: nombre(t.resultat, { requis: true }),
    })),
  };
}

function enregistrerRapport(db, rapport, nowMs = Date.now()) {
  db.prepare('INSERT INTO trading_bot_reports (received_at, equity, payload) VALUES (?, ?, ?)')
    .run(nowMs, rapport.capital.total, JSON.stringify(rapport));
  db.prepare(`DELETE FROM trading_bot_reports WHERE id <= (
      SELECT id FROM trading_bot_reports ORDER BY id DESC LIMIT 1 OFFSET ?)`).run(MAX_RAPPORTS);
}

function dernierRapport(db) {
  const row = db.prepare('SELECT received_at, payload FROM trading_bot_reports ORDER BY id DESC LIMIT 1').get();
  if (!row) return null;
  try { return { recu_le: row.received_at, ...JSON.parse(row.payload) }; } catch { return null; }
}

// Capital sur la période (au plus ~300 points pour la courbe).
function courbeCapital(db, nowMs = Date.now(), dureeMs = 48 * 3600 * 1000) {
  const rows = db.prepare('SELECT received_at AS t, equity AS v FROM trading_bot_reports WHERE received_at >= ? AND equity IS NOT NULL ORDER BY id')
    .all(nowMs - dureeMs);
  const pas = Math.max(1, Math.ceil(rows.length / 300));
  return rows.filter((_, i) => i % pas === 0 || i === rows.length - 1);
}

// Monte POST /bot/rapport si BOT_REPORT_TOKEN_SHA256 est défini (sinon : rien, 404).
function monterRapportBot(app, { env = process.env, getDb, now = () => Date.now(), logger = console } = {}) {
  const attendue = String(env.BOT_REPORT_TOKEN_SHA256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(attendue)) return false;
  const db = getDb || (() => require('../revenue/services').getRevenueServices().db);
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: cleClient }));
  router.post('/rapport', (req, res, next) => {
    // jeton vérifié AVANT de lire le corps : un inconnu ne fait rien analyser
    const m = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
    if (!m || !empreinteValide(attendue, m[1])) return res.status(401).json({ ok: false, erreur: 'non autorisé' });
    return next();
  }, express.json({ limit: '16kb' }), (req, res) => {
    let rapport;
    try {
      rapport = validerRapport(req.body);
    } catch (e) {
      return res.status(400).json({ ok: false, erreur: e.message });
    }
    try {
      enregistrerRapport(db(), rapport, now());
    } catch (e) {
      logger.warn(`Rapport du bot non enregistré : ${e.message}`);
      return res.status(503).json({ ok: false, erreur: 'base indisponible' });
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true });
  });
  // corps trop gros ou JSON illisible : 400 propre, sans détail
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => res.status(err && err.status === 413 ? 413 : 400).json({ ok: false, erreur: 'corps refusé' }));
  app.use('/bot', router);
  logger.log('Réception des rapports du bot de trading active.');
  return true;
}

module.exports = { validerRapport, enregistrerRapport, dernierRapport, courbeCapital, monterRapportBot, MAX_RAPPORTS };
