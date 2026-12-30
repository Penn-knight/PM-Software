import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCalendarGrid,
  reminderTimeState,
  createGlobalDatePanel,
  createGlobalDateDraft,
  reduceGlobalDateDraft,
  serializeGlobalDateDraft,
  validateGlobalDateDraft,
} from "../global-date-panel.js";

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.hidden = false;
    this.disabled = false;
    this.listeners = new Map();
    this.rect = null;
  }
  append(...children) {
    for (const child of children) {
      if (child == null) continue;
      child.parentNode = this;
      this.children.push(child);
    }
  }
  prepend(...children) {
    for (const child of [...children].reverse()) {
      if (child == null) continue;
      child.parentNode = this;
      this.children.unshift(child);
    }
  }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type, init = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() {}, ...init };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
  contains(target) {
    return target === this || this.children.some((child) => child.contains?.(target));
  }
  focus() { this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return this.rect ?? { left: 20, top: 30, right: 120, bottom: 50, width: 100, height: 20 }; }
}

class FakeDocument {
  constructor() {
    this.body = new FakeElement("body", this);
    this.activeElement = this.body;
    this.listeners = new Map();
    this.defaultView = { innerWidth: 1024, innerHeight: 768, scrollX: 0, scrollY: 0 };
  }
  createElement(tagName) { return new FakeElement(tagName, this); }
  addEventListener(type, listener, options) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push({ listener, options });
    this.listeners.set(type, listeners);
  }
  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item.listener !== listener));
  }
  dispatch(type, init = {}) {
    const event = { type, target: this.body, key: "", preventDefault() {}, ...init };
    for (const item of this.listeners.get(type) ?? []) item.listener(event);
  }
}

function descendants(root) {
  return [root, ...root.children.flatMap(descendants)];
}

function byClass(root, className) {
  return descendants(root).filter((node) => node.className.split(/\s+/).includes(className));
}

