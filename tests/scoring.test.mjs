import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RULES,
  emptyBonuses,
  computeRoundScore,
  computeTotals,
  validateRoundEntries,
  getBidOrder,
  validateRuleValues,
} from "../js/scoring.js";

const rules = (overrides = {}) => ({
  ...structuredClone(DEFAULT_RULES),
  ...overrides,
});

const bonuses = (values) => ({ ...emptyBonuses(), ...values });

describe("computeRoundScore - annonce à zéro", () => {
  test("réussie : 10 points par numéro de manche", () => {
    assert.equal(computeRoundScore(1, 0, 0, null, rules()), 10);
    assert.equal(computeRoundScore(7, 0, 0, null, rules()), 70);
  });

  test("ratée : -10 points par numéro de manche, quel que soit le nombre de plis", () => {
    assert.equal(computeRoundScore(5, 0, 1, null, rules()), -50);
    assert.equal(computeRoundScore(5, 0, 3, null, rules()), -50);
  });

  test("ratée : la pénalité reste négative même si la règle est saisie en négatif", () => {
    assert.equal(computeRoundScore(4, 0, 2, null, rules({ bidZeroFail: -10 })), -40);
  });
});

describe("computeRoundScore - annonce non nulle", () => {
  test("réussie : 20 points par pli annoncé", () => {
    assert.equal(computeRoundScore(5, 3, 3, null, rules()), 60);
  });

  test("ratée : -10 points par pli d'écart, au-dessus comme en dessous", () => {
    assert.equal(computeRoundScore(5, 3, 1, null, rules()), -20);
    assert.equal(computeRoundScore(5, 2, 5, null, rules()), -30);
  });
});

describe("computeRoundScore - bonus", () => {
  test("les bonus s'ajoutent quand l'annonce est réussie", () => {
    const b = bonuses({ skullKingCapturesPirate: 2, bonus14Black: 1 });
    // 2 plis × 20 + 2 × 30 + 20
    assert.equal(computeRoundScore(3, 2, 2, b, rules()), 120);
  });

  test("les bonus standards s'appliquent aussi quand l'annonce est ratée", () => {
    const b = bonuses({ mermaidCapturesSkullKing: 1 });
    // -10 (1 pli d'écart) + 40
    assert.equal(computeRoundScore(3, 2, 3, b, rules()), 30);
  });

  test("les cartes 7 et 8 ne comptent que si l'annonce est réussie", () => {
    const b = bonuses({ card7Malus: 1, card8Bonus: 2 });
    // réussie : 20 - 5 + 2 × 5
    assert.equal(computeRoundScore(3, 1, 1, b, rules()), 25);
    // ratée : seulement la pénalité
    assert.equal(computeRoundScore(3, 1, 2, b, rules()), -10);
  });

  test("les cartes 7 et 8 comptent pour une annonce à zéro réussie", () => {
    const b = bonuses({ card8Bonus: 1 });
    assert.equal(computeRoundScore(2, 0, 0, b, rules()), 25);
    assert.equal(computeRoundScore(2, 0, 1, b, rules()), -20);
  });

  test("un bonus désactivé dans les règles est ignoré", () => {
    const r = rules();
    r.enabled.skullKingCapturesPirate = false;
    const b = bonuses({ skullKingCapturesPirate: 3, pirateCapturesMermaid: 1 });
    assert.equal(computeRoundScore(2, 1, 1, b, r), 40);
  });

  test("sans objet bonus, seul le score de base compte", () => {
    assert.equal(computeRoundScore(2, 1, 1, undefined, rules()), 20);
  });
});

describe("computeRoundScore - mode bonus simplifié", () => {
  test("utilise l'ajustement saisi et ignore le détail des bonus", () => {
    const r = rules({ simplifiedBonusMode: true });
    const b = bonuses({ skullKingCapturesPirate: 3 });
    assert.equal(computeRoundScore(3, 2, 2, b, r, 15), 55);
    assert.equal(computeRoundScore(3, 2, 1, b, r, -5), -15);
    assert.equal(computeRoundScore(3, 2, 2, b, r), 40);
  });
});

