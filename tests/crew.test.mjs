import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generateCrewCode, normalizeCrewCode, crewLink, crewCodeFromHash, parseCrewInput } from "../js/crew.js";

const APP = "https://wikijjsch.github.io/Skull_King/";
const CODE = "K7MP-Q2ZA-8XHD-4RTN";

describe("lien d'équipage", () => {
  test("place le code dans le fragment de l'URL, jamais envoyé au serveur", () => {
    assert.equal(crewLink(APP, CODE), `${APP}#equipage=${CODE}`);
    assert.equal(crewLink(`${APP}#ancien`, CODE), `${APP}#equipage=${CODE}`);
  });

  test("retrouve le code depuis le fragment d'un lien", () => {
    assert.equal(crewCodeFromHash(`#equipage=${CODE}`), CODE);
    assert.equal(crewCodeFromHash("#equipage=k7mp-q2za-8xhd-4rtn"), CODE);
    assert.equal(crewCodeFromHash(new URL(crewLink(APP, CODE)).hash), CODE);
  });

  test("ignore un fragment sans code valide", () => {
    for (const hash of ["", "#", "#autre=1", "#equipage=", "#equipage=ABC", '#equipage="><b>', undefined]) {
      assert.equal(crewCodeFromHash(hash), null);
    }
  });

  test("accepte un code ou un lien complet collé dans le champ", () => {
    assert.equal(parseCrewInput(CODE), CODE);
    assert.equal(parseCrewInput(" k7mp q2za 8xhd 4rtn "), CODE);
    assert.equal(parseCrewInput(`  ${crewLink(APP, CODE)}  `), CODE);
    assert.equal(parseCrewInput(`${APP}#equipage=ABC`), null);
    assert.equal(parseCrewInput(APP), null);
    assert.equal(parseCrewInput(null), null);
  });
});

const CODE_FORMAT = /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/;

describe("generateCrewCode", () => {
  test("produit un code au format XXXX-XXXX-XXXX-XXXX", () => {
    for (let i = 0; i < 200; i++) {
      assert.match(generateCrewCode(), CODE_FORMAT);
    }
  });

  test("produit des codes différents à chaque appel", () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateCrewCode()));
    assert.equal(codes.size, 200);
  });

  test("utilise toute la plage de l'alphabet", () => {
    const fakeCrypto = (value) => ({ getRandomValues: (bytes) => bytes.fill(value) });
    assert.equal(generateCrewCode(fakeCrypto(0)), "AAAA-AAAA-AAAA-AAAA");
    assert.equal(generateCrewCode(fakeCrypto(31)), "9999-9999-9999-9999");
    assert.equal(generateCrewCode(fakeCrypto(255)), "9999-9999-9999-9999");
  });
});

describe("normalizeCrewCode", () => {
  test("accepte un code bien formé", () => {
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD-4RTN"), "K7MP-Q2ZA-8XHD-4RTN");
  });

  test("corrige les minuscules, espaces et tirets saisis à la main", () => {
    assert.equal(normalizeCrewCode("  k7mp q2za-8xhd4rtn "), "K7MP-Q2ZA-8XHD-4RTN");
    assert.equal(normalizeCrewCode("K7MPQ2ZA8XHD4RTN"), "K7MP-Q2ZA-8XHD-4RTN");
  });

  test("rejette une longueur incorrecte", () => {
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD"), null);
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD-4RTN-A"), null);
  });

  test("rejette les caractères ambigus ou interdits", () => {
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD-4RT0"), null);
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD-4RTO"), null);
    assert.equal(normalizeCrewCode("K7MP-Q2ZA-8XHD-4RT1"), null);
    assert.equal(normalizeCrewCode("K7MP/Q2ZA/8XHD/4RTN"), null);
  });

  test("rejette une valeur absente ou d'un autre type", () => {
    for (const value of [undefined, null, "", 42, {}]) {
      assert.equal(normalizeCrewCode(value), null);
    }
  });
});