function buttonByText(root, text) {
  return descendants(root).find((node) => node.tagName === "BUTTON" && node.textContent === text);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("calendar grid is Sunday-first and always contains 42 cells", () => {
  const cells = buildCalendarGrid({ year: 2026, month: 8 });

  assert.equal(cells.length, 42);
  assert.deepEqual(cells.slice(0, 7).map((cell) => cell.date), [
    "2026-07-26", "2026-07-27", "2026-07-28", "2026-07-29",
    "2026-07-30", "2026-07-31", "2026-08-01",
  ]);
  assert.equal(cells[0].outsideMonth, true);
  assert.equal(cells[6].outsideMonth, false);
  assert.equal(cells.at(-1).date, "2026-09-05");
  assert.equal(cells.at(-1).outsideMonth, true);
});

test("calendar grid marks the selected date", () => {
  const cells = buildCalendarGrid({
    year: 2026,
    month: 8,
    selectedDate: "2026-08-12",
  });

  assert.equal(cells.filter((cell) => cell.selected).length, 1);
  assert.equal(cells.find((cell) => cell.selected).date, "2026-08-12");
});

test("calendar grid handles leap years", () => {
  const cells = buildCalendarGrid({ year: 2028, month: 2 });
  const leapDay = cells.find((cell) => cell.date === "2028-02-29");

  assert.ok(leapDay);
  assert.equal(leapDay.outsideMonth, false);
});

test("global date draft accepts optional endpoints and an independent reminder", () => {
  const empty = createGlobalDateDraft();
  assert.deepEqual(empty, {
    startDate: "", startTime: "", endDate: "", endTime: "", reminderAt: "", reminderTime: "", reminderPreset: "",
  });

  const reminderOnly = createGlobalDateDraft({
    remind_at: "2026-08-13T10:30:00+08:00",
  });
  assert.equal(reminderOnly.startDate, "");
  assert.equal(reminderOnly.endDate, "");
  assert.equal(reminderOnly.reminderAt, "2026-08-13T10:30");
  assert.equal(reminderOnly.reminderTime, "10:30:00");
  assert.equal(
    validateGlobalDateDraft(reminderOnly, "2026-08-12T10:00:00+08:00").valid,
    true,
  );
});

test("global date draft accepts either endpoint on its own", () => {
  const now = "2026-08-12T10:00:00+08:00";

  assert.equal(validateGlobalDateDraft({
    startDate: "2026-08-13", startTime: "09:00",
    endDate: "", endTime: "", reminderAt: "",
  }, now).valid, true);
  assert.equal(validateGlobalDateDraft({
    startDate: "", startTime: "",
    endDate: "2026-08-13", endTime: "18:00", reminderAt: "",
  }, now).valid, true);
});

test("global date draft allows an end before its start", () => {
  const result = validateGlobalDateDraft({
    startDate: "2026-08-13", startTime: "09:00",
    endDate: "2026-08-12", endTime: "18:00", reminderAt: "",
  }, "2026-08-12T10:00:00+08:00");

  assert.equal(result.valid, true);
});

test("global date draft allows reversed times on the same day", () => {
  const result = validateGlobalDateDraft({
    startDate: "2026-08-13", startTime: "18:01",
    endDate: "2026-08-13", endTime: "18:00", reminderAt: "",
  }, "2026-08-12T10:00:00+08:00");

  assert.equal(result.valid, true);
});

test("global date draft accepts a reminder that is not in the future", () => {
  const result = validateGlobalDateDraft({
    startDate: "", startTime: "", endDate: "", endTime: "",
    reminderAt: "2026-08-12T10:00",
  }, "2026-08-12T10:00:00+08:00");

  assert.equal(result.valid, true);
  assert.equal(result.code, "");
});

test("global date draft allows entering time before its paired date", () => {
  const startResult = validateGlobalDateDraft({
    startDate: "", startTime: "09:00", endDate: "", endTime: "", reminderAt: "",
  }, "2026-08-12T10:00:00+08:00");
  const endResult = validateGlobalDateDraft({
    startDate: "", startTime: "", endDate: "", endTime: "18:00", reminderAt: "",
  }, "2026-08-12T10:00:00+08:00");

  assert.equal(startResult.valid, true);
  assert.equal(endResult.valid, true);
});

test("serialization combines reminder seconds with the end date in Asia/Shanghai", () => {
  const serialized = serializeGlobalDateDraft({
    startDate: "2026-08-12", startTime: "09:05",
    endDate: "2026-08-13", endTime: "18:30",
    reminderAt: "2026-08-12T08:00",
    reminderTime: "08:00:07",
  });

  assert.deepEqual(serialized, {
    start_at: "2026-08-12T09:05:00+08:00",
    end_at: "2026-08-13T18:30:00+08:00",
    remind_at: "2026-08-13T08:00:07+08:00",
  });
  assert.deepEqual(Object.keys(serialized).sort(), ["end_at", "remind_at", "start_at"]);
});

test("draft reducer updates selections immutably and clears all values", () => {
  const initial = createGlobalDateDraft({ end_at: "2026-08-12T00:00:00+08:00" });
  const selected = reduceGlobalDateDraft(initial, {
    type: "select-date",
    field: "startDate",
    value: "2026-08-10",
  });
  const cleared = reduceGlobalDateDraft(selected, { type: "clear-all" });

  assert.notEqual(selected, initial);
  assert.equal(initial.startDate, "");
  assert.equal(selected.startDate, "2026-08-10");
  assert.deepEqual(cleared, createGlobalDateDraft());
});

test("draft reducer supports set-field and replace", () => {
  const initial = createGlobalDateDraft();
  const withTime = reduceGlobalDateDraft(initial, {
    type: "set-field", field: "startTime", value: "09:15",
  });
  const replacement = reduceGlobalDateDraft(withTime, {
    type: "replace",
    value: { end_at: "2026-08-20T18:00:00+08:00" },
  });

  assert.equal(withTime.startTime, "09:15");
  assert.deepEqual(replacement, {
    startDate: "", startTime: "", endDate: "2026-08-20",
    endTime: "18:00", reminderAt: "", reminderTime: "", reminderPreset: "",
  });
});

test("date setting timestamps reject trailing junk instead of truncating its prefix", () => {
  const draft = createGlobalDateDraft({
    start_at: "2026-08-13T09:00:00+08:00junk",
  });
  const result = validateGlobalDateDraft(draft, "2026-08-12T10:00:00+08:00");

  assert.notEqual(draft.startDate, "2026-08-13");
  assert.equal(result.code, "date_setting_invalid");
});

test("date setting timestamps reject invalid complete local and RFC3339 values", () => {
  for (const start_at of [
    "2026-02-30T09:00",
    "2026-08-13T25:00",
    "2026-08-13T09:00:00+25:00",
    "2026-08-13T09:00:00z",
  ]) {
    const draft = createGlobalDateDraft({ start_at });
    const result = validateGlobalDateDraft(draft, "2026-08-12T10:00:00+08:00");
    assert.equal(result.code, "date_setting_invalid", start_at);
  }
});

test("global date panel renders one body portal with the full calendar controls", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });

  panel.open({
    anchor,
    mode: "full",
    value: { start_at: "2026-08-12T09:00:00+08:00" },
    today: "2026-08-12",
    onSave: async () => {},
  });

  assert.equal(panel.isOpen(), true);
  assert.equal(byClass(document.body, "global-date-panel").length, 1);
  assert.equal(anchor.getAttribute("aria-controls"), byClass(document.body, "global-date-panel")[0].id);
  assert.equal(anchor.getAttribute("aria-expanded"), "true");
  assert.equal(byClass(document.body, "global-date-panel-day").length, 42);
  assert.deepEqual(byClass(document.body, "global-date-panel-weekday").map((node) => node.textContent), ["日", "一", "二", "三", "四", "五", "六"]);
  assert.ok(buttonByText(document.body, "全部清除"));
  assert.equal(buttonByText(document.body, "确定"), undefined);
  assert.equal(byClass(document.body, "global-date-panel-reminder").length, 1);
  assert.equal(byClass(document.body, "global-date-panel-inline-error").length, 1);
  assert.equal(document.activeElement.textContent, "12");
  panel.close({ restore: false });
  assert.equal(anchor.getAttribute("aria-controls"), null);
  assert.equal(anchor.getAttribute("aria-expanded"), "false");
});

