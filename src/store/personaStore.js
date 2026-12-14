import { eventSource, event_types, saveSettingsDebounced } from "/script.js";
import {
  power_user,
  persona_description_positions,
} from "/scripts/power-user.js";
import { PME } from "../core/constants.js";
import {
  getOrCreatePersonaDescriptor,
  user_avatar,
} from "/scripts/personas.js";

/**
 * Metadata of a document item (text was extracted from an uploaded file).
 * @typedef {object} PmeDocMeta
 * @property {string} fileName
 * @property {number} size Original file size in bytes
 * @property {number} importedAt Unix ms
 * @property {boolean} labelEnabled Wrap the text in `labelTemplate` in the prompt
 * @property {string} labelTemplate Supports {{NAME}} and {{CONTENT}}
 */

/**
 * @typedef {object} PmeItem
 * @property {string} id
 * @property {string} title
 * @property {string} text
 * @property {boolean} enabled
 * @property {boolean} collapsed
 * @property {"text"|"document"} [kind] Missing means "text"
 * @property {PmeDocMeta} [doc] Only for kind === "document"
 * @property {{advancedOpen?: boolean, connections?: {enabled?: boolean, chats?: string[], characters?: string[]}, match?: {enabled?: boolean, query?: string}}} [adv]
 */

/**
 * @typedef {object} PmeGroup
 * @property {string} id
 * @property {string} title
 * @property {boolean} enabled
 * @property {boolean} collapsed
 * @property {PmeItem[]} items
 * @property {{advancedOpen?: boolean, connections?: {enabled?: boolean, chats?: string[], characters?: string[]}, match?: {enabled?: boolean, query?: string}}} [adv]
 */

/**
 * @typedef {(
 *   | ({type: "item"} & PmeItem)
 *   | ({type: "group"} & PmeGroup)
 * )} PmeBlock
 */

/**
 * @typedef {object} PmeData
 * @property {number} version
 * @property {PmeBlock[]} blocks
 * @property {{wrapperEnabled:boolean, wrapperTemplate:string, additionalJoiner:string}} settings
 */

// Clean start: no migrations (dev stage)
const SCHEMA_VERSION = 1;

const DEFAULT_SETTINGS = Object.freeze({
  wrapperEnabled: false,
  wrapperTemplate: "<tag>{{PROMPT}}</tag>",
  additionalJoiner: "\\n\\n",
});

const DEFAULT_ADV = Object.freeze({
  advancedOpen: false,
  connections: { enabled: false, chats: [], characters: [] },
  match: { enabled: false, query: "" },
});

let saveTimer = /** @type {number|undefined} */ (undefined);

function scheduleSave() {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    saveSettingsDebounced();
  }, 200);
}

