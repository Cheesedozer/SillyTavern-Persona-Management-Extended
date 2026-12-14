import { t } from "../../../../../../i18n.js";
import {
  closeOverflowMenu,
  createSwitch,
  el,
  openOverflowMenu,
  setHidden,
} from "./dom.js";
import { openPromptPreviewModal } from "./promptPreviewModal.js";
import {
  addDocument,
  addGroup,
  addItem,
  addItemToGroup,
  convertDocumentToItem,
  duplicateGroup,
  duplicateItem,
  listBlocks,
  moveBlock,
  moveItemInGroup,
  moveItemToLocation,
  patchGroup,
  patchItem,
  removeGroup,
  removeItem,
  reorderBlock,
  replaceDocument,
} from "../../store/personaStore.js";
import {
  DOCUMENT_ACCEPT,
  extractDocumentText,
  isSupportedDocument,
} from "../../documents/extract.js";
import {
  evaluateEntityStatus,
  getActiveAdditionsText,
} from "../../injector.js";
import { getDocTokenWarning } from "../../../settings.js";
import { callGenericPopup, POPUP_TYPE } from "/scripts/popup.js";
import { getTokenCountAsync } from "/scripts/tokenizers.js";

const PME_DRAG_MIME = "application/x-pme-block";

/** @type {{ kind: "item" | "group", id: string, groupId: string | null } | null} */
let activeDrag = null;

/**
 * Ask the user for one or more document files.
 * @param {boolean} [multiple=true]
 * @returns {Promise<File[]>}
 */
function pickDocumentFiles(multiple = true) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = DOCUMENT_ACCEPT;
    input.multiple = multiple;
    input.addEventListener(
      "change",
      () => resolve(Array.from(input.files ?? [])),
      { once: true }
    );
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}

/**
 * Extract text from a single File. Shows toasts on unsupported/failed files.
 * @param {File} file
 * @returns {Promise<{text: string, fileName: string, size: number}|null>}
 */
async function extractSingleDocument(file) {
  if (!file) return null;
  if (!isSupportedDocument(file)) {
    toastr?.warning?.(
      t`Supported formats: ${DOCUMENT_ACCEPT.replaceAll(",", ", ")}`,
      t`Unsupported file type: ${file.name}`
    );
    return null;
  }
  try {
    const text = await extractDocumentText(file);
    if (!text.trim()) {
      toastr?.warning?.(t`No text could be extracted from ${file.name}.`);
      return null;
    }
    return { text, fileName: file.name, size: file.size };
  } catch (e) {
    console.error("[PME] Document import failed", e);
    toastr?.error?.(String(e?.message ?? e), t`Could not read ${file.name}`);
    return null;
  }
}

/**
 * Attach one or more File objects (from picker or drag-and-drop).
 * @param {File[]} files
 * @param {string|null} groupId
 * @param {string|null} avatarId
 * @returns {Promise<boolean>}
 */
async function attachDocumentFiles(files, groupId = null, avatarId = null) {
  let added = false;
  for (const file of files) {
    const doc = await extractSingleDocument(file);
    if (!doc) continue;
    addDocument({ title: doc.fileName, ...doc }, groupId, avatarId);
    added = true;
  }
  return added;
}

/**
 * @param {string|null} groupId
 * @param {string|null} avatarId
 * @returns {Promise<boolean>}
 */
async function pickAndAttachDocuments(groupId = null, avatarId = null) {
  const files = await pickDocumentFiles(true);
  if (!files.length) return false;
  return attachDocumentFiles(files, groupId, avatarId);
}

/**
 * @param {number} bytes
 */