test("global date panel full mode follows the global reference layout and expands optional time controls", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document, now: () => new Date("2026-08-12T10:00:00+08:00") });
  const saves = [];

  panel.open({
    anchor,
    mode: "full",
    value: {
      start_at: "2026-08-01T00:00:00+08:00",
      end_at: "2026-08-14T00:00:00+08:00",
    },
    today: "2026-08-12",
    onSave: async (value) => saves.push(value),
  });

  const inputs = byClass(document.body, "global-date-panel-input");
  assert.deepEqual(
    inputs.map((input) => input.getAttribute("data-global-date-field")),
    ["startDate", "endDate"],
  );
  assert.deepEqual(inputs.map((input) => input.value), ["2026/08/01", "2026/08/14"]);
  assert.equal(inputs.some((input) => input.type === "datetime-local"), false);
  assert.equal(byClass(document.body, "global-date-panel-month")[0].tagName, "SELECT");
  assert.equal(byClass(document.body, "global-date-panel-specific-time").length, 1);
  assert.equal(byClass(document.body, "global-date-panel-range-start").length, 1);
  assert.equal(byClass(document.body, "global-date-panel-range-end").length, 1);
  assert.ok(byClass(document.body, "global-date-panel-range-start")[0].className.includes("is-row-end"));
  assert.ok(byClass(document.body, "global-date-panel-day").filter((day) => day.className.includes("is-in-range")).length > 0);
  assert.equal(document.activeElement.getAttribute("data-date"), "2026-08-14");

  const specificTime = byClass(document.body, "global-date-panel-specific-time-input")[0];
  assert.equal(specificTime.checked, false);
  specificTime.checked = true;
  specificTime.dispatch("change");
  assert.deepEqual(
    byClass(document.body, "global-date-panel-input").map((input) => input.getAttribute("data-global-date-field")),
    ["startDate", "endDate", "startTime", "endTime"],
  );

  buttonByText(document.body, "到期提醒").dispatch("click");
  assert.deepEqual(
    byClass(document.body, "global-date-panel-reminder-option").map((button) => button.textContent),
    ["当天 18:00", "截止前 1 天 09:00", "截止前 2 天 09:00", "截止前 1 周 09:00"],
  );
  assert.equal(byClass(document.body, "global-date-panel-reset-icon").length, 1);
  buttonByText(document.body, "截止前 1 天 09:00").dispatch("click");
  assert.equal(byClass(document.body, "global-date-panel-reminder-menu").length, 0);
  assert.equal(
    byClass(document.body, "global-date-panel-reminder-action")[0].textContent,
    "截止前 1 天 09:00",
  );
  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byClass(document.body, "global-date-panel-inline-error")[0]?.textContent || "", "");
  assert.equal(panel.isOpen(), false);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].remind_at, "2026-08-13T09:00:00+08:00");
  assert.equal(descendants(document.body).some((node) => node.textContent === "开始时间（选填）"), false);
  assert.equal(descendants(document.body).some((node) => node.textContent === "结束时间（选填）"), false);

  panel.open({
    anchor,
    mode: "full",
    value: saves[0],
    today: "2026-08-12",
    onSave: async () => {},
  });
  assert.equal(
    byClass(document.body, "global-date-panel-reminder-action")[0].textContent,
    "截止前 1 天 09:00",
  );
});

