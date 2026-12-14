/**
 * Small DOM helpers for PME UI.
 * Keep them framework-free and stable so components stay simple.
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string=} className
 * @param {string=} text
 */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return /** @type {HTMLElementTagNameMap[K]} */ (node);
}

/**
 * @param {Element} node
 * @param {boolean} hidden
 */
export function setHidden(node, hidden) {
  node.classList.toggle("displayNone", hidden);
}

/**
 * Accessible pill toggle switch. Clicks do not bubble to parent row headers.
 *
 * @param {object} opts
 * @param {boolean} [opts.checked=false]
 * @param {string} [opts.ariaLabel=""]
 * @param {string} [opts.title=""]
 * @param {boolean} [opts.disabled=false]
 * @param {(checked: boolean) => void} [opts.onChange]
 * @returns {{ root: HTMLLabelElement, input: HTMLInputElement, setChecked: (v: boolean) => void }}
 */
export function createSwitch({
  checked = false,
  ariaLabel = "",
  title = "",
  disabled = false,
  onChange,
} = {}) {
  const root = el("label", "pme-switch");
  if (title) root.title = title;
  root.addEventListener("click", (e) => e.stopPropagation());

  const input = el("input", "pme-switch-input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.checked = !!checked;
  input.disabled = !!disabled;
  if (ariaLabel) input.setAttribute("aria-label", ariaLabel);

  const track = el("span", "pme-switch-track");
  track.setAttribute("aria-hidden", "true");
  track.appendChild(el("span", "pme-switch-thumb"));

  root.appendChild(input);
  root.appendChild(track);

  if (onChange) {
    input.addEventListener("change", (e) => {
      e.stopPropagation();
      onChange(input.checked);
    });
  }

  return {
    root,
    input,
    setChecked(v) {
      input.checked = !!v;
    },
  };
}

/** @type {(() => void)|null} */
let activeMenuCleanup = null;

export function closeOverflowMenu() {
  if (activeMenuCleanup) {
    const fn = activeMenuCleanup;
    activeMenuCleanup = null;
    fn();
  }
}

/**
 * Open a compact floating popover menu anchored to a trigger element.
 *
 * @typedef {{ separator: true } | { label: string, icon?: string, danger?: boolean, disabled?: boolean, onSelect: () => void }} OverflowMenuItem
 * @param {HTMLElement} anchor
 * @param {OverflowMenuItem[]} items
 */
export function openOverflowMenu(anchor, items) {
  const wasSameAnchor =
    document.querySelector(".pme-popover-menu")?.dataset?.anchorId ===
      anchor.dataset?.pmeMenuAnchorId && Boolean(anchor.dataset?.pmeMenuAnchorId);

  closeOverflowMenu();
  if (wasSameAnchor) return;

  const anchorId =
    anchor.dataset.pmeMenuAnchorId ||
    `pme_menu_${Math.random().toString(36).slice(2, 9)}`;
  anchor.dataset.pmeMenuAnchorId = anchorId;

  const menu = el("div", "pme-popover-menu");
  menu.setAttribute("role", "menu");
  menu.dataset.anchorId = anchorId;

  for (const item of items) {
    if ("separator" in item && item.separator) {
      menu.appendChild(el("div", "pme-popover-sep"));
      continue;
    }
    const btn = el(
      "button",
      `pme-popover-item${item.danger ? " is-danger" : ""}`
    );
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.disabled = !!item.disabled;
    if (item.icon) {
      const ic = el("i", `fa-solid ${item.icon}`);
      ic.setAttribute("aria-hidden", "true");
      btn.appendChild(ic);
    }
    btn.appendChild(el("span", "", item.label));
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeOverflowMenu();
      item.onSelect?.();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);
  anchor.setAttribute("aria-expanded", "true");

  // Position within viewport bounds
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  let left = rect.right - menuRect.width;
  if (left < margin) left = Math.max(margin, rect.left);
  if (left + menuRect.width > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - menuRect.width - margin);
  }
  let top = rect.bottom + 4;
  if (top + menuRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - menuRect.height - 4);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  const onPointerDown = (e) => {
    const t = e.target;
    if (t instanceof Node && (menu.contains(t) || anchor.contains(t))) return;
    closeOverflowMenu();
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeOverflowMenu();
      anchor.focus();
    }
  };
  const onScrollOrResize = () => closeOverflowMenu();

  // Defer attaching outside-click so the opening click doesn't close immediately
  const timer = window.setTimeout(() => {
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    window.addEventListener("scroll", onScrollOrResize, true);
  }, 0);

  activeMenuCleanup = () => {
    window.clearTimeout(timer);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("resize", onScrollOrResize);
    window.removeEventListener("scroll", onScrollOrResize, true);
    anchor.setAttribute("aria-expanded", "false");
    menu.remove();
  };
}


