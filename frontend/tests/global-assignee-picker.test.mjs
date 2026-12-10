import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  createGlobalAssigneePicker,
  normalizeGlobalAssigneeCandidates,
  filterGlobalAssigneeCandidates,
} from "../global-assignee-picker.js";

class FakeClassList {
  #items = new Set();

  add(...items) { items.forEach((item) => this.#items.add(item)); }
  remove(...items) { items.forEach((item) => this.#items.delete(item)); }
  contains(item) { return this.#items.has(item); }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.dataset = {};
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.textContent = "";
    this.listeners = [];
    this.style = {};
  }

  get isConnected() { return this.tagName === "BODY" || this.parentNode?.isConnected === true; }
  set id(value) { this.setAttribute("id", value); }
  get id() { return this.getAttribute("id") || ""; }
  set className(value) { value.split(/\s+/).filter(Boolean).forEach((item) => this.classList.add(item)); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) { nodes.forEach((node) => { node.parentNode = this; this.children.push(node); }); }
  appendChild(node) { this.append(node); return node; }
  remove() { this.parentNode?.removeChild(this); }
  removeChild(node) { this.children = this.children.filter((child) => child !== node); node.parentNode = null; }
  replaceChildren(...nodes) { this.children.forEach((child) => { child.parentNode = null; }); this.children = []; this.append(...nodes); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus() { this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return { left: 10, top: 10, bottom: 42, width: 100, height: 32 }; }
  addEventListener(type, listener, options = false) {
    this.listeners.push({ type, listener, capture: options === true || options?.capture === true });
  }
  removeEventListener(type, listener, options = false) {
    const capture = options === true || options?.capture === true;
    this.listeners = this.listeners.filter((entry) => (
      entry.type !== type || entry.listener !== listener || entry.capture !== capture
    ));
  }
  dispatch(type, event = {}) {
    this.listeners.filter((entry) => entry.type === type)
      .forEach((entry) => entry.listener({ target: this, currentTarget: this, preventDefault() {}, ...event }));
  }
  listenerCount(type, capture) {
    return this.listeners.filter((entry) => (
      (type === undefined || entry.type === type) && (capture === undefined || entry.capture === capture)
    )).length;
  }
  querySelectorAll(selector) {
    const matches = (node) => selector === "button[data-assignee-id]"
      && node.tagName === "BUTTON" && node.getAttribute("data-assignee-id") !== null;
    return this.children.flatMap((child) => [ ...(matches(child) ? [child] : []), ...child.querySelectorAll(selector) ]);
  }
}

class FakeDocument {
  constructor() {
    this.listeners = [];
    this.body = new FakeElement("body", this);
    this.activeElement = null;
  }

  createElement(tagName) { return new FakeElement(tagName, this); }
  createElementNS(namespace, tagName) { return this.createElement(tagName); }
  getElementById(id) { return this.body.children.find((child) => child.id === id) || null; }
  addEventListener(type, listener, options = false) {
    this.listeners.push({ type, listener, capture: options === true || options?.capture === true });
  }
  removeEventListener(type, listener, options = false) {
    const capture = options === true || options?.capture === true;
    this.listeners = this.listeners.filter((entry) => (
      entry.type !== type || entry.listener !== listener || entry.capture !== capture
    ));
  }
  dispatch(type, event = {}) {
    const providedPreventDefault = event.preventDefault;
    const dispatchedEvent = {
      ...event,
      currentTarget: this,
      defaultPrevented: Boolean(event.defaultPrevented),
      preventDefault() {
        this.defaultPrevented = true;
        providedPreventDefault?.call(event);
      },
    };
    this.listeners.filter((entry) => entry.type === type)
      .forEach((entry) => entry.listener(dispatchedEvent));
    return dispatchedEvent;
  }
  listenerCount(type, capture) {
    return this.listeners.filter((entry) => (
      (type === undefined || entry.type === type) && (capture === undefined || entry.capture === capture)
    )).length;
  }
}

function createFakeWindow() {
  let listeners = [];
  return {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener(type, listener, options = false) {
      listeners.push({ type, listener, capture: options === true || options?.capture === true });
    },
    removeEventListener(type, listener, options = false) {
      const capture = options === true || options?.capture === true;
      listeners = listeners.filter((entry) => (
        entry.type !== type || entry.listener !== listener || entry.capture !== capture
      ));
    },
    dispatch(type, event = {}) { listeners.filter((entry) => entry.type === type).forEach((entry) => entry.listener(event)); },
    listenerCount: (type, capture) => listeners.filter((entry) => (
      (type === undefined || entry.type === type) && (capture === undefined || entry.capture === capture)
    )).length,
  };
}

function optionByID(portal, id) {
  return portal.querySelectorAll("button[data-assignee-id]")
    .find((option) => option.getAttribute("data-assignee-id") === String(id));
}

function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

function byClass(element, className) {
  return descendants(element).find((child) => child.classList.contains(className));
}

test("normalizes active member users in user order and deduplicates by positive numeric id", () => {
  const users = [
    { id: "7", status: "active", display_name: "张三", username: "zhangsan", avatar_url: 42 },
    { id: 7, status: "active", display_name: "重复", username: "duplicate" },
    { id: 8, status: "disabled", display_name: "停用用户", username: "disabled" },
    { id: 9, status: "active", username: "guest-user", company_role: "guest" },
    { id: 10, status: "active", username: "non-member" },
    { id: 0, status: "active", username: "zero" },
    { id: "not-a-number", status: "active", username: "invalid" },
  ];
  const members = [{ user_id: 7 }, { user_id: "8" }, { user_id: "9" }, { user_id: 7 }];

  assert.deepEqual(normalizeGlobalAssigneeCandidates(users, members), [
    { id: 7, name: "张三", username: "zhangsan", avatarURL: "42", external: false },
    { id: 9, name: "guest-user", username: "guest-user", avatarURL: "", external: true },
  ]);
});

test("normalization falls back from display name to username to unnamed user", () => {
  const members = [{ user_id: 1 }, { user_id: 2 }, { user_id: 3 }];
  const users = [
    { id: 1, status: "active", display_name: "", username: "alice" },
    { id: 2, status: "active", display_name: null, username: "" },
    { id: 3, status: "active", display_name: "  ", username: "bob" },
  ];

  assert.deepEqual(normalizeGlobalAssigneeCandidates(users, members), [
    { id: 1, name: "alice", username: "alice", avatarURL: "", external: false },
    { id: 2, name: "未命名用户", username: "", avatarURL: "", external: false },
    { id: 3, name: "  ", username: "bob", avatarURL: "", external: false },
  ]);
});

test("filters by trimmed locale-aware case-insensitive name and username and copies empty results", () => {
  const candidates = [
    { id: 1, name: "张三", username: "ZhangSan", avatarURL: "", external: false },
    { id: 2, name: "Alice", username: "alice@example.com", avatarURL: "", external: false },
  ];

  assert.deepEqual(filterGlobalAssigneeCandidates(candidates, " 张 "), [candidates[0]]);
  assert.deepEqual(filterGlobalAssigneeCandidates(candidates, " EXAMPLE.COM "), [candidates[1]]);
  const result = filterGlobalAssigneeCandidates(candidates, "   ");
  assert.deepEqual(result, candidates);
  assert.notEqual(result, candidates);
});

test("creates one hidden body portal and opens it from a trigger", () => {
  const ownerDocument = new FakeDocument();
  const ownerWindow = createFakeWindow();
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);

  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow });
  const portal = ownerDocument.getElementById("globalAssigneePicker");

  assert.equal(ownerDocument.body.children.length, 2);
  assert.equal(portal.hidden, true);
  assert.equal(byClass(portal, "global-assignee-picker__footer"), undefined);
  picker.open({ trigger, selectedID: 0, candidates: [] });
  assert.equal(portal.hidden, false);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(trigger.getAttribute("aria-controls"), "globalAssigneePicker");
});

test("updates selection only after an async save succeeds and then closes", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  let resolveSave;
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }],
    onSelect: () => new Promise((resolve) => { resolveSave = resolve; }),
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  const choosing = picker.choose(2);

