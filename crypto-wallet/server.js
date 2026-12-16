'use strict';

require('dotenv').config();

const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const rateLimit    = require('express-rate-limit');
// IPv6 : une adresse compte pour son bloc /56 (voir src/cleClient.js).
const { cleClient } = require('./src/cleClient');

const walletRoutes = require('./src/routes/wallet');
const { erreurPourJournal } = require('./src/journal');

// Filet de sécurité process-level : sans ça, une seule exception non
// rattrapée (une promesse rejetée sans .catch quelque part, par exemple)
// fait planter tout le serveur pour TOUS les utilisateurs en même temps,
// jusqu'au redémarrage automatique de Railway. On loggue toujours juste le
// message (jamais l'objet entier, qui pourrait contenir des en-têtes de
// requête ou un corps de requête sensible) et on ne quitte le process que
// sur uncaughtException (l'état de l'app peut être corrompu à ce stade —
// convention Node standard) : Railway relance le process automatiquement.
// Le message passe par erreurPourJournal (src/journal.js) : une erreur
// d'ethers v5 y recopie l'adresse du noeud, cle Alchemy comprise.
process.on('unhandledRejection', (reason) => {
  console.error('Promesse rejetée non gérée :', erreurPourJournal(reason));
});
process.on('uncaughtException', (err) => {
  console.error('Exception non rattrapée — arrêt pour redémarrage propre :', erreurPourJournal(err));
  process.exit(1);
});

const app = express();

const PORT = process.env.PORT || 3000;
const ENV  = process.env.NODE_ENV || 'development';

if (ENV === 'production') {
  // Nécessaire pour que express-rate-limit voie la vraie IP du client
  // quand le serveur est derrière un reverse proxy (Caddy/Nginx/Cloudflare).
  app.set('trust proxy', 1);
  if (!process.env.HTTPS_TERMINATED_BY_PROXY) {
    console.warn(
      '⚠️  NODE_ENV=production sans HTTPS_TERMINATED_BY_PROXY=1 : ' +
      'ce serveur relaie des transactions signées et des données sensibles côté client. ' +
      'Ne l\'expose JAMAIS publiquement en HTTP brut — mets un reverse proxy ' +
      '(Caddy, Nginx, Cloudflare Tunnel...) qui termine le HTTPS devant lui, ' +
      'puis fixe HTTPS_TERMINATED_BY_PROXY=1 dans .env pour faire taire cet avertissement.'
    );
  }
  if ((process.env.PAYMENT_PROVIDER || '').toLowerCase() === 'moonpay' && !process.env.MOONPAY_WEBHOOK_KEY) {
    console.warn(
      '⚠️  PAYMENT_PROVIDER=moonpay sans MOONPAY_WEBHOOK_KEY en production : ' +
      'les webhooks MoonPay seront reçus mais jamais vérifiés (aucune confirmation ' +
      'd\'achat fiable côté serveur). Récupère la clé sur dashboard.moonpay.com > ' +
      'Developers > Webhooks et fixe MOONPAY_WEBHOOK_KEY dans .env.'
    );
  }
}

// Origines autorisées en CORS. En dev, Expo change souvent de port/IP (web
// sur 8081, parfois 8083, IP LAN pour le téléphone, tunnel *.exp.direct qui
// change de sous-domaine à chaque session...) — on accepte localhost/IP
// privée et les tunnels Expo EN DÉVELOPPEMENT seulement. Depuis le
// durcissement M6 (audit 2026-10-26, voir src/config/allowedOrigins.js),
// la production les REFUSE (un attaquant peut créer son propre tunnel
// Expo) ; les routes restent par ailleurs protégées par x-api-key, mais
// l'origine n'est plus la seule barrière ET n'est plus ouverte aux tunnels
// en prod. La liste explicite FRONTEND_URLS (partagée avec la validation
// de returnUrl dans src/routes/wallet.js) reste vérifiée pour un vrai
// domaine de prod.
const { isTrustedOrigin } = require('./src/config/allowedOrigins');

function corsOriginCheck(origin, callback) {
  if (!origin) return callback(null, true); // apps natives / requêtes serveur à serveur : pas d'en-tête Origin
  if (isTrustedOrigin(origin)) return callback(null, true);
  return callback(new Error(`Origine non autorisée par CORS : ${origin}`));
}

// Filet de sécurité HTTPS : sur Render/Railway/Fly, le TLS est terminé par la
// plateforme puis relayé en HTTP interne — `trust proxy` fait que req.secure
// reflète le X-Forwarded-Proto envoyé par cette plateforme. Si jamais une
// requête arrive quand même en clair, on redirige plutôt que de la traiter.
if (ENV === 'production') {
  app.use((req, res, next) => {
    if (req.secure || req.method === 'OPTIONS') return next();
    res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
  });
}

// Page d'administration des revenus (src/admin/router.js). Montée AVANT le CORS
// et les autres middlewares globaux : c'est une page du serveur lui-même (même
// origine), pas une API appelée par l'app — elle a ses propres en-têtes, limites
// et authentification. Totalement absente (404) tant que ADMIN_PATH et
// ADMIN_PASSWORD_HASH ne sont pas définis.
require('./src/admin/router').mountAdminFromEnv(app);