test("global date panel filter mode renders and saves both range endpoints", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const saves = [];
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, mode: "filter", value: {}, today: "2026-08-12", onSave: async (value) => saves.push(value) });

  assert.equal(byClass(document.body, "global-date-panel-reminder").length, 0);
  buttonByText(document.body, "10").dispatch("click");
  buttonByText(document.body, "12").dispatch("click");
  assert.equal(byClass(document.body, "is-range-start").length, 1);
  assert.equal(byClass(document.body, "is-range-end").length, 1);
  assert.equal(byClass(document.body, "is-in-range").length, 1);
  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), false);
  assert.deepEqual(saves, [{
    start_at: "2026-08-10T00:00:00+08:00",
    end_at: "2026-08-12T00:00:00+08:00",
    remind_at: "",
  }]);
});

test("selecting both dates leaves the panel open until an outside click saves the range", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const saves = [];
  const panel = createGlobalDatePanel({ document });

  panel.open({
    anchor,
    mode: "full",
    primaryDateField: "startDate",
    value: {},
    today: "2026-08-12",
    onSave: async (value) => saves.push(value),
  });

  byClass(document.body, "global-date-panel-input")
    .find((input) => input.getAttribute("data-global-date-field") === "startDate")
    .dispatch("focus");
  buttonByText(document.body, "10").dispatch("click");

  const dateInputsAfterStart = byClass(document.body, "global-date-panel-input");
  const startInput = dateInputsAfterStart.find((input) => input.getAttribute("data-global-date-field") === "startDate");
  const endInput = dateInputsAfterStart.find((input) => input.getAttribute("data-global-date-field") === "endDate");
  assert.equal(startInput.value, "2026/08/10");
  assert.equal(endInput.value, "");
  assert.equal(
    document.activeElement.getAttribute("data-global-date-field"),
    "endDate",
    "selecting a start date must focus the end-date field",
  );

  buttonByText(document.body, "12").dispatch("click");
  const dateInputsAfterEnd = byClass(document.body, "global-date-panel-input");
  assert.deepEqual(dateInputsAfterEnd.map((input) => input.value), ["2026/08/10", "2026/08/12"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(panel.isOpen(), true);
  assert.equal(saves.length, 0);
  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(panel.isOpen(), false);
  assert.deepEqual(saves, [{
    start_at: "2026-08-10T00:00:00+08:00",
    end_at: "2026-08-12T00:00:00+08:00",
    remind_at: "",
  }]);
});

test("closing a dirty calendar on revocation detaches outside save and reopening starts from the stored date", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({document});
  const saves = [];
  const open = () => panel.open({
    anchor, primaryDateField: "endDate", value: {end_at: "2099-08-11T00:00:00+08:00"},
    onSave: value => saves.push(value.end_at),
  });
  open();
  assert.equal(panel.activeTrigger(), anchor);
  buttonByText(document.body, "12").dispatch("click");
  panel.close({restore: false});
  assert.equal(panel.activeTrigger(), undefined);
  document.dispatch("pointerdown");
  assert.deepEqual(saves, []);
  open();
  const end = byClass(document.body, "global-date-panel-input").find(input => input.getAttribute("data-global-date-field") === "endDate");
  assert.equal(end.value, "2099/08/11");
  buttonByText(document.body, "13").dispatch("click");
  document.dispatch("pointerdown");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saves, ["2099-08-13T00:00:00+08:00"]);
});