  assert.equal(optionByID(portal, 1).getAttribute("aria-selected"), "true");
  assert.equal(optionByID(portal, 2).disabled, true);
  resolveSave(true);
  assert.equal(await choosing, true);

  assert.equal(optionByID(portal, 2).getAttribute("aria-selected"), "true");
  assert.equal(portal.hidden, true);
  assert.equal(picker.isOpen(), false);
  assert.equal(ownerDocument.activeElement, trigger);
});

test("keeps the prior selection when a save returns false or rejects", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  const errors = [];
  const saves = [() => false, () => { throw new Error("save failed"); }];
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }],
    onSelect: () => saves.shift()(),
    onError: (error) => errors.push(error.message),
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");

  assert.equal(await picker.choose(2), false);
  assert.equal(await picker.choose(2), false);

  assert.equal(optionByID(portal, 1).getAttribute("aria-selected"), "true");
  assert.equal(optionByID(portal, 2).getAttribute("aria-selected"), "false");
  assert.deepEqual(errors, ["save failed"]);
  assert.equal(picker.isOpen(), true);
});

test("ignores an old selection promise after switching picker contexts", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const firstTrigger = ownerDocument.createElement("button");
  const secondTrigger = ownerDocument.createElement("button");
  ownerDocument.body.append(firstTrigger, secondTrigger);
  let resolveOldSave;
  picker.open({
    trigger: firstTrigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "旧负责人" }, { id: 2, name: "旧候选" }],
    onSelect: () => new Promise((resolve) => { resolveOldSave = resolve; }),
  });
  const pending = picker.choose(2);
  picker.open({ trigger: secondTrigger, selectedID: 3, candidates: [{ id: 3, name: "新负责人" }] });
  resolveOldSave(true);
  await pending;

  const portal = ownerDocument.getElementById("globalAssigneePicker");
  assert.equal(optionByID(portal, 3).getAttribute("aria-selected"), "true");
  assert.equal(picker.isOpen(), true);
});

