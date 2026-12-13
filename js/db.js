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
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { sanitizeGame } from "./game-data.js";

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

// Toute partie lue passe par sanitizeGame : une partie inexploitable est ignorée plutôt qu'affichée.
function toGames(snapDocs) {
  const games = [];
  for (const d of snapDocs) {
    const game = sanitizeGame(d.id, d.data());
    if (game) games.push(game);
    else console.warn(`Partie ${d.id} ignorée : format invalide`);
  }
  return games;
}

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
  return snap.exists() ? sanitizeGame(snap.id, snap.data()) : null;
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
  const games = toGames(snap.docs);
  games.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  return games;
}

export async function listFinishedGames() {
  const q = query(gamesCollection(), where("status", "==", "finished"));
  const snap = await getDocs(q);
  const games = toGames(snap.docs);
  games.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  return games;
}

