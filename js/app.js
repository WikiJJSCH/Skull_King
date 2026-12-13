import {
  DEFAULT_RULES,
  BONUS_MAX,
  BONUS_KEYS,
  BONUS_LABELS,
  emptyBonuses,
  computeRoundScore,
  computeTotals,
  validateRoundEntries,
  getBidOrder,
  validateRuleValues,
} from "./scoring.js";
import { AVATAR_ICONS, sanitizeAvatar } from "./avatar.js";
import { generateCrewCode, normalizeCrewCode, crewLink, crewCodeFromHash, parseCrewInput } from "./crew.js";
import {
  playerKey,
  knownPlayers,
  rematchSetup,
  validatePlayerNames,
  MAX_PLAYER_NAME_LENGTH,
} from "./players.js";
import { escapeHtml } from "./html.js";
import {
  setCrew,
  createGame,
  updateGame,
  getGame,
  listInProgressGames,
  listFinishedGames,
  listAllGames,
  deleteGame,
  onSyncStatus,
  watchPendingWritesFromPreviousSession,
  dismissSyncError,
} from "./db.js";

// Libellés des règles de base, pour les messages d'erreur de la configuration.
const BASE_RULE_LABELS = {
  bidZeroSuccess: "Annonce 0 réussie",
  bidZeroFail: "Annonce 0 ratée",
  bidSuccessPerTrick: "Annonce respectée",
  bidFailPerTrickDiff: "Annonce ratée",
};

const SCREEN_NAV = {
  home: {},
  setup: { back: "home" },
  round: { home: true },
  scoreboard: { home: true },
  finished: {},
  history: { back: "home" },
  "history-detail": { back: "history" },
  stats: { back: "home" },
  rules: { back: "home" },
  crew: {},
};

let currentGame = null;
let editingRoundIndex = null;

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function clamp(n, min, max) {
  if (Number.isNaN(n)) return min;
  return Math.min(max, Math.max(min, n));
}

// ---------- Sons (le canon est un enregistrement réel, la victoire reste synthétisée) ----------

let audioCtx = null;

function getAudioContext() {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

let cannonBufferPromise = null;

function loadCannonBuffer(ctx) {
  if (!cannonBufferPromise) {
    cannonBufferPromise = fetch("sounds/cannon-shot.mp3")
      .then((res) => res.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data));
  }
  return cannonBufferPromise;
}

// Amorce le contexte audio et précharge le son du canon dès le premier geste
// sur la page (Safari/iOS exige que la création/reprise se fasse directement
// dans un geste utilisateur, et ça évite tout délai à la première lecture).
document.addEventListener(
  "pointerdown",
  () => {
    const ctx = getAudioContext();
    if (ctx) loadCannonBuffer(ctx);
  },
  { once: true }
);

async function playCannonSound() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const buffer = await loadCannonBuffer(ctx);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  } catch (err) {
    console.error(err);
  }
}

function playVictorySound() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const notes = [523.25, 659.25, 783.99]; // Do, Mi, Sol
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    const startTime = ctx.currentTime + i * 0.12;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.25, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.3);
    osc.connect(gain).connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + 0.35);
  });
}

// ---------- Navigation ----------

function showScreen(name) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById("screen-" + name).classList.add("active");
  const nav = SCREEN_NAV[name] || {};
  const backBtn = document.getElementById("btn-header-back");
  const homeBtn = document.getElementById("btn-header-home");
  backBtn.classList.toggle("hidden", !nav.back);
  homeBtn.classList.toggle("hidden", !nav.home);
  backBtn.dataset.target = nav.back || "";
  window.scrollTo(0, 0);
}

// L'écran s'affiche immédiatement ; son contenu se remplit ensuite (cache local, puis serveur).
function navigateTo(name) {
  showScreen(name);
  if (name === "home") renderHome();
  else if (name === "history") renderHistoryList();
  else if (name === "stats") renderStats();
}

// Un chargement plus ancien et plus lent ne doit pas écraser l'affichage d'un chargement plus récent.
const loadGenerations = {};
function latestOnly(key) {
  const generation = (loadGenerations[key] = (loadGenerations[key] || 0) + 1);
  return (render) =>
    (...args) => {
      if (loadGenerations[key] === generation) render(...args);
    };
}

/**
 * Empêche une action d'être relancée par un double appui tant qu'elle n'est pas terminée.
 * @param {HTMLElement} el - bouton (désactivé pendant l'action) ou élément porteur du verrou
 */
async function runOnce(el, action) {
  if (el.dataset.busy === "true") return;
  el.dataset.busy = "true";
  if ("disabled" in el) el.disabled = true;
  try {
    await action();
  } finally {
    delete el.dataset.busy;
    if ("disabled" in el) el.disabled = false;
  }
}

// ---------- Accueil ----------

function renderInProgressItem(g) {
  const roundNumber = Math.min(g.rounds.length + 1, g.numRounds);
  const names = g.players.map((p) => escapeHtml(p.name)).join(", ");
  return `
    <div class="history-item in-progress-item" data-game-id="${g.id}">
      <div class="history-item-main">
        <div>${names}</div>
        <div class="history-date">Manche ${roundNumber} / ${g.numRounds}</div>
      </div>
      <button type="button" class="btn-delete-history" aria-label="Abandonner la partie">🗑</button>
      <div class="history-confirm-delete hidden">
        <span>Abandonner définitivement cette partie ?</span>
        <button type="button" class="btn-small btn-cancel-delete">Annuler</button>
        <button type="button" class="btn-small btn-danger btn-confirm-delete">Abandonner</button>
      </div>
    </div>`;
}

async function renderHome(message = "") {
  const statusEl = document.getElementById("home-status");
  const listEl = document.getElementById("in-progress-list");
  statusEl.textContent = message;
  listEl.innerHTML = "";
  document.getElementById("home-crew-code").textContent = currentCrewCode;
  document.getElementById("btn-copy-crew").textContent = "Copier le code";
  document.getElementById("btn-share-crew").textContent = "Partager le lien";
  const fresh = latestOnly("home");
  try {
    await listInProgressGames(
      fresh((games) => {
        listEl.innerHTML =
          games.length > 0
            ? '<p class="table-hint">Parties en cours (touche pour reprendre) :</p>' +
              games.map(renderInProgressItem).join("")
            : "";
      })
    );
  } catch (err) {
    console.error(err);
    fresh(() => {
      statusEl.textContent = "Impossible de charger les parties en cours. Vérifie ta connexion.";
    })();
  }
}

