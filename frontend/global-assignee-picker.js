import { applyMemberAvatarColor } from './member-avatar.js?v=2';
import { projectPermissionRole } from './permission-policy-state.js?v=3';
export function normalizeGlobalAssigneeCandidates(users = [], members = []) {
  const memberships = new Map(members.map(member => [Number(member?.user_id), member]));
  const seen = new Set();
  return users.flatMap((user) => {
    const id = Number(user?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) return [];
    if (user?.status !== "active" || user.company_role === "super_admin" || !memberships.has(id)) return [];
    seen.add(id);
    return [{
      id,
      name: String(user.display_name || user.username || "未命名用户"),
      username: String(user.username || ""),
      avatarURL: String(user.avatar_url || ""),
      external: projectPermissionRole(user, memberships.get(id)) === "guest",
    }];
  });
}

export function filterGlobalAssigneeCandidates(candidates = [], query = "") {
  const keyword = String(query).trim().toLocaleLowerCase();
  if (!keyword) return [...candidates];
  return candidates.filter((candidate) => (
    `${candidate.name} ${candidate.username}`.toLocaleLowerCase().includes(keyword)
  ));
}

const PICKER_ID = "globalAssigneePicker";

function numericAssigneeID(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

function makeElement(ownerDocument, tagName, className, text) {
  const element = ownerDocument.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createGlobalAssigneePicker({ ownerDocument = document, ownerWindow = window } = {}) {
  const portal = makeElement(ownerDocument, "section", "global-assignee-picker");
  portal.id = PICKER_ID;
  portal.hidden = true;

  const search = makeElement(ownerDocument, "input", "global-assignee-picker__search");
  search.type = "search";
  search.placeholder = "添加负责人";
  search.setAttribute("aria-label", "搜索负责人");
  search.autocomplete = "off";
  const options = makeElement(ownerDocument, "div", "global-assignee-picker__options");
  options.setAttribute("role", "listbox");
  options.setAttribute("aria-label", "负责人列表");
  const empty = makeElement(ownerDocument, "p", "global-assignee-picker__empty", "未找到负责人");
  empty.hidden = true;
  const errorMessage = makeElement(ownerDocument, "p", "global-assignee-picker__error");
  errorMessage.setAttribute("role", "alert");
  errorMessage.hidden = true;
  const savingMessage = makeElement(ownerDocument, "p", "global-assignee-picker__saving", "正在保存负责人…");
  savingMessage.setAttribute("role", "status");
  savingMessage.hidden = true;
  portal.append(search, options, empty, savingMessage, errorMessage);
  ownerDocument.body.append(portal);

  let context = null;
  let busy = false;
  let destroyed = false;
  let requestToken = 0;
  let inFlightPromise = null;
  const associatedTriggers = new Set();

  function candidatesForSearch() {
    if (!context) return [];
    const candidates = Array.isArray(context.candidates) ? context.candidates : [];
    const unassigned = { id: 0, name: "-空-", username: "未分配", avatarURL: "", external: false };
    return filterGlobalAssigneeCandidates(
      context.allowUnassigned === false ? candidates : [unassigned, ...candidates],
      search.value,
    );
  }

  function renderAvatar(candidate) {
    if (candidate.avatarURL) {
      const avatar = makeElement(ownerDocument, "img", "global-assignee-picker__avatar");
      avatar.src = String(candidate.avatarURL);
      avatar.alt = "";
      return avatar;
    }
    const avatar = makeElement(
      ownerDocument,
      "span",
      "global-assignee-picker__avatar global-assignee-picker__avatar--initial",
      String(candidate.name || "?").trim().slice(0, 1) || "?",
    );
    avatar.setAttribute("aria-hidden", "true");
    applyMemberAvatarColor(avatar,candidate);
    return avatar;
  }

  function render() {
    if (!context) return;
    savingMessage.hidden = !busy;
    options.setAttribute("aria-busy", String(busy));
    const candidates = candidatesForSearch();
    options.replaceChildren(...candidates.map((candidate) => {
      const candidateID = numericAssigneeID(candidate.id);
      const option = makeElement(ownerDocument, "button", "global-assignee-picker__option");
      option.type = "button";
      option.setAttribute("data-assignee-id", String(candidateID));
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(candidateID === context.selectedID));
      option.disabled = busy;
      if (candidateID === context.selectedID) option.classList.add("is-selected");
      if (candidateID > 0) option.append(renderAvatar(candidate));
      option.append(makeElement(ownerDocument, "span", "global-assignee-picker__name", String(candidate.name || "未命名用户")));
      if (candidate.external) option.append(makeElement(ownerDocument, "span", "global-assignee-picker__external", "外部"));
      if (candidateID === context.selectedID) {
        const check = makeElement(ownerDocument, "span", "global-assignee-picker__check", "√");
        check.setAttribute("aria-hidden", "true");
        option.append(check);
      }
      return option;
    }));
    empty.hidden = candidates.length > 0;
  }

  function close({ restoreFocus = false } = {}) {
    if (!context) return;
    const previous = context;
    requestToken += 1;
    context = null;
    busy = false;
    portal.hidden = true;
    if (previous.portalHost) {
      ownerDocument.body.append(portal);
      associatedTriggers.delete(previous.trigger);
    }
    search.value = "";
    previous.trigger?.setAttribute("aria-expanded", "false");
    try { previous.onClose?.(); } catch { /* Consumer callbacks cannot interrupt picker cleanup. */ }
    if (restoreFocus) previous.trigger?.focus?.({ preventScroll: true });
  }

  function position() {
    if (!context) return;
    if (!context.trigger?.isConnected) {
      close();
      return;
    }
    const triggerBounds = context.trigger.getBoundingClientRect();
    const pickerBounds = portal.getBoundingClientRect();
    const pickerWidth = Math.min(200, Math.max(0, ownerWindow.innerWidth - 16));
    const pickerHeight = pickerBounds.height || 0;
    const fitsBelow = triggerBounds.bottom + 4 + pickerHeight <= ownerWindow.innerHeight - 8;
    const desiredTop = fitsBelow ? triggerBounds.bottom + 4 : triggerBounds.top - pickerHeight - 4;
    const maxTop = Math.max(8, ownerWindow.innerHeight - pickerHeight - 8);
    const maxLeft = Math.max(8, ownerWindow.innerWidth - pickerWidth - 8);
    portal.style.top = `${Math.max(8, Math.min(desiredTop, maxTop))}px`;
    portal.style.left = `${Math.max(8, Math.min(triggerBounds.left, maxLeft))}px`;
  }

  function choose(nextID) {
    const selectedID = numericAssigneeID(nextID);
    if (!context) return Promise.resolve(false);
    if (selectedID === context.selectedID) {
      close({ restoreFocus: true });
      return Promise.resolve(true);
    }
    if (inFlightPromise) return Promise.resolve(false);
    const selectionContext = context;
    const token = ++requestToken;
    errorMessage.hidden = true;
    errorMessage.textContent = "";
    busy = true;
    render();
    let releaseLock;
    const lock = new Promise((resolve) => { releaseLock = resolve; });
    inFlightPromise = lock;
    let save;
    try {
      save = Promise.resolve(selectionContext.onSelect?.(selectedID));
    } catch (error) {
      save = Promise.reject(error);
    }
    return save.then(
      (saved) => {
        if (context === selectionContext && token === requestToken && saved !== false) {
          selectionContext.selectedID = selectedID;
          render();
          close({ restoreFocus: true });
        }
        if (context === selectionContext && token === requestToken && saved === false) {
          errorMessage.textContent = "负责人未保存，请重新选择。";
          errorMessage.hidden = false;
        }
        return saved !== false;
      },
      (error) => {
        if (context === selectionContext && token === requestToken) {
          errorMessage.textContent = `负责人保存失败：${error?.message || "请稍后重试"}`;
          errorMessage.hidden = false;
          try { selectionContext.onError?.(error); } catch { /* Preserve the boolean choose contract. */ }
        }
        return false;
      },
    ).finally(() => {
      releaseLock();
      if (inFlightPromise === lock) {
        inFlightPromise = null;
        if (context) {
          busy = false;
          render();
        }
      } else if (context === selectionContext && token === requestToken) {
        busy = false;
        render();
      }
    });
  }

  function open(nextContext = {}) {
    if (destroyed) return;
    const selectedID = numericAssigneeID(nextContext.selectedID);
    if (context && context.trigger === nextContext.trigger && nextContext.trigger?.isConnected) {
      Object.assign(context, nextContext, { selectedID, allowUnassigned: nextContext.allowUnassigned !== false });
      if (context.trigger) associatedTriggers.add(context.trigger);
      context.trigger?.setAttribute("aria-expanded", "true");
      context.trigger?.setAttribute("aria-controls", PICKER_ID);
      render();
      position();
      search.focus({ preventScroll: true });
      return;
    }
    if (context) close();
    context = { ...nextContext, selectedID, allowUnassigned: nextContext.allowUnassigned !== false };
    nextContext.portalHost?.append(portal);
    if (context.trigger) associatedTriggers.add(context.trigger);
    busy = Boolean(inFlightPromise);
    portal.hidden = false;
    errorMessage.hidden = true;
    errorMessage.textContent = "";
    search.value = "";
    context.trigger?.setAttribute("aria-expanded", "true");
    context.trigger?.setAttribute("aria-controls", PICKER_ID);
    render();
    position();
    search.focus({ preventScroll: true });
  }

  function visibleOptions() {
    return [...options.querySelectorAll("button[data-assignee-id]")].filter((option) => !option.disabled);
  }

  function onPointerDown(event) {
    if (context && !portal.contains(event.target) && !context.trigger?.contains?.(event.target)) close();
  }

  function onDocumentKeyDown(event) {
    if (!context) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
    }
  }

  function onPortalKeyDown(event) {
    if (!context) return;
    if (!portal.contains(event.target) && !portal.contains(ownerDocument.activeElement)) return;
    const choices = visibleOptions();
    if (!choices.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const current = choices.indexOf(ownerDocument.activeElement);
      const next = current === -1
        ? (event.key === "ArrowDown" ? 0 : choices.length - 1)
        : (current + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
      choices[next].focus({ preventScroll: true });
    } else if (event.key === "Enter" && choices.includes(ownerDocument.activeElement)) {
      event.preventDefault();
      choose(ownerDocument.activeElement.getAttribute("data-assignee-id"));
    }
  }

  function onOptionClick(event) {
    let option = event.target;
    while (option && option !== options && option.getAttribute?.("data-assignee-id") === null) option = option.parentNode;
    if (option?.getAttribute?.("data-assignee-id") !== null) choose(option.getAttribute("data-assignee-id"));
  }

  ownerDocument.addEventListener("pointerdown", onPointerDown, true);
  ownerDocument.addEventListener("keydown", onDocumentKeyDown);
  ownerDocument.addEventListener("scroll", position, true);
  ownerWindow.addEventListener("resize", position);
  portal.addEventListener("keydown", onPortalKeyDown);
  search.addEventListener("input", render);
  options.addEventListener("click", onOptionClick);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      close();
    } finally {
      ownerDocument.removeEventListener("pointerdown", onPointerDown, true);
      ownerDocument.removeEventListener("keydown", onDocumentKeyDown);
      ownerDocument.removeEventListener("scroll", position, true);
      ownerWindow.removeEventListener("resize", position);
      portal.removeEventListener("keydown", onPortalKeyDown);
      search.removeEventListener("input", render);
      options.removeEventListener("click", onOptionClick);
      associatedTriggers.forEach((trigger) => {
        trigger?.removeAttribute("aria-expanded");
        trigger?.removeAttribute("aria-controls");
      });
      portal.remove();
    }
  }

  return { open, close, choose, destroy, isOpen: () => Boolean(context), activeTrigger: () => context?.trigger };
}