// Compteur de requetes (categories + erreurs, sans aucune donnee personnelle) et
// route GET /stats/agent pour l'agent Jarvis "Statistiques" de Pablo (protegee par
// jeton, absente tant que STATS_TOKEN_SHA256 n'est pas defini). Voir src/stats/agentStats.js.
const { creerCompteur, stockageSqlite, monterStats } = require('./src/stats/agentStats');
// compteurs gardes pour toujours dans la base des revenus (volume Railway), repris au redemarrage
const compteurRequetes = creerCompteur({
  stockage: stockageSqlite(() => { try { return require('./src/revenue/services').getRevenueServices().db; } catch { return null; } }),
});
compteurRequetes.demarrerEnregistrement();
app.use(compteurRequetes.middleware);
monterStats(app, compteurRequetes);
// Rapports du bot de trading PERSONNEL de Pablo (POST /bot/rapport, sens unique,
// protégé par jeton, absent tant que BOT_REPORT_TOKEN_SHA256 n'est pas défini).
// Affichés dans la page admin (ADMIN_PATH/bot). Voir src/admin/tradingBot.js.
require('./src/admin/tradingBot').monterRapportBot(app);

// Configuration des Middlewares globaux
app.use(cors({ origin: corsOriginCheck }));
app.use(express.json({
  // Hygiène basse (audit 2026-10-26) — limite explicite : aucun corps
  // légitime de ce backend ne dépasse quelques Ko (rawTx signée, email,
  // paramètres de swap/paiement), un corps de plusieurs Mo ne peut être
  // qu'un abus ou une erreur. Le webhook MoonPay n'est pas concerné en
  // pratique (petit JSON d'événement).
  limit: '100kb',
  // Garde le corps brut pour vérifier la signature des webhooks MoonPay
  // (le HMAC se calcule sur les octets exacts reçus, pas sur du JSON re-sérialisé).
  verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); },
}));

// Anti-bruteforce : limite le nombre de requêtes par IP (voir RATE_LIMIT_MAX dans .env)
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX, 10) || 100,
  keyGenerator: cleClient,
  standardHeaders: true,
  legacyHeaders: false,
  // Les images NFT ont leur propre limite (routes/wallet.js) : une galerie
  // bien remplie ne doit pas epuiser le quota de l'app (prix, envois...).
  // La diffusion des transactions signees a aussi la sienne (30 / 15 min) :
  // avant le 09/12/2026, le rafraichissement des prix (30 requetes / 15 min
  // par onglet) et la navigation epuisaient ce quota global et l'ENVOI etait
  // refuse (429) au moment de payer (test/routes.diffusion-limite-globale.test.js).
  skip: (req) => req.path === '/wallet/nft/image-proxy'
    || /^\/wallet\/tx\/broadcast(-solana|-bitcoin)?\/?$/i.test(req.path),
}));

// Sécurité HTTP minimale pour le développement
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'", "'unsafe-inline'", 'cdnjs.cloudflare.com'],
      styleSrc:   ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
      fontSrc:    ["'self'", 'fonts.gstatic.com'],
      imgSrc:     ["'self'", 'data:'],
      connectSrc: ["'self'"]
    }
  }
}));

// Activation des routes du Wallet
app.use('/wallet', walletRoutes);

// Route de test pour vérifier que le serveur vit
app.get('/', (req, res) => {
  res.json({ status: "OK", message: "Le serveur du Crypto Wallet fonctionne parfaitement !" });
});

// version = 7 premiers caracteres du commit deploye (variable fournie par Railway) :
// la surveillance compare avec le dernier commit de main pour verifier que la
// derniere fusion est bien en ligne. Lue a chaque appel (tests).
app.get('/health', (req, res) => {
  const sha = String(process.env.RAILWAY_GIT_COMMIT_SHA || '').toLowerCase();
  const version = /^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 7) : 'inconnue';
  res.json({ status: 'OK', network: 'mainnet-ready', version, timestamp: new Date().toISOString() });
});

// Erreur CORS (origine refusée) → 403 propre, jamais de stack trace exposée.
app.use((err, req, res, next) => {
  if (err && /CORS/.test(err.message || '')) {
    return res.status(403).json({ success: false, error: 'Origine non autorisée.' });
  }
  next(err);
});

// Route inconnue → 404 JSON propre (au lieu du HTML par défaut d'Express).
app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Route inconnue.' });
});

// Filet de sécurité final : toute erreur qui arrive jusqu'ici (pas déjà
// traitée par un try/catch de route ou le handler CORS ci-dessus) reçoit une
// réponse JSON générique — jamais le message d'erreur brut ni une stack
// trace, qui pourraient révéler des détails d'implémentation à un attaquant.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return;
  // Erreurs du CLIENT signalées par express.json (corps illisible ou trop
  // gros) : ce n'est pas une panne du serveur → 400 / 413, message générique.
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Requête invalide (JSON mal formé).' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Requête trop volumineuse.' });
  }
  console.error('Erreur non gérée sur une route :', erreurPourJournal(err));
  res.status(500).json({ success: false, error: 'Erreur serveur, réessaie dans un instant.' });
});

// Démarrage du serveur. NEXIA_NO_LISTEN=1 est réservé aux tests
// (test/server.health.test.js) : ils chargent l'app sans ouvrir le port.
// (Pas de test require.main ici : pm2, voir ecosystem.config.js, charge
// server.js depuis son propre script et le serveur ne démarrerait plus.)
if (process.env.NEXIA_NO_LISTEN !== '1') app.listen(PORT, () => {
  console.log(`==========================================`);
  console.log(`🚀 SERVEUR DÉMARRÉ SUR LE PORT : ${PORT}`);
  console.log(`📡 En attente des requêtes du téléphone...`);
  console.log(`==========================================`);
  // Indexeur des commissions on-chain, si INDEXER_ENABLED=1 (ne peut pas faire planter le serveur).
  require('./src/revenue/scheduler').startRevenueIndexer();
});

module.exports = app;