/**
 * Ouvre une partie, en affichant un message plutôt que de rester muet si elle ne peut pas être lue.
 * @param {HTMLElement} statusEl - zone où afficher l'éventuelle erreur
 * @param {Function} onLoaded - reçoit la partie chargée
 */
async function openGame(gameId, statusEl, onLoaded) {
  statusEl.textContent = "";
  let game;
  try {
    game = await getGame(gameId);
  } catch (err) {
    console.error(err);
    statusEl.textContent = "Impossible d'ouvrir cette partie. Vérifie ta connexion et réessaie.";
    return;
  }
  if (!game) {
    statusEl.textContent = "Cette partie est introuvable ou illisible.";
    return;
  }
  onLoaded(game);
}

document.getElementById("in-progress-list").addEventListener("click", async (e) => {
  const item = e.target.closest(".in-progress-item");
  if (!item) return;
  const gameId = item.dataset.gameId;

  if (e.target.closest(".btn-delete-history")) {
    item.querySelector(".history-confirm-delete").classList.remove("hidden");
    e.target.closest(".btn-delete-history").classList.add("hidden");
    return;
  }
  if (e.target.closest(".btn-cancel-delete")) {
    item.querySelector(".history-confirm-delete").classList.add("hidden");
    item.querySelector(".btn-delete-history").classList.remove("hidden");
    return;
  }
  if (e.target.closest(".btn-confirm-delete")) {
    deleteGame(gameId);
    item.remove();
    return;
  }
  if (e.target.closest("button")) return;

  await runOnce(item, () =>
    openGame(gameId, document.getElementById("home-status"), (game) => {
      currentGame = game;
      renderRoundScreen();
      showScreen("round");
    })
  );
});

// ---------- Configuration (setup) ----------

const EMPTY_SETUP_PLAYERS = [
  { name: "", avatar: null },
  { name: "", avatar: null },
];

function renderPlayerRows(players = EMPTY_SETUP_PLAYERS) {
  const list = document.getElementById("players-list");
  list.innerHTML = "";
  players.forEach((p) => addPlayerRow(p.name, p.avatar));
  updateAddPlayerButtonState();
}

function nameInputOf(row) {
  return row.querySelector(".player-name-input");
}

// Retire la ligne d'un joueur, ou la vide s'il ne reste que les 2 lignes minimum.
function removePlayerRow(row) {
  const list = document.getElementById("players-list");
  if (list.querySelectorAll(".player-row").length > 2) {
    row.remove();
  } else {
    nameInputOf(row).value = "";
    setRowAvatar(row, null);
  }
  updateAddPlayerButtonState();
  syncKnownPlayerChips();
}

function addPlayerRow(name = "", avatar = null) {
  const list = document.getElementById("players-list");
  const row = document.createElement("div");
  row.className = "player-row";
  row.dataset.avatar = "";
  row.innerHTML = `
    <button type="button" class="player-avatar-btn" aria-label="Choisir un avatar">
      <span class="player-avatar player-avatar-initial">+</span>
    </button>
    <input type="text" class="player-name-input" placeholder="Nom du joueur" maxlength="${MAX_PLAYER_NAME_LENGTH}" />
    <button type="button" class="btn-remove-player" aria-label="Supprimer">✕</button>
  `;
  // Affecté comme propriété, le nom n'est jamais interprété comme du HTML.
  nameInputOf(row).value = name;
  row.querySelector(".player-avatar-btn").addEventListener("click", () => openAvatarPicker(row));
  row.querySelector(".btn-remove-player").addEventListener("click", () => removePlayerRow(row));
  nameInputOf(row).addEventListener("input", () => {
    // Sans avatar choisi, l'initiale affichée suit le nom saisi.
    if (!row.dataset.avatar) setRowAvatar(row, null);
    syncKnownPlayerChips();
  });
  list.appendChild(row);
  const safeAvatar = sanitizeAvatar(avatar);
  if (safeAvatar) setRowAvatar(row, safeAvatar.value);
  updateAddPlayerButtonState();
  return row;
}

// ---------- Joueurs habituels (pastilles) ----------

let knownPlayerList = [];


async function loadKnownPlayers() {
  document.getElementById("known-players").classList.add("hidden");
  try {
    // Parties triées de la plus récente à la plus ancienne, comme l'attend knownPlayers.
    await listAllGames(latestOnly("known-players")((games) => renderKnownPlayers(knownPlayers(games))));
  } catch (err) {
    // Sans historique, la saisie manuelle des noms reste possible.
    console.error(err);
  }
}

function renderKnownPlayers(players) {
  const container = document.getElementById("known-players");
  knownPlayerList = players;
  document.getElementById("known-players-list").innerHTML = knownPlayerList
    .map(
      (p, i) => `
      <button type="button" class="known-player-chip" data-index="${i}" aria-pressed="false">
        ${renderAvatar(p, "known-player-avatar")}<span>${escapeHtml(p.name)}</span>
      </button>`
    )
    .join("");
  container.classList.toggle("hidden", knownPlayerList.length === 0);
  syncKnownPlayerChips();
}

// Met en évidence les joueurs déjà présents dans la liste, et grise les autres quand elle est pleine.
function syncKnownPlayerChips() {
  const rows = [...document.querySelectorAll("#players-list .player-row")];
  const usedKeys = new Set(rows.map((row) => playerKey(nameInputOf(row).value)));
  const isFull = rows.length >= 8 && rows.every((row) => nameInputOf(row).value.trim());
  document.querySelectorAll(".known-player-chip").forEach((chip) => {
    const selected = usedKeys.has(playerKey(knownPlayerList[chip.dataset.index].name));
    chip.setAttribute("aria-pressed", String(selected));
    chip.disabled = !selected && isFull;
  });
}

document.getElementById("known-players-list").addEventListener("click", (e) => {
  const chip = e.target.closest(".known-player-chip");
  if (!chip) return;
  const player = knownPlayerList[chip.dataset.index];
  const rows = [...document.querySelectorAll("#players-list .player-row")];
  const existingRow = rows.find((row) => playerKey(nameInputOf(row).value) === playerKey(player.name));
  if (existingRow) {
    removePlayerRow(existingRow);
    return;
  }
  let row = rows.find((r) => !nameInputOf(r).value.trim());
  if (!row) {
    if (rows.length >= 8) return;
    row = addPlayerRow();
  }
  nameInputOf(row).value = player.name;
  const safeAvatar = sanitizeAvatar(player.avatar);
  setRowAvatar(row, safeAvatar ? safeAvatar.value : null);
  syncKnownPlayerChips();
});