test("global date panel failed outside save keeps the draft open and shows an inline error", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, value: {}, today: "2026-08-12", onSave: async () => { throw new Error("保存失败"); } });
  panel.updateDraft({ startDate: "2026-08-13" });

  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), true);
  assert.equal(byClass(document.body, "global-date-panel-inline-error")[0].textContent, "保存失败");
});

test("global date panel can make the end date the primary calendar selection", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const saves = [];
  const panel = createGlobalDatePanel({ document });
  panel.open({
    anchor,
    mode: "full",
    primaryDateField: "endDate",
    value: { end_at: "2026-08-20T00:00:00+08:00" },
    today: "2026-08-12",
    onSave: async (value) => saves.push(value),
  });

  assert.ok(
    byClass(document.body, "is-range-end")[0].className.includes("is-unpaired"),
    "an end date without a start date must render as a standalone circle",
  );

  buttonByText(document.body, "24").dispatch("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.isOpen(), true);
  assert.equal(saves.length, 0);
  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(saves[0].start_at, "");
  assert.equal(saves[0].end_at, "2026-08-24T00:00:00+08:00");
});

test("global date panel Escape cancels without saving and restores focus to the anchor", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  let saves = 0;
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, value: {}, today: "2026-08-12", onSave: async () => { saves += 1; } });
  panel.updateDraft({ startDate: "2026-08-20" });

  document.dispatch("keydown", { key: "Escape", target: document.activeElement });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), false);
  assert.equal(saves, 0);
  assert.equal(document.activeElement, anchor);
});

test("worklog full panel Escape retains committed hidden fields and module draft without submit", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const hidden = { start_date: "2026-08-12", end_date: "2026-08-14" };
  const committedDraft = {
    start_at: "2026-08-12T00:00:00+08:00",
    end_at: "2026-08-14T00:00:00+08:00",
    remind_at: "2026-08-12T18:00:00+08:00",
  };
  let moduleDraft = committedDraft;
  let submits = 0;
  const requests = [];
  const panel = createGlobalDatePanel({ document });
  panel.open({
    anchor,
    mode: "full",
    value: moduleDraft,
    today: "2026-08-12",
    onSave: async (value) => {
      submits += 1;
      requests.push(value);
      moduleDraft = value;
      hidden.start_date = value.start_at.slice(0, 10);
      hidden.end_date = value.end_at.slice(0, 10);
    },
  });
  panel.updateDraft({ startDate: "2026-08-20", endDate: "2026-08-22" });

  document.dispatch("keydown", { key: "Escape", target: document.activeElement });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), false);
  assert.deepEqual(hidden, { start_date: "2026-08-12", end_date: "2026-08-14" });
  assert.equal(moduleDraft, committedDraft);
  assert.equal(submits, 0);
  assert.deepEqual(requests, []);
});

test("global date panel filter Escape preserves hidden query values without save or request", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const hidden = { date_from: "2026-08-03", date_to: "2026-08-12" };
  const query = { ...hidden };
  let saves = 0;
  let applies = 0;
  const requests = [];
  const panel = createGlobalDatePanel({ document });
  panel.open({
    anchor,
    mode: "filter",
    value: { start_at: hidden.date_from, end_at: hidden.date_to },
    today: "2026-08-12",
    onSave: async (value) => {
      saves += 1;
      hidden.date_from = value.start_at;
      hidden.date_to = value.end_at;
      Object.assign(query, hidden);
      applies += 1;
      requests.push({ ...query });
    },
  });
  assert.equal(byClass(document.body, "global-date-panel-reminder").length, 0);
  panel.updateDraft({ startDate: "2026-08-05", endDate: "2026-08-20" });

  document.dispatch("keydown", { key: "Escape", target: document.activeElement });
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), false);
  assert.deepEqual(hidden, { date_from: "2026-08-03", date_to: "2026-08-12" });
  assert.deepEqual(query, { date_from: "2026-08-03", date_to: "2026-08-12" });
  assert.equal(saves, 0);
  assert.equal(applies, 0);
  assert.deepEqual(requests, []);
});

