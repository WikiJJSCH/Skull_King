// Tests de bout en bout : l'application dans Chrome, branchée sur l'émulateur Firestore.
// Lancement : npm run test:e2e (démarre l'émulateur, exécute ces tests, puis l'arrête).

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { doc, updateDoc, deleteDoc } from "firebase/firestore";
import { generateCrewCode } from "../../js/crew.js";
import { emptyBonuses } from "../../js/scoring.js";
import {
  startStaticServer,
  launchBrowser,
  startAdmin,
  newDevice,
  openApp,
  activeScreen,
  waitForScreen,
  eventually,
  startGame,
  playRound,
  waitForServiceWorker,
} from "./helpers.mjs";

const TIMEOUT = { timeout: 90000 };
let server;
let browser;
let admin;

before(async () => {
  server = await startStaticServer();
  browser = await launchBrowser();
  admin = await startAdmin();
});

after(async () => {
  await browser?.close();
  await server?.close();
  await admin?.env.cleanup();
});

/** Ouvre un appareil neuf dans un nouvel équipage ; vérifie à la fin qu'aucune requête n'a visé la vraie base. */
async function withDevice(fn, options) {
  const crew = generateCrewCode();
  const device = await newDevice(browser, options);
  try {
    await openApp(device.page, server.url, crew);
    await fn({ ...device, crew });
    assert.deepEqual(device.errors, [], "erreurs JavaScript dans la page");
    assert.deepEqual(device.productionRequests, [], "requêtes vers la vraie base Firestore");
  } finally {
    await device.context.close();
  }
}

const syncBannerText = (page) => page.textContent("#sync-status-text");
const syncBannerVisible = (page) => page.isVisible("#sync-status");

describe("synchronisation avec le serveur", () => {
  test("une partie et ses manches sont enregistrées sur le serveur", TIMEOUT, () =>
    withDevice(async ({ page, crew }) => {
      await startGame(page, ["Anne", "Bart"], 2);
      await playRound(page, 1);
      await waitForScreen(page, "scoreboard");
      const [game] = await eventually(async () => {
        const games = await admin.games(crew);
        return games.length === 1 && games[0].rounds.length === 1 && games;
      }, { message: "manche 1 sur le serveur" });
      assert.deepEqual(game.players.map((p) => p.name), ["Anne", "Bart"]);
      assert.equal(game.status, "in_progress");
    })
  );

  test("hors ligne : manche gardée sur le téléphone, même après relance, puis envoyée au retour du réseau", TIMEOUT, () =>
    withDevice(async ({ page, context, crew }) => {
      await waitForServiceWorker(page);
      await startGame(page, ["Anne", "Bart"], 3);
      await eventually(async () => (await admin.games(crew)).length === 1, { message: "partie sur le serveur" });

      await context.setOffline(true);
      await playRound(page, 1);
      await waitForScreen(page, "scoreboard");
      await eventually(() => syncBannerVisible(page), { message: "bandeau d'envoi en attente" });
      assert.match(await syncBannerText(page), /Enregistré sur ce téléphone/);

      // Application fermée puis rouverte sans réseau.
      await page.reload();
      await waitForScreen(page, "home");
      // La liste se remplit depuis le cache local, un instant après l'affichage de l'écran.
      await eventually(async () => (await page.locator(".in-progress-item").count()) === 1, {
        message: "partie en cours retrouvée hors ligne",
      });
      assert.match(await page.textContent(".in-progress-item"), /Manche 2 \/ 3/);
      assert.equal((await admin.games(crew))[0].rounds.length, 0, "rien ne doit avoir atteint le serveur");

      await context.setOffline(false);
      await eventually(async () => (await admin.games(crew))[0].rounds.length === 1, {
        timeout: 30000,
        message: "manche envoyée au retour du réseau",
      });
      await eventually(async () => !(await syncBannerVisible(page)), { message: "bandeau masqué" });
    })
  );

  test("un envoi refusé reste signalé, même après un envoi réussi", TIMEOUT, () =>
    withDevice(async ({ page, crew }) => {
      await startGame(page, ["Anne", "Bart"], 3);
      const [game] = await eventually(async () => {
        const games = await admin.games(crew);
        return games.length === 1 && games;
      }, { message: "partie sur le serveur" });

      // La partie disparaît du serveur (supprimée depuis un autre appareil) : la manche est refusée.
      await admin.asAdmin((db) => deleteDoc(doc(db, "crews", crew, "games", game.id)));
      await playRound(page, 1);
      await eventually(async () => /refusé/.test(await syncBannerText(page)), { message: "bandeau d'erreur" });

      // Un envoi suivant réussit : l'erreur reste affichée.
      await page.click("#btn-header-home");
      await startGame(page, ["Chloé", "David"], 2);
      await eventually(async () => (await admin.games(crew)).length === 1, { message: "nouvelle partie sur le serveur" });
      assert.match(await syncBannerText(page), /refusé/);
      assert.ok(await page.isVisible("#btn-sync-reload"));

      await page.click("#btn-sync-dismiss");
      assert.equal(await syncBannerVisible(page), false);
    })
  );

  test("une partie rouverte reprend la version du serveur", TIMEOUT, () =>
    withDevice(async ({ page, crew }) => {
      await startGame(page, ["Anne", "Bart"], 3);
      const [game] = await eventually(async () => {
        const games = await admin.games(crew);
        return games.length === 1 && games;
      }, { message: "partie sur le serveur" });

      // L'accueil est affiché (liste chargée) avant la modification : c'est bien l'ouverture de la
      // partie, et non le rechargement de la liste, qui doit aller chercher la version du serveur.
      await page.click("#btn-header-home");
      await eventually(async () => (await page.locator(".in-progress-item").count()) === 1, { message: "liste chargée" });
      await page.waitForTimeout(500);

      // Une manche est ajoutée depuis un autre appareil.
      const [a, b] = game.players;
      const entries = {
        [a.id]: { bid: 1, tricksWon: 1, score: 20, bonuses: emptyBonuses(), simpleBonus: 0 },
        [b.id]: { bid: 1, tricksWon: 0, score: -10, bonuses: emptyBonuses(), simpleBonus: 0 },
      };
      await admin.asAdmin((db) =>
        updateDoc(doc(db, "crews", crew, "games", game.id), {
          rounds: [{ roundNumber: 1, voidedTricks: 0, entries }],
          totals: { [a.id]: 20, [b.id]: -10 },
        })
      );

      await page.click(".in-progress-item");
      await waitForScreen(page, "round");
      assert.equal(await page.textContent("#round-title"), "Manche 2 / 3");
    })
  );
});

