// Échappement HTML - fonction pure, sans dépendance au DOM.

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Échappe une valeur pour l'insérer dans du HTML, y compris entre guillemets dans un attribut.
 * @param {unknown} value - convertie en texte (null et undefined donnent une chaîne vide)
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}
