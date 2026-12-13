// Moteur de score Skull King - fonctions pures, sans dépendance UI/DB.

export const BONUS_KEYS = [
  "skullKingCapturesPirate",
  "pirateCapturesMermaid",
  "mermaidCapturesSkullKing",
  "bonus14Normal",
  "bonus14Black",
  "butinAlliance",
  "card7Malus",
  "card8Bonus",
  "davyJonesLocker",
  "secondCaptured",
];

// Bonus de l'extension qui ne s'appliquent que si l'annonce du joueur est réussie ce tour-là.
const BID_SUCCESS_ONLY_KEYS = new Set(["card7Malus", "card8Bonus"]);

export const DEFAULT_RULES = {
  bidZeroSuccess: 10,       // par numéro de manche, si annonce=0 et 0 pli remporté
  bidZeroFail: 10,          // (magnitude, appliqué en négatif) si annonce=0 et au moins 1 pli remporté
  bidSuccessPerTrick: 20,   // par pli, si annonce != 0 et annonce respectée
  bidFailPerTrickDiff: 10,  // (magnitude, appliqué en négatif) par pli d'écart, si annonce != 0 non respectée
  skullKingCapturesPirate: 30, // par pirate capturé par le Skull King (max 3 dans le jeu)
  pirateCapturesMermaid: 20,   // par sirène capturée par un pirate (max 2 dans le jeu)
  mermaidCapturesSkullKing: 40, // Skull King capturé par une sirène (max 1 dans le jeu)
  bonus14Normal: 10,        // par carte "14" bonus d'une couleur normale (max 3: jaune/violet/vert)
  bonus14Black: 20,         // carte "14" bonus noire (Jolly Roger) (max 1)
  butinAlliance: 20,        // règle avancée : alliance Butin réussie (max 2 cartes Butin dans le jeu)
  card7Malus: -5,           // extension : carte 7 remportée, uniquement si annonce réussie (max 4 : une par couleur)
  card8Bonus: 5,            // extension : carte 8 remportée, uniquement si annonce réussie (max 4 : une par couleur)
  davyJonesLocker: 20,      // extension : par Léviathan détruit par le Casier de Davy Jones (max 3)
  secondCaptured: 30,       // extension : Second capturé par le Skull King ou une Sirène (max 1)
  enableVoidedTricks: true, // règle avancée : le Kraken / la Baleine blanche peuvent annuler un pli
  simplifiedBonusMode: false, // mode de saisie : une seule ligne "Bonus" par joueur, ajustée par pas de 5, au lieu du détail par type
  enabled: {
    skullKingCapturesPirate: true,
    pirateCapturesMermaid: true,
    mermaidCapturesSkullKing: true,
    bonus14Normal: true,
    bonus14Black: true,
    butinAlliance: true,
    card7Malus: true,
    card8Bonus: true,
    davyJonesLocker: true,
    secondCaptured: true,
  },
};

export const BONUS_MAX = {
  skullKingCapturesPirate: 3,
  pirateCapturesMermaid: 2,
  mermaidCapturesSkullKing: 1,
  bonus14Normal: 3,
  bonus14Black: 1,
  butinAlliance: 2,
  card7Malus: 4,
  card8Bonus: 4,
  davyJonesLocker: 3,
  secondCaptured: 1,
};

export const BONUS_LABELS = {
  skullKingCapturesPirate: "Skull King capture un Pirate",
  pirateCapturesMermaid: "Pirate capture une Sirène",
  mermaidCapturesSkullKing: "Sirène capture le Skull King",
  bonus14Normal: "Carte 14 bonus (couleur)",
  bonus14Black: "Carte 14 bonus noire",
  butinAlliance: "Alliance Butin réussie (règle avancée)",
  card7Malus: "Carte 7 remportée, annonce réussie (ext.)",
  card8Bonus: "Carte 8 remportée, annonce réussie (ext.)",
  davyJonesLocker: "Casier de Davy Jones, Léviathans détruits (ext.)",
  secondCaptured: "Second capturé par Skull King/Sirène (ext.)",
};

// Valeurs de points configurables : au-delà, il s'agit presque sûrement d'une faute de frappe.
export const RULE_VALUE_LIMIT = 1000;
const RULE_VALUE_KEYS = ["bidZeroSuccess", "bidZeroFail", "bidSuccessPerTrick", "bidFailPerTrickDiff", ...BONUS_KEYS];

/**
 * Vérifie les valeurs de points saisies dans la configuration des règles.
 * @param {object} rules - voir DEFAULT_RULES
 * @param {object} labels - libellés à afficher par clé (repli : la clé elle-même)
 * @returns {string[]} messages d'erreur (vide si tout est valide)
 */
export function validateRuleValues(rules, labels = {}) {
  const errors = [];
  for (const key of RULE_VALUE_KEYS) {
    const value = rules[key];
    if (!Number.isInteger(value) || Math.abs(value) > RULE_VALUE_LIMIT) {
      errors.push(`${labels[key] || key} : valeur entre -${RULE_VALUE_LIMIT} et ${RULE_VALUE_LIMIT} attendue.`);
    }
  }
  return errors;
}

export function emptyBonuses() {
  const bonuses = {};
  for (const key of BONUS_KEYS) bonuses[key] = 0;
  return bonuses;
}

