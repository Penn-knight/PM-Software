const SHANGHAI_TIMEZONE = "Asia/Shanghai";
const SHANGHAI_OFFSET = "+08:00";
const EMPTY_DRAFT = Object.freeze({
  startDate: "",
  startTime: "",
  endDate: "",
  endTime: "",
  reminderAt: "",
  reminderTime: "",
  reminderPreset: "",
});

const REMINDER_PRESETS = Object.freeze([
  { id: "same-day-1800", label: "当天 18:00", daysBefore: 0, time: "18:00:00" },
  { id: "one-day-before-0900", label: "截止前 1 天 09:00", daysBefore: 1, time: "09:00:00" },
  { id: "two-days-before-0900", label: "截止前 2 天 09:00", daysBefore: 2, time: "09:00:00" },
  { id: "one-week-before-0900", label: "截止前 1 周 09:00", daysBefore: 7, time: "09:00:00" },
]);

function pad(value) {
  return String(value).padStart(2, "0");
}

function dateText(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function timestampParts(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return { date: "", time: "" };
  }

  const text = value.trim();
  const timestampMatch = text.match(
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/,
  );
  if (!timestampMatch) return { date: text, time: "" };

  const [, date, minutes, seconds, offset = ""] = timestampMatch;
  const suffix = seconds && seconds !== "00" ? `:${seconds}` : "";
  const time = minutes + suffix;
  if (!validDate(date) || !validTime(time)) return { date: text, time: "" };

  // A timestamp with seconds must be RFC3339 and therefore carry an offset.
  if (seconds && !offset) return { date: text, time: "" };

  // Values persisted by the date-settings API already use +08:00. Convert any
  // other explicit offset before presenting it as Shanghai-local form fields.
  if (offset && offset !== SHANGHAI_OFFSET) {
    const instant = new Date(text);
    if (!Number.isNaN(instant.getTime())) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: SHANGHAI_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(instant);
      const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return {
        date: `${byType.year}-${byType.month}-${byType.day}`,
        time: `${byType.hour}:${byType.minute}${suffix}`,
      };
    }
    return { date: text, time: "" };
  }

  return { date, time };
}

function reminderText(value) {
  const parts = timestampParts(value);
  return parts.date ? `${parts.date}${parts.time ? `T${parts.time}` : ""}` : "";
}

function reminderTimeText(value) {
  if (typeof value !== "string") return "";
  const match = value.trim().match(
    /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/,
  );
  if (!match || !validTime(match[1])) return "";
  const seconds = match[2] ?? "00";
  return validTime(`${match[1]}:${seconds}`) ? `${match[1]}:${seconds}` : "";
}

function validDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function validTime(value) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
}

function localTimestamp(date, time = "00:00") {
  if (!date) return "";
  const normalizedTime = time || "00:00";
  return `${date}T${normalizedTime.length === 5 ? `${normalizedTime}:00` : normalizedTime}${SHANGHAI_OFFSET}`;
}