function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function getFirstLinePreview(text) {
  const line = String(text ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  if (!line) return "";
  return line.length > 96 ? `${line.slice(0, 96)}…` : line;
}

function isAutoActive(entity) {
  return !!(entity?.adv?.connections?.enabled || entity?.adv?.match?.enabled);
}

function summarizeAdvRules(entity) {
  const adv = entity?.adv ?? {};
  const parts = [];
  if (adv.connections?.enabled) {
    const n =
      (Array.isArray(adv.connections.chats) ? adv.connections.chats.length : 0) +
      (Array.isArray(adv.connections.characters)
        ? adv.connections.characters.length
        : 0);
    parts.push(t`${n} connection(s)`);
  }
  if (adv.match?.enabled) {
    parts.push(t`Match rule`);
  }
  return parts.join(" · ");
}

function buildNextAdv(entity, patch) {
  const prev = entity?.adv && typeof entity.adv === "object" ? entity.adv : {};
  const prevConnections =
    prev.connections && typeof prev.connections === "object"
      ? prev.connections
      : {};
  const prevMatch =
    prev.match && typeof prev.match === "object" ? prev.match : {};

  return {
    ...prev,
    ...(patch ?? {}),
    connections: {
      ...prevConnections,
      ...(patch?.connections ?? {}),
    },
    match: {
      ...prevMatch,
      ...(patch?.match ?? {}),
    },
  };
}

async function getStContextSafe() {
  try {
    const mod = await import("/scripts/st-context.js");
    if (typeof mod.getContext === "function") {
      return mod.getContext();
    }
  } catch {
    // ignore
  }
  return null;
}

function isFileDragEvent(e) {
  if (activeDrag) return false;
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes("Files");
}

function clearDropIndicators(scope = document) {
  scope
    .querySelectorAll(
      ".is-drop-before, .is-drop-after, .is-drop-inside, .is-file-drop-target"
    )
    .forEach((node) => {
      node.classList.remove(
        "is-drop-before",
        "is-drop-after",
        "is-drop-inside",
        "is-file-drop-target"
      );
    });
}

function buildAutoBadge(entity) {
  const status = evaluateEntityStatus(entity);
  if (status.mode !== "auto") return null;

  const badge = el(
    "span",
    `pme-pill ${status.active ? "pme-pill-auto-active" : "pme-pill-auto-idle"}`
  );
  const dot = el("span", "pme-status-dot");
  dot.setAttribute("aria-hidden", "true");
  badge.appendChild(dot);
  badge.appendChild(
    el("span", "", status.active ? t`AUTO · Active` : t`AUTO · Idle`)
  );

  if (status.active) {
    const reasons = status.matchedBy
      .map((r) => (r === "connection" ? t`Connection` : t`Match rule`))
      .join(" + ");
    badge.title = t`Auto-activated for the current chat (${reasons}). Manual toggle is disabled while AUTO rules are on.`;
  } else {
    badge.title = t`AUTO rules are enabled, but none match the current chat or character. Manual toggle is disabled while AUTO rules are on.`;
  }
  return badge;
}

function validateMatchPattern(query) {
  const q = String(query ?? "").trim();
  if (!q || !q.startsWith("/")) return { ok: true, error: "" };
  const lastSlash = q.lastIndexOf("/");
  if (lastSlash <= 0) return { ok: true, error: "" };
  try {
    // eslint-disable-next-line no-new
    new RegExp(q.slice(1, lastSlash), q.slice(lastSlash + 1));
    return { ok: true, error: "" };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

function renderAdvancedControls(
  entity,
  { kind, patch, onStructuralChange, onContentChanged }
) {
  const adv = entity?.adv && typeof entity.adv === "object" ? entity.adv : {};
  const connections =
    adv.connections && typeof adv.connections === "object"
      ? adv.connections
      : {};
  const match = adv.match && typeof adv.match === "object" ? adv.match : {};

  const wrap = el("div", "pme-adv");
  let isOpen = !!adv.advancedOpen;

  const toggle = el("button", "pme-adv-toggle");
  toggle.type = "button";

  const toggleChevron = el("i", "fa-solid fa-chevron-right pme-chevron");
  toggleChevron.setAttribute("aria-hidden", "true");
  const toggleLabel = el("span", "pme-adv-toggle-label", t`Activation Rules`);
  const summaryText = summarizeAdvRules(entity);
  const toggleSummary = el(
    "span",
    "pme-pill pme-adv-summary-pill",
    summaryText || t`Manual`
  );
  toggle.append(toggleChevron, toggleLabel, toggleSummary);
  wrap.appendChild(toggle);

  const body = el("div", "pme-adv-body");
  const syncOpen = () => {
    toggle.classList.toggle("is-open", isOpen);
    toggle.setAttribute("aria-expanded", String(isOpen));
    setHidden(body, !isOpen);
  };
  syncOpen();

  toggle.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    isOpen = !isOpen;
    patch({ adv: buildNextAdv(entity, { advancedOpen: isOpen }) });
    syncOpen();
  });
  wrap.appendChild(body);

  // --- Connections
  const secConnections = el("div", "pme-adv-section");
  const connHead = el("div", "pme-adv-section-head");
  const connTitleWrap = el("div", "pme-adv-title-wrap");
  connTitleWrap.appendChild(el("div", "pme-adv-title", t`Connections`));
  connTitleWrap.appendChild(
    el(
      "div",
      "text_muted pme-adv-help",
      kind === "group"
        ? t`Auto-activate this group for bound chats or characters.`
        : t`Auto-activate this item for bound chats or characters.`
    )
  );
  connHead.appendChild(connTitleWrap);

  const connSwitch = createSwitch({
    checked: !!connections.enabled,
    ariaLabel: t`Enable connection rules`,
    onChange: (checked) => {
      patch({
        adv: buildNextAdv(entity, { connections: { enabled: checked } }),
      });
      onStructuralChange?.();
    },
  });
  connHead.appendChild(connSwitch.root);
  secConnections.appendChild(connHead);

  const connActions = el("div", "pme-adv-actions");

  const addChatBtn = el("button", "pme-btn pme-btn-subtle");
  addChatBtn.type = "button";
  addChatBtn.innerHTML = `<i class="fa-solid fa-comments"></i><span>${t`Bind current chat`}</span>`;
  addChatBtn.title = t`Add current chat to connections`;
  addChatBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const ctx = await getStContextSafe();
    const chatKey =
      ctx?.chatId ??
      ctx?.chat?.id ??
      ctx?.chat?.file_name ??
      ctx?.chat?.fileName ??
      ctx?.chatFileName ??
      null;

    const next = String(chatKey ?? "").trim();
    if (!next) {
      toastr?.info?.(t`Open a chat first to bind it, or add an ID manually below.`);
      manualRow.classList.remove("displayNone");
      manualInput.focus();
      return;
    }

    const prev = Array.isArray(connections.chats) ? connections.chats : [];
    if (prev.includes(next)) {
      toastr?.info?.(t`Current chat is already connected.`);
      return;
    }
    patch({
      adv: buildNextAdv(entity, {
        connections: { chats: [...prev, next], enabled: true },
      }),
    });
    onStructuralChange?.();
  });
  connActions.appendChild(addChatBtn);

  const addCharBtn = el("button", "pme-btn pme-btn-subtle");
  addCharBtn.type = "button";
  addCharBtn.innerHTML = `<i class="fa-solid fa-user"></i><span>${t`Bind current character`}</span>`;
  addCharBtn.title = t`Add current character to connections`;
  addCharBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const ctx = await getStContextSafe();
    const chid = Number(ctx?.characterId);
    const charObj =
      Number.isFinite(chid) && Array.isArray(ctx?.characters)
        ? ctx.characters[chid]
        : null;
    const charKey =
      String(charObj?.avatar ?? "").trim() ||
      String(ctx?.character?.avatar ?? "").trim() ||
      String(ctx?.characterAvatar ?? "").trim() ||
      null;

    const next = String(charKey ?? "").trim();
    if (!next) {
      toastr?.info?.(
        t`Select a character first to bind it, or add an avatar ID manually below.`
      );
      manualRow.classList.remove("displayNone");
      manualType.value = "character";
      manualInput.focus();
      return;
    }

    const prev = Array.isArray(connections.characters)
      ? connections.characters
      : [];
    if (prev.includes(next)) {
      toastr?.info?.(t`Current character is already connected.`);
      return;
    }
    patch({
      adv: buildNextAdv(entity, {
        connections: { characters: [...prev, next], enabled: true },
      }),
    });
    onStructuralChange?.();
  });
  connActions.appendChild(addCharBtn);

  const manualToggleBtn = el("button", "pme-btn pme-btn-ghost");
  manualToggleBtn.type = "button";
  manualToggleBtn.innerHTML = `<i class="fa-solid fa-plus"></i><span>${t`Manual ID`}</span>`;
  manualToggleBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    manualRow.classList.toggle("displayNone");
    if (!manualRow.classList.contains("displayNone")) manualInput.focus();
  });
  connActions.appendChild(manualToggleBtn);
  secConnections.appendChild(connActions);

  // Inline manual connection adder (no window.prompt!)
  const manualRow = el("div", "pme-adv-manual-row displayNone");
  const manualType = el("select", "text_pole pme-adv-manual-type");
  manualType.innerHTML = `
    <option value="chat">${t`Chat ID`}</option>
    <option value="character">${t`Character avatar`}</option>
  `;
  const manualInput = el("input", "text_pole pme-adv-manual-input");
  manualInput.type = "text";
  manualInput.placeholder = t`Enter ID or filename...`;
  const manualAddBtn = el("button", "pme-btn pme-btn-subtle");
  manualAddBtn.type = "button";
  manualAddBtn.textContent = t`Add`;
  const commitManual = () => {
    const val = manualInput.value.trim();
    if (!val) return;
    const isChar = manualType.value === "character";
    const key = isChar ? "characters" : "chats";
    const prev = Array.isArray(connections[key]) ? connections[key] : [];
    if (prev.includes(val)) return;
    patch({
      adv: buildNextAdv(entity, {
        connections: { [key]: [...prev, val] },
      }),
    });
    onStructuralChange?.();
  };
  manualAddBtn.addEventListener("click", commitManual);
  manualInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitManual();
    }
  });
  manualRow.append(manualType, manualInput, manualAddBtn);
  secConnections.appendChild(manualRow);

  const connList = el("div", "pme-adv-list");

  const makeChip = ({ label, iconUrl = "", title = "", iconClass = "" }, onRemove) => {
    const chip = el("div", "pme-adv-chip");
    if (title) chip.title = title;
    if (iconUrl) {
      const img = el("img", "pme-adv-avatar");
      img.alt = "";
      img.src = iconUrl;
      chip.appendChild(img);
    } else if (iconClass) {
      const ic = el("i", `fa-solid ${iconClass} pme-adv-chip-icon`);
      ic.setAttribute("aria-hidden", "true");
      chip.appendChild(ic);
    }
    chip.appendChild(el("span", "pme-adv-chip-text", label));
    const rm = el("button", "pme-icon-action pme-adv-chip-rm");
    rm.type = "button";
    rm.title = t`Remove`;
    rm.setAttribute("aria-label", t`Remove`);
    rm.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    rm.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRemove?.();
      onStructuralChange?.();
    });
    chip.appendChild(rm);
    return chip;
  };

  const chats = Array.isArray(connections.chats) ? connections.chats : [];
  const chars = Array.isArray(connections.characters)
    ? connections.characters
    : [];

  if (!chats.length && !chars.length) {
    connList.appendChild(
      el("div", "text_muted pme-adv-help", t`No connections yet.`)
    );
  } else {
    for (const id of chats) {
      connList.appendChild(
        makeChip({ label: id, title: `Chat: ${id}`, iconClass: "fa-comments" }, () => {
          patch({
            adv: buildNextAdv(entity, {
              connections: { chats: chats.filter((x) => x !== id) },
            }),
          });
        })
      );
    }
    for (const id of chars) {
      const chip = makeChip(
        { label: id, title: `Character: ${id}`, iconClass: "fa-user" },
        () => {
          patch({
            adv: buildNextAdv(entity, {
              connections: { characters: chars.filter((x) => x !== id) },
            }),
          });
        }
      );
      chip.dataset.pmeCharAvatar = id;
      connList.appendChild(chip);
    }
  }

  secConnections.appendChild(connList);

  // Hydrate character chips with name + avatar icon.
  if (chars.length) {
    void getStContextSafe().then((ctx) => {
      const allChars = Array.isArray(ctx?.characters) ? ctx.characters : [];
      for (const chip of Array.from(
        connList.querySelectorAll("[data-pme-char-avatar]")
      )) {
        const avatar = String(chip.dataset.pmeCharAvatar ?? "").trim();
        if (!avatar) continue;
        const ch = allChars.find((c) => String(c?.avatar ?? "") === avatar);
        const name = String(ch?.name ?? "").trim();
        if (!name) continue;

        try {
          const iconUrl =
            avatar &&
            avatar !== "none" &&
            typeof ctx?.getThumbnailUrl === "function"
              ? ctx.getThumbnailUrl("avatar", avatar)
              : "";
          if (iconUrl) {
            chip.querySelector(".pme-adv-chip-icon")?.remove();
            const img = chip.querySelector("img.pme-adv-avatar");
            if (!img) {
              const newImg = el("img", "pme-adv-avatar");
              newImg.alt = "";
              newImg.src = iconUrl;
              chip.insertBefore(newImg, chip.firstChild);
            } else {
              img.src = iconUrl;
            }
          }
        } catch {
          // ignore
        }

        const textEl = chip.querySelector(".pme-adv-chip-text");
        if (textEl) textEl.textContent = name;
        chip.title = `Character: ${name}\nAvatar: ${avatar}`;
      }
    });
  }

  body.appendChild(secConnections);

  // --- Match / Trigger
  const secMatch = el("div", "pme-adv-section");
  const matchHead = el("div", "pme-adv-section-head");
  const matchTitleWrap = el("div", "pme-adv-title-wrap");
  matchTitleWrap.appendChild(el("div", "pme-adv-title", t`Character Match Rule`));
  matchTitleWrap.appendChild(
    el(
      "div",
      "text_muted pme-adv-help",
      t`Matches plain text or /regex/flags against Character → Description.`
    )
  );
  matchHead.appendChild(matchTitleWrap);

  const matchSwitch = createSwitch({
    checked: !!match.enabled,
    ariaLabel: t`Enable character match rule`,
    onChange: (checked) => {
      patch({
        adv: buildNextAdv(entity, { match: { enabled: checked } }),
      });
      onStructuralChange?.();
    },
  });
  matchHead.appendChild(matchSwitch.root);
  secMatch.appendChild(matchHead);

  const matchInput = el("input", "text_pole pme-adv-input");
  matchInput.type = "text";
  matchInput.placeholder = t`Text or /regex/flags`;
  matchInput.value = typeof match.query === "string" ? match.query : "";
  const matchFeedback = el("div", "pme-adv-feedback text_muted");

  const updateMatchFeedback = () => {
    const check = validateMatchPattern(matchInput.value);
    if (!check.ok) {
      matchFeedback.className = "pme-adv-feedback is-error";
      matchFeedback.textContent = t`Invalid regex: ${check.error}`;
      return;
    }
    if (!match.enabled) {
      matchFeedback.className = "pme-adv-feedback text_muted";
      matchFeedback.textContent = "";
      return;
    }
    const status = evaluateEntityStatus(entity);
    const matched = status.matchedBy.includes("match");
    matchFeedback.className = `pme-adv-feedback ${
      matched ? "is-matched" : "text_muted"
    }`;
    matchFeedback.textContent = matched
      ? t`Matches the current character.`
      : t`Does not match the current character.`;
  };

  matchInput.addEventListener("input", () => {
    patch({
      adv: buildNextAdv(entity, {
        match: { query: matchInput.value },
      }),
    });
    updateMatchFeedback();
    onContentChanged?.();
  });
  updateMatchFeedback();
  secMatch.append(matchInput, matchFeedback);
  body.appendChild(secMatch);

  if (kind === "group") {
    body.appendChild(
      el(
        "div",
        "text_muted pme-adv-footer",
        t`Group rules gate all items inside this group. Items keep their own manual or AUTO rules.`
      )
    );
  } else {
    body.appendChild(
      el(
        "div",
        "text_muted pme-adv-footer",
        t`When Connections or Match is enabled, AUTO mode takes over from the manual switch.`
      )
    );
  }

  return wrap;
}