function updateAddPlayerButtonState() {
  const count = document.querySelectorAll("#players-list .player-row").length;
  document.getElementById("btn-add-player").disabled = count >= 8;
}


// ---------- Avatars joueur ----------

function renderAvatar(player, extraClass = "") {
  const avatar = sanitizeAvatar(player.avatar);
  if (avatar && avatar.type === "photo") {
    return `<img class="player-avatar ${extraClass}" src="${escapeHtml(avatar.value)}" alt="" />`;
  }
  if (avatar) {
    return `<span class="player-avatar ${extraClass}">${escapeHtml(avatar.value)}</span>`;
  }
  const initial = (player.name || "?").trim().charAt(0).toUpperCase() || "?";
  return `<span class="player-avatar player-avatar-initial ${extraClass}">${escapeHtml(initial)}</span>`;
}

function fileToSquareJpeg(file, size = 128, quality = 0.6) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

let avatarPickerRow = null;

function openAvatarPicker(row) {
  avatarPickerRow = row;
  document.getElementById("avatar-picker").classList.remove("hidden");
}

function closeAvatarPicker() {
  avatarPickerRow = null;
  document.getElementById("avatar-picker").classList.add("hidden");
}

function setRowAvatar(row, avatar) {
  row.dataset.avatar = avatar || "";
  const btn = row.querySelector(".player-avatar-btn");
  const name = nameInputOf(row).value.trim();
  btn.innerHTML =
    avatar || name
      ? renderAvatar({ name, avatar: avatar || null })
      : '<span class="player-avatar player-avatar-initial">+</span>';
}

document.getElementById("avatar-picker-gallery").innerHTML = AVATAR_ICONS.map(
  (icon) => `<button type="button" data-icon="${icon}">${icon}</button>`
).join("");

document.getElementById("avatar-picker-gallery").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-icon]");
  if (!btn || !avatarPickerRow) return;
  setRowAvatar(avatarPickerRow, btn.dataset.icon);
  closeAvatarPicker();
});

document.getElementById("avatar-picker-photo").addEventListener("click", () => {
  document.getElementById("avatar-file-input").click();
});

document.getElementById("avatar-file-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file || !avatarPickerRow) return;
  const row = avatarPickerRow;
  try {
    const dataUrl = await fileToSquareJpeg(file);
    setRowAvatar(row, dataUrl);
  } catch (err) {
    console.error(err);
  }
  closeAvatarPicker();
});

document.getElementById("avatar-picker-remove").addEventListener("click", () => {
  if (!avatarPickerRow) return;
  setRowAvatar(avatarPickerRow, null);
  closeAvatarPicker();
});

document.getElementById("avatar-picker-cancel").addEventListener("click", closeAvatarPicker);

document.getElementById("avatar-picker").addEventListener("click", (e) => {
  if (e.target.id === "avatar-picker") closeAvatarPicker();
});

function fillRuleInputs(rules) {
  document.getElementById("rule-bidZeroSuccess").value = rules.bidZeroSuccess;
  document.getElementById("rule-bidZeroFail").value = rules.bidZeroFail;
  document.getElementById("rule-bidSuccessPerTrick").value = rules.bidSuccessPerTrick;
  document.getElementById("rule-bidFailPerTrickDiff").value = rules.bidFailPerTrickDiff;
  document.getElementById("enable-voided-tricks").checked = !!rules.enableVoidedTricks;
  document.getElementById("enable-simplified-bonus-mode").checked = !!rules.simplifiedBonusMode;
  for (const key of BONUS_KEYS) {
    document.getElementById("enable-" + key).checked = !!rules.enabled[key];
    document.getElementById("value-" + key).value = rules[key];
  }
}

function readRuleInputsFromForm() {
  const rules = {
    bidZeroSuccess: parseInt(document.getElementById("rule-bidZeroSuccess").value, 10) || 0,
    bidZeroFail: parseInt(document.getElementById("rule-bidZeroFail").value, 10) || 0,
    bidSuccessPerTrick: parseInt(document.getElementById("rule-bidSuccessPerTrick").value, 10) || 0,
    bidFailPerTrickDiff: parseInt(document.getElementById("rule-bidFailPerTrickDiff").value, 10) || 0,
    enableVoidedTricks: document.getElementById("enable-voided-tricks").checked,
    simplifiedBonusMode: document.getElementById("enable-simplified-bonus-mode").checked,
    enabled: {},
  };
  for (const key of BONUS_KEYS) {
    rules[key] = parseInt(document.getElementById("value-" + key).value, 10) || 0;
    rules.enabled[key] = document.getElementById("enable-" + key).checked;
  }
  return rules;
}

/**
 * @param {{players: Array, numRounds: number, rules: object} | null} prefill - paramètres repris
 *   d'une partie précédente (voir rematchSetup), ou null pour un formulaire vierge
 */
function initSetupScreen(prefill = null) {
  renderPlayerRows(prefill ? prefill.players : EMPTY_SETUP_PLAYERS);
  document.getElementById("input-num-rounds").value = prefill ? prefill.numRounds : 10;
  fillRuleInputs(prefill ? prefill.rules : DEFAULT_RULES);
  document.getElementById("setup-errors").textContent = "";
  loadKnownPlayers();
}

document.getElementById("btn-add-player").addEventListener("click", () => {
  addPlayerRow("");
  syncKnownPlayerChips();
});

document.getElementById("btn-reset-rules").addEventListener("click", () => fillRuleInputs(DEFAULT_RULES));

async function startGame() {
  const errorsEl = document.getElementById("setup-errors");
  errorsEl.textContent = "";

  const rows = [...document.querySelectorAll("#players-list .player-row")];
  const playerInputs = rows
    .map((row) => ({
      name: row.querySelector(".player-name-input").value.trim(),
      avatar: row.dataset.avatar || null,
    }))
    .filter((p) => p.name.length > 0);
  const names = playerInputs.map((p) => p.name);

  // Tout ce que le serveur refuserait est signalé ici, avant de quitter l'écran : une partie refusée
  // à la synchronisation serait perdue.
  const nameError = validatePlayerNames(names);
  if (nameError) {
    errorsEl.textContent = nameError;
    return;
  }

  const numRounds = clamp(parseInt(document.getElementById("input-num-rounds").value, 10), 1, 10);
  const rules = readRuleInputsFromForm();
  const ruleErrors = validateRuleValues(rules, { ...BASE_RULE_LABELS, ...BONUS_LABELS });
  if (ruleErrors.length > 0) {
    errorsEl.textContent = ruleErrors.join("\n");
    document.getElementById("rules-config").open = true;
    return;
  }
  const players = playerInputs.map(({ name, avatar }) => ({ id: uid(), name, avatar }));

  const gameData = {
    status: "in_progress",
    players,
    numRounds,
    rules,
    rounds: [],
    totals: computeTotals([], players),
  };

  // La partie est enregistrée sur l'appareil immédiatement, puis envoyée au serveur dès que possible.
  try {
    const id = createGame(gameData);
    currentGame = { id, ...gameData };
  } catch (err) {
    console.error(err);
    errorsEl.textContent = "Impossible de créer la partie. Recharge l'application et réessaie.";
    return;
  }
  renderRoundScreen();
  showScreen("round");
}

