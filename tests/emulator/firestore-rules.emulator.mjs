// Tests des règles Firestore (firestore.rules) exécutées par l'émulateur Firebase.
// Lancement : npm run test:rules (démarre l'émulateur, exécute ces tests, puis l'arrête).
// Ces fichiers ne sont pas repris par « node --test » seul, qui n'a pas d'émulateur à disposition.

import { test, describe, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc,
  collection,
  setDoc,
  addDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from "firebase/firestore";
import { DEFAULT_RULES, computeTotals, emptyBonuses } from "../../js/scoring.js";
import { generateCrewCode } from "../../js/crew.js";
import { MAX_PHOTO_LENGTH } from "../../js/avatar.js";
import assert from "node:assert/strict";

const CREW = generateCrewCode();
const UUID_A = "3f2b8c1e-9d4a-4b7e-8f21-0c5a6d7e8f90";
const UUID_B = "a1b2c3d4-e5f6-4789-8abc-def012345678";
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";

let testEnv;
let db;

// Une partie telle que l'application la crée (voir startGame dans js/app.js).
function newGame(overrides = {}) {
  const players = [
    { id: UUID_A, name: "Anne", avatar: "⛵" },
    { id: UUID_B, name: "Bart", avatar: null },
  ];
  return {
    status: "in_progress",
    players,
    numRounds: 10,
    rules: structuredClone(DEFAULT_RULES),
    rounds: [],
    totals: computeTotals([], players),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

const gameRef = (id = "g1", crew = CREW) => doc(db, "crews", crew, "games", id);

function playersWith(player) {
  return [player, { id: UUID_B, name: "Bart", avatar: null }];
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "demo-skull-king",
    // RULES_PATH permet de vérifier que ces tests détectent bien une règle affaiblie (test de mutation).
    firestore: { rules: readFileSync(process.env.RULES_PATH || new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
  db = testEnv.unauthenticatedContext().firestore();
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

describe("accès par code d'équipage", () => {
  test("une partie créée comme dans l'application est acceptée", async () => {
    await assertSucceeds(setDoc(gameRef(), newGame()));
    await assertSucceeds(addDoc(collection(db, "crews", CREW, "games"), newGame()));
  });

  test("les parties d'un équipage se lisent et se listent avec son code", async () => {
    await setDoc(gameRef(), newGame());
    await assertSucceeds(getDoc(gameRef()));
    await assertSucceeds(getDocs(collection(db, "crews", CREW, "games")));
  });

  test("la liste des équipages existants est inaccessible", async () => {
    await setDoc(gameRef(), newGame());
    await assertFails(getDocs(collection(db, "crews")));
    await assertFails(getDoc(doc(db, "crews", CREW)));
  });

  test("un code au mauvais format est refusé, en lecture comme en écriture", async () => {
    for (const crew of ["test", "K7MP-Q2ZA-8XHD-4RT0", "k7mp-q2za-8xhd-4rtn", "K7MPQ2ZA8XHD4RTN"]) {
      await assertFails(setDoc(gameRef("g1", crew), newGame()));
      await assertFails(getDocs(collection(db, "crews", crew, "games")));
    }
  });

  test("l'ancienne collection des parties est fermée", async () => {
    await testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "games", "old"), newGame()));
    await assertFails(getDoc(doc(db, "games", "old")));
    await assertFails(getDocs(collection(db, "games")));
    await assertFails(deleteDoc(doc(db, "games", "old")));
    await assertFails(setDoc(doc(db, "games", "new"), newGame()));
  });

  test("aucune autre collection n'est accessible", async () => {
    await assertFails(setDoc(doc(db, "autre", "x"), { a: 1 }));
    await assertFails(getDocs(collection(db, "autre")));
  });
});

describe("format des parties à la création", () => {
  const rejected = {
    "champ inconnu": newGame({ intrus: "x" }),
    "champ obligatoire absent": (() => {
      const g = newGame();
      delete g.totals;
      return g;
    })(),
    "statut inconnu": newGame({ status: "<b>" }),
    "nombre de manches hors limites": newGame({ numRounds: 11 }),
    "nombre de manches non entier": newGame({ numRounds: "10" }),
    "plus de manches que prévu": newGame({ numRounds: 1, rounds: [{}, {}] }),
    "un seul joueur": newGame({ players: [{ id: UUID_A, name: "Anne" }] }),
    "neuf joueurs": newGame({
      players: Array.from({ length: 9 }, (_, i) => ({ id: `id-${i}`, name: `J${i}` })),
    }),
    "identifiant de joueur piégé": newGame({ players: playersWith({ id: '"><img src=x>', name: "Anne" }) }),
    "nom de joueur vide": newGame({ players: playersWith({ id: UUID_A, name: "" }) }),
    "nom de joueur trop long": newGame({ players: playersWith({ id: UUID_A, name: "x".repeat(101) }) }),
    "champ de joueur inconnu": newGame({ players: playersWith({ id: UUID_A, name: "Anne", html: "x" }) }),
    "avatar HTML": newGame({ players: playersWith({ id: UUID_A, name: "Anne", avatar: "<img src=x onerror=alert(1)>" }) }),
    "avatar icône inconnue": newGame({ players: playersWith({ id: UUID_A, name: "Anne", avatar: "🐍" }) }),
    "avatar SVG": newGame({ players: playersWith({ id: UUID_A, name: "Anne", avatar: "data:image/svg+xml;base64,PHN2Zz4=" }) }),
    "avatar qui sort de l'attribut": newGame({
      players: playersWith({ id: UUID_A, name: "Anne", avatar: 'data:image/jpeg;base64,AAAA" onerror="x' }),
    }),
    "photo trop lourde": newGame({
      players: playersWith({ id: UUID_A, name: "Anne", avatar: "data:image/jpeg;base64," + "A".repeat(100001) }),
    }),
    "date qui n'est pas un horodatage": newGame({ createdAt: "hier" }),
  };
  for (const [label, game] of Object.entries(rejected)) {
    test(`refusée : ${label}`, async () => {
      await assertFails(setDoc(gameRef(), game));
    });
  }

  test("acceptée : 8 joueurs, photo, anciennes icônes et identifiants de repli", async () => {
    const players = [
      { id: UUID_A, name: "Anne", avatar: PHOTO },
      { id: UUID_B, name: "Bart", avatar: "💀" },
      { id: "id-k3j9x2lmq8", name: "Chloé", avatar: "🏴‍☠️" },
      { id: "id-p0o9i8u7y6", name: "David", avatar: "🧜‍♀️" },
      { id: "id-a1", name: "Emma" },
      { id: "id-a2", name: "Fanny", avatar: null },
      { id: "id-a3", name: "Gaby", avatar: "🗺️" },
      { id: "id-a4", name: "Hugo", avatar: "⚔️" },
    ];
    await assertSucceeds(setDoc(gameRef(), newGame({ players, totals: computeTotals([], players) })));
  });
});

describe("modification d'une partie existante", () => {
  beforeEach(async () => {
    await setDoc(gameRef(), newGame());
  });

  test("valider une manche (manches, totaux, statut) est accepté", async () => {
    const entries = {
      [UUID_A]: { bid: 1, tricksWon: 1, score: 20, bonuses: emptyBonuses(), simpleBonus: 0 },
      [UUID_B]: { bid: 0, tricksWon: 0, score: 10, bonuses: emptyBonuses(), simpleBonus: 0 },
    };
    await assertSucceeds(
      updateDoc(gameRef(), {
        rounds: [{ roundNumber: 1, voidedTricks: 0, entries }],
        totals: { [UUID_A]: 20, [UUID_B]: 10 },
        status: "finished",
        updatedAt: serverTimestamp(),
      })
    );
  });

  test("les joueurs ne peuvent plus être modifiés", async () => {
    await assertFails(updateDoc(gameRef(), { players: playersWith({ id: UUID_A, name: "Pirate" }) }));
  });

  test("le nombre de manches et les règles ne peuvent plus être modifiés", async () => {
    await assertFails(updateDoc(gameRef(), { numRounds: 5 }));
    await assertFails(updateDoc(gameRef(), { rules: { ...DEFAULT_RULES, bidSuccessPerTrick: 1000 } }));
    await assertFails(updateDoc(gameRef(), { createdAt: serverTimestamp() }));
  });

  test("une modification qui rendrait la partie invalide est refusée", async () => {
    await assertFails(updateDoc(gameRef(), { status: "triche" }));
    await assertFails(updateDoc(gameRef(), { intrus: "x" }));
  });

  test("une partie peut être supprimée avec le code de son équipage", async () => {
    await assertSucceeds(deleteDoc(gameRef()));
  });
});

describe("partie la plus lourde possible", () => {
  // Deux plafonds de Firestore sont en jeu : 1 000 expressions évaluées par requête (règles) et 1 Mio par
  // document. Une partie complète doit tenir dans les deux, y compris avec 8 photos à la taille
  // maximale acceptée par l'application (MAX_PHOTO_LENGTH, js/avatar.js).
  const maxPhoto = "data:image/jpeg;base64,";
  const MAX_SIZE_PHOTO = maxPhoto + "A".repeat(MAX_PHOTO_LENGTH - maxPhoto.length);

  for (const [label, avatar] of [
    ["photo réaliste", PHOTO],
    ["photo de taille maximale", MAX_SIZE_PHOTO],
  ]) {
    test(`8 joueurs, ${label} : création puis 10 manches validées une à une`, async () => {
      await playHeaviestGame(avatar);
    });
  }

  async function playHeaviestGame(avatar) {
    assert.ok(avatar.length <= MAX_PHOTO_LENGTH);
    const players = Array.from({ length: 8 }, (_, i) => ({ id: `id-player-${i}`, name: `Joueur ${i + 1}`, avatar }));
    await assertSucceeds(setDoc(gameRef("big"), newGame({ players, totals: computeTotals([], players) })));
    const rounds = [];
    for (let roundNumber = 1; roundNumber <= 10; roundNumber++) {
      const entries = {};
      players.forEach((p, i) => {
        const tricksWon = i === 0 ? roundNumber : 0;
        entries[p.id] = { bid: tricksWon, tricksWon, score: 20 * tricksWon, bonuses: emptyBonuses(), simpleBonus: 0 };
      });
      rounds.push({ roundNumber, voidedTricks: 0, entries });
      await assertSucceeds(
        updateDoc(gameRef("big"), {
          rounds,
          totals: computeTotals(rounds, players),
          status: roundNumber === 10 ? "finished" : "in_progress",
          updatedAt: serverTimestamp(),
        })
      );
    }
  }
});