describe("réactivité", () => {
  test("avec un réseau qui traîne, les écrans s'ouvrent immédiatement", TIMEOUT, () =>
    withDevice(async ({ page, context }) => {
      // Les requêtes vers l'émulateur ne reçoivent plus de réponse.
      await context.route(/127\.0\.0\.1:\d+\/google\.firestore/, () => {});
      for (const [button, screen] of [
        ["#btn-history", "history"],
        ["#btn-header-back", "home"],
        ["#btn-stats", "stats"],
        ["#btn-header-back", "home"],
      ]) {
        const start = Date.now();
        await page.click(button);
        await waitForScreen(page, screen);
        assert.ok(Date.now() - start < 1500, `${screen} : ${Date.now() - start} ms`);
      }
    })
  );
});

describe("statistiques", () => {
  test("une partie terminée apparaît dans les statistiques, même avec un joueur nommé « __proto__ »", TIMEOUT, () =>
    withDevice(async ({ page }) => {
      await startGame(page, ["__proto__", "Bart"], 1);
      await playRound(page, 1);
      await waitForScreen(page, "finished");
      await page.click("#btn-finished-home");
      await page.click("#btn-stats");
      await waitForScreen(page, "stats");
      await eventually(async () => (await page.locator(".stats-card").count()) === 2, { message: "deux fiches de joueur" });
      const cards = await page.$$eval(".stats-card", (els) => els.map((el) => el.querySelector("h3").textContent));
      assert.deepEqual(cards.sort(), ["Bart", "__proto__"]);
      assert.match(await page.textContent(".stats-card"), /1 \(100%\)/, "le vainqueur compte 1 victoire sur 1 partie");
      assert.equal(await page.evaluate(() => ({}).gamesPlayed), undefined, "aucun objet JavaScript modifié");
    })
  );
});

describe("lien d'équipage", () => {
  test("ouvrir le lien rejoint l'équipage et le retire de la barre d'adresse", TIMEOUT, () =>
    withDevice(async ({ page, crew }) => {
      assert.equal(await page.textContent("#home-crew-code"), crew);
      assert.equal(new URL(page.url()).hash, "");
      assert.equal(await page.evaluate(() => localStorage.getItem("skullKingCrewCode")), crew);
    })
  );

  test("« Partager le lien » copie un lien qui rouvre le même équipage", TIMEOUT, () =>
    withDevice(async ({ page, context, crew }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url });
      await page.evaluate(() => Object.defineProperty(navigator, "share", { value: undefined, configurable: true }));
      await page.click("#btn-share-crew");
      const link = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(link, new RegExp(`#equipage=${crew}$`));

      // Le lien collé dans le champ d'un autre équipage ramène à celui-ci.
      await page.click("#btn-change-crew");
      await page.click("#btn-create-crew");
      await waitForScreen(page, "home");
      assert.notEqual(await page.textContent("#home-crew-code"), crew);
      await page.click("#btn-change-crew");
      await page.fill("#input-crew-code", link);
      await page.click("#btn-join-crew");
      await waitForScreen(page, "home");
      assert.equal(await page.textContent("#home-crew-code"), crew);
    })
  );
});

describe("saisie des joueurs", () => {
  test("un nom contenant des guillemets ne peut pas injecter de HTML lors de « Rejouer »", TIMEOUT, () =>
    withDevice(async ({ page }) => {
      const trap = '"onfocus="window.__pwned=1';
      await startGame(page, [trap, "Bart"], 1);
      await playRound(page, 1);
      await waitForScreen(page, "finished");
      await page.click("#btn-finished-rematch");
      await waitForScreen(page, "setup");
      await page.click("#players-list .player-row >> nth=0 >> input");
      assert.equal(await page.evaluate(() => window.__pwned), undefined);
      assert.equal(await page.inputValue("#players-list .player-row >> nth=0 >> input"), trap);
    })
  );

  test("un nom trop long est refusé avant de créer la partie", TIMEOUT, () =>
    withDevice(async ({ page, crew }) => {
      await page.click("#btn-new-game");
      await waitForScreen(page, "setup");
      // Contourne la limite du champ, comme un collage depuis un autre outil.
      await page.evaluate(() => {
        document.querySelector("#players-list .player-row input").value = "x".repeat(31);
      });
      await page.fill("#players-list .player-row >> nth=1 >> input", "Bart");
      await page.click("#btn-start-game");
      assert.equal(await activeScreen(page), "setup");
      assert.match(await page.textContent("#setup-errors"), /30 caractères au maximum/);
      assert.equal((await admin.games(crew)).length, 0);
    })
  );
});
