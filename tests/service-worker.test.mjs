// sw.js liste à la main les fichiers à mettre en cache : ces tests repèrent un oubli, qui casserait
// le démarrage de l'application hors ligne.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sw = read("sw.js");

describe("sw.js", () => {
  test("met en cache tous les fichiers JS de l'application", () => {
    const jsFiles = readdirSync(new URL("../js/", import.meta.url)).filter((f) => f.endsWith(".js"));
    for (const file of jsFiles) {
      assert.ok(sw.includes(`"./js/${file}"`), `js/${file} absent de APP_SHELL`);
    }
  });

  test("met en cache la version du SDK Firebase importée par l'application", () => {
    const prefix = sw.match(/FIREBASE_SDK_PREFIX = "([^"]+)"/)[1];
    const imports = [...read("js/db.js").matchAll(/from "(https:\/\/www\.gstatic\.com\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(imports.length > 0);
    for (const url of imports) {
      assert.ok(url.startsWith(prefix), `${url} hors du préfixe mis en cache (${prefix})`);
      const file = url.slice(prefix.length);
      assert.ok(sw.includes(`FIREBASE_SDK_PREFIX + "${file}"`), `${file} absent de FIREBASE_SDK`);
    }
  });
});