document.getElementById("btn-start-game").addEventListener("click", (e) => runOnce(e.currentTarget, startGame));

document.getElementById("btn-new-game").addEventListener("click", () => {
  initSetupScreen();
  showScreen("setup");
});

document.getElementById("btn-history").addEventListener("click", () => navigateTo("history"));
document.getElementById("btn-rules").addEventListener("click", () => showScreen("rules"));

// ---------- Saisie de manche ----------

function renderStepper(fieldId, max, extraAttrs = "", initialValue = 0, { min = 0, step = 1 } = {}) {
  const minAttr = min != null ? `min="${min}"` : "";
  const maxAttr = max != null ? `max="${max}"` : "";
  return `
    <div class="stepper" data-max="${max ?? ""}" data-min="${min ?? ""}" data-step="${step}">
      <button type="button" class="stepper-btn stepper-minus" aria-label="Diminuer">−</button>
      <input type="number" id="${fieldId}" class="stepper-value" readonly inputmode="none" ${minAttr} ${maxAttr}
        value="${initialValue}" ${extraAttrs} />
      <button type="button" class="stepper-btn stepper-plus" aria-label="Augmenter">+</button>
    </div>`;
}

function handleStepperClick(e) {
  const btn = e.target.closest(".stepper-btn");
  if (!btn) return;
  const stepper = btn.closest(".stepper");
  const input = stepper.querySelector(".stepper-value");
  const max = stepper.dataset.max !== "" ? parseInt(stepper.dataset.max, 10) : null;
  const min = stepper.dataset.min !== "" ? parseInt(stepper.dataset.min, 10) : null;
  const step = parseInt(stepper.dataset.step, 10) || 1;
  const value = parseInt(input.value, 10) || 0;
  let next = btn.classList.contains("stepper-plus") ? value + step : value - step;
  if (max != null) next = Math.min(max, next);
  if (min != null) next = Math.max(min, next);
  input.value = next;
}

function updateTricksCounter() {
  const counterEl = document.getElementById("round-tricks-counter");
  const isEdit = editingRoundIndex !== null;
  const roundNumber = isEdit ? currentGame.rounds[editingRoundIndex].roundNumber : currentGame.rounds.length + 1;

  const voidedEl = document.getElementById("voided-tricks");
  let sum = voidedEl ? parseInt(voidedEl.value, 10) || 0 : 0;
  currentGame.players.forEach((p) => {
    const el = document.getElementById(`tricks-${p.id}`);
    sum += parseInt(el.value, 10) || 0;
  });

  counterEl.textContent = `Plis saisis : ${sum} / ${roundNumber}`;
  counterEl.classList.toggle("counter-mismatch", sum !== roundNumber);
}

function handleStepperClickAndUpdateCounter(e) {
  handleStepperClick(e);
  updateTricksCounter();
}

document.getElementById("round-entries").addEventListener("click", handleStepperClickAndUpdateCounter);
document.getElementById("round-voided-tricks-container").addEventListener("click", handleStepperClickAndUpdateCounter);

function renderBonusField(key, playerId, initialValue = 0) {
  const max = BONUS_MAX[key];
  const label = BONUS_LABELS[key];
  const fieldId = `bonus-${key}-${playerId}`;
  if (max === 1) {
    return `
      <div class="rule-row">
        <label class="checkbox-label" for="${fieldId}">${label}</label>
        <input type="checkbox" id="${fieldId}" data-bonus-key="${key}" data-player="${playerId}"
          ${initialValue ? "checked" : ""} />
      </div>`;
  }
  return `
    <div class="rule-row">
      <label class="checkbox-label" for="${fieldId}">${label} (0-${max})</label>
      ${renderStepper(fieldId, max, `data-bonus-key="${key}" data-player="${playerId}"`, initialValue)}
    </div>`;
}

function renderSimpleBonusField(playerId, initialValue = 0) {
  const fieldId = `simple-bonus-${playerId}`;
  return `
    <div>
      <label for="${fieldId}">Bonus</label>
      ${renderStepper(fieldId, null, `data-player="${playerId}"`, initialValue, { min: null, step: 5 })}
    </div>`;
}

