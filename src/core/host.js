/**
 * Host frontend detection.
 *
 * PME runs on both upstream SillyTavern and SillyBunny (a SillyTavern fork with a
 * tabbed shell UI). Detect by DOM markers instead of version strings so it keeps
 * working as both evolve.
 */
export function isSillyBunny() {
  return !!document.querySelector(
    "#sb_character_tab_persona, .persona-workspace-tabs, .persona-editor-tabs, .sb-persona-editor, #PersonaManagement.sb-persona-editor-mounted"
  );
}

/**
 * SillyBunny v2 (staging) replaces the legacy Persona Management drawer with a
 * split-pane editor (`.sb-persona-editor`) and hides all sibling children of
 * `#PersonaManagement`.
 */
export function isSillyBunnyEditorMounted() {
  const root = document.getElementById("PersonaManagement");
  if (!root) return false;
  return (
    root.classList.contains("sb-persona-editor-mounted") ||
    !!root.querySelector(":scope > .sb-persona-editor")
  );
}

/**
 * Returns the mounted SillyBunny split-pane editor root element, if present.
 * @returns {HTMLElement|null}
 */
export function getSillyBunnyEditorRoot() {
  const el = document.querySelector("#PersonaManagement > .sb-persona-editor");
  return el instanceof HTMLElement ? el : null;
}

/**
 * Returns the avatarId currently open in SillyBunny's persona detail pane, or null.
 * Note: in SillyBunny's editor, users can view/edit any persona without switching
 * the active chat persona (`user_avatar`).
 * @returns {string|null}
 */
export function getSillyBunnySelectedAvatarId() {
  const editor = getSillyBunnyEditorRoot();
  const id = String(editor?.dataset?.personaAvatarId ?? "").trim();
  return id || null;
}
