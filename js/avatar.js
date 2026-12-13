// Validation des avatars joueur - fonctions pures, sans dépendance UI/DB.
// Les avatars sont relus depuis Firestore : toute valeur doit être validée avant d'être affichée.

export const AVATAR_ICONS = ["⛵", "🧜‍♀️", "🦜", "⚓", "🗺️", "💰", "⚔️", "🧭"];

// Icônes proposées par d'anciennes versions, encore présentes dans les parties sauvegardées.
export const LEGACY_AVATAR_ICONS = ["🏴‍☠️", "💀"];

const ALLOWED_ICONS = new Set([...AVATAR_ICONS, ...LEGACY_AVATAR_ICONS]);

// Photo recadrée par fileToSquareJpeg (canvas.toDataURL) : uniquement du base64, aucun guillemet ni chevron possible.
// Ces deux contraintes sont reprises dans validAvatar() de firestore.rules.
const PHOTO_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const MAX_PHOTO_LENGTH = 100000;

/**
 * Retourne l'avatar s'il est sûr à afficher, sinon null (l'initiale du joueur sera affichée à la place).
 * @param {unknown} avatar - valeur lue depuis la partie (icône de la galerie ou photo en data URL)
 * @returns {{type: "photo" | "icon", value: string} | null}
 */
export function sanitizeAvatar(avatar) {
  if (typeof avatar !== "string" || avatar === "") return null;
  if (avatar.length <= MAX_PHOTO_LENGTH && PHOTO_DATA_URL.test(avatar)) return { type: "photo", value: avatar };
  if (ALLOWED_ICONS.has(avatar)) return { type: "icon", value: avatar };
  return null;
}