describe("validateRoundEntries", () => {
  const players = [
    { id: "a", name: "Anne" },
    { id: "b", name: "Bart" },
  ];
  const entry = (bid, tricksWon, b = {}) => ({ bid, tricksWon, bonuses: bonuses(b) });

  test("une manche cohérente ne renvoie aucune erreur", () => {
    const entries = { a: entry(1, 2), b: entry(0, 1) };
    assert.deepEqual(validateRoundEntries(3, entries, players, rules()), []);
  });

  test("les plis annulés complètent le total des plis", () => {
    const entries = { a: entry(1, 1), b: entry(1, 1) };
    assert.deepEqual(validateRoundEntries(3, entries, players, rules(), 1), []);
  });

  test("signale un total de plis incorrect", () => {
    const entries = { a: entry(1, 1), b: entry(1, 1) };
    const errors = validateRoundEntries(3, entries, players, rules());
    assert.equal(errors.length, 1);
    assert.match(errors[0], /doit être égal à 3/);
  });

  test("signale trop de plis annulés", () => {
    const entries = { a: entry(0, 0), b: entry(0, 0) };
    const errors = validateRoundEntries(2, entries, players, rules(), 3);
    assert.ok(errors.some((e) => /Plis annulés invalides/.test(e)));
  });

  test("signale une annonce hors limites et une saisie manquante", () => {
    const errors = validateRoundEntries(2, { a: entry(3, 2) }, players, rules());
    assert.ok(errors.some((e) => /Anne : annonce invalide/.test(e)));
    assert.ok(errors.some((e) => /Bart : aucune saisie/.test(e)));
  });

  test("signale un bonus dépassant le nombre de cartes en jeu, tous joueurs confondus", () => {
    const entries = {
      a: entry(1, 1, { mermaidCapturesSkullKing: 1 }),
      b: entry(0, 0, { mermaidCapturesSkullKing: 1 }),
    };
    const errors = validateRoundEntries(1, entries, players, rules());
    assert.equal(errors.length, 1);
    assert.match(errors[0], /dépasse le maximum possible \(1\)/);
  });

  test("ne contrôle pas le maximum d'un bonus désactivé", () => {
    const r = rules();
    r.enabled.mermaidCapturesSkullKing = false;
    const entries = {
      a: entry(1, 1, { mermaidCapturesSkullKing: 1 }),
      b: entry(0, 0, { mermaidCapturesSkullKing: 1 }),
    };
    assert.deepEqual(validateRoundEntries(1, entries, players, r), []);
  });
});

describe("computeTotals", () => {
  test("cumule les scores et ignore les saisies absentes", () => {
    const players = [{ id: "a" }, { id: "b" }];
    const rounds = [
      { entries: { a: { score: 20 }, b: { score: -10 } } },
      { entries: { a: { score: 30 } } },
      {},
    ];
    assert.deepEqual(computeTotals(rounds, players), { a: 50, b: -10 });
  });
});

describe("getBidOrder", () => {
  const players = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const ids = (order) => order.map((p) => p.id);

  test("le donneur tourne à chaque manche et annonce en dernier", () => {
    assert.deepEqual(getBidOrder(1, players).dealerIndex, 0);
    assert.deepEqual(ids(getBidOrder(1, players).order), ["b", "c", "a"]);
    assert.deepEqual(ids(getBidOrder(2, players).order), ["c", "a", "b"]);
  });

  test("le tour revient au premier joueur après un cycle complet", () => {
    assert.equal(getBidOrder(4, players).dealerIndex, 0);
  });
});

describe("validateRuleValues", () => {
  test("accepte les règles par défaut", () => {
    assert.deepEqual(validateRuleValues(rules()), []);
  });

  test("refuse une valeur hors limites et nomme la règle concernée", () => {
    const errors = validateRuleValues(rules({ bidSuccessPerTrick: 20000, card7Malus: -5000 }), {
      bidSuccessPerTrick: "Annonce respectée",
    });
    assert.equal(errors.length, 2);
    assert.match(errors[0], /^Annonce respectée : valeur entre -1000 et 1000/);
    assert.match(errors[1], /^card7Malus/);
  });

  test("refuse une valeur non entière", () => {
    assert.equal(validateRuleValues(rules({ bidZeroFail: 2.5 })).length, 1);
  });
});
