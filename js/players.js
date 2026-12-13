// Joueurs connus de l'équipage - fonctions pures, sans dépendance UI/DB.

/**
 * Clé de comparaison d'un nom : "  anne " et "Anne" désignent le même joueur.
 * @param {unknown} name
 * @returns {string}
 */
export function playerKey(name) {
  return typeof name === "string" ? name.trim().toLocaleLowerCase("fr") : "";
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