test("wraps keyboard focus from the search to the last option when moving up", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  picker.open({ trigger, candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }] });
  ownerDocument.getElementById("globalAssigneePicker").dispatch("keydown", { key: "ArrowUp" });

  assert.equal(ownerDocument.activeElement.getAttribute("data-assignee-id"), "2");
});

test("filters both unassigned and user options and exposes an empty result", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  picker.open({ trigger, candidates: [{ id: 1, name: "Alice", username: "alice" }] });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  const search = byClass(portal, "global-assignee-picker__search");
  const empty = byClass(portal, "global-assignee-picker__empty");

  search.value = "未分";
  search.dispatch("input");
  assert.equal(portal.querySelectorAll("button[data-assignee-id]").length, 1);
  assert.ok(optionByID(portal, 0));
  assert.equal(empty.hidden, true);

  search.value = "ali";
  search.dispatch("input");
  assert.equal(portal.querySelectorAll("button[data-assignee-id]").length, 1);
  assert.ok(optionByID(portal, 1));

  search.value = "nobody";
  search.dispatch("input");
  assert.equal(portal.querySelectorAll("button[data-assignee-id]").length, 0);
  assert.equal(empty.hidden, false);
});

test("renders external, avatar, selected-check and option semantics", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  picker.open({
    trigger,
    selectedID: 2,
    candidates: [
      { id: 1, name: "Alice", avatarURL: "https://example.test/alice.png", external: true },
      { id: 2, name: "Bob", avatarURL: "", external: false },
    ],
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  const external = optionByID(portal, 1);
  const selected = optionByID(portal, 2);

  assert.equal(external.getAttribute("role"), "option");
  assert.equal(external.getAttribute("aria-selected"), "false");
  assert.equal(byClass(external, "global-assignee-picker__avatar").tagName, "IMG");
  assert.equal(byClass(external, "global-assignee-picker__external").textContent, "外部");
  assert.equal(selected.getAttribute("aria-selected"), "true");
  assert.equal(byClass(selected, "global-assignee-picker__avatar--initial").getAttribute("aria-hidden"), "true");
  assert.equal(byClass(selected, "global-assignee-picker__check").getAttribute("aria-hidden"), "true");
  assert.equal(byClass(selected, "global-assignee-picker__check").textContent, "√", "the selected option must carry the check mark");
});

test("chooses from delegated option click and Enter on the focused option", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  const chosen = [];
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }, { id: 3, name: "三号" }],
    onSelect: (id) => { chosen.push(id); return false; },
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  byClass(portal, "global-assignee-picker__options").dispatch("click", { target: optionByID(portal, 2) });
  assert.deepEqual(chosen, [2]);
  await new Promise(setImmediate);
  optionByID(portal, 3).focus();
  portal.dispatch("keydown", { target: optionByID(portal, 3), key: "Enter" });
  assert.deepEqual(chosen, [2, 3]);
});

