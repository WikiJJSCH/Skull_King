// Empreinte des fichiers mis en cache par le service worker (APP_SHELL dans sw.js).
//
// Le service worker sert chaque version telle qu'installée : si un fichier change sans que CACHE_NAME
// change, les applications déjà installées ne voient jamais la mise à jour. L'empreinte enregistrée
// dans tests/cache-fingerprint.json permet au test tests/cache-version.test.mjs de détecter cet oubli.
//
// Usage, après avoir changé CACHE_NAME dans sw.js :  npm run cache:fingerprint

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../", import.meta.url);
export const FINGERPRINT_FILE = new URL("tests/cache-fingerprint.json", ROOT);
const TEXT_FILE = /\.(html|css|js|mjs|json|txt|svg)$/;

/** Lit CACHE_NAME et la liste APP_SHELL directement dans sw.js. */
export function readServiceWorker() {
  const sw = readFileSync(new URL("sw.js", ROOT), "utf8");
  const prefix = sw.match(/const CACHE_PREFIX = "([^"]+)";/)?.[1];
  const suffix = sw.match(/const CACHE_NAME = CACHE_PREFIX \+ "([^"]+)";/)?.[1];
  const shell = sw.match(/const APP_SHELL = \[([\s\S]*?)\];/)?.[1];
  if (!prefix || !suffix || !shell) throw new Error("sw.js : CACHE_PREFIX, CACHE_NAME ou APP_SHELL introuvable");
  const files = [...shell.matchAll(/"\.\/([^"]*)"/g)]
    .map((m) => m[1])
    .filter((path) => path !== ""); // "./" désigne index.html, déjà dans la liste
  return { cacheName: prefix + suffix, files };
}

/**
 * Empreinte SHA-256 du contenu des fichiers mis en cache. Les fins de ligne des fichiers texte sont
 * normalisées : une copie Windows (CRLF) et le dépôt (LF) donnent la même empreinte.
 */
export function computeFingerprint(files) {
  const hash = createHash("sha256");
  for (const path of [...files].sort()) {
    let content = readFileSync(new URL(path, ROOT));
    if (TEXT_FILE.test(path)) content = Buffer.from(content.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    hash.update(`${path}\n${content.length}\n`);
    hash.update(content);
  }
  return hash.digest("hex");
}

export function currentCacheState() {
  const { cacheName, files } = readServiceWorker();
  return { cacheName, fingerprint: computeFingerprint(files) };
}

export function recordedCacheState() {
  return JSON.parse(readFileSync(FINGERPRINT_FILE, "utf8"));
}

// Exécuté directement : enregistre l'empreinte, sauf si les fichiers ont changé sans nouvelle version.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const current = currentCacheState();
  let recorded = null;
  try {
    recorded = recordedCacheState();
  } catch {
    // Première empreinte.
  }
  if (recorded && recorded.fingerprint !== current.fingerprint && recorded.cacheName === current.cacheName) {
    console.error(
      `Des fichiers mis en cache ont changé, mais CACHE_NAME vaut toujours « ${current.cacheName} ».\n` +
        "Change CACHE_NAME dans sw.js, puis relance : npm run cache:fingerprint"
    );
    process.exit(1);
  }
  writeFileSync(FINGERPRINT_FILE, JSON.stringify(current, null, 2) + "\n");
  console.log(`Empreinte enregistrée pour ${current.cacheName} : ${current.fingerprint.slice(0, 12)}…`);
}
