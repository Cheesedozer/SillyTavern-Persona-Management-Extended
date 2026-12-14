import { persona_description_positions } from "/scripts/power-user.js";
import { callGenericPopup, POPUP_RESULT, POPUP_TYPE } from "/scripts/popup.js";
import { createSwitch, el, setHidden } from "./dom.js";
import {
  getPersonaLinkState,
  getPmeSettings,
  patchLocalBase,
  patchPmeSettings,
  setPersonaUnlinked,
} from "../../store/personaStore.js";
import { t } from "../../../../../../i18n.js";

const WRAPPER_PLACEHOLDER = "{{PROMPT}}";
const DEFAULT_JOINER = "\\n\\n";

let nextSettingsUid = 0;

/**
 * Persona-scoped PME Settings card/section:
 * - Wrapper template ({{PROMPT}})
 * - Additional Descriptions joiner
 * - Optional "Separate extended base description" override when embedded in SillyBunny
 *
 * @param {{ getAvatarId?: () => string | null, embedded?: boolean, onChanged?: () => void }} [opts]
 */
export function createSettingsCard({
  getAvatarId = () => null,
  embedded = false,
  onChanged = () => {},
} = {}) {
  const uid = ++nextSettingsUid;
  const wrapperTextareaId = `pme_settings_wrapper_template_${uid}`;
  const localBaseTextareaId = `pme_settings_local_base_${uid}`;

  let collapsed = true;

  const root = embedded
    ? el("section", "sb-editor-section pme-sb-section pme-settings-card")
    : el("div", "pme-card pme-settings-card");
  if (embedded) root.dataset.sbSection = "pme-settings";

  const container = embedded ? el("div", "ds-pref-group pme-settings-group") : root;
  if (embedded) {
    container.setAttribute("role", "group");
    root.appendChild(container);
  }

  // Clickable header row
  const header = el(
    "div",
    embedded ? "pme-row-header pme-settings-expander" : "pme-card-title-row pme-clickable-header"
  );
  header.setAttribute("role", "button");
  header.tabIndex = 0;

  const headerLeft = el("div", "pme-settings-header-left");
  const chevron = el("i", "fa-solid fa-chevron-right pme-chevron");
  chevron.setAttribute("aria-hidden", "true");
  const titleEl = el(
    "div",
    embedded ? "pme-row-title" : "pme-card-title",
    t`PME Settings`
  );
  headerLeft.append(chevron, titleEl);

  const summaryPills = el("div", "pme-row-meta pme-settings-summary");
  header.append(headerLeft, summaryPills);
  container.appendChild(header);

  const body = el("div", "pme-settings-body");
  container.appendChild(body);

  // --- 1) Wrapper block
  const wrapperSection = el("div", "pme-settings-block");
  const wrapperHead = el("div", "pme-adv-section-head");
  const wrapperTitleWrap = el("div", "pme-adv-title-wrap");
  wrapperTitleWrap.appendChild(el("div", "pme-adv-title", t`Prompt Wrapper`));
  wrapperTitleWrap.appendChild(
    el(
      "div",
      "text_muted pme-settings-help",
      t`Wrap the final persona prompt in a template by replacing {{PROMPT}}.`
    )
  );
  wrapperHead.appendChild(wrapperTitleWrap);

  const wrapperSwitch = createSwitch({
    checked: false,
    ariaLabel: t`Enable prompt wrapper`,
    onChange: (checked) => {
      patchPmeSettings({ wrapperEnabled: checked }, getAvatarId());
      setHidden(wrapperControls, !checked);
      updateSummaryPills();
      onChanged();
    },
  });
  wrapperHead.appendChild(wrapperSwitch.root);
  wrapperSection.appendChild(wrapperHead);

  const wrapperControls = el("div", "pme-settings-controls");
  const wrapperTextarea = document.createElement("textarea");
  wrapperTextarea.id = wrapperTextareaId;
  wrapperTextarea.className = "text_pole textarea_compact pme-settings-textarea";
  wrapperTextarea.rows = 3;
  wrapperTextarea.placeholder = `<tag>${WRAPPER_PLACEHOLDER}</tag>`;
  wrapperControls.appendChild(wrapperTextarea);

  const wrapperFooter = el("div", "pme-settings-footer");
  const wrapperMaxBtn = document.createElement("i");
  wrapperMaxBtn.className =
    "editor_maximize fa-solid fa-maximize right_menu_button";
  wrapperMaxBtn.title = t`Expand the editor`;
  wrapperMaxBtn.setAttribute("data-for", wrapperTextareaId);
  wrapperFooter.appendChild(wrapperMaxBtn);
  wrapperControls.appendChild(wrapperFooter);
  wrapperSection.appendChild(wrapperControls);
  body.appendChild(wrapperSection);

  // --- 2) Joiner block
  const joinerSection = el("div", "pme-settings-block");
  joinerSection.appendChild(
    el("div", "pme-adv-title", t`Additional Descriptions Joiner`)
  );
  const joinerInput = el("input", "text_pole pme-settings-input");
  joinerInput.type = "text";
  joinerInput.placeholder = DEFAULT_JOINER;
  joinerSection.appendChild(joinerInput);
  joinerSection.appendChild(
    el(
      "div",
      "text_muted pme-settings-help",
      t`String used between active blocks. Supports escape sequences: \\n, \\t, \\r, and \\\\.`
    )
  );
  body.appendChild(joinerSection);

  // --- 3) Optional Extended Base Description override (embedded SillyBunny mode)
  let baseSwitch = /** @type {ReturnType<typeof createSwitch>|null} */ (null);
  let baseFields = /** @type {HTMLElement|null} */ (null);
  let baseTextarea = /** @type {HTMLTextAreaElement|null} */ (null);
  let basePosSelect = /** @type {HTMLSelectElement|null} */ (null);
  let baseDepthWrap = /** @type {HTMLElement|null} */ (null);
  let baseDepthInput = /** @type {HTMLInputElement|null} */ (null);
  let baseRoleSelect = /** @type {HTMLSelectElement|null} */ (null);

  if (embedded) {
    const baseSection = el("div", "pme-settings-block pme-base-override-block");
    const baseHead = el("div", "pme-adv-section-head");
    const baseTitleWrap = el("div", "pme-adv-title-wrap");
    baseTitleWrap.appendChild(
      el("div", "pme-adv-title", t`Separate Extended Base Description`)
    );
    baseTitleWrap.appendChild(
      el(
        "div",
        "text_muted pme-settings-help",
        t`When enabled, PME injects this independent base description & position instead of the persona's native fields.`
      )
    );
    baseHead.appendChild(baseTitleWrap);

    baseSwitch = createSwitch({
      checked: false,
      ariaLabel: t`Use separate extended base description`,
      onChange: async (checked) => {
        const avatarId = getAvatarId();
        if (checked) {
          setPersonaUnlinked(true, { strategy: "snapshot" }, avatarId);
          render();
          onChanged();
          return;
        }

        // Turning OFF: ask which version to keep so user edits are never silently lost.
        const content = el("div", "");
        content.appendChild(
          el(
            "div",
            "",
            t`Re-sync with the native persona description?\n\nChoose which data should be treated as the source of truth:`
          )
        );
        const result = await callGenericPopup(content, POPUP_TYPE.TEXT, "", {
          okButton: false,
          cancelButton: t`Cancel`,
          customButtons: [
            { text: t`Use native`, result: POPUP_RESULT.CUSTOM1 },
            { text: t`Keep extended & copy to native`, result: POPUP_RESULT.CUSTOM2 },
          ],
        });

        if (result === POPUP_RESULT.CANCELLED) {
          baseSwitch?.setChecked(true);
          return;
        }

        const strategy =
          result === POPUP_RESULT.CUSTOM2 ? "use_extended" : "use_original";
        setPersonaUnlinked(false, { strategy }, avatarId);
        render();
        onChanged();
      },
    });
    baseHead.appendChild(baseSwitch.root);
    baseSection.appendChild(baseHead);

    baseFields = el("div", "pme-base-override-fields");

    baseTextarea = document.createElement("textarea");
    baseTextarea.id = localBaseTextareaId;
    baseTextarea.className = "text_pole textarea_compact pme-settings-textarea";
    baseTextarea.rows = 5;
    baseTextarea.placeholder = t`Independent base persona description...`;
    baseFields.appendChild(baseTextarea);

    const baseFooter = el("div", "pme-settings-footer");
    const baseMaxBtn = document.createElement("i");
    baseMaxBtn.className =
      "editor_maximize fa-solid fa-maximize right_menu_button";
    baseMaxBtn.title = t`Expand the editor`;
    baseMaxBtn.setAttribute("data-for", localBaseTextareaId);
    baseFooter.appendChild(baseMaxBtn);
    baseFields.appendChild(baseFooter);

    const posRow = el("div", "pme-position-row");
    basePosSelect = document.createElement("select");
    basePosSelect.className = "text_pole pme-position-select";
    basePosSelect.innerHTML = `
      <option value="${persona_description_positions.NONE}">${t`None (disabled)`}</option>
      <option value="${persona_description_positions.IN_PROMPT}">${t`In Story String / Prompt Manager`}</option>
      <option value="${persona_description_positions.TOP_AN}">${t`Top of Author's Note`}</option>
      <option value="${persona_description_positions.BOTTOM_AN}">${t`Bottom of Author's Note`}</option>
      <option value="${persona_description_positions.AT_DEPTH}">${t`In-chat @ Depth`}</option>
    `;
    posRow.appendChild(basePosSelect);

    baseDepthWrap = el("div", "pme-depth-wrap");
    const depthLabel = el("label", "pme-depth-label", t`Depth:`);
    baseDepthInput = document.createElement("input");
    baseDepthInput.type = "number";
    baseDepthInput.min = "0";
    baseDepthInput.max = "9999";
    baseDepthInput.step = "1";
    baseDepthInput.className = "text_pole pme-depth-input";
    depthLabel.appendChild(baseDepthInput);

    const roleLabel = el("label", "pme-depth-label", t`Role:`);
    baseRoleSelect = document.createElement("select");
    baseRoleSelect.className = "text_pole pme-role-select";
    baseRoleSelect.innerHTML = `
      <option value="0">${t`System`}</option>
      <option value="1">${t`User`}</option>
      <option value="2">${t`Assistant`}</option>
    `;
    roleLabel.appendChild(baseRoleSelect);
    baseDepthWrap.append(depthLabel, roleLabel);
    posRow.appendChild(baseDepthWrap);
    baseFields.appendChild(posRow);

    const onLocalDescInput = () => {
      patchLocalBase(
        { description: String(baseTextarea?.value ?? "") },
        getAvatarId()
      );
      onChanged();
    };
    baseTextarea.addEventListener("input", onLocalDescInput);
    try {
      // eslint-disable-next-line no-undef
      if (typeof $ === "function") $(baseTextarea).on("input", onLocalDescInput);
    } catch {
      // ignore
    }

    basePosSelect.addEventListener("change", () => {
      const pos = Number(basePosSelect?.value);
      patchLocalBase({ position: pos }, getAvatarId());
      if (baseDepthWrap) {
        setHidden(baseDepthWrap, pos !== persona_description_positions.AT_DEPTH);
      }
      onChanged();
    });
    baseDepthInput.addEventListener("input", () => {
      patchLocalBase({ depth: Number(baseDepthInput?.value) }, getAvatarId());
      onChanged();
    });
    baseRoleSelect.addEventListener("change", () => {
      patchLocalBase({ role: Number(baseRoleSelect?.value) }, getAvatarId());
      onChanged();
    });

    baseSection.appendChild(baseFields);
    body.appendChild(baseSection);
  }

  function updateSummaryPills() {
    summaryPills.innerHTML = "";
    const avatarId = getAvatarId();
    const s = getPmeSettings(avatarId);
    if (s?.wrapperEnabled === true) {
      summaryPills.appendChild(
        el("span", "pme-pill pme-pill-info", t`Wrapper ON`)
      );
    }
    const joiner = String(s?.additionalJoiner ?? DEFAULT_JOINER);
    if (joiner && joiner !== DEFAULT_JOINER) {
      summaryPills.appendChild(el("span", "pme-pill", t`Custom Joiner`));
    }
    if (embedded) {
      const linkState = getPersonaLinkState(avatarId);
      if (!linkState.linked) {
        summaryPills.appendChild(
          el("span", "pme-pill pme-pill-warn", t`Custom Base`)
        );
      }
    }
  }

  function syncCollapsedUI() {
    root.classList.toggle("pme-collapsed", collapsed);
    header.classList.toggle("is-expanded", !collapsed);
    header.setAttribute("aria-expanded", String(!collapsed));
    setHidden(body, collapsed);
  }

  const toggleCollapse = () => {
    collapsed = !collapsed;
    syncCollapsedUI();
  };
  header.addEventListener("click", toggleCollapse);
  header.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleCollapse();
    }
  });

  const onWrapperInput = () => {
    patchPmeSettings(
      { wrapperTemplate: String(wrapperTextarea.value ?? "") },
      getAvatarId()
    );
    onChanged();
  };
  wrapperTextarea.addEventListener("input", onWrapperInput);
  try {
    // ST "Expand editor" uses jQuery `.trigger('input')` on the original element.
    // eslint-disable-next-line no-undef
    if (typeof $ === "function") $(wrapperTextarea).on("input", onWrapperInput);
  } catch {
    // ignore
  }

  joinerInput.addEventListener("input", () => {
    patchPmeSettings(
      { additionalJoiner: String(joinerInput.value ?? "") },
      getAvatarId()
    );
    updateSummaryPills();
    onChanged();
  });

  function render() {
    const avatarId = getAvatarId();
    const s = getPmeSettings(avatarId);
    const wrapperEnabled = s?.wrapperEnabled === true;
    wrapperSwitch.setChecked(wrapperEnabled);
    wrapperTextarea.value = String(s?.wrapperTemplate ?? "");
    setHidden(wrapperControls, !wrapperEnabled);

    joinerInput.value = String(s?.additionalJoiner ?? DEFAULT_JOINER);

    if (embedded && baseSwitch && baseFields && baseTextarea && basePosSelect && baseDepthInput && baseRoleSelect && baseDepthWrap) {
      const linkState = getPersonaLinkState(avatarId);
      const unlinked = !linkState.linked;
      baseSwitch.setChecked(unlinked);
      setHidden(baseFields, !unlinked);
      baseTextarea.value = linkState.local.description;
      basePosSelect.value = String(linkState.local.position);
      baseDepthInput.value = String(linkState.local.depth);
      baseRoleSelect.value = String(linkState.local.role);
      setHidden(
        baseDepthWrap,
        linkState.local.position !== persona_description_positions.AT_DEPTH
      );
      // If this persona is already using a custom base, auto-expand Settings so it's never hidden from view.
      if (unlinked) collapsed = false;
    }

    updateSummaryPills();
    syncCollapsedUI();
  }

  return {
    el: root,
    mount() {
      render();
    },
    update() {
      render();
    },
    destroy() {
      // Nothing global to release
    },
  };
}
