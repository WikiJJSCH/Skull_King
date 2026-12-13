// Validation des parties lues depuis Firestore - fonctions pures, sans dépendance UI/DB.
// Toute partie est reconstruite à partir de champs typés avant d'atteindre l'interface : les nombres
// sont convertis, les identifiants vérifiés et les champs inconnus écartés. Une valeur piégée ne peut
// donc pas se retrouver telle quelle dans le HTML.

import { BONUS_KEYS, DEFAULT_RULES, computeTotals } from "./scoring.js";

// Identifiant de document Firestore (généré par addDoc : 20 caractères alphanumériques).
const GAME_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Identifiant de joueur (crypto.randomUUID ou repli "id-..." de uid()). Repris dans validPlayer() de firestore.rules.
export const PLAYER_ID = /^[A-Za-z0-9-]{1,64}$/;

const STATUSES = new Set(["in_progress", "finished"]);
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const MAX_ROUNDS = 10;

function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function isTimestamp(value) {
  return Boolean(value) && typeof value.toMillis === "function" && typeof value.toDate === "function";
}

function sanitizePlayer(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !PLAYER_ID.test(raw.id)) return null;
  if (typeof raw.name !== "string" || raw.name.trim() === "") return null;
  // L'avatar est validé au moment de l'affichage (sanitizeAvatar) : seule une chaîne est conservée.
  return { id: raw.id, name: raw.name, avatar: typeof raw.avatar === "string" ? raw.avatar : null };
}

function sanitizeRules(raw) {
  const rules = raw && typeof raw === "object" ? raw : {};
  const enabled = rules.enabled && typeof rules.enabled === "object" ? rules.enabled : {};
  const result = {
    bidZeroSuccess: toInt(rules.bidZeroSuccess, DEFAULT_RULES.bidZeroSuccess),
    bidZeroFail: toInt(rules.bidZeroFail, DEFAULT_RULES.bidZeroFail),
    bidSuccessPerTrick: toInt(rules.bidSuccessPerTrick, DEFAULT_RULES.bidSuccessPerTrick),
    bidFailPerTrickDiff: toInt(rules.bidFailPerTrickDiff, DEFAULT_RULES.bidFailPerTrickDiff),
    enableVoidedTricks: "enableVoidedTricks" in rules ? Boolean(rules.enableVoidedTricks) : DEFAULT_RULES.enableVoidedTricks,
    simplifiedBonusMode: Boolean(rules.simplifiedBonusMode),
    enabled: {},
  };
  for (const key of BONUS_KEYS) {
    result[key] = toInt(rules[key], DEFAULT_RULES[key]);
    result.enabled[key] = key in enabled ? Boolean(enabled[key]) : DEFAULT_RULES.enabled[key];
  }
  return result;
}

function sanitizeEntry(raw) {
  const entry = raw && typeof raw === "object" ? raw : {};
  const rawBonuses = entry.bonuses && typeof entry.bonuses === "object" ? entry.bonuses : {};
  const bonuses = {};
  for (const key of BONUS_KEYS) bonuses[key] = toInt(rawBonuses[key]);
  return {
    bid: toInt(entry.bid),
    tricksWon: toInt(entry.tricksWon),
    score: toInt(entry.score),
    bonuses,
    simpleBonus: toInt(entry.simpleBonus),
  };
}

function sanitizeRound(raw, players, index) {
  const round = raw && typeof raw === "object" ? raw : {};
  const rawEntries = round.entries && typeof round.entries === "object" ? round.entries : {};
  const entries = {};
  // Seules les saisies des joueurs de la partie sont conservées, indexées par leur identifiant validé.
  for (const p of players) {
    if (Object.prototype.hasOwnProperty.call(rawEntries, p.id)) {
      entries[p.id] = sanitizeEntry(rawEntries[p.id]);
    }
  }
  return {
    roundNumber: toInt(round.roundNumber, index + 1),
    voidedTricks: Math.max(0, toInt(round.voidedTricks)),
    entries,
  };
}

/**
 * Reconstruit une partie lue depuis Firestore à partir de champs validés.
 * @param {string} id - identifiant du document
 * @param {object} data - contenu brut du document
 * @returns {object | null} la partie, ou null si elle est inexploitable (elle est alors ignorée)
 */
export function sanitizeGame(id, data) {
  if (typeof id !== "string" || !GAME_ID.test(id)) return null;
  if (!data || typeof data !== "object") return null;
  if (!STATUSES.has(data.status)) return null;

  const numRounds = toInt(data.numRounds, NaN);
  if (!(numRounds >= 1 && numRounds <= MAX_ROUNDS)) return null;

  if (!Array.isArray(data.players)) return null;
  const players = data.players.map(sanitizePlayer);
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS || players.includes(null)) return null;
  if (new Set(players.map((p) => p.id)).size !== players.length) return null;

  const rawRounds = Array.isArray(data.rounds) ? data.rounds.slice(0, numRounds) : [];
  const rounds = rawRounds.map((r, i) => sanitizeRound(r, players, i));

  const game = {
    id,
    status: data.status,
    players,
    numRounds,
    rules: sanitizeRules(data.rules),
    rounds,
    // Recalculés plutôt que relus : ils restent cohérents avec les manches validées.
    totals: computeTotals(rounds, players),
  };
  if (isTimestamp(data.createdAt)) game.createdAt = data.createdAt;
  if (isTimestamp(data.updatedAt)) game.updatedAt = data.updatedAt;
  return game;
}
