import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { escapeHtml } from "../js/html.js";

describe("escapeHtml", () => {
  test("échappe les caractères spéciaux du HTML", () => {
    assert.equal(escapeHtml("<b>Tom & Jerry</b>"), "&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;");
  });

  test("échappe les guillemets, pour un usage sûr dans un attribut", () => {
    assert.equal(escapeHtml(`" onfocus="alert(1)`), "&quot; onfocus=&quot;alert(1)");
    assert.equal(escapeHtml("l'équipage"), "l&#39;équipage");
  });

  test("laisse intacts les accents et les emojis", () => {
    assert.equal(escapeHtml("Chloé 🦜"), "Chloé 🦜");
  });

  test("convertit les valeurs non textuelles", () => {
    assert.equal(escapeHtml(42), "42");
    assert.equal(escapeHtml(null), "");
    assert.equal(escapeHtml(undefined), "");
  });
});

describe("js/app.js", () => {
  const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

  test("n'insère aucun nom de joueur dans un attribut value du HTML", () => {
    assert.doesNotMatch(app, /value="\$\{[^}]*name/);
  });

  test("utilise l'échappement complet de js/html.js", () => {
    assert.doesNotMatch(app, /function escapeHtml/);
  });
});
