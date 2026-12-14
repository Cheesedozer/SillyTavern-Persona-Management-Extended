/**
 * Persona Management Extended
 * Entry point
 */

import { eventSource, event_types } from "/script.js";

import { log, error } from "./src/core/log.js";
import {
  ensurePersonaManagementUI,
  refreshAdvancedUIIfVisible,
} from "./src/ui/personaManagementTab.js";
import { registerGenerateInterceptor } from "./src/injector.js";
import { initSettingsUI, loadSettings } from "./settings.js";
import { registerPersonaDuplicateHook } from "./src/store/personaStore.js";

function tryInitUI() {
  try {
    return ensurePersonaManagementUI();
  } catch (e) {
    error("UI init failed", e);
    return false;
  }
}

function init() {
  log("Initializing extension...");

  // Load persistent extension settings early
  loadSettings();

  registerGenerateInterceptor();
  registerPersonaDuplicateHook();

  // 1) App ready hook (safe point where ST UI exists)
  eventSource.on(event_types.APP_READY, () => {
    setTimeout(() => tryInitUI(), 100);
  });

  // 2) When Persona Management drawer or SillyBunny Persona tab is opened
  document.addEventListener("click", (ev) => {
    const target = /** @type {HTMLElement|null} */ (
      ev.target instanceof HTMLElement ? ev.target : null
    );
    if (!target) return;

    // IMPORTANT: only react to drawer/tab toggle clicks.
    // If we re-init on clicks inside the panel, we will re-render and steal focus from inputs.
    if (
      target.closest(
        "#persona-management-button .drawer-toggle, #sb_character_tab_persona"
      )
    ) {
      setTimeout(() => tryInitUI(), 50);
    }
  });

  // 3) Chat or active persona changes may change AUTO-rule matches; refresh UI if visible
  const onContextChanged = () => {
    setTimeout(() => {
      tryInitUI();
      refreshAdvancedUIIfVisible();
    }, 50);
  };
  eventSource.on(event_types.CHAT_CHANGED, onContextChanged);
  if (event_types.PERSONA_CHANGED) {
    eventSource.on(event_types.PERSONA_CHANGED, onContextChanged);
  }

  // 4) Best-effort immediate init if DOM already ready
  if (
    document.readyState === "complete" ||
    document.readyState === "interactive"
  ) {
    setTimeout(() => tryInitUI(), 50);
  } else {
    document.addEventListener("DOMContentLoaded", () =>
      setTimeout(() => tryInitUI(), 50)
    );
  }

  log("Initialized");
}

try {
  init();
} catch (e) {
  error("Fatal init error", e);
}

// Settings UI is available only after ST loads extension settings screen
try {
  eventSource.on(event_types.EXTENSION_SETTINGS_LOADED, () => {
    setTimeout(initSettingsUI, 200);
  });
} catch (e) {
  // ignore
}
