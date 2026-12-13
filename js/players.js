// Joueurs connus de l'équipage - fonctions pures, sans dépendance UI/DB.

/**
 * Clé de comparaison d'un nom : "  anne " et "Anne" désignent le même joueur.
 * @param {unknown} name
 * @returns {string}
 */
export function playerKey(name) {
  return typeof name === "string" ? name.trim().toLocaleLowerCase("fr") : "";
}

// Bien en dessous de la limite imposée par firestore.rules (100) : un nom accepté ici ne peut pas être
// refusé par le serveur au moment de la synchronisation.
export const MAX_PLAYER_NAME_LENGTH = 30;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

/**
 * Vérifie les noms saisis avant de créer une partie.
 * @param {string[]} names - noms déjà débarrassés des espaces autour, lignes vides exclues
 * @returns {string | null} message d'erreur, ou null si les noms sont valides
 */
export function validatePlayerNames(names) {
  if (names.length < MIN_PLAYERS) return `Il faut au moins ${MIN_PLAYERS} joueurs.`;
  if (names.length > MAX_PLAYERS) return `${MAX_PLAYERS} joueurs au maximum.`;
  const tooLong = names.find((name) => name.length > MAX_PLAYER_NAME_LENGTH);
  if (tooLong) {
    return `« ${tooLong.slice(0, 12)}… » : ${MAX_PLAYER_NAME_LENGTH} caractères au maximum par nom.`;
  }
  if (new Set(names.map(playerKey)).size !== names.length) return "Les noms des joueurs doivent être différents.";
  return null;
}

/**
 * Liste les joueurs ayant déjà participé à une partie, les plus fréquents en premier.
 * Le nom et l'avatar retenus sont ceux de la partie la plus récente où le joueur apparaît.
 * @param {Array} games - parties { players: [{ name, avatar }] }, de la plus récente à la plus ancienne
 * @param {number} limit - nombre maximum de joueurs retournés
 * @returns {Array<{name: string, avatar: string | null, count: number}>}
 */
export function knownPlayers(games, limit = 12) {
  const byKey = new Map();
  games.forEach((game, recency) => {
    for (const player of game.players || []) {
      const key = playerKey(player.name);
      if (!key) continue;
      const known = byKey.get(key);
      if (known) {
        known.count++;
      } else {
        byKey.set(key, { name: player.name.trim(), avatar: player.avatar || null, count: 1, recency });
      }
    }
  });
  return [...byKey.values()]
    .sort((a, b) => b.count - a.count || a.recency - b.recency)
    .slice(0, limit)
    .map(({ name, avatar, count }) => ({ name, avatar, count }));
}

/**
 * Reprend les paramètres d'une partie pour en préparer une nouvelle identique.
 * Les règles sont complétées par les valeurs par défaut, pour les options ajoutées depuis.
 * @param {object} game - partie terminée { players, numRounds, rules }
 * @param {object} defaultRules - voir DEFAULT_RULES
 * @returns {{players: Array<{name: string, avatar: string | null}>, numRounds: number, rules: object}}
 */
export function rematchSetup(game, defaultRules) {
  const rules = game.rules || {};
  return {
    players: (game.players || []).map((p) => ({ name: p.name, avatar: p.avatar || null })),
    numRounds: game.numRounds,
    rules: {
      ...structuredClone(defaultRules),
      ...structuredClone(rules),
      enabled: { ...defaultRules.enabled, ...(rules.enabled || {}) },
    },
  };
}
