-- Rapports du bot de trading personnel de Pablo (page admin « Bot de trading »).
-- Le bot, sur le PC de Pablo, envoie un résumé par minute : capital, positions,
-- derniers résultats. Rien sur les utilisateurs de NexiaWallet, aucune clé, aucun
-- secret. Seuls les ~3 000 derniers rapports sont gardés (environ 2 jours).
CREATE TABLE trading_bot_reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,      -- ms
  equity      REAL,                  -- capital total au moment du rapport
  payload     TEXT NOT NULL          -- JSON déjà validé et nettoyé
);
CREATE INDEX trading_bot_reports_received ON trading_bot_reports (received_at);