function shiftDate(date, days) {
  if (!validDate(date)) return "";
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return dateText(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
}

function reminderPresetByID(id) {
  return REMINDER_PRESETS.find((preset) => preset.id === id);
}

function reminderDateForDraft(draft) {
  const baseDate = draft.endDate || draft.startDate;
  const preset = reminderPresetByID(draft.reminderPreset);
  if (preset && baseDate) return shiftDate(baseDate, -preset.daysBefore);
  return baseDate || timestampParts(draft.reminderAt).date;
}

function invalid(code, field, message) {
  return { valid: false, code, field, message };
}

export function buildCalendarGrid({ year, month, selectedDate = "", today = "" } = {}) {
  const numericYear = Number(year);
  const numericMonth = Number(month);
  if (!Number.isInteger(numericYear) || !Number.isInteger(numericMonth)
      || numericMonth < 1 || numericMonth > 12) {
    throw new TypeError("year and month must describe a valid calendar month");
  }

  const firstWeekday = new Date(Date.UTC(numericYear, numericMonth - 1, 1)).getUTCDay();
  const gridStart = new Date(Date.UTC(numericYear, numericMonth - 1, 1 - firstWeekday));

  return Array.from({ length: 42 }, (_, index) => {
    const cellDate = new Date(gridStart.getTime());
    cellDate.setUTCDate(gridStart.getUTCDate() + index);
    const cellYear = cellDate.getUTCFullYear();
    const cellMonth = cellDate.getUTCMonth() + 1;
    const day = cellDate.getUTCDate();
    const date = dateText(cellYear, cellMonth, day);
    return {
      date,
      day,
      year: cellYear,
      month: cellMonth,
      outsideMonth: cellMonth !== numericMonth || cellYear !== numericYear,
      selected: date === selectedDate,
      today: date === today,
    };
  });
}

export function createGlobalDateDraft(value = {}) {
  const start = timestampParts(value.start_at ?? "");
  const end = timestampParts(value.end_at ?? "");
  const reminderSource = value.reminderAt ?? value.remind_at ?? "";
  const reminderAt = value.reminderAt ?? reminderText(value.remind_at ?? "");
  const reminderTime = value.reminderTime ?? reminderTimeText(reminderSource);
  const draft = {
    startDate: value.startDate ?? start.date,
    startTime: value.startTime ?? start.time,
    endDate: value.endDate ?? end.date,
    endTime: value.endTime ?? end.time,
    reminderAt,
    reminderTime,
    reminderPreset: value.reminderPreset ?? "",
  };
  if (!draft.reminderPreset && reminderAt && reminderTime) {
    const reminderDate = timestampParts(reminderAt).date;
    const baseDate = draft.endDate || draft.startDate;
    draft.reminderPreset = REMINDER_PRESETS.find((preset) => (
      shiftDate(baseDate, -preset.daysBefore) === reminderDate && preset.time === reminderTime
    ))?.id ?? "";
  }
  return draft;
}

export function reminderTimeState(remindAt, now = Date.now()) {
  const at = Date.parse(remindAt || "");
  if (!Number.isFinite(at)) return "none";
  const minute = Math.floor(Number(now) / 60000);
  const reminderMinute = Math.floor(at / 60000);
  return minute < reminderMinute ? "before" : minute === reminderMinute ? "due" : "overdue";
}

export function validateGlobalDateDraft(value, now = new Date()) {
  const draft = createGlobalDateDraft(value);
  for (const field of ["startDate", "endDate"]) {
    if (draft[field] && !validDate(draft[field])) {
      return invalid("date_setting_invalid", field, "请输入有效日期");
    }
  }
  for (const field of ["startTime", "endTime"]) {
    if (draft[field] && !validTime(draft[field])) {
      return invalid("date_setting_invalid", field, "请输入有效时间");
    }
  }
  if (draft.reminderTime) {
    const reminderDate = reminderDateForDraft(draft);
    if (!reminderDate || !validDate(reminderDate) || !validTime(draft.reminderTime)) {
      return invalid("date_setting_invalid", "reminderTime", "请输入有效提醒时间");
    }

  }

  return { valid: true, code: "", field: "", message: "" };
}

export function serializeGlobalDateDraft(value) {
  const draft = createGlobalDateDraft(value);
  const reminderDate = reminderDateForDraft(draft);
  return {
    start_at: localTimestamp(draft.startDate, draft.startTime),
    end_at: localTimestamp(draft.endDate, draft.endTime),
    remind_at: draft.reminderTime ? localTimestamp(reminderDate, draft.reminderTime) : "",
  };
}

export function reduceGlobalDateDraft(value, action = {}) {
  const draft = createGlobalDateDraft(value);
  if (action.type === "clear-all") {
    return createGlobalDateDraft();
  }
  if (action.type === "replace") {
    return createGlobalDateDraft(action.value);
  }
  if (["select-date", "set-field"].includes(action.type)
      && Object.hasOwn(EMPTY_DRAFT, action.field)) {
    return { ...draft, [action.field]: action.value ?? "" };
  }
  return draft;
}

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
let globalDatePanelID = 0;

function element(doc, tagName, className = "", text = "") {
  const node = doc.createElement(tagName);
  node.className = className;
  node.textContent = text;
  return node;
}

function navChevronIcon(doc, direction) {
  if (typeof doc?.createElementNS !== "function") return null;
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "global-date-panel-nav-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.65");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(svgNS, "path");
  path.setAttribute("d", direction === "prev" ? "M10.25 3.75 5.75 8l4.5 4.25" : "M5.75 3.75 10.25 8l-4.5 4.25");
  svg.appendChild(path);
  return svg;
}