test("global date panel stale outside save cannot close a newer panel session", async () => {
  const document = new FakeDocument();
  const firstAnchor = document.createElement("button");
  const secondAnchor = document.createElement("button");
  document.body.append(firstAnchor, secondAnchor);
  const firstSave = deferred();
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor: firstAnchor, value: {}, today: "2026-08-12", onSave: () => firstSave.promise });
  document.dispatch("pointerdown", { target: document.body });

  panel.open({ anchor: secondAnchor, value: { end_at: "2026-08-22T00:00:00+08:00" }, today: "2026-08-12", onSave: async () => {} });
  firstSave.resolve();
  await new Promise((resolve) => setTimeout(resolve));

  assert.equal(panel.isOpen(), true);
  assert.equal(byClass(document.body, "global-date-panel-day").find((node) => node.getAttribute("aria-selected") === "true").textContent, "22");
});

test("global date panel appends its portal to the injected root and derives today from injected now", () => {
  const document = new FakeDocument();
  const root = document.createElement("main");
  document.body.append(root);
  const anchor = document.createElement("button");
  root.append(anchor);
  const panel = createGlobalDatePanel({
    root,
    now: () => new Date("2028-02-29T08:00:00+08:00"),
  });

  panel.open({ anchor, mode: "full", value: {}, onSave: async () => {} });

  assert.equal(byClass(root, "global-date-panel").length, 1);
  assert.equal(byClass(document.body, "global-date-panel").length, 1);
  assert.equal(document.activeElement.textContent, "29");
  assert.equal(byClass(root, "global-date-panel-month")[0].value, "2028-02");
});

test("global date panel deduplicates an in-flight outside save and permits retry after failure", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const first = deferred();
  let calls = 0;
  const panel = createGlobalDatePanel({ document, now: () => new Date("2026-08-12T08:00:00+08:00") });
  panel.open({ anchor, value: {}, onSave: () => { calls += 1; return first.promise; } });
  panel.updateDraft({ endDate: "2026-08-13" });
  document.dispatch("pointerdown", { target: document.body });
  document.dispatch("pointerdown", { target: document.body });
  assert.equal(calls, 1);
  assert.equal(byClass(document.body, "global-date-panel")[0].inert, true);
  first.reject(new Error("失败"));
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(byClass(document.body, "global-date-panel")[0].inert, false);
  document.dispatch("pointerdown", { target: document.body });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(calls, 2);
});

test("global date panel clamps right and flips above a bottom viewport anchor", () => {
  const document = new FakeDocument();
  document.defaultView.innerWidth = 320;
  document.defaultView.innerHeight = 300;
  const anchor = document.createElement("button");
  anchor.rect = { left: 290, right: 310, top: 270, bottom: 290, width: 20, height: 20 };
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, today: "2026-08-12", onSave: async () => {} });
  const portal = byClass(document.body, "global-date-panel")[0];
  portal.rect = { left: 0, top: 0, right: 280, bottom: 240, width: 280, height: 240 };
  panel.updateDraft({});
  assert.equal(portal.style.left, "32px");
  assert.equal(portal.style.top, "8px");
});

test("global date panel calendar exposes grid semantics and arrow-key focus movement", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, value: { start_at: "2026-08-12T00:00:00+08:00" }, today: "2026-08-12", onSave: async () => {} });
  const grid = byClass(document.body, "global-date-panel-grid")[0];
  assert.equal(grid.getAttribute("role"), "grid");
  const selected = document.activeElement;
  assert.equal(selected.getAttribute("aria-label"), "2026年8月12日");
  assert.equal(selected.getAttribute("role"), "gridcell");
  selected.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(document.activeElement.getAttribute("aria-label"), "2026年8月13日");
  document.activeElement.dispatch("keydown", { key: "ArrowDown" });
  assert.equal(document.activeElement.getAttribute("aria-label"), "2026年8月20日");
});