test("repositions on resize and captured scroll, then closes for a disconnected trigger", () => {
  const ownerDocument = new FakeDocument();
  const ownerWindow = createFakeWindow();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow });
  const trigger = ownerDocument.createElement("button");
  let measurements = 0;
  trigger.getBoundingClientRect = () => {
    measurements += 1;
    return { left: 10, top: 10, bottom: 42, width: 100, height: 32 };
  };
  ownerDocument.body.append(trigger);
  picker.open({ trigger, candidates: [] });
  const initialMeasurements = measurements;
  ownerWindow.dispatch("resize");
  ownerDocument.dispatch("scroll");
  assert.ok(measurements >= initialMeasurements + 2);
  trigger.remove();
  ownerWindow.dispatch("resize");
  assert.equal(picker.isOpen(), false);
  assert.equal(ownerDocument.getElementById("globalAssigneePicker").hidden, true);
});

test("ignores a pending selection settlement after the picker closes", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  let resolveSave;
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }],
    onSelect: () => new Promise((resolve) => { resolveSave = resolve; }),
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  const pending = picker.choose(2);
  picker.close();
  assert.equal(await picker.choose(2), false);
  resolveSave(true);
  await pending;

  assert.equal(picker.isOpen(), false);
  assert.equal(portal.hidden, true);
  assert.equal(optionByID(portal, 1).getAttribute("aria-selected"), "true");
});

test("keeps a deferred save locked through close and reopen without stale UI mutation", async () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const firstTrigger = ownerDocument.createElement("button");
  const secondTrigger = ownerDocument.createElement("button");
  ownerDocument.body.append(firstTrigger, secondTrigger);
  const writes = [];
  let resolveFirst;
  picker.open({
    trigger: firstTrigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }],
    onSelect: (id) => { writes.push(id); return new Promise((resolve) => { resolveFirst = resolve; }); },
  });
  const firstSelection = picker.choose(2);
  picker.close();
  picker.open({
    trigger: secondTrigger,
    selectedID: 3,
    candidates: [{ id: 3, name: "三号" }, { id: 4, name: "四号" }],
    onSelect: (id) => { writes.push(id); return true; },
  });

  const portal = ownerDocument.getElementById("globalAssigneePicker");
  assert.equal(optionByID(portal, 3).disabled, true);
  assert.equal(await picker.choose(4), false);
  assert.deepEqual(writes, [2]);
  resolveFirst(true);
  assert.equal(await firstSelection, true);
  assert.equal(optionByID(portal, 3).disabled, false);
  assert.equal(optionByID(portal, 3).getAttribute("aria-selected"), "true");
  assert.equal(optionByID(portal, 4).getAttribute("aria-selected"), "false");
  assert.equal(await picker.choose(4), true);
  assert.deepEqual(writes, [2, 4]);
});

test("cleans controller ARIA state from every associated trigger on destroy", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const firstTrigger = ownerDocument.createElement("button");
  const secondTrigger = ownerDocument.createElement("button");
  ownerDocument.body.append(firstTrigger, secondTrigger);
  picker.open({ trigger: firstTrigger, candidates: [] });
  picker.open({ trigger: secondTrigger, candidates: [] });
  picker.destroy();

  for (const trigger of [firstTrigger, secondTrigger]) {
    assert.equal(trigger.getAttribute("aria-expanded"), null);
    assert.equal(trigger.getAttribute("aria-controls"), null);
  }
});

test("continues destroy cleanup when an onClose callback throws", () => {
  const ownerDocument = new FakeDocument();
  const ownerWindow = createFakeWindow();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  picker.open({ trigger, candidates: [], onClose: () => { throw new Error("consumer failure"); } });

  assert.doesNotThrow(() => picker.destroy());
  assert.doesNotThrow(() => picker.destroy());
  assert.equal(ownerDocument.getElementById("globalAssigneePicker"), null);
  assert.equal(ownerDocument.listenerCount(), 0);
  assert.equal(ownerWindow.listenerCount(), 0);
});

