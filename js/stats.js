// Classement et statistiques par joueur - fonctions pures, sans dépendance UI/DB.

/** Joueurs d'une partie, du meilleur total au moins bon. */
export function rankedPlayers(game) {
  return [...game.players].sort((a, b) => (game.totals[b.id] || 0) - (game.totals[a.id] || 0));
}

/**
 * Agrège les statistiques par joueur à partir des parties terminées. Les joueurs sont
 * regroupés par nom exact (aucune identité persistante entre parties, chaque partie
 * génère de nouveaux id joueur).
 *
 * Les noms sont saisis librement : ils servent de clés d'une Map, jamais de propriétés d'un objet,
 * pour qu'un nom comme « __proto__ » ou « constructor » ne puisse pas toucher aux objets JavaScript.
 * @returns {Array<{name, gamesPlayed, wins, totalScoreSum, bestRound, worstRound}>} par victoires décroissantes
 */
export function computePlayerStats(games) {
  const statsByName = new Map();

  for (const game of games) {
    const ranked = rankedPlayers(game);
    const bestTotal = ranked.length > 0 ? game.totals[ranked[0].id] || 0 : 0;

    for (const p of game.players) {
      if (!statsByName.has(p.name)) {
        statsByName.set(p.name, {
          name: p.name,
          gamesPlayed: 0,
          wins: 0,
          totalScoreSum: 0,
          bestRound: null,
          worstRound: null,
        });
      }
      const stats = statsByName.get(p.name);

      stats.gamesPlayed += 1;
      stats.totalScoreSum += game.totals[p.id] || 0;
      if ((game.totals[p.id] || 0) === bestTotal) stats.wins += 1;

      for (const round of game.rounds) {
        const entry = round.entries && round.entries[p.id];
        if (!entry || typeof entry.score !== "number") continue;
        if (stats.bestRound === null || entry.score > stats.bestRound) stats.bestRound = entry.score;
        if (stats.worstRound === null || entry.score < stats.worstRound) stats.worstRound = entry.score;
      }
    }
  }

  return [...statsByName.values()].sort((a, b) => b.wins - a.wins);
}
