// Wrapper Firestore - centralise tous les accès à la base de données.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

let db = null;
let crewCode = null;

export function initDb() {
  if (!db) {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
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

// Anciennes parties, rangées hors équipage avant l'introduction du code d'équipage.
const LEGACY_GAMES_COLLECTION = "games";

export async function createGame(gameData) {
  const docRef = await addDoc(gamesCollection(), {
    ...gameData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function updateGame(gameId, partialData) {
  await updateDoc(doc(gamesCollection(), gameId), {
    ...partialData,
    updatedAt: serverTimestamp(),
  });
}

export async function getGame(gameId) {
  const snap = await getDoc(doc(gamesCollection(), gameId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function deleteGame(gameId) {
  await deleteDoc(doc(gamesCollection(), gameId));
}

// Tri effectué côté client (et non via orderBy Firestore) pour éviter d'exiger
// un index composite manuel sur (status, updatedAt/createdAt) côté Firebase.
function toMillis(ts) {
  return ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0;
}

export async function listInProgressGames() {
  const q = query(gamesCollection(), where("status", "==", "in_progress"));
  const snap = await getDocs(q);
  const games = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  games.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  return games;
}

export async function listFinishedGames() {
  const q = query(gamesCollection(), where("status", "==", "finished"));
  const snap = await getDocs(q);
  const games = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  games.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  return games;
}

/**
 * Déplace les anciennes parties (hors équipage) dans l'équipage courant, en conservant leur identifiant
 * et leurs dates. Chaque partie est copiée puis supprimée dans un même lot atomique : en cas d'échec,
 * elle reste à son ancien emplacement et la migration peut être relancée.
 * @returns {Promise<{moved: number, failed: number}>}
 */
export async function migrateLegacyGames() {
  const database = initDb();
  const snap = await getDocs(collection(database, LEGACY_GAMES_COLLECTION));
  let moved = 0;
  let failed = 0;
  for (const legacyDoc of snap.docs) {
    try {
      const batch = writeBatch(database);
      batch.set(doc(gamesCollection(), legacyDoc.id), legacyDoc.data());
      batch.delete(legacyDoc.ref);
      await batch.commit();
      moved++;
    } catch (err) {
      console.error(`Migration impossible pour la partie ${legacyDoc.id}`, err);
      failed++;
    }
  }
  return { moved, failed };
}