test("reuses an open connected trigger without closing or clearing its query", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  let closeCalls = 0;
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "Alice" }],
    onClose: () => { closeCalls += 1; },
  });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  const search = byClass(portal, "global-assignee-picker__search");
  search.value = "ali";
  search.dispatch("input");

  picker.open({ trigger, selectedID: 1, candidates: [{ id: 1, name: "Alice" }] });

  assert.equal(closeCalls, 0);
  assert.equal(search.value, "ali");
  assert.equal(picker.isOpen(), true);
});

test("does not intercept navigation keys from controls outside the portal", () => {
  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  const outside = ownerDocument.createElement("input");
  ownerDocument.body.append(trigger, outside);
  picker.open({ trigger, candidates: [{ id: 1, name: "一号" }] });
  outside.focus();
  let prevented = 0;
  ownerDocument.dispatch("keydown", { key: "ArrowDown", target: outside, preventDefault: () => { prevented += 1; } });
  ownerDocument.dispatch("keydown", { key: "Enter", target: outside, preventDefault: () => { prevented += 1; } });

  assert.equal(prevented, 0);
  assert.equal(ownerDocument.activeElement, outside);
});

test("positions below, above, and within eight-pixel viewport gutters", () => {
  const belowDocument = new FakeDocument();
  const belowWindow = createFakeWindow();
  const belowTrigger = belowDocument.createElement("button");
  belowTrigger.getBoundingClientRect = () => ({ left: 20, top: 100, bottom: 130, width: 100, height: 30 });
  belowDocument.body.append(belowTrigger);
  createGlobalAssigneePicker({ ownerDocument: belowDocument, ownerWindow: belowWindow }).open({ trigger: belowTrigger, candidates: [] });
  const belowPortal = belowDocument.getElementById("globalAssigneePicker");
  assert.equal(belowPortal.style.top, "134px");
  assert.equal(belowPortal.style.left, "20px");

  const aboveDocument = new FakeDocument();
  const aboveWindow = createFakeWindow();
  const aboveTrigger = aboveDocument.createElement("button");
  aboveTrigger.getBoundingClientRect = () => ({ left: 20, top: 730, bottom: 762, width: 100, height: 32 });
  aboveDocument.body.append(aboveTrigger);
  createGlobalAssigneePicker({ ownerDocument: aboveDocument, ownerWindow: aboveWindow }).open({ trigger: aboveTrigger, candidates: [] });
  assert.equal(aboveDocument.getElementById("globalAssigneePicker").style.top, "694px");

  const clampedDocument = new FakeDocument();
  const clampedWindow = createFakeWindow();
  clampedWindow.innerWidth = 100;
  clampedWindow.innerHeight = 100;
  const clampedTrigger = clampedDocument.createElement("button");
  clampedTrigger.getBoundingClientRect = () => ({ left: -30, top: -10, bottom: -5, width: 100, height: 32 });
  clampedDocument.body.append(clampedTrigger);
  createGlobalAssigneePicker({ ownerDocument: clampedDocument, ownerWindow: clampedWindow }).open({ trigger: clampedTrigger, candidates: [] });
  const clampedPortal = clampedDocument.getElementById("globalAssigneePicker");
  assert.equal(clampedPortal.style.top, "8px");
  assert.equal(clampedPortal.style.left, "8px");
});

test("outside pointer, escape, and destroy clean up an open picker", () => {
  const ownerDocument = new FakeDocument();
  const ownerWindow = createFakeWindow();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  let closed = 0;
  picker.open({ trigger, candidates: [], onClose: () => { closed += 1; } });
  const portal = ownerDocument.getElementById("globalAssigneePicker");
  assert.equal(ownerDocument.listenerCount("pointerdown", true), 1);
  assert.equal(ownerDocument.listenerCount("scroll", true), 1);
  assert.equal(ownerDocument.listenerCount("keydown", false), 1);
  assert.equal(portal.listenerCount("keydown", false), 1);
  ownerDocument.dispatch("pointerdown", { target: ownerDocument.body });
  assert.equal(picker.isOpen(), false);
  assert.equal(closed, 1);

  picker.open({ trigger, candidates: [] });
  ownerDocument.dispatch("keydown", { key: "Escape" });
  assert.equal(ownerDocument.activeElement, trigger);
  picker.destroy();
  picker.destroy();

  assert.equal(ownerDocument.getElementById("globalAssigneePicker"), null);
  assert.equal(trigger.getAttribute("aria-expanded"), null);
  assert.equal(trigger.getAttribute("aria-controls"), null);
  assert.equal(ownerDocument.listenerCount(), 0);
  assert.equal(ownerWindow.listenerCount(), 0);
  assert.equal(portal.listenerCount(), 0);
});