function makeId() {
  // Keep it short & portable (no crypto requirement)
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function makeDefaultAdv() {
  // Avoid relying on structuredClone availability.
  return {
    advancedOpen: false,
    connections: { enabled: false, chats: [], characters: [] },
    match: { enabled: false, query: "" },
  };
}

/**
 * @param {any} target
 */
function normalizeAdv(target) {
  if (!target || typeof target !== "object") return;
  target.adv ??= {};
  if (typeof target.adv !== "object") target.adv = {};

  if (typeof target.adv.advancedOpen !== "boolean")
    target.adv.advancedOpen = DEFAULT_ADV.advancedOpen;

  target.adv.connections ??= {};
  if (typeof target.adv.connections !== "object") target.adv.connections = {};
  if (typeof target.adv.connections.enabled !== "boolean")
    target.adv.connections.enabled = DEFAULT_ADV.connections.enabled;
  if (!Array.isArray(target.adv.connections.chats))
    target.adv.connections.chats = [];
  if (!Array.isArray(target.adv.connections.characters))
    target.adv.connections.characters = [];
  target.adv.connections.chats = target.adv.connections.chats
    .map((x) => String(x ?? "").trim())
    .filter(Boolean);
  target.adv.connections.characters = target.adv.connections.characters
    .map((x) => String(x ?? "").trim())
    .filter(Boolean);

  target.adv.match ??= {};
  if (typeof target.adv.match !== "object") target.adv.match = {};
  if (typeof target.adv.match.enabled !== "boolean")
    target.adv.match.enabled = DEFAULT_ADV.match.enabled;
  if (typeof target.adv.match.query !== "string")
    target.adv.match.query = DEFAULT_ADV.match.query;
}

/**
 * @param {any} item
 */
function normalizeItemKind(item) {
  if (item.kind !== "document") {
    delete item.kind;
    delete item.doc;
    return;
  }
  item.doc ??= {};
  if (typeof item.doc !== "object") item.doc = {};
  item.doc.fileName = String(item.doc.fileName ?? item.title ?? "");
  item.doc.size = Number(item.doc.size) || 0;
  item.doc.importedAt = Number(item.doc.importedAt) || 0;
  if (typeof item.doc.labelEnabled !== "boolean") item.doc.labelEnabled = true;
  if (typeof item.doc.labelTemplate !== "string")
    item.doc.labelTemplate = PME.documents.defaultLabelTemplate;
}

/**
 * Returns (and initializes) the SillyTavern/SillyBunny persona descriptor for
 * the given avatarId, or for the active persona when avatarId is omitted/null.
 *
 * @param {string|null} [avatarId]
 * @returns {any}
 */
export function getPersonaDescriptorFor(avatarId = null) {
  const id = String(avatarId ?? "").trim();
  if (!id || id === String(user_avatar ?? "").trim()) {
    return getOrCreatePersonaDescriptor();
  }
  power_user.persona_descriptions ??= {};
  if (
    !power_user.persona_descriptions[id] ||
    typeof power_user.persona_descriptions[id] !== "object"
  ) {
    power_user.persona_descriptions[id] = {
      description: "",
      position: persona_description_positions.IN_PROMPT,
      depth: 2,
      role: 0,
      lorebook: "",
      title: "",
    };
  }
  return power_user.persona_descriptions[id];
}

/**
 * Returns (and initializes) PME storage for a persona (active persona if omitted).
 * @param {string|null} [avatarId]
 * @returns {PmeData}
 */
export function getPmeData(avatarId = null) {
  // Ensure base persona descriptor exists
  const descriptor = getPersonaDescriptorFor(avatarId);
  if (!descriptor.pme || typeof descriptor.pme !== "object") {
    descriptor.pme = { version: SCHEMA_VERSION, blocks: [] };
  }

  descriptor.pme.version = SCHEMA_VERSION;
  descriptor.pme.blocks ??= [];
  descriptor.pme.settings ??= {};
  if (typeof descriptor.pme.settings !== "object") descriptor.pme.settings = {};
  if (typeof descriptor.pme.settings.wrapperEnabled !== "boolean")
    descriptor.pme.settings.wrapperEnabled = DEFAULT_SETTINGS.wrapperEnabled;
  if (typeof descriptor.pme.settings.wrapperTemplate !== "string")
    descriptor.pme.settings.wrapperTemplate = DEFAULT_SETTINGS.wrapperTemplate;
  if (typeof descriptor.pme.settings.additionalJoiner !== "string")
    descriptor.pme.settings.additionalJoiner =
      DEFAULT_SETTINGS.additionalJoiner;

  // Normalize blocks (defensive)
  for (const b of descriptor.pme.blocks) {
    if (b?.type === "item") {
      b.id = String(b.id ?? "").trim() || makeId();
      b.title = String(b.title ?? "").trim() || "Item";
      b.text = String(b.text ?? "");
      b.enabled = b.enabled ?? true;
      b.collapsed = b.collapsed ?? false;
      normalizeAdv(b);
      normalizeItemKind(b);
    } else if (b?.type === "group") {
      b.id = String(b.id ?? "").trim() || makeId();
      b.title = String(b.title ?? "").trim() || "Group";
      b.enabled = b.enabled ?? true;
      b.collapsed = b.collapsed ?? false;
      b.items ??= [];
      normalizeAdv(b);
      for (const it of b.items) {
        it.id = String(it.id ?? "").trim() || makeId();
        it.title = String(it.title ?? "").trim() || "Item";
        it.text = String(it.text ?? "");
        it.enabled = it.enabled ?? true;
        it.collapsed = it.collapsed ?? false;
        normalizeAdv(it);
        normalizeItemKind(it);
      }
    }
  }

  return /** @type {PmeData} */ (descriptor.pme);
}

export function savePmeData() {
  scheduleSave();
}

/**
 * Persona-scoped PME UI/prompt settings.
 * Stored at `power_user.persona_descriptions[avatarId].pme.settings`.
 * @param {string|null} [avatarId]
 */
export function getPmeSettings(avatarId = null) {
  return getPmeData(avatarId).settings;
}

/**
 * @param {Partial<{wrapperEnabled:boolean, wrapperTemplate:string, additionalJoiner:string}>} patch
 * @param {string|null} [avatarId]
 */
export function patchPmeSettings(patch, avatarId = null) {
  Object.assign(getPmeSettings(avatarId), patch);
  savePmeData();
}

/**
 * Ensure `descriptor.pme.linkedToNative` and `descriptor.pme.local` exist.
 * @param {any} descriptor
 */
function ensureLocalBase(descriptor) {
  descriptor.pme ??= { version: SCHEMA_VERSION, blocks: [] };
  if (typeof descriptor.pme !== "object") {
    descriptor.pme = { version: SCHEMA_VERSION, blocks: [] };
  }
  if (typeof descriptor.pme.linkedToNative !== "boolean") {
    descriptor.pme.linkedToNative = true;
  }
  descriptor.pme.local ??= {};
  if (typeof descriptor.pme.local !== "object") descriptor.pme.local = {};
  descriptor.pme.local.description ??= "";
  descriptor.pme.local.position ??= persona_description_positions.IN_PROMPT;
  descriptor.pme.local.depth ??= 2;
  descriptor.pme.local.role ??= 0;
}

/**
 * Read the linked/unlinked base description state for any persona.
 * @param {string|null} [avatarId]
 */
export function getPersonaLinkState(avatarId = null) {
  const descriptor = getPersonaDescriptorFor(avatarId);
  ensureLocalBase(descriptor);
  const id = String(avatarId ?? "").trim();
  const isCurrent = !id || id === String(user_avatar ?? "").trim();

  return {
    linked: descriptor.pme.linkedToNative !== false,
    local: {
      description: String(descriptor.pme.local.description ?? ""),
      position: Number(
        descriptor.pme.local.position ?? persona_description_positions.IN_PROMPT
      ),
      depth: Number(descriptor.pme.local.depth ?? 2),
      role: Number(descriptor.pme.local.role ?? 0),
    },
    nativeBase: {
      description: String(
        descriptor.description ?? (isCurrent ? power_user.persona_description : "") ?? ""
      ),
      position: Number(
        descriptor.position ??
          (isCurrent ? power_user.persona_description_position : undefined) ??
          persona_description_positions.IN_PROMPT
      ),
      depth: Number(
        descriptor.depth ??
          (isCurrent ? power_user.persona_description_depth : undefined) ??
          2
      ),
      role: Number(
        descriptor.role ??
          (isCurrent ? power_user.persona_description_role : undefined) ??
          0
      ),
    },
  };
}

/**
 * Toggle whether a persona uses a separate extended base description (unlinked)
 * or stays synced with the host persona's native base description.
 *
 * @param {boolean} unlinked
 * @param {{ strategy?: "snapshot" | "use_original" | "use_extended" }} [options]
 * @param {string|null} [avatarId]
 */
export function setPersonaUnlinked(
  unlinked,
  { strategy = "snapshot" } = {},
  avatarId = null
) {
  const descriptor = getPersonaDescriptorFor(avatarId);
  ensureLocalBase(descriptor);
  const state = getPersonaLinkState(avatarId);

  if (unlinked) {
    if (strategy === "snapshot" || !descriptor.pme.local.description) {
      descriptor.pme.local.description = state.nativeBase.description;
      descriptor.pme.local.position = state.nativeBase.position;
      descriptor.pme.local.depth = state.nativeBase.depth;
      descriptor.pme.local.role = state.nativeBase.role;
    }
    descriptor.pme.linkedToNative = false;
    savePmeData();
    return;
  }

  if (strategy === "use_extended") {
    descriptor.description = String(descriptor.pme.local.description ?? "");
    descriptor.position = Number(descriptor.pme.local.position);
    descriptor.depth = Number(descriptor.pme.local.depth);
    descriptor.role = Number(descriptor.pme.local.role);

    const id = String(avatarId ?? "").trim();
    const isCurrent = !id || id === String(user_avatar ?? "").trim();
    if (isCurrent) {
      // Also write through native controls if present so the host recomposes Scenario Notes.
      const nativePairs = [
        ["persona_description", descriptor.description],
        ["persona_description_position", descriptor.position],
        ["persona_depth_value", descriptor.depth],
        ["persona_depth_role", descriptor.role],
      ];
      let wroteViaNative = false;
      for (const [elId, val] of nativePairs) {
        const node = document.getElementById(elId);
        if (node && typeof $ === "function") {
          // eslint-disable-next-line no-undef
          $(node).val(String(val)).trigger("input");
          wroteViaNative = true;
        }
      }
      if (!wroteViaNative) {
        power_user.persona_description = descriptor.description;
        power_user.persona_description_position = descriptor.position;
        power_user.persona_description_depth = descriptor.depth;
        power_user.persona_description_role = descriptor.role;
      }
    }
  } else {
    descriptor.pme.local.description = state.nativeBase.description;
    descriptor.pme.local.position = state.nativeBase.position;
    descriptor.pme.local.depth = state.nativeBase.depth;
    descriptor.pme.local.role = state.nativeBase.role;
  }

  descriptor.pme.linkedToNative = true;
  savePmeData();
}

/**
 * Patch fields of the unlinked local base description.
 * @param {Partial<{description:string, position:number, depth:number, role:number}>} patch
 * @param {string|null} [avatarId]
 */
export function patchLocalBase(patch, avatarId = null) {
  const descriptor = getPersonaDescriptorFor(avatarId);
  ensureLocalBase(descriptor);
  Object.assign(descriptor.pme.local, patch);
  savePmeData();
}

/**
 * Blocks are ordered and MUST NOT be auto-sorted.
 * @param {string|null} [avatarId]
 * @returns {PmeBlock[]}
 */
export function listBlocks(avatarId = null) {
  return getPmeData(avatarId).blocks;
}

/**
 * @param {string|null} [avatarId]
 * @returns {PmeBlock}
 */
export function addItem(avatarId = null) {
  const data = getPmeData(avatarId);
  const block = {
    type: "item",
    id: makeId(),
    title: `Item ${data.blocks.filter((b) => b.type === "item").length + 1}`,
    text: "",
    enabled: true,
    collapsed: false,
    adv: makeDefaultAdv(),
  };
  data.blocks.push(block);
  savePmeData();
  return block;
}

/**
 * @param {string} [title]
 * @param {string|null} [avatarId]
 * @returns {PmeBlock}
 */
export function addGroup(title = "", avatarId = null) {
  const data = getPmeData(avatarId);
  const block = {
    type: "group",
    id: makeId(),
    title:
      String(title ?? "").trim() ||
      `Group ${data.blocks.filter((b) => b.type === "group").length + 1}`,
    enabled: true,
    collapsed: false,
    items: [],
    adv: makeDefaultAdv(),
  };
  data.blocks.push(block);
  savePmeData();
  return block;
}

/**
 * @param {string} id
 * @param {Partial<PmeGroup>} patch
 * @param {string|null} [avatarId]
 */
export function patchGroup(id, patch, avatarId = null) {
  const data = getPmeData(avatarId);
  const group = data.blocks.find((b) => b.type === "group" && b.id === id);
  if (!group) return;
  // Mutate in place: rendered UI closures keep a reference to this object,
  // replacing it would make later patches start from stale data.
  Object.assign(group, patch, { type: "group" });
  group.items ??= [];
  savePmeData();
}

/**
 * @param {string} id
 * @param {string|null} [avatarId]
 */
export function removeGroup(id, avatarId = null) {
  const data = getPmeData(avatarId);
  data.blocks = data.blocks.filter((b) => !(b.type === "group" && b.id === id));
  savePmeData();
}

/**
 * @param {string} id
 * @param {Partial<PmeItem>} patch
 * @param {string|null} [avatarId]
 */
export function patchItem(id, patch, avatarId = null) {
  const data = getPmeData(avatarId);
  for (const b of data.blocks) {
    if (b.type === "item" && b.id === id) {
      Object.assign(b, patch);
      savePmeData();
      return;
    }
    if (b.type === "group") {
      const it = (b.items ?? []).find((x) => x.id === id);
      if (!it) continue;
      Object.assign(it, patch);
      savePmeData();
      return;
    }
  }
}

/**
 * @param {string} id
 * @param {string|null} [avatarId]
 */
export function removeItem(id, avatarId = null) {
  const data = getPmeData(avatarId);
  data.blocks = data.blocks.filter((b) => !(b.type === "item" && b.id === id));
  for (const b of data.blocks) {
    if (b.type !== "group") continue;
    b.items = (b.items ?? []).filter((x) => x.id !== id);
  }
  savePmeData();
}

/**
 * @param {string} groupId
 * @param {string|null} [avatarId]
 * @returns {PmeItem|null}
 */
export function addItemToGroup(groupId, avatarId = null) {
  const data = getPmeData(avatarId);
  const group = data.blocks.find((b) => b.type === "group" && b.id === groupId);
  if (!group || group.type !== "group") return null;
  group.items ??= [];
  const item = {
    id: makeId(),
    title: `Item ${group.items.length + 1}`,
    text: "",
    enabled: true,
    collapsed: false,
    adv: makeDefaultAdv(),
  };
  group.items.push(item);
  savePmeData();
  return item;
}

/**
 * Move a top-level block (item or group) by delta (-1 up, +1 down).
 * @param {string} id
 * @param {number} delta
 * @param {string|null} [avatarId]
 */
export function moveBlock(id, delta, avatarId = null) {
  const data = getPmeData(avatarId);
  const idx = data.blocks.findIndex((b) => String(b?.id) === String(id));
  if (idx === -1) return;
  const next = idx + (delta < 0 ? -1 : 1);
  if (next < 0 || next >= data.blocks.length) return;
  const tmp = data.blocks[idx];
  data.blocks[idx] = data.blocks[next];
  data.blocks[next] = tmp;
  savePmeData();
}

/**
 * Move an item within a group by delta (-1 up, +1 down).
 * @param {string} groupId
 * @param {string} itemId
 * @param {number} delta
 * @param {string|null} [avatarId]
 */
export function moveItemInGroup(groupId, itemId, delta, avatarId = null) {
  const data = getPmeData(avatarId);
  const group = data.blocks.find((b) => b.type === "group" && b.id === groupId);
  if (!group || group.type !== "group") return;
  group.items ??= [];
  const idx = group.items.findIndex((it) => String(it?.id) === String(itemId));
  if (idx === -1) return;
  const next = idx + (delta < 0 ? -1 : 1);
  if (next < 0 || next >= group.items.length) return;
  const tmp = group.items[idx];
  group.items[idx] = group.items[next];
  group.items[next] = tmp;
  savePmeData();
}

/**
 * Reorder a top-level block (group or item) relative to another top-level block.
 * @param {string} sourceBlockId
 * @param {string} targetBlockId
 * @param {"before"|"after"} position
 * @param {string|null} [avatarId]
 */
export function reorderBlock(
  sourceBlockId,
  targetBlockId,
  position = "before",
  avatarId = null
) {
  if (!sourceBlockId || !targetBlockId || sourceBlockId === targetBlockId) return;
  const data = getPmeData(avatarId);
  const fromIdx = data.blocks.findIndex((b) => b?.id === sourceBlockId);
  if (fromIdx === -1) return;
  const [moved] = data.blocks.splice(fromIdx, 1);
  let toIdx = data.blocks.findIndex((b) => b?.id === targetBlockId);
  if (toIdx === -1) {
    data.blocks.splice(fromIdx, 0, moved);
    return;
  }
  if (position === "after") toIdx += 1;
  data.blocks.splice(toIdx, 0, moved);
  savePmeData();
}

/**
 * Move any item (top-level or inside a group) to a new destination:
 * - targetGroupId = null: places item at top level (before/after targetBlockId, or at end).
 * - targetGroupId = string: places item inside that group (before/after targetItemId, or at end).
 *
 * @param {string} itemId
 * @param {{ targetGroupId?: string|null, targetBlockId?: string|null, targetItemId?: string|null, position?: "before"|"after" }} dest
 * @param {string|null} [avatarId]
 */
export function moveItemToLocation(itemId, dest = {}, avatarId = null) {
  if (!itemId) return;
  const {
    targetGroupId = null,
    targetBlockId = null,
    targetItemId = null,
    position = "after",
  } = dest;

  if (targetItemId && targetItemId === itemId) return;
  if (!targetGroupId && targetBlockId && targetBlockId === itemId) return;

  const data = getPmeData(avatarId);
  let extracted = null;

  // Locate and remove item from its current container
  const topIdx = data.blocks.findIndex(
    (b) => b?.type === "item" && b.id === itemId
  );
  if (topIdx !== -1) {
    const [removed] = data.blocks.splice(topIdx, 1);
    const { type: _omit, ...rest } = removed;
    extracted = rest;
  } else {
    for (const b of data.blocks) {
      if (b?.type !== "group" || !Array.isArray(b.items)) continue;
      const idx = b.items.findIndex((it) => it?.id === itemId);
      if (idx !== -1) {
        const [removed] = b.items.splice(idx, 1);
        extracted = removed;
        break;
      }
    }
  }

  if (!extracted) return;

  if (targetGroupId) {
    const targetGroup = data.blocks.find(
      (b) => b?.type === "group" && b.id === targetGroupId
    );
    if (!targetGroup) {
      data.blocks.push({ type: "item", ...extracted });
      savePmeData();
      return;
    }
    targetGroup.items ??= [];
    if (targetItemId) {
      let idx = targetGroup.items.findIndex((it) => it?.id === targetItemId);
      if (idx === -1) {
        targetGroup.items.push(extracted);
      } else {
        if (position === "after") idx += 1;
        targetGroup.items.splice(idx, 0, extracted);
      }
    } else {
      targetGroup.items.push(extracted);
    }
    savePmeData();
    return;
  }

  const topBlock = { type: "item", ...extracted };
  if (targetBlockId) {
    let idx = data.blocks.findIndex((b) => b?.id === targetBlockId);
    if (idx === -1) {
      data.blocks.push(topBlock);
    } else {
      if (position === "after") idx += 1;
      data.blocks.splice(idx, 0, topBlock);
    }
  } else {
    data.blocks.push(topBlock);
  }
  savePmeData();
}

/**
 * Duplicate an item (top-level or inside a group) directly after the original.
 * @param {string} itemId
 * @param {string|null} [avatarId]
 * @returns {PmeItem|null}
 */
export function duplicateItem(itemId, avatarId = null) {
  const data = getPmeData(avatarId);
  const topIdx = data.blocks.findIndex(
    (b) => b?.type === "item" && b.id === itemId
  );
  if (topIdx !== -1) {
    const copy = JSON.parse(JSON.stringify(data.blocks[topIdx]));
    copy.id = makeId();
    copy.title = `${copy.title || "Item"} (copy)`;
    data.blocks.splice(topIdx + 1, 0, copy);
    savePmeData();
    return copy;
  }
  for (const b of data.blocks) {
    if (b?.type !== "group" || !Array.isArray(b.items)) continue;
    const idx = b.items.findIndex((it) => it?.id === itemId);
    if (idx === -1) continue;
    const copy = JSON.parse(JSON.stringify(b.items[idx]));
    copy.id = makeId();
    copy.title = `${copy.title || "Item"} (copy)`;
    b.items.splice(idx + 1, 0, copy);
    savePmeData();
    return copy;
  }
  return null;
}

/**
 * Duplicate a group (with fresh IDs for the group and all child items) directly after it.
 * @param {string} groupId
 * @param {string|null} [avatarId]
 * @returns {PmeBlock|null}
 */
export function duplicateGroup(groupId, avatarId = null) {
  const data = getPmeData(avatarId);
  const idx = data.blocks.findIndex(
    (b) => b?.type === "group" && b.id === groupId
  );
  if (idx === -1) return null;
  const copy = JSON.parse(JSON.stringify(data.blocks[idx]));
  copy.id = makeId();
  copy.title = `${copy.title || "Group"} (copy)`;
  copy.items = (copy.items ?? []).map((it) => ({ ...it, id: makeId() }));
  data.blocks.splice(idx + 1, 0, copy);
  savePmeData();
  return copy;
}

/**
 * Add a document item (text already extracted) at the top level or into a group.
 * @param {{title: string, text: string, fileName: string, size: number}} input
 * @param {string|null} [groupId]
 * @param {string|null} [avatarId]
 * @returns {PmeItem|null}
 */
export function addDocument(
  { title, text, fileName, size },
  groupId = null,
  avatarId = null
) {
  const data = getPmeData(avatarId);
  const item = {
    id: makeId(),
    title: String(title ?? "").trim() || String(fileName ?? "") || "Document",
    text: String(text ?? ""),
    enabled: true,
    collapsed: true,
    kind: "document",
    doc: {
      fileName: String(fileName ?? ""),
      size: Number(size) || 0,
      importedAt: Date.now(),
      labelEnabled: true,
      labelTemplate: PME.documents.defaultLabelTemplate,
    },
    adv: makeDefaultAdv(),
  };

  if (groupId) {
    const group = data.blocks.find((b) => b.type === "group" && b.id === groupId);
    if (!group) return null;
    group.items ??= [];
    group.items.push(item);
  } else {
    data.blocks.push({ type: "item", ...item });
  }
  savePmeData();
  return item;
}

/**
 * @param {string} id
 * @param {string|null} [avatarId]
 * @returns {PmeItem|null}
 */
function findItem(id, avatarId = null) {
  for (const b of getPmeData(avatarId).blocks) {
    if (b.type === "item" && b.id === id) return b;
    if (b.type === "group") {
      const it = (b.items ?? []).find((x) => x.id === id);
      if (it) return it;
    }
  }
  return null;
}

/**
 * Replace a document's text with a newly uploaded file, keeping title, rules and label settings.
 * @param {string} id
 * @param {{text: string, fileName: string, size: number}} input
 * @param {string|null} [avatarId]
 */
export function replaceDocument(id, { text, fileName, size }, avatarId = null) {
  const item = findItem(id, avatarId);
  if (!item || item.kind !== "document") return;
  item.text = String(text ?? "");
  Object.assign(item.doc, {
    fileName: String(fileName ?? ""),
    size: Number(size) || 0,
    importedAt: Date.now(),
  });
  savePmeData();
}

/**
 * Turn a document into a regular, editable Additional Description item.
 * The extracted text is kept as-is (without the document label).
 * @param {string} id
 * @param {string|null} [avatarId]
 */
export function convertDocumentToItem(id, avatarId = null) {
  const item = findItem(id, avatarId);
  if (!item || item.kind !== "document") return;
  delete item.kind;
  delete item.doc;
  item.collapsed = false;
  savePmeData();
}

/**
 * SillyTavern's "Duplicate Persona" copies only the core fields, so PME data
 * (Additional Descriptions, documents, linked/unlinked state) was lost on the copy.
 */
export function registerPersonaDuplicateHook() {
  if (!event_types.PERSONA_CREATED) return;
  eventSource.on(event_types.PERSONA_CREATED, (data) => {
    const from = data?.duplicatedFromAvatarId;
    const to = data?.avatarId;
    if (!from || !to || from === to) return;
    const source = power_user.persona_descriptions?.[from]?.pme;
    const target = power_user.persona_descriptions?.[to];
    if (!source || !target || target.pme) return;
    target.pme = JSON.parse(JSON.stringify(source));
    saveSettingsDebounced();
  });
}
