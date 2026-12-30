const NATIVE_DROPDOWN_SCOPE = [
  "#documentOfficeEditor",
  "[data-global-date-panel]",
  "[data-date-panel]",
  "[data-time-panel]",
  ".global-date-panel",
  ".date-panel",
  ".time-panel",
  ".calendar-popover",
].join(",");

export function shouldEnhanceCompactDropdown(select) {
  if (!select?.matches?.("select")) return false;
  if (select.hidden || select.getAttribute?.("aria-hidden") === "true") return false;
  if (select.matches("[data-compact-dropdown-ignore]")) return false;
  return !select.closest?.(NATIVE_DROPDOWN_SCOPE);
}

export function compactDropdownOptions(select) {
  return [...(select?.options || [])].map(option => ({
    value: String(option.value ?? ""),
    label: (select?.name === "priority" && ({ P0: "紧急", P1: "高", P2: "中", P3: "低", P4: "最低" })[String(option.value ?? "")] && String(option.textContent ?? "").trim() === String(option.value ?? "")) ? ({ P0: "紧急", P1: "高", P2: "中", P3: "低", P4: "最低" })[String(option.value ?? "")] : String(option.textContent ?? "").trim(),
    selected: Boolean(option.selected),
    disabled: Boolean(option.disabled),
  }));
}

export function compactDropdownAccessibleName(select) {
  return {
    ariaLabel: String(select?.getAttribute?.("aria-label") || ""),
    ariaLabelledby: String(select?.getAttribute?.("aria-labelledby") || ""),
  };
}

export function computeCompactDropdownMenuWidth({
  triggerWidth = 0,
  measuredContent = 0,
  isCompact = false,
  isPagination = false,
  viewportWidth = 1280,
  hasVerticalScrollbar = false,
} = {}) {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const maxAllowedWidth = Math.max(160, Math.min(420, safeViewport - 16));
  const minFloor = isPagination ? 0 : isCompact ? 78 : 112;
  const contentWidth = measuredContent > 0
    ? Math.ceil(measuredContent) + (isPagination ? 2 : 6) + (hasVerticalScrollbar ? 10 : 0)
    : 0;
  const floorWidth = Math.max(minFloor, Math.ceil(triggerWidth || 0), contentWidth);
  return Math.min(maxAllowedWidth, floorWidth);
}

let compactDropdownID = 0;

function selectedLabel(select) {
  const selected = [...select.selectedOptions].map(option => { const t = option.textContent.trim(); const v = String(option.value ?? ""); const m = { P0: "紧急", P1: "高", P2: "中", P3: "低", P4: "最低" }; return select?.name === "priority" && m[v] && t === v ? m[v] : t; }).filter(Boolean);
  if (selected.length) return selected.join("、");
  const placeholder = select.dataset.placeholder || [...select.options].find(option => option.value === "")?.textContent;
  return String(placeholder || "请选择").trim();
}

function focusableOptions(menu) {
  return [...menu.querySelectorAll(".compact-dropdown__option:not(:disabled)")];
}

