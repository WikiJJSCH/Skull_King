// firestore.rules ne peut pas importer le code JS : ces tests vérifient que les deux restent alignés.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AVATAR_ICONS, LEGACY_AVATAR_ICONS, MAX_PHOTO_LENGTH } from "../js/avatar.js";
import { generateCrewCode } from "../js/crew.js";
import { PLAYER_ID } from "../js/game-data.js";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");

function extract(pattern, label) {
  const match = rules.match(pattern);
  assert.ok(match, `${label} introuvable dans firestore.rules`);
  return match[1];
}

describe("firestore.rules", () => {
  test("autorise exactement les icônes d'avatar connues de l'application", () => {
    const list = extract(/a in \[([^\]]*)\]/, "Liste des icônes");
    const icons = [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    assert.deepEqual(icons.sort(), [...AVATAR_ICONS, ...LEGACY_AVATAR_ICONS].sort());
  });

  test("limite les photos à la même taille que l'application", () => {
    assert.equal(Number(extract(/a\.size\(\) <= (\d+)/, "Taille max des photos")), MAX_PHOTO_LENGTH);
  });

  test("accepte le format des codes générés par l'application", () => {
    // Les règles utilisent RE2 en correspondance complète : on ancre l'expression côté JS.
    const crewPattern = new RegExp(`^(?:${extract(/crew\.matches\('([^']*)'\)/, "Format du code")})$`);
    for (let i = 0; i < 200; i++) {
      assert.match(generateCrewCode(), crewPattern);
    }
    assert.doesNotMatch("K7MP-Q2ZA-8XHD-4RT0", crewPattern);
    assert.doesNotMatch("games", crewPattern);
  });

  test("impose aux identifiants de joueur le même format que l'application", () => {
    const rulesPattern = extract(/p\.id\.matches\('([^']*)'\)/, "Format des identifiants de joueur");
    assert.equal(`^${rulesPattern}$`, PLAYER_ID.source);
  });

  test("n'ouvre plus l'ancienne collection des parties", () => {
    assert.doesNotMatch(rules, /match \/games\//);
    assert.doesNotMatch(rules, /if true/);
  });
});

describe("firestore.rules et validation des noms", () => {
  test("l'application refuse les noms avant la limite du serveur", async () => {
    const { MAX_PLAYER_NAME_LENGTH } = await import("../js/players.js");
    const serverLimit = Number(extract(/p\.name\.size\(\) <= (\d+)/, "Longueur max des noms"));
    assert.ok(MAX_PLAYER_NAME_LENGTH <= serverLimit, `${MAX_PLAYER_NAME_LENGTH} > ${serverLimit}`);
  });
});
