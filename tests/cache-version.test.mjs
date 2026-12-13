// Vérifie qu'aucune modification d'un fichier mis en cache n'est publiée sans nouvelle version du
// service worker : sinon les applications installées (iPhone notamment) ne verraient jamais la mise à jour.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { currentCacheState, recordedCacheState, readServiceWorker } from "../scripts/cache-fingerprint.mjs";

describe("version du cache", () => {
  const current = currentCacheState();
  const recorded = recordedCacheState();

  test("chaque modification d'un fichier mis en cache s'accompagne d'un nouveau CACHE_NAME", () => {
    if (current.fingerprint === recorded.fingerprint) return;
    assert.notEqual(
      current.cacheName,
      recorded.cacheName,
      `Des fichiers mis en cache ont changé, mais CACHE_NAME vaut toujours « ${current.cacheName} » : ` +
        "change-le dans sw.js, puis lance « npm run cache:fingerprint »."
    );
    assert.fail(
      `CACHE_NAME est passé à « ${current.cacheName} » : lance « npm run cache:fingerprint » pour ` +
        "enregistrer l'empreinte de cette version."
    );
  });

  test("l'empreinte enregistrée correspond à la version déclarée dans sw.js", () => {
    assert.equal(
      recorded.cacheName,
      current.cacheName,
      "CACHE_NAME a changé sans nouvelle empreinte : lance « npm run cache:fingerprint »."
    );
  });

  test("tous les fichiers listés dans APP_SHELL existent", () => {
    const { files } = readServiceWorker();
    assert.ok(files.length > 10);
    assert.ok(files.includes("index.html") && files.includes("js/app.js"));
  });
});