test("task detail Escape closes the global picker before the drawer even while a save is pending", async () => {
  const appSource = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(
    appSource,
    /document\.addEventListener\("keydown", \(event\) => \{\s*if \(event\.defaultPrevented && event\.key === "Escape"\) return;\s*if \(handleTaskDetailMediaPreviewKeydown\(event\)\) return;\s*if \(!elements\.taskAttachmentDeleteDialog\?\.hidden/,
    "the task-detail document listener must yield to the earlier global-picker Escape listener",
  );

  const ownerDocument = new FakeDocument();
  const picker = createGlobalAssigneePicker({ ownerDocument, ownerWindow: createFakeWindow() });
  const trigger = ownerDocument.createElement("button");
  ownerDocument.body.append(trigger);
  let resolveSave;
  const pendingSave = new Promise(resolve => { resolveSave = resolve; });
  let drawerOpen = true;
  ownerDocument.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && drawerOpen) drawerOpen = false;
  });
  picker.open({
    trigger,
    selectedID: 1,
    candidates: [{ id: 1, name: "一号" }, { id: 2, name: "二号" }],
    onSelect: () => pendingSave,
  });
  const save = picker.choose(2);

  const firstEscape = ownerDocument.dispatch("keydown", { key: "Escape", target: trigger });
  assert.equal(firstEscape.defaultPrevented, true);
  assert.equal(picker.isOpen(), false);
  assert.equal(drawerOpen, true, "the first Escape must leave task detail open");
  assert.equal(ownerDocument.activeElement, trigger);

  resolveSave(true);
  assert.equal(await save, true);
  assert.equal(drawerOpen, true, "the pending settlement must not close task detail after the picker closes");

  const secondEscape = ownerDocument.dispatch("keydown", { key: "Escape", target: trigger });
  assert.equal(secondEscape.defaultPrevented, false);
  assert.equal(drawerOpen, false, "the next unhandled Escape may close task detail");
  picker.destroy();
});

test("contains the portal markup, event, async-staleness, and keyboard contracts", async () => {
  const source = await readFile(new URL("../global-assignee-picker.js", import.meta.url), "utf8");
  for (const token of [
    "global-assignee-picker__search", "添加负责人", "搜索负责人", "role\", \"listbox",
    "global-assignee-picker__empty", "未找到负责人",
    "data-assignee-id", "aria-selected", "onError", "requestToken", "pointerdown",
    "ArrowDown", "ArrowUp", "Escape", "removeEventListener", "aria-controls",
  ]) assert.match(source, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(source, /innerHTML/);
});

test("styles the global picker portal without overriding hidden state", async () => {
  const css = await readFile(new URL("../styles-ui-system.css", import.meta.url), "utf8");
  for (const token of [
    ".global-assignee-picker", "position: fixed", "z-index: 1200", "width: min(200px, calc(100vw - 16px))",
    ".global-assignee-picker[hidden]", "display: none", "global-assignee-picker__search:focus-visible",
    "max-height: 244px", "global-assignee-picker__option:focus-visible", "min-height: 44px",
    "overflow: hidden",
    "0 8px 24px rgba(35, 53, 75, .16)", "gap: 10px",
    "global-assignee-picker__check", "font-family: var(--font)",
  ]) assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(css, /body\.ui-a-theme \.global-assignee-picker__option\.is-selected\s*\{[^}]*background:\s*var\(--bg-surface-hover\);/);
});

test("super administrators are excluded by role even when they are project members", () => {
  const users = [
    { id: 1, status: "active", company_role: "super_admin", display_name: "Renamed root" },
    { id: 2, status: "active", company_role: "admin", display_name: "Enterprise admin" },
    { id: 3, status: "active", company_role: "member", display_name: "Member" },
  ];
  const members = users.map(user => ({ user_id: user.id }));
  assert.deepEqual(normalizeGlobalAssigneeCandidates(users, members).map(user => user.id), [2, 3]);
});