/**
 * Document-only controls: file info, replace / convert actions, and prompt label.
 */
function renderDocumentControls(
  item,
  { avatarId, onStructuralChange, onContentChanged }
) {
  const doc = item.doc ?? {};
  const wrap = el("div", "pme-doc");

  const metaRow = el("div", "pme-doc-meta");
  const info = el("div", "pme-doc-info text_muted");
  const parts = [String(doc.fileName || item.title || "")];
  if (doc.size) parts.push(formatSize(doc.size));
  if (doc.importedAt) {
    parts.push(new Date(doc.importedAt).toLocaleDateString());
  }
  info.textContent = parts.filter(Boolean).join(" · ");
  metaRow.appendChild(info);

  const actions = el("div", "pme-doc-actions");
  const replaceBtn = el("button", "pme-btn pme-btn-subtle");
  replaceBtn.type = "button";
  replaceBtn.innerHTML = `<i class="fa-solid fa-file-arrow-up"></i><span>${t`Replace file`}</span>`;
  replaceBtn.title = t`Upload a new version of this document. Title, rules and label are kept.`;
  replaceBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const [file] = await pickDocumentFiles(false);
    const next = await extractSingleDocument(file);
    if (!next) return;
    replaceDocument(item.id, next, avatarId);
    onStructuralChange?.();
  });
  actions.appendChild(replaceBtn);

  const convertBtn = el("button", "pme-btn pme-btn-subtle");
  convertBtn.type = "button";
  convertBtn.innerHTML = `<i class="fa-solid fa-pen-to-square"></i><span>${t`Convert to text`}</span>`;
  convertBtn.title = t`Turn this document into a regular Additional Description you can edit. The document label is no longer added.`;
  convertBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await callGenericPopup(
      t`Convert "${item.title}" into an editable item? It will no longer be tied to the file or wrapped in the document label.`,
      POPUP_TYPE.CONFIRM
    );
    if (!ok) return;
    convertDocumentToItem(item.id, avatarId);
    onStructuralChange?.();
  });
  actions.appendChild(convertBtn);
  metaRow.appendChild(actions);
  wrap.appendChild(metaRow);

  // Label (wrapper) for this document in the prompt
  const labelBox = el("div", "pme-doc-label");
  const labelHead = el("div", "pme-adv-section-head");
  labelHead.appendChild(
    el("span", "pme-field-label", t`Wrap in document label`)
  );
  const labelSwitch = createSwitch({
    checked: doc.labelEnabled !== false,
    ariaLabel: t`Wrap in document label`,
    onChange: (checked) => {
      patchItem(
        item.id,
        { doc: { ...item.doc, labelEnabled: checked } },
        avatarId
      );
      setHidden(labelTemplate, !checked);
      setHidden(help, !checked);
      onContentChanged?.();
    },
  });
  labelHead.appendChild(labelSwitch.root);
  labelBox.appendChild(labelHead);

  const labelTemplate = el(
    "textarea",
    "text_pole textarea_compact pme-doc-template"
  );
  labelTemplate.rows = 3;
  labelTemplate.value = String(doc.labelTemplate ?? "");
  labelTemplate.placeholder =
    '<document name="{{NAME}}">\n{{CONTENT}}\n</document>';
  setHidden(labelTemplate, doc.labelEnabled === false);
  labelBox.appendChild(labelTemplate);

  const help = el(
    "div",
    "text_muted pme-adv-help",
    t`{{NAME}} is replaced with the title above, {{CONTENT}} with the document text.`
  );
  setHidden(help, doc.labelEnabled === false);
  labelBox.appendChild(help);

  labelTemplate.addEventListener("input", () => {
    patchItem(
      item.id,
      { doc: { ...item.doc, labelTemplate: labelTemplate.value } },
      avatarId
    );
    onContentChanged?.();
  });

  wrap.appendChild(labelBox);
  return wrap;
}

