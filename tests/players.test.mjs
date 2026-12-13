import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { playerKey, knownPlayers, rematchSetup, validatePlayerNames, MAX_PLAYER_NAME_LENGTH } from "../js/players.js";
import { DEFAULT_RULES } from "../js/scoring.js";

const game = (...players) => ({
  players: players.map((p) => (typeof p === "string" ? { name: p, avatar: null } : p)),
});

describe("playerKey", () => {
  test("ignore la casse et les espaces autour du nom", () => {
    assert.equal(playerKey("  Chloé "), playerKey("chloé"));
    assert.notEqual(playerKey("Chloé"), playerKey("Chloe"));
  });

  test("renvoie une clé vide pour une valeur absente", () => {
    assert.equal(playerKey(undefined), "");
    assert.equal(playerKey(null), "");
  });
});

describe("knownPlayers", () => {
  test("classe les joueurs du plus fréquent au moins fréquent", () => {
    const games = [game("Anne", "Bart"), game("Bart", "Chloé"), game("Bart", "Anne")];
    assert.deepEqual(
      knownPlayers(games).map((p) => [p.name, p.count]),
      [["Bart", 3], ["Anne", 2], ["Chloé", 1]]
    );
  });

  test("à fréquence égale, le joueur vu le plus récemment passe en premier", () => {
    const games = [game("Chloé", "David"), game("Anne", "Bart")];
    assert.deepEqual(knownPlayers(games).map((p) => p.name), ["Chloé", "David", "Anne", "Bart"]);
  });

  test("regroupe les variantes de casse et garde le nom et l'avatar les plus récents", () => {
    const games = [
      game({ name: "anne ", avatar: "🦜" }, "Bart"),
      game({ name: "Anne", avatar: "⛵" }, "Bart"),
    ];
    assert.deepEqual(knownPlayers(games)[0], { name: "anne", avatar: "🦜", count: 2 });
  });

  test("ignore les noms vides et les parties sans joueurs", () => {
    const games = [game("", "  ", "Anne"), {}, { players: null }];
    assert.deepEqual(knownPlayers(games).map((p) => p.name), ["Anne"]);
  });

  test("limite le nombre de joueurs retournés", () => {
    const games = [game("A", "B", "C", "D", "E")];
    assert.equal(knownPlayers(games, 3).length, 3);
  });
});

describe("rematchSetup", () => {
  test("reprend les joueurs, leurs avatars, le nombre de manches et les règles", () => {
    const rules = structuredClone(DEFAULT_RULES);
    rules.bidSuccessPerTrick = 30;
    rules.enabled.card7Malus = false;
    const finished = {
      players: [
        { id: "1", name: "Anne", avatar: "⛵" },
        { id: "2", name: "Bart" },
      ],
      numRounds: 7,
      rules,
      rounds: [{}],
      totals: { 1: 50 },
    };
    const setup = rematchSetup(finished, DEFAULT_RULES);
    assert.deepEqual(setup.players, [
      { name: "Anne", avatar: "⛵" },
      { name: "Bart", avatar: null },
    ]);
    assert.equal(setup.numRounds, 7);
    assert.equal(setup.rules.bidSuccessPerTrick, 30);
    assert.equal(setup.rules.enabled.card7Malus, false);
  });

  test("complète les règles d'une ancienne partie avec les options apparues depuis", () => {
    const oldRules = { bidSuccessPerTrick: 20, enabled: { skullKingCapturesPirate: true } };
    const setup = rematchSetup({ players: [], numRounds: 10, rules: oldRules }, DEFAULT_RULES);
    assert.equal(setup.rules.simplifiedBonusMode, DEFAULT_RULES.simplifiedBonusMode);
    assert.equal(setup.rules.secondCaptured, DEFAULT_RULES.secondCaptured);
    assert.equal(setup.rules.enabled.secondCaptured, true);
  });

  test("ne modifie pas les règles par défaut", () => {
    const before = structuredClone(DEFAULT_RULES);
    const setup = rematchSetup({ players: [], numRounds: 10, rules: {} }, DEFAULT_RULES);
    setup.rules.enabled.card8Bonus = false;
    setup.rules.bidZeroSuccess = 99;
    assert.deepEqual(DEFAULT_RULES, before);
  });
});

describe("validatePlayerNames", () => {
  test("accepte des noms valides", () => {
    assert.equal(validatePlayerNames(["Anne", "Bart"]), null);
    assert.equal(validatePlayerNames(["x".repeat(MAX_PLAYER_NAME_LENGTH), "Bart"]), null);
  });

  test("exige au moins 2 joueurs et au plus 8", () => {
    assert.match(validatePlayerNames(["Anne"]), /au moins 2/);
    assert.match(validatePlayerNames(Array.from({ length: 9 }, (_, i) => `J${i}`)), /8 joueurs au maximum/);
  });

  test("refuse un nom trop long, qui serait rejeté par le serveur", () => {
    assert.match(validatePlayerNames(["x".repeat(MAX_PLAYER_NAME_LENGTH + 1), "Bart"]), /30 caractères au maximum/);
  });

  test("refuse les doublons, majuscules comprises", () => {
    assert.match(validatePlayerNames(["Anne", "anne"]), /différents/);
  });
});
