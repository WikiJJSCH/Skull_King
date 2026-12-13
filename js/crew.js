// Code d'équipage - fonctions pures, sans dépendance UI/DB.
// Les parties sont rangées sous crews/{code}/games : seul qui connaît le code peut les lire ou les modifier.
// Le format doit rester identique à la fonction validCrew() de firestore.rules.

// 32 caractères sans ambiguïté à la lecture (pas de I, O, 0, 1) : 16 caractères = 80 bits d'aléa.
const CREW_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CREW_CODE_LENGTH = 16;
const GROUP_SIZE = 4;

function formatCrewCode(raw) {
  const groups = [];
  for (let i = 0; i < raw.length; i += GROUP_SIZE) groups.push(raw.slice(i, i + GROUP_SIZE));
  return groups.join("-");
}

/**
 * Génère un nouveau code d'équipage, ex. "K7MP-Q2ZA-8XHD-4RTN".
 * @param {Crypto} cryptoImpl - source d'aléa (injectable pour les tests)
 */
export function generateCrewCode(cryptoImpl = globalThis.crypto) {
  const bytes = new Uint8Array(CREW_CODE_LENGTH);
  cryptoImpl.getRandomValues(bytes);
  // 256 est un multiple de 32 : le modulo ne biaise pas le tirage.
  const raw = Array.from(bytes, (b) => CREW_ALPHABET[b % CREW_ALPHABET.length]).join("");
  return formatCrewCode(raw);
}

/**
 * Normalise un code saisi à la main (minuscules, espaces, tirets oubliés ou en trop).
 * @param {unknown} input
 * @returns {string | null} code au format "XXXX-XXXX-XXXX-XXXX", ou null s'il est invalide
 */
export function normalizeCrewCode(input) {
  if (typeof input !== "string") return null;
  const raw = input.toUpperCase().replace(/[\s-]/g, "");
  if (raw.length !== CREW_CODE_LENGTH) return null;
  for (const char of raw) {
    if (!CREW_ALPHABET.includes(char)) return null;
  }
  return formatCrewCode(raw);
}