function renderVoidedTricksField(roundNumber, initialValue = 0) {
  const container = document.getElementById("round-voided-tricks-container");
  if (!currentGame.rules.enableVoidedTricks) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <div class="rule-row">
      <label class="checkbox-label" for="voided-tricks">Plis annulés (Kraken / Baleine blanche, 0-${roundNumber})</label>
      ${renderStepper("voided-tricks", roundNumber, "", initialValue)}
    </div>`;
}

/**
 * @param {number|null} editIndex - index dans currentGame.rounds à modifier, ou null pour saisir la
 *   prochaine manche
 */
function renderRoundScreen(editIndex = null) {
  editingRoundIndex = editIndex;
  const isEdit = editIndex !== null;
  const existing = isEdit ? currentGame.rounds[editIndex] : null;
  const roundNumber = isEdit ? existing.roundNumber : currentGame.rounds.length + 1;

  document.getElementById("round-title").textContent = isEdit
    ? `Modifier la manche ${roundNumber} / ${currentGame.numRounds}`
    : `Manche ${roundNumber} / ${currentGame.numRounds}`;
  document.getElementById("round-errors").textContent = "";
  renderVoidedTricksField(roundNumber, existing ? existing.voidedTricks || 0 : 0);

  const { dealerIndex, order: bidOrder } = getBidOrder(roundNumber, currentGame.players);
  const bidPositionByPlayerId = {};
  bidOrder.forEach((p, i) => {
    bidPositionByPlayerId[p.id] = i + 1;
  });
  document.getElementById("round-dealer-info").textContent =
    `Donneur : ${currentGame.players[dealerIndex].name}`;

  const simplifiedBonus = !!currentGame.rules.simplifiedBonusMode;
  const enabledBonusKeys = BONUS_KEYS.filter((k) => currentGame.rules.enabled[k]);

  const html = currentGame.players
    .map((p, idx) => {
      const entry = existing ? existing.entries[p.id] : null;
      let detailedBonusHtml = "";
      let simpleBonusColumnHtml = "";
      if (simplifiedBonus) {
        simpleBonusColumnHtml = renderSimpleBonusField(p.id, entry ? entry.simpleBonus || 0 : 0);
      } else {
        const bonusHtml = enabledBonusKeys
          .map((k) => renderBonusField(k, p.id, entry && entry.bonuses ? entry.bonuses[k] || 0 : 0))
          .join("");
        detailedBonusHtml = bonusHtml
          ? `<details class="bonus-accordion"><summary>Bonus</summary><div class="bonus-toggle-list">${bonusHtml}</div></details>`
          : "";
      }
      const dealerBadge = idx === dealerIndex ? '<span class="dealer-badge" title="Donneur">🎲</span>' : "";
      return `
        <div class="player-round-card">
          <h3>
            <span class="bid-order-badge" title="Ordre d'annonce">${bidPositionByPlayerId[p.id]}</span>
            ${renderAvatar(p)}
            ${escapeHtml(p.name)}
            ${dealerBadge}
          </h3>
          <div class="round-inputs-row">
            <div>
              <label for="bid-${p.id}">Annonce</label>
              ${renderStepper(`bid-${p.id}`, roundNumber, "", entry ? entry.bid || 0 : 0)}
            </div>
            <div>
              <label for="tricks-${p.id}">Plis remportés</label>
              ${renderStepper(`tricks-${p.id}`, roundNumber, "", entry ? entry.tricksWon || 0 : 0)}
            </div>
            ${simpleBonusColumnHtml}
          </div>
          ${detailedBonusHtml}
        </div>`;
    })
    .join("");

  document.getElementById("round-entries").innerHTML = html;
  document.getElementById("btn-validate-round").textContent = isEdit
    ? "Enregistrer les modifications"
    : "Valider la manche";
  updateTricksCounter();
}

async function validateRound() {
  const errorsEl = document.getElementById("round-errors");
  errorsEl.textContent = "";
  const isEdit = editingRoundIndex !== null;
  const roundNumber = isEdit ? currentGame.rounds[editingRoundIndex].roundNumber : currentGame.rounds.length + 1;

  const entries = {};
  for (const p of currentGame.players) {
    const bid = parseInt(document.getElementById(`bid-${p.id}`).value, 10) || 0;
    const tricksWon = parseInt(document.getElementById(`tricks-${p.id}`).value, 10) || 0;
    const bonuses = emptyBonuses();
    let simpleBonus = 0;
    if (currentGame.rules.simplifiedBonusMode) {
      simpleBonus = parseInt(document.getElementById(`simple-bonus-${p.id}`).value, 10) || 0;
    } else {
      for (const key of BONUS_KEYS) {
        if (!currentGame.rules.enabled[key]) continue;
        const el = document.getElementById(`bonus-${key}-${p.id}`);
        bonuses[key] = el.type === "checkbox" ? (el.checked ? 1 : 0) : parseInt(el.value, 10) || 0;
      }
    }
    entries[p.id] = { bid, tricksWon, bonuses, simpleBonus };
  }

  const voidedTricks = currentGame.rules.enableVoidedTricks
    ? parseInt(document.getElementById("voided-tricks").value, 10) || 0
    : 0;

  const errors = validateRoundEntries(roundNumber, entries, currentGame.players, currentGame.rules, voidedTricks);
  if (errors.length > 0) {
    errorsEl.textContent = errors.join("\n");
    if (errors.some((e) => e.includes("dépasse le maximum possible"))) {
      document.querySelectorAll("#round-entries .bonus-accordion").forEach((details) => {
        details.open = true;
      });
    }
    return;
  }

  for (const p of currentGame.players) {
    const e = entries[p.id];
    e.score = computeRoundScore(roundNumber, e.bid, e.tricksWon, e.bonuses, currentGame.rules, e.simpleBonus);
  }

  const newRounds = isEdit
    ? currentGame.rounds.map((r, i) => (i === editingRoundIndex ? { roundNumber, voidedTricks, entries } : r))
    : [...currentGame.rounds, { roundNumber, voidedTricks, entries }];
  const newStatus = isEdit
    ? currentGame.status
    : newRounds.length >= currentGame.numRounds
    ? "finished"
    : "in_progress";
  const newTotals = computeTotals(newRounds, currentGame.players);

  // Enregistrée sur l'appareil immédiatement, puis envoyée au serveur dès que le réseau le permet.
  try {
    updateGame(currentGame.id, {
      rounds: newRounds,
      totals: newTotals,
      status: newStatus,
    });
  } catch (err) {
    console.error(err);
    errorsEl.textContent = "La manche n'a pas pu être enregistrée. Réessaie.";
    return;
  }

  currentGame.rounds = newRounds;
  currentGame.status = newStatus;
  currentGame.totals = newTotals;
  editingRoundIndex = null;
  if (currentGame.status !== "finished") {
    playCannonSound();
  }

  if (currentGame.status === "finished") {
    renderFinished();
    showScreen("finished");
  } else {
    renderScoreboard();
    showScreen("scoreboard");
  }
}

document.getElementById("btn-validate-round").addEventListener("click", (e) => {
  getAudioContext(); // amorcé tout de suite pour rester dans le geste utilisateur (iOS/Safari)
  runOnce(e.currentTarget, validateRound);
});

// ---------- Tableau des scores ----------

function rankedPlayers(game) {
  return [...game.players].sort((a, b) => (game.totals[b.id] || 0) - (game.totals[a.id] || 0));
}

function getWinners(game) {
  return computeRanks(game)
    .filter((r) => r.rank === 1)
    .map((r) => r.player);
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
}

/**
 * Classement des joueurs avec rang sportif (les égalités partagent le même rang,
 * le rang suivant saute en conséquence, ex. 1, 1, 3).
 * @returns {Array<{player: object, total: number, rank: number}>}
 */
function computeRanks(game) {
  const ranked = rankedPlayers(game);
  return ranked.map((player) => {
    const total = game.totals[player.id] || 0;
    const rank = 1 + ranked.filter((o) => (game.totals[o.id] || 0) > total).length;
    return { player, total, rank };
  });
}

function buildRankingHtml(game) {
  return computeRanks(game)
    .map(
      ({ player, total, rank }) => `
      <div class="ranking-item ${rank === 1 ? "rank-1" : ""}">
        <span class="ranking-item-player"><span class="rank-position">#${rank}</span>${renderAvatar(player)}${escapeHtml(player.name)}</span>
        <strong>${total} pts</strong>
      </div>`
    )
    .join("");
}

function buildScoreboardTable(game, { editable = false } = {}) {
  const players = game.players;
  let html = "";
  if (editable) {
    html += '<p class="table-hint">Touchez une manche pour la corriger.</p>';
  }
  html += '<table class="scoreboard"><thead><tr><th>Manche</th>';
  html += players.map((p) => `<th>${escapeHtml(p.name)}</th>`).join("");
  html += "</tr></thead><tbody>";
  game.rounds.forEach((round, index) => {
    const voidedNote = round.voidedTricks ? ` (${round.voidedTricks} annulé${round.voidedTricks > 1 ? "s" : ""})` : "";
    const rowAttrs = editable ? ` class="round-row-editable" data-round-index="${index}"` : "";
    html += `<tr${rowAttrs}><td class="round-label">${round.roundNumber}${voidedNote}</td>`;
    html += players
      .map((p) => {
        const e = round.entries[p.id];
        return `<td>${e ? e.score : ""}</td>`;
      })
      .join("");
    html += "</tr>";
  });
  html += '<tr class="total-row"><td class="round-label">Total</td>';
  html += players.map((p) => `<td>${game.totals[p.id] || 0}</td>`).join("");
  html += "</tr></tbody></table>";
  return html;
}

function handleScoreboardRowClick(e) {
  const row = e.target.closest("tr.round-row-editable");
  if (!row) return;
  renderRoundScreen(parseInt(row.dataset.roundIndex, 10));
  showScreen("round");
}

document.getElementById("scoreboard-table-container").addEventListener("click", handleScoreboardRowClick);
document.getElementById("finished-ranking").addEventListener("click", handleScoreboardRowClick);

function renderScoreboard() {
  document.getElementById("scoreboard-title").textContent = "Scores";
  document.getElementById("scoreboard-table-container").innerHTML = buildScoreboardTable(currentGame, {
    editable: true,
  });
  const nextRoundNumber = currentGame.rounds.length + 1;
  document.getElementById("btn-next-round").textContent = `Manche suivante (${nextRoundNumber}/${currentGame.numRounds})`;
}

document.getElementById("btn-next-round").addEventListener("click", () => {
  renderRoundScreen();
  showScreen("round");
});

// ---------- Fin de partie ----------

const CONFETTI_COLORS = ["#d4af37", "#b8952e", "#b3261e", "#f5f0e6"];

function launchConfetti() {
  const container = document.getElementById("confetti-container");
  container.innerHTML = "";
  for (let i = 0; i < 40; i++) {
    const piece = document.createElement("div");
    piece.className = "confetti-piece";
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    piece.style.transform = `rotate(${Math.random() * 360}deg)`;
    piece.style.animationDuration = `${2 + Math.random() * 1.5}s`;
    piece.style.animationDelay = `${Math.random() * 0.4}s`;
    container.appendChild(piece);
  }
  setTimeout(() => {
    container.innerHTML = "";
  }, 4000);
}

function buildWinnerSpotlightHtml(game) {
  return getWinners(game)
    .map(
      (player) => `
      <div class="winner-spotlight-item">
        ${renderAvatar(player, "winner-spotlight-avatar")}
        <span class="winner-spotlight-name">🏆 ${escapeHtml(player.name)}</span>
      </div>`
    )
    .join("");
}

function renderFinished() {
  document.getElementById("winner-spotlight").innerHTML = buildWinnerSpotlightHtml(currentGame);
  document.getElementById("finished-ranking").innerHTML =
    buildRankingHtml(currentGame) + buildScoreboardTable(currentGame, { editable: true });
  document.getElementById("finished-share-status").textContent = "";
  launchConfetti();
  playVictorySound();
}

const MEDALS = ["🥇", "🥈", "🥉"];

function buildResultShareText(game) {
  const ranks = computeRanks(game);
  const groups = [];
  for (const { player, total, rank } of ranks) {
    const group = groups.find((g) => g.rank === rank);
    if (group) group.players.push(player);
    else groups.push({ rank, total, players: [player] });
  }
  const lines = groups.map(({ rank, total, players }) => {
    const marker = MEDALS[rank - 1] || `#${rank}`;
    return `${marker} ${joinNames(players.map((p) => p.name))} — ${total} pts`;
  });
  const roundsLabel = `${game.numRounds} manche${game.numRounds > 1 ? "s" : ""}`;
  return `🏴‍☠️ Skull King — Résultat de la partie (${roundsLabel})\n\n${lines.join("\n")}`;
}