function monthFromDraft(draft, today, primaryDateField) {
  const selectedDate = primaryDateField ? draft[primaryDateField] : (draft.startDate || draft.endDate);
  const source = selectedDate || today || dateText(
    new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate(),
  );
  const match = /^(\d{4})-(\d{2})/.exec(source);
  return { year: Number(match?.[1]) || 2026, month: Number(match?.[2]) || 1 };
}

function moveMonth(view, offset) {
  const value = new Date(Date.UTC(view.year, view.month - 1 + offset, 1));
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1 };
}

// A blank click dismisses only the picker. Its pointerdown can finish saving
// before click reaches a parent that autosubmits a draft or closes a drawer.
function consumeOutsideBlankClick(event, win) {
  if (!win?.addEventListener || event.button !== 0) return;
  if (event.target.closest?.('button, a, input, select, textarea, label, [role="button"], [role="option"], [contenteditable="true"]')) return;
  event.stopPropagation();
  const gesture = new AbortController();
  const options = { capture: true, signal: gesture.signal };
  win.addEventListener("pointerdown", () => gesture.abort(), options);
  win.addEventListener("pointercancel", () => gesture.abort(), options);
  win.addEventListener("click", click => {
    gesture.abort();
    if (!click.detail || (click.target !== event.target && !click.target.contains?.(event.target))) return;
    click.preventDefault();
    click.stopPropagation();
  }, options);
}

