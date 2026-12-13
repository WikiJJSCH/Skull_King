// Outils des tests de bout en bout : serveur de fichiers local, navigateur, accès direct à l'émulateur.
//
// Les tests pilotent le vrai Chrome installé (Playwright), sur l'application servie depuis ce dépôt et
// branchée sur l'émulateur Firestore (paramètre « ?emulator=PORT », voir js/db.js). Aucune requête ne
// part vers la vraie base : les tests le vérifient.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, normalize, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, getDocs, setLogLevel } from "firebase/firestore";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
};

/** Sert les fichiers du dépôt sur un port libre de 127.0.0.1. */
export async function startStaticServer() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const relative = normalize(path === "/" ? "/index.html" : path).replace(/^([/\\])+/, "");
    if (relative.startsWith("..")) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(join(ROOT, relative));
      res.writeHead(200, { "Content-Type": MIME[extname(relative)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

/** Chrome installé sur le poste ; CHROME_PATH permet d'indiquer un autre exécutable. */
export function launchBrowser() {
  return process.env.CHROME_PATH
    ? chromium.launch({ executablePath: process.env.CHROME_PATH })
    : chromium.launch({ channel: "chrome" });
}

export function emulatorPort() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("Émulateur absent : lancer ces tests avec « npm run test:e2e »");
  return Number(host.split(":").pop());
}

/** Accès direct à la base de l'émulateur, sans règles de sécurité (vérifier ou altérer les données). */
export async function startAdmin() {
  setLogLevel("silent");
  const env = await initializeTestEnvironment({
    projectId: "demo-skull-king",
    firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
  // withSecurityRulesDisabled ne renvoie pas le résultat de la fonction : on le récupère au passage.
  const asAdmin = async (fn) => {
    let result;
    await env.withSecurityRulesDisabled(async (ctx) => {
      result = await fn(ctx.firestore());
    });
    return result;
  };
  return {
    env,
    asAdmin,
    /** Parties de l'équipage telles qu'enregistrées sur le serveur. */
    games: (crew) =>
      asAdmin(async (db) => (await getDocs(collection(db, "crews", crew, "games"))).docs.map((d) => ({ id: d.id, ...d.data() }))),
  };
}

/**
 * Nouveau contexte de navigation (appareil neuf), avec garde-fou : toute requête vers la vraie base
 * Firestore est bloquée et comptée.
 */
export async function newDevice(browser, { serviceWorkers = "allow" } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers });
  const productionRequests = [];
  await context.route(/firestore\.googleapis\.com/, (route) => {
    productionRequests.push(route.request().url());
    route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return { context, page, errors, productionRequests };
}

/** Ouvre l'application sur l'émulateur, directement dans l'équipage (lien d'équipage). */
export async function openApp(page, appUrl, crew) {
  await page.goto(`${appUrl}/?emulator=${emulatorPort()}#equipage=${crew}`);
  await waitForScreen(page, "home");
}

export function activeScreen(page) {
  return page.evaluate(() => document.querySelector(".screen.active")?.id.replace("screen-", ""));
}

export function waitForScreen(page, name, timeout = 10000) {
  return page.waitForFunction((id) => document.querySelector(".screen.active")?.id === `screen-${id}`, name, { timeout });
}

/** Attend qu'une condition asynchrone soit vraie (synchronisation avec le serveur, par exemple). */
export async function eventually(condition, { timeout = 15000, interval = 250, message = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await condition();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Délai dépassé : ${message}`);
}

/** Crée une partie depuis l'écran d'accueil. */
export async function startGame(page, names, numRounds = 10) {
  await page.click("#btn-new-game");
  await waitForScreen(page, "setup");
  for (let i = 2; i < names.length; i++) await page.click("#btn-add-player");
  for (const [i, name] of names.entries()) {
    await page.fill(`#players-list .player-row >> nth=${i} >> input`, name);
  }
  await page.fill("#input-num-rounds", String(numRounds));
  await page.click("#btn-start-game");
  await waitForScreen(page, "round");
}

/** Valide la manche affichée : le premier joueur remporte tous les plis, sans annonce. */
export async function playRound(page, roundNumber) {
  for (let i = 0; i < roundNumber; i++) {
    await page.click(".stepper:has([id^=tricks-]) .stepper-plus >> nth=0");
  }
  await page.click("#btn-validate-round");
}

export async function waitForServiceWorker(page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 });
}
