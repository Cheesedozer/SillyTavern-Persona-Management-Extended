import { t } from "../../../../../i18n.js";
import {
  getSillyBunnyEditorRoot,
  getSillyBunnySelectedAvatarId,
  isSillyBunnyEditorMounted,
} from "../core/host.js";
import { log, warn } from "../core/log.js";
import { el } from "./components/dom.js";
import { createAdditionalDescriptionsCard } from "./components/additionalDescriptions.js";
import { createSettingsCard } from "./components/settingsCard.js";

/**
 * Native integration for SillyBunny v2 (staging) split-pane Persona Editor.
 *
 * SillyBunny mounts `.sb-persona-editor` inside `#PersonaManagement` and hides all
 * other direct children of `#PersonaManagement`. Rather than fighting that shell,
 * PME embeds its Additional Descriptions, Documents, and Settings directly inside
 * `.sb-persona-entry-body` (right after Scenario Notes), styled with SillyBunny's
 * native `.ds-pref-group` design system and keyed to the currently viewed persona's
 * `avatarId` (`editor.dataset.personaAvatarId`).
 */

/** @type {MutationObserver|null} */
let editorObserver = null;
/** @type {HTMLElement|null} */
let observedEditorRoot = null;
/** @type {number|null} */
let syncRafId = null;

/**
 * @typedef {object} MountedDetailState
 * @property {HTMLElement} entryBody
 * @property {HTMLElement} mountNode
 * @property {string|null} avatarId
 * @property {ReturnType<typeof createAdditionalDescriptionsCard>|null} additionalCard
 * @property {ReturnType<typeof createSettingsCard>|null} settingsCard
 */

/** @type {MountedDetailState|null} */
let mounted = null;

function teardownMounted() {
  if (!mounted) return;
  try {
    mounted.additionalCard?.destroy?.();
    mounted.settingsCard?.destroy?.();
  } catch (e) {
    warn("Failed to destroy SillyBunny PME detail components", e);
  }
  try {
    mounted.mountNode?.remove();
  } catch {
    // ignore
  }
  mounted = null;
}

/**
 * Insert `mountNode` directly after Scenario Notes (`[data-sb-section="notes"]`),
 * falling back to after Persona Description or the end of the detail body.
 * @param {HTMLElement} entryBody
 * @param {HTMLElement} mountNode
 */
function insertIntoDetailBody(entryBody, mountNode) {
  const notesSection = entryBody.querySelector(':scope > [data-sb-section="notes"]');
  if (notesSection) {
    notesSection.after(mountNode);
    return;
  }
  const descSection = entryBody.querySelector(
    ':scope > [data-sb-section="description"]'
  );
  if (descSection) {
    descSection.after(mountNode);
    return;
  }
  entryBody.appendChild(mountNode);
}

