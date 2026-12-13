import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { sanitizeGame } from "../js/game-data.js";
import { DEFAULT_RULES, emptyBonuses } from "../js/scoring.js";

const UUID_A = "3f2b8c1e-9d4a-4b7e-8f21-0c5a6d7e8f90";
const UUID_B = "a1b2c3d4-e5f6-4789-8abc-def012345678";
const XSS = '"><img src=x onerror=alert(1)>';

const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

function validGame(overrides = {}) {
  return {
    status: "in_progress",
    players: [
      { id: UUID_A, name: "Anne", avatar: "⛵" },
      { id: UUID_B, name: "Bart", avatar: null },
    ],
    numRounds: 10,
    rules: structuredClone(DEFAULT_RULES),
    rounds: [
      {
        roundNumber: 1,
        voidedTricks: 0,
        entries: {
          [UUID_A]: { bid: 1, tricksWon: 1, score: 20, bonuses: emptyBonuses(), simpleBonus: 0 },
          [UUID_B]: { bid: 0, tricksWon: 0, score: 10, bonuses: emptyBonuses(), simpleBonus: 0 },
        },
      },
    ],
    totals: { [UUID_A]: 20, [UUID_B]: 10 },
    createdAt: ts(1000),
    updatedAt: ts(2000),
    ...overrides,
  };
}

describe("sanitizeGame - partie valide", () => {
  test("conserve une partie bien formée", () => {
    const game = sanitizeGame("AbC123xyz", validGame());
    assert.equal(game.id, "AbC123xyz");
    assert.equal(game.status, "in_progress");
    assert.equal(game.numRounds, 10);
    assert.deepEqual(game.players, validGame().players);
    assert.deepEqual(game.rounds, validGame().rounds);
    assert.deepEqual(game.rules, DEFAULT_RULES);
    assert.deepEqual(game.totals, { [UUID_A]: 20, [UUID_B]: 10 });
    assert.equal(game.createdAt.toMillis(), 1000);
  });

  test("accepte les identifiants de repli générés par uid()", () => {
    const players = [
      { id: "id-k3j9x2lmq8", name: "Anne" },
      { id: "id-p0o9i8u7y6", name: "Bart" },
    ];
    assert.ok(sanitizeGame("g1", validGame({ players, rounds: [], totals: {} })));
  });

  test("complète les règles d'une ancienne partie avec les valeurs par défaut", () => {
    const game = sanitizeGame("g1", validGame({ rules: { bidSuccessPerTrick: 30, enabled: {} } }));
    assert.equal(game.rules.bidSuccessPerTrick, 30);
    assert.equal(game.rules.secondCaptured, DEFAULT_RULES.secondCaptured);
    assert.equal(game.rules.enabled.secondCaptured, true);
    assert.equal(game.rules.enableVoidedTricks, true);
  });
});

describe("sanitizeGame - parties rejetées", () => {
  const rejected = {
    "identifiant de partie piégé": ["a\" onclick=\"x", validGame()],
    "statut inconnu": ["g1", validGame({ status: "<b>" })],
    "nombre de manches hors limites": ["g1", validGame({ numRounds: 11 })],
    "nombre de manches non numérique": ["g1", validGame({ numRounds: "dix" })],
    "un seul joueur": ["g1", validGame({ players: [{ id: UUID_A, name: "Anne" }] })],
    "joueurs absents": ["g1", validGame({ players: "Anne,Bart" })],
    "identifiant de joueur piégé": [
      "g1",
      validGame({ players: [{ id: XSS, name: "Anne" }, { id: UUID_B, name: "Bart" }] }),
    ],
    "identifiants de joueur en double": [
      "g1",
      validGame({ players: [{ id: UUID_A, name: "Anne" }, { id: UUID_A, name: "Bart" }] }),
    ],
    "nom de joueur vide": ["g1", validGame({ players: [{ id: UUID_A, name: " " }, { id: UUID_B, name: "B" }] })],
    "document vide": ["g1", null],
  };
  for (const [label, [id, data]] of Object.entries(rejected)) {
    test(label, () => assert.equal(sanitizeGame(id, data), null));
  }
});

describe("sanitizeGame - valeurs piégées neutralisées", () => {
  test("convertit en nombres les scores, annonces, plis et bonus", () => {
    const rounds = [
      {
        roundNumber: XSS,
        voidedTricks: XSS,
        entries: {
          [UUID_A]: { bid: XSS, tricksWon: "2", score: XSS, simpleBonus: XSS, bonuses: { card8Bonus: XSS, intrus: 5 } },
        },
      },
    ];
    const round = sanitizeGame("g1", validGame({ rounds })).rounds[0];
    assert.equal(round.roundNumber, 1);
    assert.equal(round.voidedTricks, 0);
    const entry = round.entries[UUID_A];
    assert.deepEqual(
      [entry.bid, entry.tricksWon, entry.score, entry.simpleBonus, entry.bonuses.card8Bonus],
      [0, 2, 0, 0, 0]
    );
    assert.equal("intrus" in entry.bonuses, false);
  });

  test("ignore les saisies de joueurs étrangers à la partie", () => {
    const rounds = [{ roundNumber: 1, entries: { [XSS]: { score: 50 }, [UUID_A]: { score: 20 } } }];
    const round = sanitizeGame("g1", validGame({ rounds })).rounds[0];
    assert.deepEqual(Object.keys(round.entries), [UUID_A]);
  });

  test("recalcule les totaux au lieu de relire les valeurs stockées", () => {
    const game = sanitizeGame("g1", validGame({ totals: { [UUID_A]: XSS, [UUID_B]: 9999 } }));
    assert.deepEqual(game.totals, { [UUID_A]: 20, [UUID_B]: 10 });
  });

  test("convertit les règles en nombres et booléens", () => {
    const rules = { ...structuredClone(DEFAULT_RULES), bidZeroSuccess: XSS, enabled: { card7Malus: "oui" } };
    const game = sanitizeGame("g1", validGame({ rules }));
    assert.equal(game.rules.bidZeroSuccess, DEFAULT_RULES.bidZeroSuccess);
    assert.equal(game.rules.enabled.card7Malus, true);
  });

  test("ne garde que les manches prévues et écarte les champs inconnus", () => {
    const rounds = [{ roundNumber: 1, entries: {} }, { roundNumber: 2, entries: {} }];
    const game = sanitizeGame("g1", validGame({ numRounds: 1, rounds, intrus: XSS }));
    assert.equal(game.rounds.length, 1);
    assert.equal("intrus" in game, false);
  });

  test("écarte une date qui n'est pas un horodatage Firestore", () => {
    const game = sanitizeGame("g1", validGame({ createdAt: XSS, updatedAt: { toMillis: XSS } }));
    assert.equal("createdAt" in game, false);
    assert.equal("updatedAt" in game, false);
  });

  test("ne conserve un avatar que s'il s'agit d'une chaîne", () => {
    const players = [
      { id: UUID_A, name: "Anne", avatar: { html: XSS } },
      { id: UUID_B, name: "Bart", avatar: "🦜" },
    ];
    const game = sanitizeGame("g1", validGame({ players }));
    assert.equal(game.players[0].avatar, null);
    assert.equal(game.players[1].avatar, "🦜");
  });
});