test("typed date range advances focus and saves only a complete valid range", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const saves = [];
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, value: {}, onSave: async value => saves.push(value) });
  const inputs = byClass(document.body, "global-date-panel-input");
  const start = inputs.find(input => input.getAttribute("data-global-date-field") === "startDate");
  const end = inputs.find(input => input.getAttribute("data-global-date-field") === "endDate");
  start.value = "2026/09/10";
  start.dispatch("input");
  assert.equal(document.activeElement, end);
  end.value = "2026/09/0";
  end.dispatch("input");
  assert.equal(saves.length, 0);
  end.value = "2026/09/09";
  end.dispatch("input");
  assert.equal(saves.length, 0);
  assert.equal(panel.isOpen(), true);
  end.value = "2026/09/12";
  end.dispatch("input");
  assert.equal(panel.isOpen(), true);
  assert.equal(saves.length, 0);
  document.dispatch("pointerdown", { target: document.body });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saves.length, 1);
  assert.equal(saves[0].start_at, "2026-09-10T00:00:00+08:00");
  assert.equal(saves[0].end_at, "2026-09-12T00:00:00+08:00");
  assert.equal(panel.isOpen(), false);
});

test("changing start advances to the existing end without saving it prematurely", async () => {
  for (const method of ["calendar", "typed"]) {
    const document = new FakeDocument();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    const saves = [];
    const panel = createGlobalDatePanel({ document });
    panel.open({ anchor, primaryDateField: "startDate", today: "2026-09-09", value: {
      start_at: "2026-09-02T08:30:00+08:00", end_at: "2026-09-30T23:59:00+08:00",
    }, onSave: async (value, meta) => saves.push({ ...value, ...meta }) });
    if (method === "calendar") {
      descendants(document.body).find(node => node.getAttribute?.("aria-label") === "2026年9月10日").dispatch("click");
    } else {
      const start = byClass(document.body, "global-date-panel-input").find(node => node.getAttribute("data-global-date-field") === "startDate");
      start.focus();
      start.value = "2026/09/10";
      start.dispatch("input");
      start.dispatch("change");
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(panel.isOpen(), true, method);
    assert.equal(saves.length, 0, method);
    assert.equal(document.activeElement.getAttribute("data-global-date-field"), "endDate");
    assert.equal(document.activeElement.value, "2026/09/30");
    if (method === "calendar") {
      descendants(document.body).find(node => node.getAttribute?.("data-date") === "2026-09-21").dispatch("click");
    } else {
      const end = document.activeElement;
      end.value = "2026/09/21";
      end.dispatch("input");
      end.dispatch("change");
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(panel.isOpen(), true, method);
    assert.equal(saves.length, 0, method);
    buttonByText(document.body, "到期提醒").dispatch("click");
    buttonByText(document.body, "截止前 1 天 09:00").dispatch("click");
    assert.equal(saves.length, 0, method);
    document.dispatch("pointerdown", { target: document.body });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saves.length, 1, method);
    assert.equal(saves[0].endSelected, true);
    assert.equal(saves[0].remind_at, "2026-09-20T09:00:00+08:00");
    assert.equal(saves[0].end_at, "2026-09-21T23:59:00+08:00");
    assert.equal(saves[0].start_at, "2026-09-10T08:30:00+08:00");
    assert.equal(panel.isOpen(), false);
  }
});

test("after changing start, cancel discards edits and outside click keeps the old end", async () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  const saves = [];
  for (const cancel of [true, false]) {
    panel.open({ anchor, primaryDateField: "startDate", value: {
      start_at: "2026-09-02", end_at: "2026-09-10",
    }, onSave: value => saves.push(value) });
    descendants(document.body).find(node => node.getAttribute?.("data-date") === "2026-09-03").dispatch("click");
    assert.equal(saves.length, 0);
    if (cancel) byClass(document.body, "global-date-panel-cancel")[0].dispatch("click");
    else document.dispatch("pointerdown", { target: document.body });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(panel.isOpen(), false);
  }
  assert.deepEqual(saves, [{ start_at: "2026-09-03T00:00:00+08:00", end_at: "2026-09-10T00:00:00+08:00", remind_at: "" }]);
});