function syncDetailMount() {
  syncRafId = null;

  if (!isSillyBunnyEditorMounted()) {
    teardownMounted();
    return;
  }

  const editorRoot = getSillyBunnyEditorRoot();
  if (!editorRoot) {
    teardownMounted();
    return;
  }

  const entryBody = editorRoot.querySelector(".sb-persona-entry-body");
  if (!(entryBody instanceof HTMLElement)) {
    teardownMounted();
    return;
  }

  const avatarId = getSillyBunnySelectedAvatarId();

  // Already mounted cleanly on this exact detail pane for this exact persona/create state.
  if (
    mounted &&
    mounted.entryBody === entryBody &&
    mounted.avatarId === avatarId &&
    mounted.mountNode.isConnected
  ) {
    return;
  }

  teardownMounted();

  const mountNode = el("div", "pme-sb-mount pme-host-sillybunny");
  mountNode.setAttribute("data-pme", "sb-detail-mount");

  if (!avatarId) {
    // Creating a brand-new persona (no avatarId yet)
    const hintSection = el(
      "section",
      "sb-editor-section pme-sb-section pme-sb-create-hint"
    );
    hintSection.dataset.sbSection = "pme-additional";
    const header = el("div", "ds-pref-group-header");
    header.appendChild(
      el("h3", "ds-pref-group-heading", t`Additional Descriptions`)
    );
    const group = el("div", "ds-pref-group pme-sb-hint-group");
    group.appendChild(
      el(
        "div",
        "pme-empty-state text_muted",
        t`Save this persona first to add Additional Descriptions, Documents, or PME Settings.`
      )
    );
    hintSection.append(header, group);
    mountNode.appendChild(hintSection);
    insertIntoDetailBody(entryBody, mountNode);

    mounted = {
      entryBody,
      mountNode,
      avatarId: null,
      additionalCard: null,
      settingsCard: null,
    };
    return;
  }

  const getAvatarId = () => avatarId;
  const additionalCard = createAdditionalDescriptionsCard({
    getAvatarId,
    embedded: true,
  });
  const settingsCard = createSettingsCard({
    getAvatarId,
    embedded: true,
    onChanged: () => additionalCard.refreshTokensOnly?.(),
  });

  mountNode.append(additionalCard.el, settingsCard.el);
  insertIntoDetailBody(entryBody, mountNode);

  additionalCard.mount();
  settingsCard.mount();

  mounted = {
    entryBody,
    mountNode,
    avatarId,
    additionalCard,
    settingsCard,
  };
}

function scheduleSync() {
  if (syncRafId !== null) return;
  syncRafId = window.requestAnimationFrame(syncDetailMount);
}

/**
 * Ensure our observer is attached to SillyBunny's `.sb-persona-editor` and
 * mount PME into the currently open persona detail pane if present.
 */
export function ensureSillyBunnyIntegration() {
  if (!isSillyBunnyEditorMounted()) {
    destroySillyBunnyIntegration();
    return false;
  }

  const editorRoot = getSillyBunnyEditorRoot();
  if (!editorRoot) return false;

  if (observedEditorRoot !== editorRoot) {
    editorObserver?.disconnect();
    editorObserver = new MutationObserver((mutations) => {
      // Ignore mutations inside our own mounted subtree to avoid feedback loops.
      const isOnlyInternal = mutations.every(
        (m) =>
          mounted?.mountNode &&
          m.target instanceof Node &&
          mounted.mountNode.contains(m.target)
      );
      if (isOnlyInternal) return;
      scheduleSync();
    });
    editorObserver.observe(editorRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-persona-avatar-id"],
    });
    observedEditorRoot = editorRoot;
    log("Attached SillyBunny v2 persona detail integration");
    scheduleSync();
    return true;
  }

  const entryBody = editorRoot.querySelector(".sb-persona-entry-body");
  const avatarId = getSillyBunnySelectedAvatarId();
  if (
    mounted &&
    mounted.entryBody === entryBody &&
    mounted.avatarId === avatarId &&
    mounted.mountNode.isConnected
  ) {
    return true;
  }

  scheduleSync();
  return true;
}

/**
 * Refresh AUTO-rule badges and token counts in the mounted SillyBunny detail pane
 * (e.g. after CHAT_CHANGED or PERSONA_CHANGED).
 */
export function refreshSillyBunnyIntegration() {
  if (!mounted || !mounted.mountNode.isConnected) {
    if (isSillyBunnyEditorMounted()) scheduleSync();
    return;
  }
  try {
    mounted.additionalCard?.update?.();
    mounted.settingsCard?.update?.();
  } catch (e) {
    warn("Failed to refresh SillyBunny PME detail components", e);
  }
}

export function destroySillyBunnyIntegration() {
  if (syncRafId !== null) {
    window.cancelAnimationFrame(syncRafId);
    syncRafId = null;
  }
  editorObserver?.disconnect();
  editorObserver = null;
  observedEditorRoot = null;
  teardownMounted();
}