document.getElementById("btn-share-result").addEventListener("click", async () => {
  const statusEl = document.getElementById("finished-share-status");
  const text = buildResultShareText(currentGame);

  if (navigator.share) {
    try {
      await navigator.share({ text });
    } catch (err) {
      if (err.name !== "AbortError") console.error(err);
    }
    return;
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      statusEl.textContent = "Copié dans le presse-papiers !";
    } catch (err) {
      console.error(err);
      statusEl.textContent = "Impossible de copier le résultat.";
    }
  }
});

document.getElementById("btn-finished-rematch").addEventListener("click", () => {
  initSetupScreen(rematchSetup(currentGame, DEFAULT_RULES));
  showScreen("setup");
});
document.getElementById("btn-finished-home").addEventListener("click", () => navigateTo("home"));

// ---------- Historique ----------

async function renderHistoryList() {
  const container = document.getElementById("history-list");
  container.textContent = "Chargement...";
  document.getElementById("history-status").textContent = "";
  const fresh = latestOnly("history");
  try {
    await listFinishedGames(fresh(renderHistoryItems));
  } catch (err) {
    console.error(err);
    fresh(() => {
      container.textContent = "Impossible de charger l'historique. Vérifie ta connexion.";
    })();
  }
}

function renderHistoryItems(games) {
  const container = document.getElementById("history-list");
  if (games.length === 0) {
    container.textContent = "Aucune partie terminée pour le moment.";
    return;
  }
  container.innerHTML = games
      .map((g) => {
        const winners = getWinners(g);
        const winnerNames = winners.map((w) => escapeHtml(w.name));
        const winnerPoints = g.totals[winners[0].id] || 0;
        const winnerLabel =
          winners.length > 1
            ? `Égalité entre ${joinNames(winnerNames)} (${winnerPoints} pts)`
            : `Gagnant : ${winnerNames[0]} (${winnerPoints} pts)`;
        const date = g.createdAt && g.createdAt.toDate ? g.createdAt.toDate().toLocaleDateString("fr-FR") : "";
        return `
          <div class="history-item" data-game-id="${g.id}">
            <div class="history-item-main">
              <div>${g.players.map((p) => escapeHtml(p.name)).join(", ")}</div>
              <div class="history-date">${date} — ${winnerLabel}</div>
            </div>
            <button type="button" class="btn-delete-history" aria-label="Supprimer la partie">🗑</button>
            <div class="history-confirm-delete hidden">
              <span>Supprimer définitivement cette partie ?</span>
              <button type="button" class="btn-small btn-cancel-delete">Annuler</button>
              <button type="button" class="btn-small btn-danger btn-confirm-delete">Supprimer</button>
            </div>
          </div>`;
      })
      .join("");
}