test("calendar opens the edited endpoint month, or current month when that endpoint is empty", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  for (const [primaryDateField, value, expected] of [
    ["startDate", { end_at: "2026-09-30T00:00:00+08:00" }, "2026-10"],
    ["endDate", { start_at: "2026-09-08T00:00:00+08:00" }, "2026-10"],
    ["startDate", { start_at: "2026-08-08T00:00:00+08:00", end_at: "2026-09-30T00:00:00+08:00" }, "2026-08"],
    ["endDate", { start_at: "2026-08-08T00:00:00+08:00", end_at: "2026-09-30T00:00:00+08:00" }, "2026-09"],
  ]) {
    panel.open({ anchor, primaryDateField, today: "2026-10-20", value, onSave: async () => {} });
    assert.equal(byClass(document.body, "global-date-panel-month")[0].value, expected);
    const draft = createGlobalDateDraft(value);
    for (const field of ["startDate", "endDate"]) {
      const input = byClass(document.body, "global-date-panel-input").find(node => node.getAttribute("data-global-date-field") === field);
      assert.equal(input.value, draft[field].replaceAll("-", "/"));
    }
    panel.close();
  }
});

test("reversed date ranges have isolated selected circles without connecting bands", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  panel.open({ anchor, primaryDateField: "startDate", value: { start_at: "2026-10-20", end_at: "2026-09-30" }, onSave: async () => {} });
  const selected = byClass(document.body, "is-selected").filter(node => node.className.includes("global-date-panel-day"));
  assert.equal(selected.length, 2);
  assert.ok(selected.every(node => node.className.includes("is-unpaired")));
  assert.equal(byClass(document.body, "is-in-range").length, 0);
  panel.close();
});

test("reminder colors follow the reminder minute, including timezone and unset values", () => {
  const at = "2026-10-20T18:00:00+08:00";
  assert.equal(reminderTimeState(at, Date.parse("2026-10-20T17:59:59+08:00")), "before");
  assert.equal(reminderTimeState(at, Date.parse("2026-10-20T10:00:00Z")), "due");
  assert.equal(reminderTimeState(at, Date.parse("2026-10-20T18:00:59+08:00")), "due");
  assert.equal(reminderTimeState(at, Date.parse("2026-10-20T18:01:00+08:00")), "overdue");
  assert.equal(reminderTimeState(""), "none");
});


test("permission rejection closes the date panel and reports once", async () => {
  const document = new FakeDocument(), anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  let writes = 0, messages = 0;
  panel.open({ anchor, value: { end_at: "2026-10-30" }, onSave: async () => {
    writes++; throw Object.assign(new Error("没有权限"), { status: 403 });
  }, onError: () => messages++ });
  panel.updateDraft({ endDate: "2026-10-31" });
  document.dispatch("pointerdown", { target: document.body });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.isOpen(), false); assert.equal(messages, 1);
  document.dispatch("pointerdown", { target: document.body });
  assert.equal(writes, 1);
});

test("unchanged date closes without saving and failed edits can be cancelled", async () => {
  const document = new FakeDocument(), anchor = document.createElement("button");
  document.body.append(anchor);
  const panel = createGlobalDatePanel({ document });
  let writes = 0;
  const options = { anchor, value: { end_at: "2026-10-30" }, onSave: async () => { writes++; throw new Error("保存失败"); } };
  panel.open(options);
  document.dispatch("pointerdown", { target: document.body });
  assert.equal(panel.isOpen(), false); assert.equal(writes, 0);
  panel.open(options); panel.updateDraft({ endDate: "2026-10-31" });
  document.dispatch("pointerdown", { target: document.body });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.isOpen(), true);
  buttonByText(document.body, "取消").dispatch("click");
  assert.equal(panel.isOpen(), false); assert.equal(writes, 1);
});
