// Wrapper Firestore - centralise tous les accès à la base de données.
//
// Fonctionnement hors ligne : les parties sont conservées dans un cache local (IndexedDB).
// - Les lectures affichent d'abord le cache, puis la version du serveur dès qu'elle arrive.
// - Les écritures sont appliquées immédiatement sur l'appareil et envoyées au serveur dès que le
//   réseau le permet, y compris après une fermeture de l'application. L'interface n'attend donc
//   jamais le serveur ; onSyncStatus() permet d'afficher les envois en attente.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  query,
  where,
  serverTimestamp,
  waitForPendingWrites,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { sanitizeGame } from "./game-data.js";

// Vérifie qu'IndexedDB fonctionne vraiment (navigation privée, stockage plein ou bloqué...). Sans ce
// contrôle préalable, le cache local de Firestore peut échouer au point de bloquer toute écriture.
function probeIndexedDb(timeoutMs = 2000) {
  return new Promise((resolve) => {
    const probeName = "skull-king-storage-check";
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const done = (available) => {
      clearTimeout(timer);
      resolve(available);
    };
    try {
      const request = indexedDB.open(probeName);
      request.onsuccess = () => {
        request.result.close();
        indexedDB.deleteDatabase(probeName);
        done(true);
      };
      request.onerror = () => done(false);
      request.onblocked = () => done(false);
    } catch {
      done(false);
    }
  });
}

// true : les écritures en attente survivent à la fermeture de l'application ; false : elles ne sont
// gardées qu'en mémoire, le temps que l'application reste ouverte.
const localPersistence = await probeIndexedDb();

let db = null;
let crewCode = null;

// Tests de bout en bout uniquement (tests/e2e) : servie depuis cette machine avec « ?emulator=PORT »,
// l'application utilise l'émulateur Firestore et un projet de démonstration au lieu de la vraie base.
// Sans effet sur le site publié, dont l'adresse n'est jamais localhost.
const isLocalhost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const emulatorPort = isLocalhost ? Number(new URLSearchParams(window.location.search).get("emulator")) : 0;
export const EMULATOR_PROJECT_ID = "demo-skull-king";

export function initDb() {
  if (!db) {
    const app = initializeApp(emulatorPort ? { ...firebaseConfig, projectId: EMULATOR_PROJECT_ID } : firebaseConfig);
    if (localPersistence) {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
    } else {
      console.warn("Stockage local indisponible : les enregistrements en attente restent en mémoire");
      db = getFirestore(app);
    }
    if (emulatorPort) connectFirestoreEmulator(db, "127.0.0.1", emulatorPort);
  }
  return db;
}

/**
 * Définit l'équipage courant : toutes les parties sont lues et écrites sous crews/{code}/games.
 * @param {string} code - code déjà normalisé (voir normalizeCrewCode)
 */
export function setCrew(code) {
  crewCode = code;
}

function gamesCollection() {
  if (!crewCode) throw new Error("Aucun équipage sélectionné");
  return collection(initDb(), "crews", crewCode, "games");
}

// ---------- Suivi des envois au serveur ----------

let pendingWrites = 0;
let lastSyncError = null;
const syncListeners = new Set();

function notifySync() {
  const status = { pending: pendingWrites, error: lastSyncError, persistent: localPersistence };
  for (const listener of syncListeners) listener(status);
}

// La promesse d'une écriture Firestore ne se résout qu'à la confirmation du serveur : elle sert à
// suivre l'envoi, jamais à bloquer l'interface.
function trackWrite(promise) {
  pendingWrites++;
  notifySync();
  promise
    .catch((err) => {
      // Le refus reste signalé jusqu'à ce que l'utilisateur le traite (dismissSyncError) : la réussite
      // d'un envoi suivant ne prouve pas que l'enregistrement refusé a été rattrapé.
      console.error("Enregistrement refusé par le serveur", err);
      lastSyncError = err;
    })
    .finally(() => {
      pendingWrites--;
      notifySync();
    });
}

export function dismissSyncError() {
  lastSyncError = null;
  notifySync();
}

/**
 * Abonne un écouteur à l'état des envois : { pending: nombre d'envois en attente, error: dernier refus,
 * persistent: true si les envois en attente sont conservés même après fermeture de l'application }.
 */