export function createGlobalDatePanel(options = {}) {
  const {
  root = options.document?.body ?? globalThis.document?.body,
  now = () => new Date(),
  document: doc = root?.ownerDocument ?? globalThis.document,
  } = options;
  if (!root || typeof doc?.createElement !== "function") {
    throw new TypeError("createGlobalDatePanel requires a root with an owner document");
  }

  let portal = null;
  let draft = createGlobalDateDraft();
  let initialDraft = createGlobalDateDraft();
  let session = null;
  let view = { year: 2026, month: 1 };
  let openToken = 0;
  let errorNode = null;
  let outsideListener = null;
  let keyListener = null;
  let savingPromise = null;
  let specificTime = false;
  let reminderExpanded = false;
  let activeDateField = "startDate";
  let focusDateFieldAfterRender = "";
  let focusCalendarDateAfterRender = "";
  let renderedInputs = new Map();
  const panelID = `global-date-panel-${++globalDatePanelID}`;

  function restoreFocus(anchor) {
    if (typeof anchor?.focus === "function") anchor.focus();
  }

  function removeListeners() {
    if (outsideListener) doc.removeEventListener("pointerdown", outsideListener, true);
    if (keyListener) doc.removeEventListener("keydown", keyListener, true);
    session?.dialog?.removeEventListener("close", close);
    outsideListener = null;
    keyListener = null;
  }

  function close({ restore = true } = {}) {
    const anchor = session?.anchor;
    openToken += 1;
    removeListeners();
    portal?.remove();
    doc.body?.classList?.remove("has-global-date-panel");
    portal = null;
    errorNode = null;
    session = null;
    anchor?.setAttribute?.("aria-expanded", "false");
    if (anchor?.getAttribute?.("aria-controls") === panelID) anchor.removeAttribute?.("aria-controls");
    if (restore) restoreFocus(anchor);
  }

  function handleDateEdit(field, afterRender = false) {
    // Remember a manual deadline across time/reminder edits until outside save.
    if (field === "endDate" || field === "endTime") {
      session.endSelected = true;
      return;
    }
    if (field !== "startDate" || !validDate(draft.startDate)) return;
    if (!session.endSelected && session.defaultEndForStart) {
      draft.endDate = session.defaultEndForStart(draft.startDate);
      const end = renderedInputs.get("endDate");
      if (end) end.value = draft.endDate.replaceAll("-", "/");
    }
    if (draft.endDate && !afterRender && (!session.primaryDateField || session.mode === "filter")) return;
    activeDateField = "endDate";
    if (afterRender) focusDateFieldAfterRender = "endDate";
    else renderedInputs.get("endDate")?.focus?.();
  }

  function inputControl(labelText, field, type, attributes = {}, valueOptions = {}) {
    const label = element(doc, "label", "global-date-panel-field");
    const caption = element(doc, "span", "global-date-panel-field-label", labelText);
    const input = element(doc, "input", "global-date-panel-input");
    input.type = type;
    input.value = valueOptions.format?.(draft[field]) ?? draft[field];
    Object.entries(attributes).forEach(([name, value]) => input.setAttribute(name, value));
    input.setAttribute("aria-label", labelText);
    input.setAttribute("data-global-date-field", field);
    renderedInputs.set(field, input);
    if (["startDate", "endDate"].includes(field)) {
      input.addEventListener("focus", () => { activeDateField = field; });
    }
    input.addEventListener("input", () => {
      const value = valueOptions.parse?.(input.value) ?? input.value;
      draft = reduceGlobalDateDraft(draft, { type: "set-field", field, value });
      if (errorNode) errorNode.textContent = "";
      handleDateEdit(field);
    });
    if (valueOptions.hideLabel) caption.hidden = true;
    label.append(caption, input);
    return label;
  }

  function dateInputControl(field, labelText) {
    return inputControl(labelText, field, "text", {
      inputmode: "numeric",
      placeholder: "YYYY/MM/DD",
    }, {
      hideLabel: true,
      format: (value) => String(value || "").replaceAll("-", "/"),
      parse: (value) => String(value || "").replaceAll("/", "-"),
    });
  }

  function render() {
    if (!session) return;
    renderedInputs = new Map();
    const panel = element(doc, "section", "global-date-panel");
    panel.id = panelID;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "日期设置");
    const rect = session.anchor?.getBoundingClientRect?.() ?? { left: 0, bottom: 0 };
    const win = doc.defaultView ?? {};
    const inDialog = Boolean(session.dialog);
    const scrollX = inDialog ? 0 : win.scrollX ?? 0;
    const scrollY = inDialog ? 0 : win.scrollY ?? 0;
    const panelWidth = 280;
    const panelHeight = session.mode === "single" ? (session.withTime ? 435 : 395) : 520;
    panel.style.left = `${Math.max(8, Math.min(rect.left, (win.innerWidth ?? panelWidth + 16) - panelWidth - 8)) + scrollX}px`;
    const below = rect.bottom + 6;
    const top = below + panelHeight <= (win.innerHeight ?? below + panelHeight)
      ? below
      : Math.max(8, rect.top - panelHeight - 6);
    panel.style.top = `${top + scrollY}px`;

    const header = element(doc, "header", "global-date-panel-header");
    const title = element(doc, "select", "global-date-panel-month");
    title.setAttribute("aria-label", "选择月份");
    for (let offset = -12; offset <= 12; offset += 1) {
      const month = moveMonth(view, offset);
      const option = element(doc, "option", "", `${month.year}年 ${month.month}月`);
      option.value = `${month.year}-${pad(month.month)}`;
      title.append(option);
    }
    title.value = `${view.year}-${pad(view.month)}`;
    title.addEventListener("change", () => {
      const match = /^(\d{4})-(\d{2})$/.exec(title.value);
      if (!match) return;
      view = { year: Number(match[1]), month: Number(match[2]) };
      render();
    });
    const tzBadge = element(doc, "span", "global-date-panel-tz", SHANGHAI_TIMEZONE);
    tzBadge.setAttribute("title", "统一按北京时间（Asia/Shanghai）计算");
    const previousIcon = navChevronIcon(doc, "prev");
    const previous = element(doc, "button", "global-date-panel-nav", previousIcon ? "" : "‹");
    if (previousIcon) previous.append(previousIcon);
    previous.type = "button";
    previous.setAttribute("aria-label", "上个月");
    previous.addEventListener("click", () => { view = moveMonth(view, -1); render(); });
    const nextIcon = navChevronIcon(doc, "next");
    const next = element(doc, "button", "global-date-panel-nav", nextIcon ? "" : "›");
    if (nextIcon) next.append(nextIcon);
    next.type = "button";
    next.setAttribute("aria-label", "下个月");
    next.addEventListener("click", () => { view = moveMonth(view, 1); render(); });
    header.append(title, tzBadge, previous, next);

    const weekdays = element(doc, "div", "global-date-panel-weekdays");
    WEEKDAY_LABELS.forEach((label) => weekdays.append(element(doc, "span", "global-date-panel-weekday", label)));
    const grid = element(doc, "div", "global-date-panel-grid");
    grid.setAttribute("role", "grid");
    const dayButtons = [];
    buildCalendarGrid({ ...view, today: session.today }).forEach((cell, index) => {
      const classes = ["global-date-panel-day"];
      if (index % 7 === 0) classes.push("is-row-start");
      if (index % 7 === 6) classes.push("is-row-end");
      if (cell.outsideMonth) classes.push("is-outside");
      if (cell.today) classes.push("is-today");
      const isRangeStart = cell.date === draft.startDate;
      const isRangeEnd = cell.date === draft.endDate;
      if (isRangeStart) classes.push("is-selected", "is-range-start", "global-date-panel-range-start");
      if (isRangeEnd) classes.push("is-selected", "is-range-end", "global-date-panel-range-end");
      const hasValidRange = draft.startDate && draft.endDate && draft.startDate < draft.endDate;
      if ((isRangeStart || isRangeEnd) && !hasValidRange) classes.push("is-unpaired");
      if (draft.startDate && draft.endDate && cell.date > draft.startDate && cell.date < draft.endDate) {
        classes.push("is-in-range");
      }
      const button = element(doc, "button", classes.join(" "), String(cell.day));
      button.type = "button";
      button.setAttribute("data-date", cell.date);
      button.setAttribute("aria-selected", String(cell.date === draft.startDate || cell.date === draft.endDate));
      button.setAttribute("role", "gridcell");
      button.setAttribute("aria-label", `${cell.year}年${cell.month}月${cell.day}日`);
      button.addEventListener("keydown", (event) => {
        const currentIndex = dayButtons.findIndex((item) => item.button === button);
        if (currentIndex < 0) return;
        const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (event.key in offsets) {
          event.preventDefault?.();
          const offset = offsets[event.key];
          const inGrid = dayButtons[currentIndex + offset]?.button;
          if (inGrid) {
            inGrid.focus?.();
            return;
          }
          const nextDate = shiftDate(cell.date, offset);
          if (nextDate) {
            const [y, m] = nextDate.split("-").map(Number);
            view = { year: y, month: m };
            focusCalendarDateAfterRender = nextDate;
            render();
          }
          return;
        }
        if (event.key === "Home") {
          event.preventDefault?.();
          dayButtons[currentIndex - (currentIndex % 7)]?.button?.focus?.();
          return;
        }
        if (event.key === "End") {
          event.preventDefault?.();
          dayButtons[currentIndex + (6 - (currentIndex % 7))]?.button?.focus?.();
          return;
        }
        if (event.key === "PageUp" || event.key === "PageDown") {
          event.preventDefault?.();
          const monthDelta = (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1);
          const nextView = moveMonth({ year: cell.year, month: cell.month }, monthDelta);
          const maxDay = new Date(Date.UTC(nextView.year, nextView.month, 0)).getUTCDate();
          view = nextView;
          focusCalendarDateAfterRender = dateText(nextView.year, nextView.month, Math.min(cell.day, maxDay));
          render();
        }
      });
      button.addEventListener("click", () => {
        const field = activeDateField;
        draft = reduceGlobalDateDraft(draft, { type: "select-date", field, value: cell.date });
        handleDateEdit(field, true);
        view = { year: cell.year, month: cell.month };
        render();
      });
      dayButtons.push({ button, cell });
      grid.append(button);
    });

    let presetBar = null;
    if (session.mode !== "single" && validDate(session.today)) {
      const todayDate = session.today;
      const todayDow = new Date(`${todayDate}T00:00:00Z`).getUTCDay();
      const daysUntilSunday = todayDow === 0 ? 0 : 7 - todayDow;
      const quickPresets = [
        { id: "today", label: "今天", startDate: todayDate, endDate: todayDate },
        { id: "week", label: "本周", startDate: todayDate, endDate: shiftDate(todayDate, daysUntilSunday) },
        { id: "sprint7", label: "+7天", startDate: todayDate, endDate: shiftDate(todayDate, 6) },
      ];
      presetBar = element(doc, "div", "global-date-panel-presets");
      presetBar.setAttribute("role", "group");
      presetBar.setAttribute("aria-label", "快捷日期区间");
      quickPresets.forEach((preset) => {
        const isActive = draft.startDate === preset.startDate && draft.endDate === preset.endDate;
        const btn = element(doc, "button", `global-date-panel-preset${isActive ? " is-active" : ""}`, preset.label);
        btn.type = "button";
        btn.setAttribute("data-date-preset", preset.id);
        btn.setAttribute("aria-pressed", String(isActive));
        btn.addEventListener("click", () => {
          draft = reduceGlobalDateDraft(draft, { type: "set-field", field: "startDate", value: preset.startDate });
          draft = reduceGlobalDateDraft(draft, { type: "set-field", field: "endDate", value: preset.endDate });
          session.endSelected = true;
          if (errorNode) errorNode.textContent = "";
          const [y, m] = preset.startDate.split("-").map(Number);
          view = { year: y, month: m };
          focusCalendarDateAfterRender = preset.endDate;
          render();
        });
        presetBar.append(btn);
      });
    }

    const controls = element(doc, "div", "global-date-panel-controls");
    const dateFields = element(doc, "div", "global-date-panel-date-fields");
    if (session.mode === "single") {
      dateFields.append(dateInputControl("endDate", "日期"));
      if (session.withTime) {
        dateFields.append(inputControl("时间", "endTime", "time", { step: "60" }, { hideLabel: true }));
      }
    } else {
      dateFields.append(
        dateInputControl("startDate", "开始日期（选填）"),
        dateInputControl("endDate", "结束日期（选填）"),
      );
    }
    controls.append(dateFields);
    if (session.mode === "full") {
      const specific = element(doc, "label", "global-date-panel-specific-time");
      const specificInput = element(doc, "input", "global-date-panel-specific-time-input");
      specificInput.type = "checkbox";
      specificInput.checked = specificTime;
      specificInput.addEventListener("change", () => {
        specificTime = Boolean(specificInput.checked);
        if (!specificTime) draft = { ...draft, startTime: "", endTime: "" };
        render();
      });
      specific.append(specificInput, element(doc, "span", "", "具体时间"));
      controls.append(specific);
      if (specificTime) {
        const timeFields = element(doc, "div", "global-date-panel-specific-time-fields");
        timeFields.append(
          inputControl("开始时间", "startTime", "time", { step: "1" }, { hideLabel: true }),
          inputControl("结束时间", "endTime", "time", { step: "1" }, { hideLabel: true }),
        );
        controls.append(timeFields);
      }
      const reminder = element(doc, "div", "global-date-panel-reminder");
      const reminderLabel = reminderPresetByID(draft.reminderPreset)?.label || "到期提醒";
      const reminderAction = element(doc, "button", "global-date-panel-reminder-action", reminderLabel);
      reminderAction.type = "button";
      reminderAction.setAttribute("aria-expanded", String(reminderExpanded));
      const bell = element(doc, "span", "global-date-panel-reminder-icon");
      bell.dataset.remindAt = serializeGlobalDateDraft(draft).remind_at || "";
      bell.dataset.reminderState = reminderTimeState(bell.dataset.remindAt);
      reminderAction.prepend?.(bell);
      reminderAction.append(element(doc, "span", "global-date-panel-reminder-chevron"));
      reminderAction.addEventListener("click", () => { reminderExpanded = !reminderExpanded; render(); });
      if (reminderExpanded) {
        const reminderMenu = element(doc, "div", "global-date-panel-reminder-menu");
        reminderMenu.setAttribute("role", "listbox");
        REMINDER_PRESETS.forEach((preset) => {
          const option = element(doc, "button", "global-date-panel-reminder-option", preset.label);
          option.type = "button";
          option.setAttribute("role", "option");
          option.setAttribute("aria-selected", String(draft.reminderPreset === preset.id));
          if (draft.reminderPreset === preset.id) option.className += " is-selected";
          option.addEventListener("click", () => {
            draft = {
              ...draft,
              reminderAt: "",
              reminderTime: preset.time,
              reminderPreset: preset.id,
            };
            reminderExpanded = false;
            render();
          });
          reminderMenu.append(option);
        });
        reminder.append(reminderMenu);
      }
      reminder.append(reminderAction);
      controls.append(reminder);
    }

    errorNode = element(doc, "p", "global-date-panel-inline-error");
    errorNode.setAttribute("role", "alert");
    const footer = element(doc, "footer", "global-date-panel-footer");
    const clear = element(doc, "button", "global-date-panel-clear", "全部清除");
    clear.type = "button";
    clear.prepend(element(doc, "span", "global-date-panel-reset-icon"));
    clear.addEventListener("click", () => {
      draft = createGlobalDateDraft();
      session.endSelected = true;
      activeDateField = session.primaryDateField || "startDate";
      focusDateFieldAfterRender = activeDateField;
      specificTime = false;
      reminderExpanded = false;
      render();
    });
    const cancel = element(doc, "button", "global-date-panel-cancel", "取消");
    cancel.type = "button";
    cancel.setAttribute("aria-label", "取消日期修改");
    cancel.addEventListener("click", () => close());
    footer.append(cancel, clear);
    panel.append(header, weekdays, grid, presetBar, controls, errorNode, footer);
    portal?.remove();
    portal = panel;
    // A modal dialog makes body siblings inert. Mount inside the dialog and
    // use the top layer so a short, scrollable dialog cannot crop the calendar.
    if (inDialog && panel.showPopover) panel.setAttribute("popover", "manual");
    (session.dialog || root).append(panel);
    if (inDialog) panel.showPopover?.();
    if (focusDateFieldAfterRender) {
      const field = focusDateFieldAfterRender;
      focusDateFieldAfterRender = "";
      renderedInputs.get(field)?.focus?.();
    } else if (focusCalendarDateAfterRender) {
      const targetDate = focusCalendarDateAfterRender;
      focusCalendarDateAfterRender = "";
      const targetBtn = dayButtons.find(({ cell }) => cell.date === targetDate)?.button
        ?? dayButtons.find(({ cell }) => !cell.outsideMonth)?.button;
      targetBtn?.focus?.();
    } else {
      const focusTarget = dayButtons.find(({ cell }) => cell.date === draft.endDate)?.button
        ?? dayButtons.find(({ cell }) => cell.date === draft.startDate)?.button
        ?? dayButtons.find(({ cell }) => cell.today)?.button
        ?? dayButtons.find(({ cell }) => !cell.outsideMonth)?.button;
      focusTarget?.focus?.();
    }
  }

  async function saveDraft(token) {
    if (!session || token !== openToken) return;
    if (savingPromise) return;
    const validation = validateGlobalDateDraft(draft, now());
    if (!validation.valid) {
      if (errorNode) errorNode.textContent = validation.message;
      return;
    }
    let pending;
    try {
      pending = Promise.resolve(session.onSave?.(serializeGlobalDateDraft(draft), { endSelected: session.endSelected }));
    } catch (error) {
      pending = Promise.reject(error);
    }
    savingPromise = pending;
    const savingPortal = portal;
    if (savingPortal) {
      savingPortal.inert = true;
      savingPortal.setAttribute("aria-busy", "true");
    }
    try {
      await pending;
      if (token === openToken) close();
    } catch (error) {
      if (token === openToken) {
        if ([401, 403].includes(error?.status)) {
          const onError = session?.onError;
          close();
          onError?.(error);
        } else if (errorNode) errorNode.textContent = error?.message || "保存失败";
      }
    } finally {
      if (savingPortal) {
        savingPortal.inert = false;
        savingPortal.removeAttribute("aria-busy");
      }
      if (savingPromise === pending) savingPromise = null;
    }
  }

  function open(options = {}) {
    if (!options.anchor) throw new TypeError("open requires an anchor");
    if (session?.anchor === options.anchor) return;
    if (portal) close({ restore: false });
    if (options.mode === "single") options = { ...options, primaryDateField: "endDate" };
    const token = ++openToken;
    savingPromise = null;
    draft = createGlobalDateDraft(options.value);
    initialDraft = createGlobalDateDraft(options.value);
    specificTime = [draft.startTime, draft.endTime]
      .some((value) => value && !["00:00", "00:00:00"].includes(value));
    reminderExpanded = false;
    activeDateField = options.primaryDateField === "endDate"
      || (options.mode === "filter" && draft.startDate && !draft.endDate)
      ? "endDate"
      : "startDate";
    focusDateFieldAfterRender = options.primaryDateField ? activeDateField : "";
    const current = now();
    const today = options.today || dateText(current.getFullYear(), current.getMonth() + 1, current.getDate());
    const dialog = options.anchor.closest?.("dialog[open]");
    session = { ...options, dialog, today, mode: options.mode || "full", endSelected: false };
    dialog?.addEventListener("close", close);
    session.anchor?.setAttribute?.("aria-controls", panelID);
    session.anchor?.setAttribute?.("aria-expanded", "true");
    view = monthFromDraft(draft, today, options.primaryDateField);
    render();
    doc.body?.classList?.add("has-global-date-panel");
    outsideListener = (event) => {
      if (portal?.contains(event.target) || session?.anchor?.contains?.(event.target)) return;
      if (event.button != null && event.button !== 0) return;
      consumeOutsideBlankClick(event, doc.defaultView);
      if (JSON.stringify(draft) === JSON.stringify(initialDraft)) { close(); return; }
      void saveDraft(token);
    };
    keyListener = (event) => {
      if (event.key !== "Escape" || token !== openToken) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      if (savingPromise) return;
      draft = createGlobalDateDraft(initialDraft);
      close();
    };
    doc.addEventListener("pointerdown", outsideListener, true);
    doc.addEventListener("keydown", keyListener, true);
  }

  return {
    open,
    close,
    isOpen: () => portal !== null,
    activeTrigger: () => session?.anchor,
    updateDraft(value) {
      draft = { ...draft, ...value };
      if (errorNode) errorNode.textContent = "";
    },
  };
}