/**
 * Render a single Additional Description item (text or document).
 */
function renderItem(
  item,
  {
    avatarId,
    groupId = null,
    groups = [],
    onStructuralChange,
    onContentChanged,
    canMoveUp = false,
    canMoveDown = false,
    onMoveUp,
    onMoveDown,
  } = {}
) {
  const row = el("div", "pme-row-card pme-item");
  row.dataset.pmeItemId = item.id;
  row.dataset.pmeKind = "item";
  if (groupId) row.dataset.pmeGroupId = groupId;

  const autoActive = isAutoActive(item);
  const isDoc = item.kind === "document";
  row.classList.toggle("pme-item-document", isDoc);

  const status = evaluateEntityStatus(item);
  row.classList.toggle("is-inactive", !status.active);

  // --- Header row (clickable to expand/collapse in-place)
  const header = el("div", "pme-row-header");
  header.setAttribute("role", "button");
  header.tabIndex = 0;

  const dragHandle = el("span", "pme-drag-handle");
  dragHandle.title = t`Drag to reorder or move between groups`;
  dragHandle.setAttribute("aria-hidden", "true");
  dragHandle.innerHTML = '<i class="fa-solid fa-grip-vertical"></i>';
  dragHandle.draggable = true;
  dragHandle.addEventListener("click", (e) => e.stopPropagation());
  header.appendChild(dragHandle);

  const chevron = el("i", "fa-solid fa-chevron-right pme-chevron");
  chevron.setAttribute("aria-hidden", "true");
  header.appendChild(chevron);

  const kindIcon = el(
    "i",
    `fa-solid ${isDoc ? "fa-file-lines" : "fa-align-left"} pme-row-kind-icon${
      isDoc ? " is-doc" : ""
    }`
  );
  kindIcon.setAttribute("aria-hidden", "true");
  header.appendChild(kindIcon);

  const main = el("div", "pme-row-main");
  const titleEl = el("div", "pme-row-title", item.title || t`Untitled`);
  const subtitleEl = el("div", "pme-row-subtitle text_muted");
  const updateSubtitle = () => {
    if (isDoc) {
      const parts = [];
      if (item.doc?.fileName && item.doc.fileName !== item.title) {
        parts.push(item.doc.fileName);
      }
      if (item.doc?.size) parts.push(formatSize(item.doc.size));
      subtitleEl.textContent = parts.join(" · ") || t`Attached document`;
    } else {
      subtitleEl.textContent =
        getFirstLinePreview(item.text) || t`Empty description`;
    }
  };
  updateSubtitle();
  main.append(titleEl, subtitleEl);
  header.appendChild(main);

  const meta = el("div", "pme-row-meta");

  const tokenPill = el("span", "pme-pill pme-row-tokens", "0 tok");
  meta.appendChild(tokenPill);

  if (autoActive) {
    const autoBadge = buildAutoBadge(item);
    if (autoBadge) meta.appendChild(autoBadge);
  } else {
    const sw = createSwitch({
      checked: !!item.enabled,
      ariaLabel: t`Enable ${item.title || "item"}`,
      title: t`Toggle whether this block is injected into prompts`,
      onChange: (checked) => {
        patchItem(item.id, { enabled: checked }, avatarId);
        row.classList.toggle("is-inactive", !checked);
        onContentChanged?.();
      },
    });
    meta.appendChild(sw.root);
  }

  const menuBtn = el("button", "pme-icon-action pme-row-more");
  menuBtn.type = "button";
  menuBtn.title = t`More actions`;
  menuBtn.setAttribute("aria-label", t`More actions`);
  menuBtn.setAttribute("aria-haspopup", "menu");
  menuBtn.setAttribute("aria-expanded", "false");
  menuBtn.innerHTML = '<i class="fa-solid fa-ellipsis-vertical"></i>';
  menuBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    /** @type {import("./dom.js").OverflowMenuItem[]} */
    const menuItems = [
      {
        label: t`Move up`,
        icon: "fa-arrow-up",
        disabled: !canMoveUp,
        onSelect: () => {
          onMoveUp?.();
          onStructuralChange?.();
        },
      },
      {
        label: t`Move down`,
        icon: "fa-arrow-down",
        disabled: !canMoveDown,
        onSelect: () => {
          onMoveDown?.();
          onStructuralChange?.();
        },
      },
    ];

    if (groupId) {
      menuItems.push({
        label: t`Move out of group`,
        icon: "fa-arrow-up-right-from-square",
        onSelect: () => {
          moveItemToLocation(
            item.id,
            { targetGroupId: null, targetBlockId: groupId, position: "after" },
            avatarId
          );
          onStructuralChange?.();
        },
      });
    }

    const otherGroups = groups.filter((g) => g.id !== groupId);
    if (otherGroups.length) {
      menuItems.push({ separator: true });
      for (const g of otherGroups) {
        menuItems.push({
          label: t`Move to "${g.title || "Group"}"`,
          icon: "fa-folder-arrow-up",
          onSelect: () => {
            moveItemToLocation(item.id, { targetGroupId: g.id }, avatarId);
            onStructuralChange?.();
          },
        });
      }
    }

    menuItems.push(
      { separator: true },
      {
        label: t`Duplicate`,
        icon: "fa-copy",
        onSelect: () => {
          duplicateItem(item.id, avatarId);
          onStructuralChange?.();
        },
      },
      {
        label: t`Delete`,
        icon: "fa-trash-can",
        danger: true,
        onSelect: async () => {
          const hasText = String(item.text ?? "").trim().length > 0;
          if (isDoc || hasText) {
            const msg = isDoc
              ? t`Delete document "${item.title}"? Its extracted text is stored only here.`
              : t`Delete "${item.title || "Untitled"}"? This cannot be undone.`;
            const ok = await callGenericPopup(msg, POPUP_TYPE.CONFIRM);
            if (!ok) return;
          }
          removeItem(item.id, avatarId);
          onStructuralChange?.();
        },
      }
    );

    openOverflowMenu(menuBtn, menuItems);
  });
  meta.appendChild(menuBtn);

  header.appendChild(meta);
  row.appendChild(header);

  // --- Body (expanded editor)
  const body = el("div", "pme-row-body");
  let isCollapsed = !!item.collapsed;

  const syncCollapsed = () => {
    row.classList.toggle("is-expanded", !isCollapsed);
    header.setAttribute("aria-expanded", String(!isCollapsed));
    setHidden(body, isCollapsed);
  };
  syncCollapsed();

  const toggleExpand = () => {
    isCollapsed = !isCollapsed;
    patchItem(item.id, { collapsed: isCollapsed }, avatarId);
    syncCollapsed();
  };
  header.addEventListener("click", toggleExpand);
  header.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleExpand();
    }
  });

  // Editable Title field inside expanded body
  const titleField = el("div", "pme-field-row");
  const titleLabel = el("label", "pme-field-label", t`Title`);
  const titleInput = el("input", "text_pole pme-item-title-input");
  titleInput.type = "text";
  titleInput.value = item.title ?? "";
  titleInput.placeholder = t`Block title (UI label only)`;
  titleInput.addEventListener("input", () => {
    const val = titleInput.value;
    patchItem(item.id, { title: val }, avatarId);
    titleEl.textContent = val.trim() || t`Untitled`;
    if (isDoc) {
      updateSubtitle();
      onContentChanged?.();
    }
  });
  titleField.append(titleLabel, titleInput);
  body.appendChild(titleField);

  if (isDoc) {
    body.appendChild(
      renderDocumentControls(item, {
        avatarId,
        onStructuralChange,
        onContentChanged,
      })
    );
  }

  const textarea = el("textarea", "text_pole textarea_compact pme-item-text");
  const textareaId = `pme_additional_text_${String(item.id ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  textarea.id = textareaId;
  textarea.rows = isDoc ? 7 : 4;
  textarea.value = item.text ?? "";
  textarea.placeholder = t`Text to inject when enabled...`;
  textarea.readOnly = isDoc;
  body.appendChild(textarea);

  const footer = el("div", "pme-item-footer");
  if (!isDoc) {
    const maxBtn = document.createElement("i");
    maxBtn.className = "editor_maximize fa-solid fa-maximize right_menu_button";
    maxBtn.title = t`Expand the editor`;
    maxBtn.setAttribute("data-for", textareaId);
    footer.appendChild(maxBtn);
  } else {
    footer.appendChild(
      el("span", "text_muted pme-doc-readonly-hint", t`Read-only extracted text`)
    );
  }

  const tokenBox = el("div", "pme-token-box pme-item-token-box");
  tokenBox.appendChild(el("span", "", t`Tokens: `));
  const tokenCount = el("span", "pme-token-count", "0");
  tokenBox.appendChild(tokenCount);
  footer.appendChild(tokenBox);
  body.appendChild(footer);

  // Token counting (debounced)
  let tokenTimer = /** @type {number|undefined} */ (undefined);
  const refreshTokens = () => {
    if (tokenTimer) window.clearTimeout(tokenTimer);
    tokenTimer = window.setTimeout(async () => {
      let count = 0;
      try {
        count = textarea.value ? await getTokenCountAsync(textarea.value) : 0;
      } catch {
        count = 0;
      }
      tokenCount.textContent = String(count);
      tokenPill.textContent = `${count} tok`;
      if (isDoc) {
        const limit = getDocTokenWarning();
        const tooLarge = limit > 0 && count > limit;
        tokenBox.classList.toggle("pme-token-warning", tooLarge);
        tokenPill.classList.toggle("pme-pill-warn", tooLarge);
        const warnTitle = tooLarge
          ? t`Larger than the document warning limit (${limit} tokens). The whole document is sent with every message while it is active.`
          : "";
        tokenBox.title = warnTitle;
        tokenPill.title = warnTitle;
      }
    }, 200);
  };

  const onTextInput = () => {
    patchItem(item.id, { text: textarea.value }, avatarId);
    updateSubtitle();
    refreshTokens();
    onContentChanged?.();
  };
  if (!isDoc) {
    textarea.addEventListener("input", onTextInput);
    try {
      // ST "Expand editor" uses jQuery `.trigger('input')` on the original element.
      // eslint-disable-next-line no-undef
      if (typeof $ === "function") $(textarea).on("input", onTextInput);
    } catch {
      // ignore
    }
  }

  refreshTokens();

  body.appendChild(
    renderAdvancedControls(item, {
      kind: "item",
      patch: (p) => patchItem(item.id, p, avatarId),
      onStructuralChange,
      onContentChanged,
    })
  );

  row.appendChild(body);

  // --- Drag & drop handlers for this item
  dragHandle.addEventListener("dragstart", (e) => {
    activeDrag = { kind: "item", id: item.id, groupId };
    row.classList.add("is-dragging");
    e.dataTransfer?.setData(PME_DRAG_MIME, JSON.stringify(activeDrag));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  });
  dragHandle.addEventListener("dragend", () => {
    activeDrag = null;
    row.classList.remove("is-dragging");
    clearDropIndicators();
  });

  row.addEventListener("dragover", (e) => {
    if (!activeDrag) return;
    if (activeDrag.id === item.id) return;
    // Groups cannot be dropped inside another group
    if (activeDrag.kind === "group" && groupId) return;

    e.preventDefault();
    e.stopPropagation();
    const rect = row.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    clearDropIndicators();
    row.classList.toggle("is-drop-before", before);
    row.classList.toggle("is-drop-after", !before);
  });

  row.addEventListener("drop", (e) => {
    if (!activeDrag || activeDrag.id === item.id) return;
    if (activeDrag.kind === "group" && groupId) return;

    e.preventDefault();
    e.stopPropagation();
    const rect = row.getBoundingClientRect();
    const position = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
    const drag = activeDrag;
    activeDrag = null;
    clearDropIndicators();

    if (drag.kind === "group") {
      reorderBlock(drag.id, item.id, position, avatarId);
    } else if (groupId) {
      moveItemToLocation(
        drag.id,
        { targetGroupId: groupId, targetItemId: item.id, position },
        avatarId
      );
    } else {
      moveItemToLocation(
        drag.id,
        { targetGroupId: null, targetBlockId: item.id, position },
        avatarId
      );
    }
    onStructuralChange?.();
  });

  return row;
}

/**
 * Render a Group block containing nested items.
 */
function renderGroup(
  group,
  {
    avatarId,
    groups = [],
    onStructuralChange,
    onContentChanged,
    canMoveUp = false,
    canMoveDown = false,
    onMoveUp,
    onMoveDown,
  } = {}
) {
  const wrap = el("div", "pme-row-card pme-group");
  wrap.dataset.pmeGroupId = group.id;
  wrap.dataset.pmeKind = "group";

  const autoActive = isAutoActive(group);
  const groupStatus = evaluateEntityStatus(group);
  wrap.classList.toggle("is-inactive", !groupStatus.active);

  const items = Array.isArray(group.items) ? group.items : [];
  const activeChildCount = items.filter(
    (it) => evaluateEntityStatus(it).active
  ).length;

  // --- Header
  const header = el("div", "pme-row-header");
  header.setAttribute("role", "button");
  header.tabIndex = 0;

  const dragHandle = el("span", "pme-drag-handle");
  dragHandle.title = t`Drag to reorder group`;
  dragHandle.setAttribute("aria-hidden", "true");
  dragHandle.innerHTML = '<i class="fa-solid fa-grip-vertical"></i>';
  dragHandle.draggable = true;
  dragHandle.addEventListener("click", (e) => e.stopPropagation());
  header.appendChild(dragHandle);

  const chevron = el("i", "fa-solid fa-chevron-right pme-chevron");
  chevron.setAttribute("aria-hidden", "true");
  header.appendChild(chevron);

  const kindIcon = el(
    "i",
    "fa-solid fa-folder pme-row-kind-icon is-group"
  );
  kindIcon.setAttribute("aria-hidden", "true");
  header.appendChild(kindIcon);

  const main = el("div", "pme-row-main");
  const titleEl = el("div", "pme-row-title", group.title || t`Untitled Group`);
  const subtitleEl = el(
    "div",
    "pme-row-subtitle text_muted",
    items.length
      ? t`${items.length} item(s) · ${activeChildCount} active`
      : t`Empty group`
  );
  main.append(titleEl, subtitleEl);
  header.appendChild(main);

  const meta = el("div", "pme-row-meta");

  if (autoActive) {
    const autoBadge = buildAutoBadge(group);
    if (autoBadge) meta.appendChild(autoBadge);
  } else {
    const sw = createSwitch({
      checked: !!group.enabled,
      ariaLabel: t`Enable group ${group.title || ""}`,
      title: t`Toggle this entire group`,
      onChange: (checked) => {
        patchGroup(group.id, { enabled: checked }, avatarId);
        wrap.classList.toggle("is-inactive", !checked);
        onContentChanged?.();
      },
    });
    meta.appendChild(sw.root);
  }

  const menuBtn = el("button", "pme-icon-action pme-row-more");
  menuBtn.type = "button";
  menuBtn.title = t`Group actions`;
  menuBtn.setAttribute("aria-label", t`Group actions`);
  menuBtn.setAttribute("aria-haspopup", "menu");
  menuBtn.setAttribute("aria-expanded", "false");
  menuBtn.innerHTML = '<i class="fa-solid fa-ellipsis-vertical"></i>';
  menuBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    openOverflowMenu(menuBtn, [
      {
        label: t`Add item to group`,
        icon: "fa-plus",
        onSelect: () => {
          patchGroup(group.id, { collapsed: false }, avatarId);
          addItemToGroup(group.id, avatarId);
          onStructuralChange?.();
        },
      },
      {
        label: t`Attach document to group`,
        icon: "fa-file-arrow-up",
        onSelect: async () => {
          if (await pickAndAttachDocuments(group.id, avatarId)) {
            patchGroup(group.id, { collapsed: false }, avatarId);
            onStructuralChange?.();
          }
        },
      },
      { separator: true },
      {
        label: t`Move up`,
        icon: "fa-arrow-up",
        disabled: !canMoveUp,
        onSelect: () => {
          onMoveUp?.();
          onStructuralChange?.();
        },
      },
      {
        label: t`Move down`,
        icon: "fa-arrow-down",
        disabled: !canMoveDown,
        onSelect: () => {
          onMoveDown?.();
          onStructuralChange?.();
        },
      },
      {
        label: t`Duplicate group`,
        icon: "fa-copy",
        onSelect: () => {
          duplicateGroup(group.id, avatarId);
          onStructuralChange?.();
        },
      },
      { separator: true },
      {
        label: t`Delete group`,
        icon: "fa-trash-can",
        danger: true,
        onSelect: async () => {
          const msg = items.length
            ? t`Delete group "${group.title || "Group"}" and its ${items.length} item(s)? This cannot be undone.`
            : t`Delete empty group "${group.title || "Group"}"?`;
          const ok = await callGenericPopup(msg, POPUP_TYPE.CONFIRM);
          if (!ok) return;
          removeGroup(group.id, avatarId);
          onStructuralChange?.();
        },
      },
    ]);
  });
  meta.appendChild(menuBtn);

  header.appendChild(meta);
  wrap.appendChild(header);

  // --- Body
  const body = el("div", "pme-row-body pme-group-body");
  let isCollapsed = !!group.collapsed;

  const syncCollapsed = () => {
    wrap.classList.toggle("is-expanded", !isCollapsed);
    header.setAttribute("aria-expanded", String(!isCollapsed));
    kindIcon.className = `fa-solid ${
      isCollapsed ? "fa-folder" : "fa-folder-open"
    } pme-row-kind-icon is-group`;
    setHidden(body, isCollapsed);
  };
  syncCollapsed();

  const toggleExpand = () => {
    isCollapsed = !isCollapsed;
    patchGroup(group.id, { collapsed: isCollapsed }, avatarId);
    syncCollapsed();
  };
  header.addEventListener("click", toggleExpand);
  header.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleExpand();
    }
  });

  // Editable Group Title inside expanded body
  const titleField = el("div", "pme-field-row");
  titleField.appendChild(el("label", "pme-field-label", t`Group Name`));
  const titleInput = el("input", "text_pole pme-group-title-input");
  titleInput.type = "text";
  titleInput.value = group.title ?? "";
  titleInput.placeholder = t`Group title (UI label only)`;
  titleInput.addEventListener("input", () => {
    const val = titleInput.value;
    patchGroup(group.id, { title: val }, avatarId);
    titleEl.textContent = val.trim() || t`Untitled Group`;
  });
  titleField.appendChild(titleInput);
  body.appendChild(titleField);

  // Nested items list
  const childList = el("div", "pme-group-items");
  if (!items.length) {
    childList.appendChild(
      el(
        "div",
        "pme-empty-drop-hint text_muted",
        t`No items yet — drop blocks or files here, or add one below.`
      )
    );
  } else {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      childList.appendChild(
        renderItem(item, {
          avatarId,
          groupId: group.id,
          groups,
          onStructuralChange,
          onContentChanged,
          canMoveUp: i > 0,
          canMoveDown: i < items.length - 1,
          onMoveUp: () => moveItemInGroup(group.id, item.id, -1, avatarId),
          onMoveDown: () => moveItemInGroup(group.id, item.id, +1, avatarId),
        })
      );
    }
  }
  body.appendChild(childList);

  // Inline quick-add buttons inside group
  const groupActions = el("div", "pme-group-quick-actions");
  const addChildBtn = el("button", "pme-btn pme-btn-subtle");
  addChildBtn.type = "button";
  addChildBtn.innerHTML = `<i class="fa-solid fa-plus"></i><span>${t`Add Item`}</span>`;
  addChildBtn.addEventListener("click", () => {
    addItemToGroup(group.id, avatarId);
    onStructuralChange?.();
  });
  const attachChildBtn = el("button", "pme-btn pme-btn-subtle");
  attachChildBtn.type = "button";
  attachChildBtn.innerHTML = `<i class="fa-solid fa-file-arrow-up"></i><span>${t`Attach Doc`}</span>`;
  attachChildBtn.addEventListener("click", async () => {
    if (await pickAndAttachDocuments(group.id, avatarId)) {
      onStructuralChange?.();
    }
  });
  groupActions.append(addChildBtn, attachChildBtn);
  body.appendChild(groupActions);

  // Group activation rules
  body.appendChild(
    renderAdvancedControls(group, {
      kind: "group",
      patch: (p) => patchGroup(group.id, p, avatarId),
      onStructuralChange,
      onContentChanged,
    })
  );

  wrap.appendChild(body);

  // --- Drag & drop for group (reorder group OR drop item/file into group)
  dragHandle.addEventListener("dragstart", (e) => {
    activeDrag = { kind: "group", id: group.id, groupId: null };
    wrap.classList.add("is-dragging");
    e.dataTransfer?.setData(PME_DRAG_MIME, JSON.stringify(activeDrag));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  });
  dragHandle.addEventListener("dragend", () => {
    activeDrag = null;
    wrap.classList.remove("is-dragging");
    clearDropIndicators();
  });

  wrap.addEventListener("dragover", (e) => {
    if (isFileDragEvent(e)) {
      e.preventDefault();
      e.stopPropagation();
      clearDropIndicators();
      wrap.classList.add("is-file-drop-target");
      return;
    }
    if (!activeDrag || activeDrag.id === group.id) return;

    e.preventDefault();
    e.stopPropagation();
    const rect = wrap.getBoundingClientRect();
    const relY = e.clientY - rect.top;

    clearDropIndicators();
    if (activeDrag.kind === "item") {
      // Top 22%: drop before group; bottom 22% (when collapsed): drop after; middle: drop INSIDE group!
      const edge = Math.min(20, rect.height * 0.25);
      if (relY < edge) {
        wrap.classList.add("is-drop-before");
      } else if (isCollapsed && relY > rect.height - edge) {
        wrap.classList.add("is-drop-after");
      } else {
        wrap.classList.add("is-drop-inside");
      }
    } else {
      const before = relY < rect.height / 2;
      wrap.classList.toggle("is-drop-before", before);
      wrap.classList.toggle("is-drop-after", !before);
    }
  });

  wrap.addEventListener("drop", async (e) => {
    if (isFileDragEvent(e)) {
      e.preventDefault();
      e.stopPropagation();
      clearDropIndicators();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length && (await attachDocumentFiles(files, group.id, avatarId))) {
        patchGroup(group.id, { collapsed: false }, avatarId);
        onStructuralChange?.();
      }
      return;
    }

    if (!activeDrag || activeDrag.id === group.id) return;
    e.preventDefault();
    e.stopPropagation();

    const dropBefore = wrap.classList.contains("is-drop-before");
    const dropAfter = wrap.classList.contains("is-drop-after");
    const drag = activeDrag;
    activeDrag = null;
    clearDropIndicators();

    if (drag.kind === "group") {
      reorderBlock(
        drag.id,
        group.id,
        dropBefore ? "before" : "after",
        avatarId
      );
    } else if (dropBefore || dropAfter) {
      moveItemToLocation(
        drag.id,
        {
          targetGroupId: null,
          targetBlockId: group.id,
          position: dropBefore ? "before" : "after",
        },
        avatarId
      );
    } else {
      moveItemToLocation(drag.id, { targetGroupId: group.id }, avatarId);
      patchGroup(group.id, { collapsed: false }, avatarId);
    }
    onStructuralChange?.();
  });

  return wrap;
}

/**
 * Create the redesigned Additional Descriptions & Documents component.
 * Supports both SillyBunny staging's native `.ds-pref-group` embedded mode
 * and upstream SillyTavern's standalone `.pme-card` mode.
 *
 * @param {{ getAvatarId?: () => string | null, embedded?: boolean }} [opts]
 */
export function createAdditionalDescriptionsCard({
  getAvatarId = () => null,
  embedded = false,
} = {}) {
  let collapsed = false;

  const root = embedded
    ? el("section", "sb-editor-section pme-sb-section pme-additional")
    : el("div", "pme-card pme-additional");
  if (embedded) root.dataset.sbSection = "pme-additional";

  const subtitleEl = el(
    "p",
    embedded ? "ds-pref-group-subtitle pme-sb-subtitle" : "pme-active-tokens text_muted"
  );
  subtitleEl.title = t`Tokens added to every prompt by the blocks and documents active in the current chat.`;

  const toolbar = el("div", "pme-toolbar");

  const addBtn = el("button", "pme-btn pme-btn-subtle pme-add-btn");
  addBtn.type = "button";
  addBtn.title = t`Add text block`;
  addBtn.innerHTML = `<i class="fa-solid fa-plus"></i><span>${t`Item`}</span>`;

  const addGroupBtn = el("button", "pme-btn pme-btn-subtle pme-add-group-btn");
  addGroupBtn.type = "button";
  addGroupBtn.title = t`Add group`;
  addGroupBtn.innerHTML = `<i class="fa-solid fa-folder-plus"></i><span>${t`Group`}</span>`;

  const attachBtn = el("button", "pme-btn pme-btn-subtle pme-attach-btn");
  attachBtn.type = "button";
  attachBtn.title = t`Attach document (or drag & drop files below)`;
  attachBtn.innerHTML = `<i class="fa-solid fa-file-arrow-up"></i><span>${t`Document`}</span>`;

  const previewBtn = el("button", "pme-btn pme-btn-subtle pme-preview-btn");
  previewBtn.type = "button";
  previewBtn.title = t`Preview exact assembled persona prompt and total tokens`;
  previewBtn.innerHTML = `<i class="fa-solid fa-eye"></i><span>${t`Preview`}</span>`;

  const fullscreenBtn = el("button", "pme-icon-action");
  fullscreenBtn.type = "button";
  fullscreenBtn.title = t`Open fullscreen editor`;
  fullscreenBtn.setAttribute("aria-label", t`Open fullscreen editor`);
  fullscreenBtn.innerHTML =
    '<i class="fa-solid fa-up-right-and-down-left-from-center"></i>';

  toolbar.append(addBtn, addGroupBtn, attachBtn, previewBtn, fullscreenBtn);

  let collapseBtn = /** @type {HTMLButtonElement|null} */ (null);
  const body = el(
    "div",
    embedded ? "ds-pref-group pme-additional-group" : "pme-additional-body"
  );
  if (embedded) body.setAttribute("role", "group");

  if (embedded) {
    const header = el("div", "ds-pref-group-header pme-sb-group-header");
    const heading = el("h3", "ds-pref-group-heading", t`Additional Descriptions`);
    header.append(heading, subtitleEl);
    root.append(header, body);
    body.appendChild(toolbar);
  } else {
    const header = el("div", "pme-card-title-row");
    const titleWrap = el("div", "pme-card-title");
    titleWrap.appendChild(el("span", "", t`Additional Descriptions`));
    titleWrap.appendChild(subtitleEl);
    header.appendChild(titleWrap);

    const headerActions = el("div", "pme-actions");
    collapseBtn = el("button", "pme-icon-action");
    collapseBtn.type = "button";
    collapseBtn.title = t`Collapse`;
    collapseBtn.innerHTML = '<i class="fa-solid fa-chevron-up"></i>';
    headerActions.appendChild(collapseBtn);
    header.appendChild(headerActions);
    root.append(header, body);
    body.appendChild(toolbar);
  }

  const list = el("div", "pme-add-list");
  body.appendChild(list);

  // Drop-zone feedback overlay for OS document drags
  const dropOverlay = el("div", "pme-drop-overlay displayNone");
  dropOverlay.innerHTML = `<i class="fa-solid fa-file-arrow-up"></i><span>${t`Drop document(s) to attach`}</span>`;
  body.appendChild(dropOverlay);

  let activeTokensTimer = /** @type {number|undefined} */ (undefined);
  const refreshActiveTokens = () => {
    if (activeTokensTimer) window.clearTimeout(activeTokensTimer);
    activeTokensTimer = window.setTimeout(async () => {
      activeTokensTimer = undefined;
      try {
        const avatarId = getAvatarId();
        const blocks = listBlocks(avatarId);
        let activeCount = 0;
        for (const b of blocks) {
          if (b.type === "item") {
            if (evaluateEntityStatus(b).active && String(b.text ?? "").trim()) {
              activeCount++;
            }
          } else if (b.type === "group" && evaluateEntityStatus(b).active) {
            for (const it of b.items ?? []) {
              if (
                evaluateEntityStatus(it).active &&
                String(it.text ?? "").trim()
              ) {
                activeCount++;
              }
            }
          }
        }
        const text = getActiveAdditionsText(avatarId);
        const count = text ? await getTokenCountAsync(text) : 0;
        subtitleEl.textContent = blocks.length
          ? t`${activeCount} active · ${count} tokens`
          : t`Modular text blocks, groups, and documents`;
      } catch {
        subtitleEl.textContent = "";
      }
    }, 220);
  };

  function renderInto(targetList, { onExternalSync } = {}) {
    closeOverflowMenu();
    targetList.innerHTML = "";
    const avatarId = getAvatarId();
    const blocks = listBlocks(avatarId);
    const groups = blocks.filter((b) => b.type === "group");

    const onStructuralChange = () => {
      render();
      onExternalSync?.();
    };
    const onContentChanged = () => {
      refreshActiveTokens();
    };

    if (!blocks?.length) {
      const empty = el("div", "pme-empty-state text_muted");
      empty.innerHTML = `<i class="fa-regular fa-note-sticky"></i><span>${t`No additional descriptions yet. Add an item, create a group, or drop documents here.`}</span>`;
      targetList.appendChild(empty);
      return;
    }

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const canMoveUp = i > 0;
      const canMoveDown = i < blocks.length - 1;
      if (block.type === "item") {
        targetList.appendChild(
          renderItem(block, {
            avatarId,
            groupId: null,
            groups,
            onStructuralChange,
            onContentChanged,
            canMoveUp,
            canMoveDown,
            onMoveUp: () => moveBlock(block.id, -1, avatarId),
            onMoveDown: () => moveBlock(block.id, +1, avatarId),
          })
        );
      } else if (block.type === "group") {
        targetList.appendChild(
          renderGroup(block, {
            avatarId,
            groups,
            onStructuralChange,
            onContentChanged,
            canMoveUp,
            canMoveDown,
            onMoveUp: () => moveBlock(block.id, -1, avatarId),
            onMoveDown: () => moveBlock(block.id, +1, avatarId),
          })
        );
      }
    }
  }

  function render() {
    refreshActiveTokens();
    renderInto(list);
  }

  // Allow dropping a group's item onto the top-level list background to move it out to top level,
  // and allow dropping OS files onto the card body to attach documents.
  let fileDragDepth = 0;
  body.addEventListener("dragenter", (e) => {
    if (!isFileDragEvent(e)) return;
    fileDragDepth++;
    setHidden(dropOverlay, false);
    body.classList.add("is-file-drop-target");
  });
  body.addEventListener("dragleave", (e) => {
    if (!isFileDragEvent(e)) return;
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (fileDragDepth === 0) {
      setHidden(dropOverlay, true);
      body.classList.remove("is-file-drop-target");
    }
  });
  body.addEventListener("dragover", (e) => {
    if (isFileDragEvent(e)) {
      e.preventDefault();
      return;
    }
    if (activeDrag && activeDrag.kind === "item" && activeDrag.groupId) {
      e.preventDefault();
    }
  });
  body.addEventListener("drop", async (e) => {
    if (isFileDragEvent(e)) {
      e.preventDefault();
      fileDragDepth = 0;
      setHidden(dropOverlay, true);
      clearDropIndicators();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length && (await attachDocumentFiles(files, null, getAvatarId()))) {
        render();
      }
      return;
    }
    if (activeDrag && activeDrag.kind === "item" && activeDrag.groupId) {
      e.preventDefault();
      const drag = activeDrag;
      activeDrag = null;
      clearDropIndicators();
      moveItemToLocation(drag.id, { targetGroupId: null }, getAvatarId());
      render();
    }
  });

  addBtn.addEventListener("click", () => {
    addItem(getAvatarId());
    render();
  });

  addGroupBtn.addEventListener("click", () => {
    addGroup("", getAvatarId());
    render();
  });

  attachBtn.addEventListener("click", async () => {
    if (await pickAndAttachDocuments(null, getAvatarId())) render();
  });

  previewBtn.addEventListener("click", () => {
    void openPromptPreviewModal(getAvatarId());
  });

  function syncCollapsed() {
    if (embedded) return;
    setHidden(body, collapsed);
    root.classList.toggle("pme-collapsed", collapsed);
    if (collapseBtn) {
      collapseBtn.title = collapsed ? t`Expand` : t`Collapse`;
      collapseBtn.innerHTML = collapsed
        ? '<i class="fa-solid fa-chevron-down"></i>'
        : '<i class="fa-solid fa-chevron-up"></i>';
    }
  }

  collapseBtn?.addEventListener("click", () => {
    collapsed = !collapsed;
    syncCollapsed();
  });

  fullscreenBtn.addEventListener("click", async () => {
    const wrapper = el("div", "pme-additional-fullscreen");
    const popupHeader = el("div", "pme-preview-header");
    popupHeader.appendChild(
      el("div", "pme-preview-title", t`Additional Descriptions`)
    );

    const popupToolbar = el("div", "pme-toolbar");
    const editor = el("div", "pme-add-list");

    const renderPopup = () => {
      renderInto(editor, { onExternalSync: renderPopup });
    };

    const makeToolbarBtn = (iconClass, label, onClick) => {
      const b = el("button", "pme-btn pme-btn-subtle");
      b.type = "button";
      b.innerHTML = `<i class="fa-solid ${iconClass}"></i><span>${label}</span>`;
      b.addEventListener("click", onClick);
      return b;
    };

    popupToolbar.append(
      makeToolbarBtn("fa-plus", t`Item`, () => {
        addItem(getAvatarId());
        renderPopup();
        render();
      }),
      makeToolbarBtn("fa-folder-plus", t`Group`, () => {
        addGroup("", getAvatarId());
        renderPopup();
        render();
      }),
      makeToolbarBtn("fa-file-arrow-up", t`Document`, async () => {
        if (!(await pickAndAttachDocuments(null, getAvatarId()))) return;
        renderPopup();
        render();
      }),
      makeToolbarBtn("fa-eye", t`Preview`, () => {
        void openPromptPreviewModal(getAvatarId());
      })
    );

    popupHeader.appendChild(popupToolbar);
    wrapper.append(popupHeader, editor);
    renderPopup();

    await callGenericPopup(wrapper, POPUP_TYPE.TEXT, "", {
      wide: true,
      large: true,
      allowVerticalScrolling: true,
    });
    render();
  });

  return {
    el: root,
    mount() {
      render();
      syncCollapsed();
    },
    update() {
      render();
      syncCollapsed();
    },
    refreshTokensOnly() {
      refreshActiveTokens();
    },
    destroy() {
      if (activeTokensTimer) {
        window.clearTimeout(activeTokensTimer);
        activeTokensTimer = undefined;
      }
      closeOverflowMenu();
    },
  };
}
