import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { rankedPlayers, computePlayerStats } from "../js/stats.js";

// Partie terminée : un score par manche et par joueur, totaux calculés.
function finishedGame(scoresByName) {
  const names = Object.keys(scoresByName);
  const players = names.map((name, i) => ({ id: `id-${i}`, name }));
  const roundCount = scoresByName[names[0]].length;
  const rounds = Array.from({ length: roundCount }, (_, r) => ({
    roundNumber: r + 1,
    entries: Object.fromEntries(players.map((p) => [p.id, { score: scoresByName[p.name][r] }])),
  }));
  const totals = Object.fromEntries(players.map((p) => [p.id, scoresByName[p.name].reduce((a, b) => a + b, 0)]));
  return { players, rounds, totals };
}

describe("rankedPlayers", () => {
  test("classe les joueurs du meilleur total au moins bon", () => {
    const game = finishedGame({ Anne: [10, 20], Bart: [40, 0], Chloé: [-10, 0] });
    assert.deepEqual(rankedPlayers(game).map((p) => p.name), ["Bart", "Anne", "Chloé"]);
  });
});

describe("computePlayerStats", () => {
  test("cumule parties, victoires, score moyen et meilleure/pire manche par joueur", () => {
    const stats = computePlayerStats([
      finishedGame({ Anne: [20, 30], Bart: [-10, 10] }),
      finishedGame({ Anne: [-20, 0], Bart: [40, 10] }),
    ]);
    const anne = stats.find((s) => s.name === "Anne");
    assert.deepEqual(anne, { name: "Anne", gamesPlayed: 2, wins: 1, totalScoreSum: 30, bestRound: 30, worstRound: -20 });
  });

  test("compte une victoire à chaque joueur à égalité en tête", () => {
    const stats = computePlayerStats([finishedGame({ Anne: [20], Bart: [20], Chloé: [0] })]);
    assert.deepEqual(stats.map((s) => [s.name, s.wins]), [["Anne", 1], ["Bart", 1], ["Chloé", 0]]);
  });

  test("les noms « __proto__ » et « constructor » sont des joueurs comme les autres", () => {
    // Clés calculées : « __proto__: x » dans un objet littéral changerait son prototype au lieu de
    // créer une propriété.
    const stats = computePlayerStats([
      finishedGame({ ["__proto__"]: [30], constructor: [10], toString: [0] }),
      finishedGame({ ["__proto__"]: [0], constructor: [20] }),
    ]);
    assert.deepEqual(
      stats.map((s) => [s.name, s.gamesPlayed, s.wins]).sort(),
      [["__proto__", 2, 1], ["constructor", 2, 1], ["toString", 1, 0]]
    );
    // Aucun objet JavaScript n'a été modifié au passage.
    assert.equal({}.gamesPlayed, undefined);
    assert.equal(Object.prototype.hasOwnProperty("wins"), false);
    assert.equal(Object.gamesPlayed, undefined);
  });
});