// Office forms create these inputs dynamically (some switch between number
// and date). Keep their native values, constraints and form submit handlers.
export function installDateInputPanels(doc = document) {
  const selector = 'input[type="date"], input[type="datetime-local"]';
  let picker;
  function activate(event) {
    const input = event.target;
    if (!input.matches?.(selector) || input.disabled || input.readOnly) return;
    if (event.type === "keydown") {
      if (event.ctrlKey || event.metaKey || ["Tab", "Escape", "Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      if (!/^(Enter| |Arrow\w+|F4|Backspace|Delete|\d)$/.test(event.key)) return;
    }
    event.preventDefault();
    const withTime = input.type === "datetime-local";
    picker ??= createGlobalDatePanel({ document: doc });
    picker.open({
      anchor: input, mode: "single", withTime,
      value: { end_at: input.value.slice(0, 16) },
      onSave({ end_at }) {
        if (!input.isConnected || input.disabled || input.readOnly || !input.matches(selector)) return;
        const value = end_at.slice(0, withTime ? 16 : 10);
        if (input.value === value) return;
        const check = input.cloneNode();
        check.value = value;
        if (!check.validity.valid) throw new Error(check.validationMessage);
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
    });
  }
  doc.addEventListener("click", activate, true);
  doc.addEventListener("keydown", activate, true);
}