document.getElementById("history-list").addEventListener("click", async (e) => {
  const item = e.target.closest(".history-item");
  if (!item) return;
  const gameId = item.dataset.gameId;

  if (e.target.closest(".btn-delete-history")) {
    item.querySelector(".history-confirm-delete").classList.remove("hidden");
    e.target.closest(".btn-delete-history").classList.add("hidden");
    return;
  }
  if (e.target.closest(".btn-cancel-delete")) {
    item.querySelector(".history-confirm-delete").classList.add("hidden");
    item.querySelector(".btn-delete-history").classList.remove("hidden");
    return;
  }
  if (e.target.closest(".btn-confirm-delete")) {
    deleteGame(gameId);
    item.remove();
    return;
  }
  if (e.target.closest("button")) return;

  await runOnce(item, () =>
    openGame(gameId, document.getElementById("history-status"), (game) => {
      renderHistoryDetail(game);
      showScreen("history-detail");
    })
  );
});

function renderHistoryDetail(game) {
  document.getElementById("history-detail-content").innerHTML =
    buildRankingHtml(game) + buildScoreboardTable(game);
}

// ---------- Statistiques par joueur ----------

/**
 * Agrège les statistiques par joueur à partir des parties terminées. Les joueurs sont
 * regroupés par nom exact (aucune identité persistante entre parties, chaque partie
 * génère de nouveaux id joueur).
 */
function computePlayerStats(games) {
  const statsByName = {};

  for (const game of games) {
    const ranked = rankedPlayers(game);
    const bestTotal = ranked.length > 0 ? game.totals[ranked[0].id] || 0 : 0;

    for (const p of game.players) {
      const stats =
        statsByName[p.name] ||
        (statsByName[p.name] = {
          name: p.name,
          gamesPlayed: 0,
          wins: 0,
          totalScoreSum: 0,
          bestRound: null,
          worstRound: null,
        });

      stats.gamesPlayed += 1;
      stats.totalScoreSum += game.totals[p.id] || 0;
      if ((game.totals[p.id] || 0) === bestTotal) stats.wins += 1;

      for (const round of game.rounds) {
        const entry = round.entries && round.entries[p.id];
        if (!entry || typeof entry.score !== "number") continue;
        if (stats.bestRound === null || entry.score > stats.bestRound) stats.bestRound = entry.score;
        if (stats.worstRound === null || entry.score < stats.worstRound) stats.worstRound = entry.score;
      }
    }
  }

  return Object.values(statsByName).sort((a, b) => b.wins - a.wins);
}

async function renderStats() {
  const container = document.getElementById("stats-content");
  container.textContent = "Chargement...";
  const fresh = latestOnly("stats");
  try {
    await listFinishedGames(fresh(renderStatsCards));
  } catch (err) {
    console.error(err);
    fresh(() => {
      container.textContent = "Impossible de charger les statistiques. Vérifie ta connexion.";
    })();
  }
}

function renderStatsCards(games) {
  const container = document.getElementById("stats-content");
  if (games.length === 0) {
    container.textContent = "Aucune partie terminée pour le moment.";
    return;
  }
  const stats = computePlayerStats(games);
    container.innerHTML = stats
      .map((s) => {
        const winRate = Math.round((s.wins / s.gamesPlayed) * 100);
        const avgScore = Math.round(s.totalScoreSum / s.gamesPlayed);
        return `
          <div class="stats-card">
            <h3>${escapeHtml(s.name)}</h3>
            <div class="stats-grid">
              <div><span class="stats-value">${s.gamesPlayed}</span><span class="stats-label">Parties jouées</span></div>
              <div><span class="stats-value">${s.wins} (${winRate}%)</span><span class="stats-label">Victoires</span></div>
              <div><span class="stats-value">${avgScore}</span><span class="stats-label">Score moyen</span></div>
              <div><span class="stats-value">${s.bestRound ?? "-"}</span><span class="stats-label">Meilleure manche</span></div>
              <div><span class="stats-value">${s.worstRound ?? "-"}</span><span class="stats-label">Pire manche</span></div>
            </div>
          </div>`;
      })
      .join("");
}

document.getElementById("btn-stats").addEventListener("click", () => navigateTo("stats"));

// ---------- Header (back/home) ----------

document.getElementById("btn-header-back").addEventListener("click", (e) => {
  const target = e.currentTarget.dataset.target;
  if (target) navigateTo(target);
});
document.getElementById("btn-header-home").addEventListener("click", () => navigateTo("home"));

// ---------- Service worker ----------

// Une nouvelle version téléchargée attend l'accord de l'utilisateur avant de remplacer celle en cours :
// un rechargement automatique pourrait interrompre la saisie d'une manche.
function showUpdateBanner(worker) {
  const banner = document.getElementById("update-banner");
  banner.classList.remove("hidden");
  document.getElementById("btn-apply-update").onclick = (e) => {
    e.currentTarget.disabled = true;
    worker.postMessage({ type: "SKIP_WAITING" });
  };
}

function watchForUpdates(registration) {
  if (!registration) return;
  if (registration.waiting && navigator.serviceWorker.controller) showUpdateBanner(registration.waiting);
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      // Sans service worker actif, c'est une première installation, pas une mise à jour.
      if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner(worker);
    });
  });
  // Une PWA iOS reprend souvent depuis l'arrière-plan sans être rechargée : on vérifie à chaque retour.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") registration.update().catch(() => {});
  });
}

if ("serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // La nouvelle version a pris le relais : on recharge pour l'utiliser en entier.
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
  const registerServiceWorker = () =>
    navigator.serviceWorker
      .register("sw.js")
      .then(watchForUpdates)
      .catch((err) => console.error("SW registration failed", err));
  // db.js attend la vérification du stockage local avant de s'exécuter : ce module peut donc démarrer
  // après l'événement "load" de la page, qu'il ne faut pas attendre dans ce cas.
  if (document.readyState === "complete") registerServiceWorker();
  else window.addEventListener("load", registerServiceWorker);
}

