import { t } from "../../../../../../i18n.js";
import { persona_description_positions } from "/scripts/power-user.js";
import { callGenericPopup, POPUP_TYPE } from "/scripts/popup.js";
import { getTokenCountAsync } from "/scripts/tokenizers.js";

import { getFinalPersonaPreview } from "../../injector.js";
import { el } from "./dom.js";

function formatPositionLabel(pos, depth, role) {
  switch (Number(pos)) {
    case persona_description_positions.NONE:
      return t`None (disabled)`;
    case persona_description_positions.IN_PROMPT:
      return t`In Story String / Prompt Manager`;
    case persona_description_positions.TOP_AN:
      return t`Top of Author's Note`;
    case persona_description_positions.BOTTOM_AN:
      return t`Bottom of Author's Note`;
    case persona_description_positions.AT_DEPTH: {
      const roleName =
        Number(role) === 1
          ? t`User`
          : Number(role) === 2
            ? t`Assistant`
            : t`System`;
      return t`In-chat @ Depth ${depth} (${roleName})`;
    }
    default:
      return String(pos);
  }
}

/**
 * Opens a modal inspecting the exact assembled persona prompt that PME will
 * inject for the current chat/character, with active block breakdown and total tokens.
 *
 * @param {string|null} [avatarId]
 */
export async function openPromptPreviewModal(avatarId = null) {
  const preview = getFinalPersonaPreview(avatarId);

  const root = el("div", "pme-preview-modal");

  // Header & meta stats
  const header = el("div", "pme-preview-header");
  const titleWrap = el("div", "pme-preview-title-wrap");
  titleWrap.appendChild(
    el("div", "pme-preview-title", t`Final Persona Prompt Preview`)
  );
  titleWrap.appendChild(
    el(
      "div",
      "pme-preview-subtitle text_muted",
      formatPositionLabel(
        preview.finalPosition,
        preview.finalDepth,
        preview.finalRole
      )
    )
  );
  header.appendChild(titleWrap);

  const copyBtn = el("button", "pme-btn pme-btn-secondary");
  copyBtn.type = "button";
  copyBtn.innerHTML = `<i class="fa-solid fa-copy"></i><span>${t`Copy`}</span>`;
  copyBtn.disabled = !preview.finalText;
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(preview.finalText);
      toastr?.success?.(t`Copied final persona prompt to clipboard`);
    } catch {
      toastr?.warning?.(t`Could not copy to clipboard`);
    }
  });
  header.appendChild(copyBtn);
  root.appendChild(header);

  // Contextual notices
  if (!preview.extensionEnabled) {
    root.appendChild(
      el(
        "div",
        "pme-preview-banner is-warn",
        t`Persona Management Extended is currently disabled in Extension Settings. Additional Descriptions will not be injected.`
      )
    );
  } else if (preview.finalPosition === persona_description_positions.NONE) {
    root.appendChild(
      el(
        "div",
        "pme-preview-banner is-warn",
        t`Persona Description position is set to "None (disabled)". Nothing will be injected into prompts.`
      )
    );
  } else if (!preview.isCurrentPersona) {
    root.appendChild(
      el(
        "div",
        "pme-preview-banner is-info",
        t`Previewing how this persona would assemble against the currently open chat and character.`
      )
    );
  }

  // Stats strip
  const stats = el("div", "pme-preview-stats");
  const totalTokensPill = el("span", "pme-pill pme-pill-accent", t`Total: … tokens`);
  stats.appendChild(totalTokensPill);

  const blocksCount = preview.activeEntries.length;
  stats.appendChild(
    el(
      "span",
      "pme-pill",
      t`Active additions: ${blocksCount}`
    )
  );

  if (preview.wrapperEnabled) {
    stats.appendChild(el("span", "pme-pill pme-pill-info", t`Wrapper ON`));
  }
  if (!preview.linked) {
    stats.appendChild(el("span", "pme-pill pme-pill-warn", t`Custom Base`));
  }
  root.appendChild(stats);

  // Active sources breakdown
  const breakdownWrap = el("div", "pme-preview-breakdown");
  breakdownWrap.appendChild(
    el("div", "pme-preview-section-label", t`Included in order`)
  );

  const chipRow = el("div", "pme-preview-chips");
  if (preview.baseText.trim()) {
    chipRow.appendChild(
      el(
        "span",
        "pme-preview-source-chip is-base",
        preview.linked ? t`Base Description` : t`Extended Base Description`
      )
    );
  }
  if (preview.hostAppendedText.trim()) {
    chipRow.appendChild(
      el("span", "pme-preview-source-chip is-host", t`Scenario Notes`)
    );
  }
  for (const entry of preview.activeEntries) {
    const label = entry.groupTitle
      ? `${entry.groupTitle} / ${entry.title}`
      : entry.title;
    const chip = el(
      "span",
      `pme-preview-source-chip${
        entry.kind === "document" ? " is-doc" : ""
      }${entry.auto ? " is-auto" : ""}`
    );
    const ic = el(
      "i",
      `fa-solid ${entry.kind === "document" ? "fa-file-lines" : "fa-align-left"}`
    );
    ic.setAttribute("aria-hidden", "true");
    chip.appendChild(ic);
    chip.appendChild(el("span", "", label || t`Untitled`));
    if (entry.auto) {
      chip.appendChild(el("span", "pme-chip-mini-tag", t`AUTO`));
    }
    chipRow.appendChild(chip);
  }
  if (!chipRow.childElementCount) {
    chipRow.appendChild(
      el("span", "text_muted", t`Nothing active for this persona.`)
    );
  }
  breakdownWrap.appendChild(chipRow);
  root.appendChild(breakdownWrap);

  // Prompt text output
  const outputLabel = el("div", "pme-preview-section-label", t`Assembled Prompt`);
  root.appendChild(outputLabel);

  const pre = el("pre", "pme-preview-output");
  if (preview.finalText) {
    pre.textContent = preview.finalText;
  } else {
    pre.classList.add("is-empty");
    pre.textContent = t`(Empty prompt)`;
  }
  root.appendChild(pre);

  // Async token count
  void (async () => {
    try {
      const count = preview.finalText
        ? await getTokenCountAsync(preview.finalText)
        : 0;
      totalTokensPill.textContent = t`Total: ${count} tokens`;
    } catch {
      totalTokensPill.textContent = t`Total: ? tokens`;
    }
  })();

  await callGenericPopup(root, POPUP_TYPE.TEXT, "", {
    wide: true,
    large: true,
    allowVerticalScrolling: true,
  });
}