export function mountCompactDropdowns(root = document) {
  const ownerDocument = root.ownerDocument || root;
  const enhanced = new WeakMap();
  const controllers = new Set();
  let openController = null;

  const enhance = select => {
    if (enhanced.has(select)) return enhanced.get(select);

    const id = `compact-dropdown-${++compactDropdownID}`;
    const wrapper = ownerDocument.createElement("span");
    const trigger = ownerDocument.createElement("button");
    const triggerLabel = ownerDocument.createElement("span");
    const triggerChevron = ownerDocument.createElement("span");
    const menu = ownerDocument.createElement("div");
    let optionObserver;

    wrapper.className = "compact-dropdown";
    trigger.className = "compact-dropdown__trigger";
    trigger.type = "button";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-controls", id);
    trigger.setAttribute("aria-expanded", "false");
    triggerLabel.className = "compact-dropdown__trigger-label";
    triggerChevron.className = "compact-dropdown__chevron";
    triggerChevron.setAttribute("aria-hidden", "true");
    menu.className = "compact-dropdown__menu";
    menu.id = id;
    menu.hidden = true;
    menu.tabIndex = -1;
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-multiselectable", select.multiple ? "true" : "false");

    select.parentNode.insertBefore(wrapper, select);
    wrapper.append(select, trigger);
    trigger.append(triggerLabel, triggerChevron);
    // Native modal dialogs make everything outside them inert, including menus.
    (select.closest("dialog") || ownerDocument.body).append(menu);
    select.classList.add("compact-dropdown__native");

    const position = () => {
      if (menu.hidden || !trigger.isConnected) return;
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = ownerDocument.defaultView?.innerWidth || ownerDocument.documentElement.clientWidth;
      const viewportHeight = ownerDocument.defaultView?.innerHeight || ownerDocument.documentElement.clientHeight;
      const isPagination = Boolean(select.closest?.(".work-item-pagination"));
      const isCompact = isPagination || Boolean(select.closest?.(".mac-bulk-bar"));
      menu.dataset.dropdownCompact = isCompact ? "true" : "false";
      menu.dataset.dropdownPagination = isPagination ? "true" : "false";
      const maxAllowedWidth = Math.max(160, Math.min(420, viewportWidth - 16));
      menu.style.maxHeight = `${Math.max(96, Math.min(256, viewportHeight - 16))}px`;
      menu.style.maxWidth = `${maxAllowedWidth}px`;
      menu.style.width = "max-content";
      const measuredContent = menu.getBoundingClientRect().width;
      const hasVerticalScrollbar = menu.scrollHeight > menu.clientHeight + 1;
      const width = computeCompactDropdownMenuWidth({
        triggerWidth: rect.width,
        measuredContent,
        isCompact,
        isPagination,
        viewportWidth,
        hasVerticalScrollbar,
      });
      menu.style.width = `${width}px`;
      const preferredLeft = isPagination ? Math.round(rect.left + (rect.width - width) / 2) : rect.left;
      menu.style.left = `${Math.max(8, Math.min(preferredLeft, viewportWidth - width - 8))}px`;
      menu.style.maxHeight = `${Math.max(96, Math.min(256, viewportHeight - 16))}px`;
      const menuHeight = menu.offsetHeight;
      const fitsBelow = rect.bottom + menuHeight + 8 <= viewportHeight;
      menu.style.top = `${fitsBelow ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4)}px`;
    };

    const render = () => {
      const accessibleName = compactDropdownAccessibleName(select);
      if (accessibleName.ariaLabel) trigger.setAttribute("aria-label", accessibleName.ariaLabel);
      else trigger.removeAttribute("aria-label");
      if (accessibleName.ariaLabelledby) trigger.setAttribute("aria-labelledby", accessibleName.ariaLabelledby);
      else trigger.removeAttribute("aria-labelledby");
      triggerLabel.textContent = selectedLabel(select);
      const selectedColor = select.multiple ? '' : (select.selectedOptions[0]?.style.backgroundColor || '');
      triggerLabel.style.backgroundColor = selectedColor;
      if (selectedColor) triggerLabel.style.setProperty?.('--field-color', selectedColor);
      else triggerLabel.style.removeProperty?.('--field-color');
      triggerLabel.style.color = triggerLabel.style.backgroundColor ? '#fff' : '';
      if (select.multiple && select.matches('[data-detail-custom-input]') && [...select.selectedOptions].some(option => option.style.backgroundColor)) {
        triggerLabel.replaceChildren();
        for (const option of select.selectedOptions) {
          if (!option.value) continue;
          const badge = ownerDocument.createElement('span');
          badge.className = 'compact-dropdown__selected-tag';
          badge.textContent = option.textContent;
          badge.style.backgroundColor = option.style.backgroundColor;
          if (option.style.backgroundColor) badge.style.setProperty?.('--field-color', option.style.backgroundColor);
          badge.style.color = option.style.backgroundColor ? '#fff' : '';
          triggerLabel.append(badge);
        }
      }
      trigger.dataset.value = select.multiple ? "" : String(select.selectedOptions[0]?.value ?? "");
      trigger.title = triggerLabel.textContent;
      trigger.disabled = select.disabled;
      if (select.disabled) close();
      trigger.setAttribute("aria-required", select.required ? "true" : "false");
      menu.setAttribute("aria-multiselectable", select.multiple ? "true" : "false");
      menu.replaceChildren();

      compactDropdownOptions(select).forEach((record, index) => {
        if (select.options[index]?.hidden) return;
        const option = ownerDocument.createElement("button");
        const label = ownerDocument.createElement("span");
        const indicator = ownerDocument.createElement("span");
        option.className = "compact-dropdown__option";
        option.type = "button";
        option.dataset.optionIndex = String(index);
        option.dataset.value = record.value;
        option.disabled = record.disabled;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", record.selected ? "true" : "false");
        label.className = "compact-dropdown__option-label";
        label.textContent = record.label;
        // Built-in priority badges use the shared task/defect palette.
        // Other configured fields retain their explicit option colors.
        const optionColor = select.options[index]?.style.backgroundColor || '';
        label.style.setProperty('background-color', optionColor, '');
        if (optionColor) label.style.setProperty('--field-color', optionColor);
        label.style.color = label.style.backgroundColor ? '#fff' : '';
        label.title = record.label;
        indicator.className = select.multiple ? "compact-dropdown__checkbox" : "compact-dropdown__check";
        indicator.setAttribute("aria-hidden", "true");
        const sourceOption = select.options[index];
        const avatarUrl = sourceOption?.dataset?.avatarUrl || "";
        const avatarInitial = sourceOption?.dataset?.avatarInitial || "";
        const avatarColor = sourceOption?.dataset?.avatarColor || "";
        if (avatarUrl || avatarInitial) {
          const avatar = ownerDocument.createElement("span");
          avatar.className = "compact-dropdown__avatar";
          avatar.setAttribute("aria-hidden", "true");
          if (avatarUrl) {
            const img = ownerDocument.createElement("img");
            img.src = avatarUrl;
            img.alt = "";
            avatar.append(img);
          } else {
            avatar.textContent = avatarInitial;
            if (avatarColor) {
              avatar.style.background = avatarColor;
              avatar.style.color = "#fff";
            }
          }
          option.classList.add("has-avatar");
          option.append(avatar, label, indicator);
        } else {
          option.append(label, indicator);
        }
        menu.append(option);
      });
      if (!menu.hidden) position();
    };

    const close = ({ restoreFocus = false } = {}) => {
      if (menu.hidden) return;
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (openController === controller) openController = null;
      if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    };

    const open = ({ focusSelected = false } = {}) => {
      if (select.disabled || !select.isConnected) return close();
      if (openController && openController !== controller) openController.close();
      const menuHost = select.closest("dialog") || ownerDocument.body;
      if (menu.parentElement !== menuHost) menuHost.append(menu);
      render();
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      openController = controller;
      position();
      if (focusSelected) {
        const target = menu.querySelector('[aria-selected="true"]:not(:disabled)') || focusableOptions(menu)[0];
        target?.focus({ preventScroll: true });
      }
    };

    const choose = optionButton => {
      if (menu.hidden || select.disabled || !select.isConnected) return close();
      const index = Number(optionButton?.dataset.optionIndex);
      const sourceOption = select.options[index];
      if (!sourceOption || sourceOption.disabled) return;
      if (select.multiple) sourceOption.selected = !sourceOption.selected;
      else select.selectedIndex = index;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      render();
      if (!select.multiple) close({ restoreFocus: true });
      else menu.querySelector(`[data-option-index="${index}"]`)?.focus({ preventScroll: true });
    };

    const moveFocus = direction => {
      const options = focusableOptions(menu);
      if (!options.length) return;
      const current = options.indexOf(ownerDocument.activeElement);
      let next = current;
      if (direction === "first") next = 0;
      else if (direction === "last") next = options.length - 1;
      else next = (Math.max(0, current) + direction + options.length) % options.length;
      options[next]?.focus({ preventScroll: true });
    };

    const onTriggerKeydown = event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) return;
      event.preventDefault();
      open();
      moveFocus(event.key === "ArrowUp" || event.key === "End" ? "last" : "first");
    };
    const onMenuKeydown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        close({ restoreFocus: true });
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        moveFocus(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        moveFocus(event.key === "Home" ? "first" : "last");
      } else if ((event.key === "Enter" || event.key === " ") && ownerDocument.activeElement?.matches?.(".compact-dropdown__option")) {
        event.preventDefault();
        choose(ownerDocument.activeElement);
      }
    };

    trigger.addEventListener("click", () => menu.hidden ? open() : close());
    trigger.addEventListener("keydown", onTriggerKeydown);
    menu.addEventListener("click", event => choose(event.target.closest?.(".compact-dropdown__option")));
    menu.addEventListener("keydown", onMenuKeydown);
    select.addEventListener("change", render);
    select.form?.addEventListener("reset", () => setTimeout(render));
    optionObserver = new MutationObserver(render);
    optionObserver.observe(select, { attributes: true, childList: true, subtree: true, characterData: true });

    const controller = {
      select,
      wrapper,
      trigger,
      menu,
      open,
      close,
      render,
      destroy() {
        close();
        optionObserver.disconnect();
        menu.remove();
        select.classList.remove("compact-dropdown__native");
        if (wrapper.isConnected) wrapper.replaceWith(select);
        enhanced.delete(select);
        controllers.delete(controller);
      },
    };
    enhanced.set(select, controller);
    controllers.add(controller);
    render();
    return controller;
  };

  const scan = scope => {
    if (shouldEnhanceCompactDropdown(scope)) enhance(scope);
    scope.querySelectorAll?.("select").forEach(select => {
      if (shouldEnhanceCompactDropdown(select) && !enhanced.has(select)) enhance(select);
    });
  };

  const onPointerDown = event => {
    if (!openController) return;
    if (openController.wrapper.contains(event.target) || openController.menu.contains(event.target)) return;
    openController.close();
  };
  const onKeydown = event => {
    if (event.key === "Escape" && openController) {
      event.preventDefault();
      openController.close({ restoreFocus: true });
    }
  };
  const onViewportChange = () => openController?.menu.hidden || openController?.open();

  ownerDocument.addEventListener("pointerdown", onPointerDown);
  ownerDocument.addEventListener("keydown", onKeydown);
  ownerDocument.defaultView?.addEventListener("resize", onViewportChange);
  ownerDocument.defaultView?.addEventListener("scroll", onViewportChange, true);

  const observer = new MutationObserver(records => {
    const added = new Set();
    let hasRemovals = false;
    records.forEach(record => {
      record.addedNodes.forEach(node => { if (node.nodeType === 1 && node.isConnected) added.add(node); });
      hasRemovals ||= record.removedNodes.length > 0;
    });
    // A rebuilt table can remove thousands of nodes; sweep controllers once.
    if (hasRemovals) [...controllers].forEach(controller => {
      if (!controller.select.isConnected) controller.destroy();
    });
    added.forEach(node => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (added.has(parent)) return;
      }
      scan(node);
    });
  });
  scan(root);
  observer.observe(root.documentElement || root, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    ownerDocument.removeEventListener("pointerdown", onPointerDown);
    ownerDocument.removeEventListener("keydown", onKeydown);
    ownerDocument.defaultView?.removeEventListener("resize", onViewportChange);
    ownerDocument.defaultView?.removeEventListener("scroll", onViewportChange, true);
    [...controllers].forEach(controller => controller.destroy());
  };
}