// ---------- Équipage ----------

const CREW_STORAGE_KEY = "skullKingCrewCode";
let currentCrewCode = "";

function loadCrewCode() {
  try {
    return normalizeCrewCode(localStorage.getItem(CREW_STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveCrewCode(code) {
  try {
    localStorage.setItem(CREW_STORAGE_KEY, code);
  } catch (err) {
    console.error(err);
  }
}

function useCrew(code) {
  currentCrewCode = code;
  setCrew(code);
  saveCrewCode(code);
}

// Demande au navigateur de ne pas effacer les données du site faute de place (code d'équipage, parties
// en cache). Appelée seulement quand l'utilisateur choisit un équipage : Firefox peut afficher une question.
// Ne protège pas de la règle de Safari qui efface les données d'un site non visité depuis 7 jours (hors
// application installée sur l'écran d'accueil) : c'est le rôle du lien d'équipage.
function requestPersistentStorage() {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

function currentCrewLink() {
  return crewLink(window.location.href, currentCrewCode);
}

function showCrewScreen() {
  const currentEl = document.getElementById("crew-current");
  currentEl.textContent = currentCrewCode
    ? `Équipage actuel : ${currentCrewCode}. Note-le avant de changer, sinon ses parties seront inaccessibles depuis cet appareil.`
    : "";
  currentEl.classList.toggle("hidden", !currentCrewCode);
  document.getElementById("btn-cancel-crew").classList.toggle("hidden", !currentCrewCode);
  document.getElementById("input-crew-code").value = "";
  document.getElementById("crew-errors").textContent = "";
  showScreen("crew");
}

function enterCrew(code, message = "") {
  useCrew(code);
  showScreen("home");
  renderHome(message);
}

document.getElementById("btn-join-crew").addEventListener("click", async () => {
  const errorsEl = document.getElementById("crew-errors");
  const code = parseCrewInput(document.getElementById("input-crew-code").value);
  if (!code) {
    errorsEl.textContent =
      "Code invalide : il fait 16 caractères, par exemple K7MP-Q2ZA-8XHD-4RTN (ou colle le lien d'équipage).";
    return;
  }
  requestPersistentStorage();
  await enterCrew(code);
});

document.getElementById("btn-create-crew").addEventListener("click", async () => {
  requestPersistentStorage();
  await enterCrew(
    generateCrewCode(),
    "Équipage créé. Partage son lien (bouton en bas de l'écran) pour retrouver les parties sur un autre appareil."
  );
});

document.getElementById("btn-cancel-crew").addEventListener("click", () => navigateTo("home"));
document.getElementById("btn-change-crew").addEventListener("click", showCrewScreen);

document.getElementById("btn-copy-crew").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  try {
    await navigator.clipboard.writeText(currentCrewCode);
    button.textContent = "Copié !";
  } catch {
    button.textContent = "Copie impossible";
  }
});

// Feuille de partage du système quand elle existe (iPhone, Android), sinon copie du lien.
document.getElementById("btn-share-crew").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  const link = currentCrewLink();
  if (navigator.share) {
    try {
      await navigator.share({ title: "Skull King", text: "Rejoins notre équipage Skull King :", url: link });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return; // partage annulé par l'utilisateur
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    button.textContent = "Lien copié !";
  } catch {
    button.textContent = "Copie impossible";
  }
});

// ---------- État de synchronisation ----------

// Avec un bon réseau, un envoi dure moins d'une seconde : le bandeau n'apparaît qu'au-delà,
// pour ne pas clignoter à chaque manche.
const SYNC_BANNER_DELAY_MS = 1500;
let syncBannerTimer = null;

function renderSyncStatus({ pending, error, persistent }) {
  const banner = document.getElementById("sync-status");
  const text = document.getElementById("sync-status-text");
  const errorActions = document.getElementById("sync-error-actions");
  clearTimeout(syncBannerTimer);
  errorActions.classList.toggle("hidden", !error);
  if (error) {
    // Reste affiché jusqu'à ce que l'utilisateur le traite, même si les envois suivants réussissent.
    text.textContent =
      "⚠️ Un enregistrement a été refusé par le serveur : la partie affichée peut différer de celle " +
      "enregistrée. Recharge l'application pour retrouver la version du serveur.";
    banner.className = "sync-status sync-status-error";
  } else if (pending > 0) {
    syncBannerTimer = setTimeout(() => {
      // On n'annonce une sauvegarde sur le téléphone que si le stockage local a été vérifié.
      text.textContent = persistent
        ? "⏳ Enregistré sur ce téléphone : envoi automatique dès le retour du réseau."
        : "⏳ En attente d'envoi au serveur : garde l'application ouverte jusqu'au retour du réseau.";
      banner.className = "sync-status";
    }, SYNC_BANNER_DELAY_MS);
  } else {
    banner.className = "sync-status hidden";
  }
}

onSyncStatus(renderSyncStatus);

// Les envois encore en attente sont conservés sur le téléphone : recharger ne perd que l'écriture refusée,
// déjà annulée localement par Firestore.
document.getElementById("btn-sync-reload").addEventListener("click", () => window.location.reload());
document.getElementById("btn-sync-dismiss").addEventListener("click", dismissSyncError);

// ---------- Démarrage ----------

/**
 * Ouverture par un lien d'équipage (« #equipage=... ») : l'équipage du lien est rejoint, puis le code
 * est retiré de la barre d'adresse (captures d'écran, historique partagé).
 * @returns {boolean} true si l'adresse contenait un lien d'équipage valide
 */
function joinCrewFromLink() {
  const linkCode = crewCodeFromHash(window.location.hash);
  if (!linkCode) return false;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  requestPersistentStorage();
  const previousCode = currentCrewCode || loadCrewCode();
  let message = "Équipage rejoint grâce au lien.";
  if (previousCode === linkCode) message = "";
  else if (previousCode) {
    message = `Équipage du lien ouvert. L'équipage précédent (${previousCode}) reste accessible avec son code.`;
  }
  enterCrew(linkCode, message);
  return true;
}

// Lien ouvert alors que l'application est déjà affichée : seul le fragment de l'adresse change.
window.addEventListener("hashchange", joinCrewFromLink);

if (joinCrewFromLink()) {
  watchPendingWritesFromPreviousSession();
} else {
  const savedCrewCode = loadCrewCode();
  if (savedCrewCode) {
    enterCrew(savedCrewCode);
    // Manches enregistrées hors ligne lors d'une session précédente et pas encore envoyées.
    watchPendingWritesFromPreviousSession();
  } else {
    showCrewScreen();
  }
}