/**
 * Calcule le score d'un joueur pour une manche.
 * @param {number} roundNumber - numéro de la manche (1..N), = nb de plis joués ce tour
 * @param {number} bid - annonce du joueur (0..roundNumber)
 * @param {number} tricksWon - plis réellement remportés (0..roundNumber)
 * @param {object} bonuses - compteurs de bonus (voir emptyBonuses()), ignoré en mode simplifié
 * @param {object} rules - jeu de règles (voir DEFAULT_RULES)
 * @param {number} simpleBonus - ajustement de score en mode simplifié (rules.simplifiedBonusMode)
 * @returns {number} score total de la manche pour ce joueur
 */
export function computeRoundScore(roundNumber, bid, tricksWon, bonuses, rules, simpleBonus = 0) {
  let base;
  if (bid === 0) {
    base = tricksWon === 0
      ? rules.bidZeroSuccess * roundNumber
      : -Math.abs(rules.bidZeroFail) * roundNumber;
  } else if (tricksWon === bid) {
    base = rules.bidSuccessPerTrick * bid;
  } else {
    const diff = Math.abs(tricksWon - bid);
    base = -Math.abs(rules.bidFailPerTrickDiff) * diff;
  }

  let bonusTotal;
  if (rules.simplifiedBonusMode) {
    bonusTotal = simpleBonus || 0;
  } else {
    const bidSuccess = bid === 0 ? tricksWon === 0 : tricksWon === bid;
    const b = bonuses || emptyBonuses();
    const enabled = rules.enabled || {};
    bonusTotal = 0;
    for (const key of BONUS_KEYS) {
      if (!enabled[key]) continue;
      if (BID_SUCCESS_ONLY_KEYS.has(key) && !bidSuccess) continue;
      bonusTotal += (b[key] || 0) * rules[key];
    }
  }

  return base + bonusTotal;
}

/**
 * Calcule le donneur et l'ordre d'annonce d'une manche. Le donneur tourne d'une
 * position par manche en suivant l'ordre des joueurs défini à la création de la
 * partie ; le joueur suivant le donneur annonce en premier, le donneur en dernier.
 * @param {number} roundNumber - numéro de la manche (1..N)
 * @param {Array} players - tableau de joueurs { id, name }
 * @returns {{dealerIndex: number, order: Array}} index du donneur dans `players`,
 *   et les joueurs réordonnés en partant du premier à annoncer (le donneur est
 *   toujours en dernière position de `order`)
 */
export function getBidOrder(roundNumber, players) {
  const n = players.length;
  const dealerIndex = (roundNumber - 1) % n;
  const order = [];
  for (let i = 0; i < n; i++) {
    order.push(players[(dealerIndex + 1 + i) % n]);
  }
  return { dealerIndex, order };
}

/**
 * Calcule les totaux cumulés par joueur sur l'ensemble des manches jouées.
 * @param {Array} rounds - tableau de manches { entries: { [playerId]: { score } } }
 * @param {Array} players - tableau de joueurs { id }
 * @returns {Object} totaux { [playerId]: number }
 */
export function computeTotals(rounds, players) {
  const totals = {};
  for (const p of players) totals[p.id] = 0;
  for (const round of rounds) {
    for (const p of players) {
      const entry = round.entries && round.entries[p.id];
      if (entry && typeof entry.score === "number") {
        totals[p.id] += entry.score;
      }
    }
  }
  return totals;
}

/**
 * @param {object} rules - jeu de règles de la partie (voir DEFAULT_RULES), utilisé pour vérifier que le
 *   total d'un bonus sur l'ensemble des joueurs ne dépasse pas le nombre de cartes réellement en jeu
 *   (ex: un seul Skull King ne peut être capturé par une sirène qu'une fois par manche, tous joueurs confondus)
 * @param {number} voidedTricks - plis annulés ce tour (Kraken / Baleine blanche), personne ne les remporte
 */
export function validateRoundEntries(roundNumber, entries, players, rules, voidedTricks = 0) {
  const errors = [];
  let sumTricks = 0;
  for (const p of players) {
    const e = entries[p.id];
    if (!e) {
      errors.push(`${p.name} : aucune saisie`);
      continue;
    }
    if (e.bid < 0 || e.bid > roundNumber) {
      errors.push(`${p.name} : annonce invalide (0 à ${roundNumber})`);
    }
    if (e.tricksWon < 0 || e.tricksWon > roundNumber) {
      errors.push(`${p.name} : plis invalides (0 à ${roundNumber})`);
    }
    sumTricks += e.tricksWon || 0;
  }
  if (voidedTricks < 0 || voidedTricks > roundNumber) {
    errors.push(`Plis annulés invalides (0 à ${roundNumber})`);
  }
  if (sumTricks + voidedTricks !== roundNumber) {
    errors.push(
      `Le total des plis remportés (${sumTricks}) + plis annulés (${voidedTricks}) doit être égal à ${roundNumber}`
    );
  }

  const enabled = (rules && rules.enabled) || {};
  for (const key of BONUS_KEYS) {
    if (!enabled[key]) continue;
    let sum = 0;
    for (const p of players) {
      const e = entries[p.id];
      if (e && e.bonuses) sum += e.bonuses[key] || 0;
    }
    if (sum > BONUS_MAX[key]) {
      errors.push(
        `${BONUS_LABELS[key]} : total sur la manche (${sum}) dépasse le maximum possible (${BONUS_MAX[key]})`
      );
    }
  }

  return errors;
}