export function onSyncStatus(listener) {
  syncListeners.add(listener);
  listener({ pending: pendingWrites, error: lastSyncError, persistent: localPersistence });
}

export function watchPendingWritesFromPreviousSession() {
  trackWrite(waitForPendingWrites(initDb()));
}

// ---------- Lecture ----------

// Toute partie lue passe par sanitizeGame : une partie inexploitable est ignorée plutôt qu'affichée.
// Les dates d'une partie pas encore confirmée par le serveur sont estimées plutôt que laissées vides.
function toGame(snap) {
  const game = sanitizeGame(snap.id, snap.data({ serverTimestamps: "estimate" }));
  if (!game) console.warn(`Partie ${snap.id} ignorée : format invalide`);
  return game;
}

function toMillis(ts) {
  return ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0;
}

// Tri effectué côté client (et non via orderBy Firestore) pour éviter d'exiger
// un index composite manuel sur (status, updatedAt/createdAt) côté Firebase.
function toSortedGames(snapshot, sortField) {
  const games = snapshot.docs.map(toGame).filter(Boolean);
  games.sort((a, b) => toMillis(b[sortField]) - toMillis(a[sortField]));
  return games;
}

/**
 * Transmet les parties du cache local dès qu'elles sont disponibles, puis celles du serveur.
 * @param {Function} onResult - appelée une ou deux fois avec la liste des parties
 * @returns {Promise<void>} rejetée seulement si ni le cache ni le serveur n'ont pu répondre
 */
async function loadGames(gamesQuery, sortField, onResult) {
  let delivered = false;
  try {
    const cached = await getDocsFromCache(gamesQuery);
    if (!cached.empty) {
      onResult(toSortedGames(cached, sortField));
      delivered = true;
    }
  } catch {
    // Pas de cache local : on attend le serveur.
  }
  try {
    onResult(toSortedGames(await getDocs(gamesQuery), sortField));
  } catch (err) {
    if (!delivered) throw err;
    console.warn("Serveur injoignable, parties affichées depuis le cache", err);
  }
}

export function listInProgressGames(onResult) {
  return loadGames(query(gamesCollection(), where("status", "==", "in_progress")), "updatedAt", onResult);
}

export function listFinishedGames(onResult) {
  return loadGames(query(gamesCollection(), where("status", "==", "finished")), "createdAt", onResult);
}

export function listAllGames(onResult) {
  return loadGames(gamesCollection(), "createdAt", onResult);
}

// Au-delà, le serveur est jugé trop lent et la partie est ouverte depuis le cache local.
const SERVER_READ_TIMEOUT_MS = 1500;

/**
 * Lit une partie depuis le serveur, pour tenir compte d'une correction faite sur un autre appareil.
 * Si le serveur ne répond pas à temps (réseau lent ou absent), la version du cache local est utilisée.
 * Les manches enregistrées hors ligne sur ce téléphone sont incluses dans les deux cas.
 * @returns {Promise<object | null>} null si la partie n'existe pas ou est inexploitable
 */
export async function getGame(gameId) {
  const ref = doc(gamesCollection(), gameId);
  const fromServer = getDoc(ref);
  fromServer.catch(() => {}); // l'erreur éventuelle est traitée plus bas, pas en « promesse non gérée »
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), SERVER_READ_TIMEOUT_MS));
  try {
    const snap = await Promise.race([fromServer, timeout]);
    if (snap) return snap.exists() ? toGame(snap) : null;
  } catch (err) {
    console.warn("Serveur injoignable, lecture de la partie depuis le cache", err);
  }
  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists()) return toGame(cached);
  } catch {
    // Absente du cache : il ne reste qu'à attendre le serveur.
  }
  const snap = await fromServer;
  return snap.exists() ? toGame(snap) : null;
}

// ---------- Écriture ----------

/** Crée une partie et renvoie aussitôt son identifiant, sans attendre le serveur. */
export function createGame(gameData) {
  const ref = doc(gamesCollection());
  trackWrite(
    setDoc(ref, {
      ...gameData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  return ref.id;
}

export function updateGame(gameId, partialData) {
  trackWrite(
    updateDoc(doc(gamesCollection(), gameId), {
      ...partialData,
      updatedAt: serverTimestamp(),
    })
  );
}

export function deleteGame(gameId) {
  trackWrite(deleteDoc(doc(gamesCollection(), gameId)));
}
