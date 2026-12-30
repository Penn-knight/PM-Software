import { memberAvatarColor } from "./member-avatar.js?v=2";
import { inclusiveDaySpan } from "./d3motion.js?v=2";
import { openMacConfirm } from "./mac-dialog.js?v=4";

const START_HOUR = 8;
const END_HOUR = 20;
const HOUR_HEIGHT = 116;
const TOTAL_HOURS = END_HOUR - START_HOUR;
const SNAP_STEP = 15;
const MIN_DURATION = 30;
const DEFAULT_ICONS = ["📅", "📋", "📣", "🐛", "📊", "🚀", "📦", "☕"];
const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const CLOSED_WORK_STATUSES = new Set(["closed", "done", "completed", "resolved", "fixed", "verified", "cancelled", "rejected"]);

export const CALENDAR_COLOR_PALETTE = [
  "#D9468F", "#EA4C46", "#F97316", "#FACC15", "#22C55E", "#14B8A6",
  "#3B82F6", "#2563EB", "#4F46E5", "#7C3AED", "#A855F7", "#7E8694",
];

export const CALENDAR_ROLE_LABELS = {
  admin: "管理员",
  editor: "可编辑",
  viewer: "可查看",
};

export const CALENDAR_REPEAT_OPTIONS = [
  { value: "none", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "weekday", label: "每个工作日" },
  { value: "monthly", label: "每月" },
];

export const CALENDAR_VISIBILITY_OPTIONS = [
  { value: "default", label: "默认的公开范围" },
  { value: "public", label: "团队公开" },
  { value: "private", label: "仅自己可见" },
];

export const CALENDAR_REMINDER_OPTIONS = [
  { value: -1, label: "不提醒" },
  { value: 0, label: "日程开始时" },
  { value: 5, label: "提前 5 分钟" },
  { value: 15, label: "提前 15 分钟" },
  { value: 30, label: "提前 30 分钟" },
  { value: 60, label: "提前 1 小时" },
  { value: 1440, label: "提前 1 天" },
];

function formatChineseDateLabel(iso) {
  const d = parseISODate(iso);
  if (!d) return "选择日期";
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatFileSizeShort(bytes) {
  const n = Number(bytes || 0);
  if (!n || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatReminderLabel(mins) {
  const found = CALENDAR_REMINDER_OPTIONS.find((r) => r.value === Number(mins));
  if (found) return found.label;
  if (Number(mins) > 0) return `提前 ${mins} 分钟`;
  return "不提醒";
}

const DEFAULT_CALENDAR_COVER_SVG = `<svg class="pcal-cal-cover-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <circle cx="32" cy="32" r="32" fill="#F8FAFC"/>
  <rect x="17" y="18" width="30" height="29" rx="6" fill="#FDE047" stroke="#EAB308" stroke-width="1.4"/>
  <path d="M17 24a6 6 0 0 1 6-6h18a6 6 0 0 1 6 6v3H17v-3Z" fill="#2563EB"/>
  <rect x="23.5" y="14" width="3.5" height="7" rx="1.75" fill="#1D4ED8"/>
  <rect x="37" y="14" width="3.5" height="7" rx="1.75" fill="#1D4ED8"/>
  <rect x="22" y="31.5" width="7" height="4.5" rx="1.5" fill="#FEF9C3"/>
  <rect x="31" y="31.5" width="11" height="4.5" rx="1.5" fill="#FEF9C3"/>
  <rect x="22" y="38.5" width="12" height="4.2" rx="1.5" fill="#F59E0B" opacity="0.45"/>
  <circle cx="39" cy="40.5" r="2.2" fill="#2563EB"/>
</svg>`;

export function escapeCalendarHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function formatISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseISODate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime()) || formatISODate(date) !== match[0]) return null;
  return date;
}

export function addDaysISO(iso, deltaDays) {
  const base = parseISODate(iso) || new Date();
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
  return formatISODate(next);
}

export function todayShanghaiISO(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    if (map.year && map.month && map.day) return `${map.year}-${map.month}-${map.day}`;
  } catch { /* fallback to local date */ }
  return formatISODate(now);
}

export function nowShanghaiMinutes(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const map = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
    if (Number.isFinite(map.hour) && Number.isFinite(map.minute)) {
      return (map.hour % 24) * 60 + map.minute;
    }
  } catch { /* fallback */ }
  return now.getHours() * 60 + now.getMinutes();
}

export function formatMinutes(minutes) {
  const clamped = Math.max(0, Math.min(1440, Math.round(Number(minutes) || 0)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseTimeString(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}

export function snapMinutes(minutes, step = SNAP_STEP) {
  const clamped = Math.max(0, Math.min(1440, Number(minutes) || 0));
  return Math.round(clamped / step) * step;
}

export function startOfWeekMondayISO(iso) {
  const date = parseISODate(iso) || new Date();
  const offset = (date.getDay() + 6) % 7;
  return formatISODate(new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset));
}

export function buildVisibleDays(anchorISO, mode = "4day", todayISO = todayShanghaiISO()) {
  const anchor = parseISODate(anchorISO) || parseISODate(todayISO) || new Date();
  if (mode === "week") {
    const monday = parseISODate(startOfWeekMondayISO(formatISODate(anchor)));
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const iso = formatISODate(d);
      return { iso, day: d.getDate(), weekday: WEEKDAY_LABELS[d.getDay()], isToday: iso === todayISO, inMonth: true };
    });
  }
  if (mode === "month") {
    const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const startOffset = firstOfMonth.getDay(); // Sunday-first (周日 周一 周二 周三 周四 周五 周六)
    const gridStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1 - startOffset);
    const daysInMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
    return Array.from({ length: totalCells }, (_, i) => {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const iso = formatISODate(d);
      return {
        iso,
        month: d.getMonth() + 1,
        day: d.getDate(),
        weekday: WEEKDAY_LABELS[d.getDay()],
        isToday: iso === todayISO,
        inMonth: d.getMonth() === anchor.getMonth(),
      };
    });
  }
  // Default "4day": anchor - 1 day so today sits prominently as column 2 (matching reference video)
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - 1);
  return Array.from({ length: 4 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const iso = formatISODate(d);
    return { iso, day: d.getDate(), weekday: WEEKDAY_LABELS[d.getDay()], isToday: iso === todayISO, inMonth: true };
  });
}

export function buildMiniMonthDays(monthAnchorISO, selectedISO, todayISO = todayShanghaiISO()) {
  const anchor = parseISODate(monthAnchorISO) || parseISODate(selectedISO) || parseISODate(todayISO) || new Date();
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const startOffset = firstOfMonth.getDay(); // Sunday-first (日 一 二 三 四 五 六)
  const gridStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1 - startOffset);
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const iso = formatISODate(d);
    return {
      iso,
      day: d.getDate(),
      inMonth: d.getMonth() === anchor.getMonth(),
      isToday: iso === todayISO,
      isSelected: iso === selectedISO,
    };
  });
}

export function layoutOverlappingEvents(events) {
  const sorted = [...events].sort((a, b) => (a.start_minute - b.start_minute) || (b.end_minute - a.end_minute) || (a.id - b.id));
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (!cluster.length) return;
    const cols = [];
    for (const ev of cluster) {
      let colIdx = cols.findIndex((endMin) => endMin <= ev.start_minute);
      if (colIdx === -1) {
        colIdx = cols.length;
        cols.push(ev.end_minute);
      } else {
        cols[colIdx] = ev.end_minute;
      }
      placed.push({ event: ev, col: colIdx, colCount: 0 });
    }
    const totalCols = Math.max(1, cols.length);
    for (let i = placed.length - cluster.length; i < placed.length; i++) {
      placed[i].colCount = totalCols;
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const ev of sorted) {
    if (cluster.length && ev.start_minute >= clusterEnd) flushCluster();
    cluster.push(ev);
    clusterEnd = Math.max(clusterEnd, ev.end_minute);
  }
  flushCluster();
  return placed;
}

function normalizeWorkDate(raw) {
  const s = String(raw || "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return match ? match[1] : "";
}

export function classifyTodoBuckets(events = [], tasks = [], bugs = [], todayISO = todayShanghaiISO(), sourceFilter = "all") {
  const weekStart = startOfWeekMondayISO(todayISO);
  const weekEnd = addDaysISO(weekStart, 6);
  const monthPrefix = todayISO.slice(0, 7);
  const buckets = { this_week: [], this_month: [], unscheduled: [], personal: [] };

  const scheduledLinkedKeys = new Set(
    events
      .filter((ev) => ev.linked_type && ev.linked_id > 0 && ev.event_date)
      .map((ev) => `${ev.linked_type}:${ev.linked_id}`),
  );

  if (sourceFilter !== "workitems") {
    for (const ev of events) {
      const item = {
        key: `event:${ev.id}`,
        source: "event",
        id: ev.id,
        title: ev.title,
        completed: Boolean(ev.completed),
        eventDate: ev.event_date || "",
        startMinute: ev.start_minute || 0,
        endMinute: ev.end_minute || 0,
        allDay: Boolean(ev.all_day),
        icon: ev.icon || "📅",
        tag: ev.event_date
          ? `${ev.event_date.slice(5)}${ev.all_day ? " · 全天" : ` ${formatMinutes(ev.start_minute)}`}`
          : "未排期 · 可拖拽",
        raw: ev,
      };
      if (ev.category === "personal" || ev.bucket === "personal") {
        buckets.personal.push(item);
      } else if (ev.bucket === "this_week") {
        buckets.this_week.push(item);
      } else if (ev.bucket === "this_month") {
        buckets.this_month.push(item);
      } else if (ev.bucket === "unscheduled" || !ev.event_date) {
        buckets.unscheduled.push(item);
      } else if (ev.event_date >= weekStart && ev.event_date <= weekEnd) {
        buckets.this_week.push(item);
      } else if (ev.event_date.startsWith(monthPrefix)) {
        buckets.this_month.push(item);
      }
    }
  }

  if (sourceFilter !== "custom") {
    for (const task of tasks || []) {
      const id = Number(task?.id);
      if (!id) continue;
      const done = CLOSED_WORK_STATUSES.has(String(task.status || "").toLowerCase());
      const due = normalizeWorkDate(task.due_date || task.start_date);
      const item = {
        key: `task:${id}`,
        source: "task",
        id,
        title: task.title || `任务 #${id}`,
        completed: done,
        eventDate: due,
        tag: due ? `任务 #${id} · ${due.slice(5)}` : `任务 #${id} · 可拖拽排期`,
        raw: task,
      };
      if (!due) {
        if (!done && !scheduledLinkedKeys.has(`task:${id}`)) buckets.unscheduled.push(item);
      } else if (due >= weekStart && due <= weekEnd) {
        buckets.this_week.push(item);
      } else if (due.startsWith(monthPrefix)) {
        buckets.this_month.push(item);
      }
    }
    for (const bug of bugs || []) {
      const id = Number(bug?.id);
      if (!id) continue;
      const done = CLOSED_WORK_STATUSES.has(String(bug.status || "").toLowerCase());
      if (done) continue;
      const code = bug.bug_code || String(id);
      const due = normalizeWorkDate(bug.due_date || bug.start_date);
      if (!due && !scheduledLinkedKeys.has(`bug:${id}`)) {
        buckets.unscheduled.push({
          key: `bug:${id}`,
          source: "bug",
          id,
          title: bug.title || `缺陷 #${code}`,
          completed: false,
          eventDate: "",
          tag: `缺陷 #${code} · 可拖拽排期`,
          raw: bug,
        });
      }
    }
  }

  return buckets;
}

export function belongsToCalendarUser(item, uid) {
  const target = Number(uid || 0);
  if (!target) return true;
  if (!item || typeof item !== "object") return false;
  if (Number(item.assignee_id) === target) return true;
  if (Number(item.created_by) === target) return true;
  if (Number(item.creator_id) === target) return true;
  if (Number(item.reporter_id) === target) return true;
  if (Array.isArray(item.follower_ids) && item.follower_ids.some((id) => Number(id) === target)) return true;
  return false;
}

export function resolveWorkItemVisibleDates(item, visibleDays = []) {
  if (!item || !visibleDays.length) return [];
  const startISO = normalizeWorkDate(item.start_date);
  const dueISO = normalizeWorkDate(item.due_date);
  if (startISO && dueISO) {
    const low = startISO <= dueISO ? startISO : dueISO;
    const high = startISO <= dueISO ? dueISO : startISO;
    return visibleDays.filter((d) => d.iso >= low && d.iso <= high).map((d) => d.iso);
  }
  const single = dueISO || startISO || normalizeWorkDate(item.created_at);
  if (!single) return [];
  return visibleDays.some((d) => d.iso === single) ? [single] : [];
}

export function resolveWorkItemDateRange(item) {
  if (!item) return null;
  const startISO = normalizeWorkDate(item.start_date);
  const dueISO = normalizeWorkDate(item.due_date);
  if (startISO && dueISO) {
    return startISO <= dueISO ? { startISO, endISO: dueISO } : { startISO: dueISO, endISO: startISO };
  }
  const single = dueISO || startISO || normalizeWorkDate(item.created_at);
  return single ? { startISO: single, endISO: single } : null;
}

export function layoutSpanningTracks(days = [], items = [], maxLanes = 4) {
  const colCount = days.length;
  if (!colCount) return { visible: [], overflowByCol: [], allByCol: [], laneCount: 0 };
  const rangeStart = days[0].iso;
  const rangeEnd = days[colCount - 1].iso;
  const indexByISO = new Map(days.map((d, idx) => [d.iso, idx]));

  const segments = [];
  for (const item of items || []) {
    if (!item?.startISO || !item?.endISO) continue;
    if (item.endISO < rangeStart || item.startISO > rangeEnd) continue;
    const clippedStart = item.startISO < rangeStart ? rangeStart : item.startISO;
    const clippedEnd = item.endISO > rangeEnd ? rangeEnd : item.endISO;
    const startCol = indexByISO.get(clippedStart);
    const endCol = indexByISO.get(clippedEnd);
    if (startCol === undefined || endCol === undefined || endCol < startCol) continue;
    segments.push({
      ...item,
      startCol,
      endCol,
      span: endCol - startCol + 1,
      continuesLeft: item.startISO < rangeStart,
      continuesRight: item.endISO > rangeEnd,
    });
  }

  const kindOrder = { task: 0, schedule: 1, bug: 2 };
  segments.sort((a, b) =>
    (Number(Boolean(a.isTimed)) - Number(Boolean(b.isTimed)))
    || (b.span - a.span)
    || (a.startCol - b.startCol)
    || ((kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9))
    || ((Number(a.startMinute) || 0) - (Number(b.startMinute) || 0))
    || (Number(a.id) - Number(b.id)),
  );

  const laneOccupancy = [];
  const placed = [];
  for (const seg of segments) {
    let lane = laneOccupancy.findIndex((occ) => {
      for (let c = seg.startCol; c <= seg.endCol; c++) {
        if (occ[c]) return false;
      }
      return true;
    });
    if (lane === -1) {
      lane = laneOccupancy.length;
      laneOccupancy.push(new Array(colCount).fill(false));
    }
    for (let c = seg.startCol; c <= seg.endCol; c++) {
      laneOccupancy[lane][c] = true;
    }
    placed.push({ ...seg, lane });
  }

  const visible = placed.filter((seg) => seg.lane < maxLanes);
  const overflowByCol = new Array(colCount).fill(0);
  const allByCol = Array.from({ length: colCount }, () => []);
  for (const seg of placed) {
    for (let c = seg.startCol; c <= seg.endCol; c++) {
      allByCol[c].push(seg);
      if (seg.lane >= maxLanes) overflowByCol[c]++;
    }
  }
  const laneCount = Math.min(laneOccupancy.length, maxLanes);
  return { visible, overflowByCol, allByCol, laneCount };
}

export function pickBalancedCalendarItems(schedules = [], tasks = [], bugs = [], limit = 3) {
  const queues = [
    schedules.map((item) => ({ type: "schedule", item })),
    tasks.map((item) => ({ type: "task", item })),
    bugs.map((item) => ({ type: "bug", item })),
  ];
  const all = [...queues[0], ...queues[1], ...queues[2]];
  if (all.length <= limit) {
    return { shown: all, overflow: 0, all };
  }
  const shown = [];
  const cursors = [0, 0, 0];
  while (shown.length < limit) {
    let progressed = false;
    for (let q = 0; q < queues.length && shown.length < limit; q++) {
      if (cursors[q] < queues[q].length) {
        shown.push(queues[q][cursors[q]++]);
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return { shown, overflow: all.length - shown.length, all };
}

function buildWorkItemsByDate(tasks = [], bugs = [], visibleDays = [], options = {}) {
  const {
    showTasks = true,
    showBugs = true,
    taskUserIDs = null,
    bugUserIDs = null,
  } = options;
  const tasksByDate = new Map();
  const bugsByDate = new Map();
  const matchesUsers = (item, userIDs) => {
    if (!userIDs || userIDs.size === 0) return true;
    for (const uid of userIDs) {
      if (belongsToCalendarUser(item, uid)) return true;
    }
    return false;
  };
  const dateSpanLabel = (item) => {
    const s = normalizeWorkDate(item.start_date);
    const e = normalizeWorkDate(item.due_date);
    if (s && e && s !== e) return `${s.slice(5)} ~ ${e.slice(5)}`;
    const single = e || s || normalizeWorkDate(item.created_at);
    return single ? single.slice(5) : "";
  };

  if (showTasks) {
    for (const task of tasks || []) {
      const id = Number(task?.id);
      if (!id || !matchesUsers(task, taskUserIDs)) continue;
      const dates = resolveWorkItemVisibleDates(task, visibleDays);
      if (!dates.length) continue;
      const entry = {
        kind: "task",
        id,
        title: task.title || `任务 #${id}`,
        code: String(id),
        span: dateSpanLabel(task),
        done: CLOSED_WORK_STATUSES.has(String(task.status || "").toLowerCase()),
      };
      for (const iso of dates) {
        if (!tasksByDate.has(iso)) tasksByDate.set(iso, []);
        tasksByDate.get(iso).push(entry);
      }
    }
  }

  if (showBugs) {
    for (const bug of bugs || []) {
      const id = Number(bug?.id);
      if (!id || !matchesUsers(bug, bugUserIDs)) continue;
      const dates = resolveWorkItemVisibleDates(bug, visibleDays);
      if (!dates.length) continue;
      const code = String(bug.bug_code || id);
      const entry = {
        kind: "bug",
        id,
        title: bug.title || `缺陷 #${code}`,
        code,
        span: dateSpanLabel(bug),
        done: CLOSED_WORK_STATUSES.has(String(bug.status || "").toLowerCase()),
      };
      for (const iso of dates) {
        if (!bugsByDate.has(iso)) bugsByDate.set(iso, []);
        bugsByDate.get(iso).push(entry);
      }
    }
  }

  return { tasksByDate, bugsByDate };
}

function buildTimeOptions() {
  const options = [];
  for (let m = 0; m <= 1440; m += 15) {
    options.push({ value: m, label: formatMinutes(m) });
  }
  return options;
}

const TIME_OPTIONS = buildTimeOptions();

export function createProjectCalendar(deps) {
  const {
    sideRoot,
    mainRoot,
    api,
    uploadForm = null,
    getState,
    openTaskDetail,
    openBugDetail,
    canResizeTasks = () => true,
    onTaskDatesUpdated = null,
    imageSource = (url) => url,
    showToast = () => {},
  } = deps;

  let events = [];
  let fetchedTasks = [];
  let customCalendars = [];
  let fetchedBugs = [];
  let loadedProjectID = 0;
  let loadRevision = 0;
  let loading = false;
  let loadError = "";

  let viewMode = (() => {
    try {
      const saved = globalThis.localStorage?.getItem("qforge_pcal_view_mode_v1");
      if (saved === "4day" || saved === "week" || saved === "month") return saved;
    } catch {}
    return "month";
  })(); // "4day" | "week" | "month"
  let anchorISO = todayShanghaiISO();
  let miniMonthISO = anchorISO.slice(0, 7) + "-01";
  let miniCalendarCollapsed = false;
  let managedCollapsed = false;
  let sharedCollapsed = false;
  let subscribedCollapsed = false;
  let sideSearchQuery = "";
  let calendarVisibility = { my_calendar: true, my_tasks: true };
  let subscribedMemberIDs = []; // [userId]
  let expandedAllDayDates = new Set();
  let expandedMonthDay = "";
  let loadedPrefsProjectID = -1;
  let selectedEventID = 0;
  let detailAnchorRect = null;
  let modalState = null; // null | { mode: "create"|"edit", draft: {...}, openPicker: "" }
  let calendarModalState = null; // null | { mode: "create"|"edit", id, name, color, description, avatar_url, members, ... }
  let dragPayload = null; // { source, id, title, icon, duration, event? }
  let dropTarget = null; // { date, startMinute, endMinute, title }
  let resizeState = null;
  let periodSlideDir = ""; // "" | "next" | "prev"
  let spanResizeState = null; // { taskID, origStartISO, origEndISO, origRawStart, origRawDue, nextEndISO, clientX, clientY, moved }
  let suppressNextWorkItemClick = false;
  let hasInitialScroll = false;
  let lastTriggerEl = null;
  let nowTimer = null;

  const CALENDAR_SWATCHES = ["#2563EB", "#22C55E", "#F59E0B", "#EF4444", "#8B5CF6", "#06B6D4"];

  function prefsKey(pid) {
    return `qforge_pcal_sidebar_v1_${Number(pid) || 0}`;
  }

  function ensureSidebarPrefs() {
    const pid = activeProjectID();
    if (loadedPrefsProjectID === pid) return;
    loadedPrefsProjectID = pid;
    calendarVisibility = { my_calendar: true, my_tasks: true };
    subscribedMemberIDs = [];
    try {
      const raw = globalThis.localStorage?.getItem(prefsKey(pid));
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        if (parsed.visibility && typeof parsed.visibility === "object") {
          calendarVisibility = { my_calendar: true, my_tasks: true, ...parsed.visibility };
        }
        if (Array.isArray(parsed.subscribedMemberIDs)) {
          subscribedMemberIDs = parsed.subscribedMemberIDs.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        }
      }
    } catch { /* ignore storage parse issues */ }
  }

  function saveSidebarPrefs() {
    const pid = activeProjectID();
    try {
      globalThis.localStorage?.setItem(prefsKey(pid), JSON.stringify({
        visibility: calendarVisibility,
        subscribedMemberIDs,
      }));
    } catch { /* ignore storage quota issues */ }
  }

  function isCalendarChecked(key) {
    return calendarVisibility[key] !== false;
  }

  function syncMiniMonthToAnchor() {
    const parsed = parseISODate(anchorISO);
    if (parsed) miniMonthISO = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-01`;
  }

  function mergeItemsByID(fetched = [], live = []) {
    const map = new Map();
    for (const item of fetched || []) {
      const id = Number(item?.id);
      if (id > 0) map.set(id, item);
    }
    for (const item of live || []) {
      const id = Number(item?.id);
      if (id > 0) map.set(id, item);
    }
    return [...map.values()];
  }

  function resolvedTasks() {
    const pid = activeProjectID();
    const live = (getState()?.tasks || []).filter((t) => !t?.project_id || Number(t.project_id) === pid);
    return mergeItemsByID(fetchedTasks, live);
  }

  function resolvedBugs() {
    const pid = activeProjectID();
    const live = (getState()?.bugs || []).filter((b) => !b?.project_id || Number(b.project_id) === pid);
    return mergeItemsByID(fetchedBugs, live);
  }

  function activeSubscribedMemberSet() {
    ensureSidebarPrefs();
    return new Set(subscribedMemberIDs.filter((uid) => isCalendarChecked(`member:${uid}`)));
  }

  function customCalendarByID(calID) {
    const id = Number(calID || 0);
    if (!id) return null;
    return customCalendars.find((c) => Number(c.id) === id) || null;
  }

  function customCalendarRole(cal, userID = Number(getState()?.user?.id || 0)) {
    if (!cal || !userID) return "";
    if (Number(cal.created_by) === userID) return "admin";
    const found = (cal.members || []).find((m) => Number(m.user_id) === userID);
    return found?.role || "";
  }

  function canManageCustomCalendar(cal) {
    return customCalendarRole(cal) === "admin";
  }

  function canWriteCustomCalendar(cal) {
    const role = customCalendarRole(cal);
    return role === "admin" || role === "editor";
  }

  function eventCalendarColor(ev) {
    if (ev?.color) return String(ev.color);
    const cal = customCalendarByID(ev?.calendar_id);
    return cal?.color || "";
  }

  function visibleEventsForGrid() {
    ensureSidebarPrefs();
    const currentUID = Number(getState()?.user?.id || 0);
    const showMine = isCalendarChecked("my_calendar");
    const activeMemberSet = activeSubscribedMemberSet();
    return events.filter((ev) => {
      const calID = Number(ev.calendar_id || 0);
      if (calID > 0) {
        const cal = customCalendarByID(calID);
        if (!cal) return false;
        return isCalendarChecked(`cal:${calID}`);
      }
      if (!showMine && !activeMemberSet.size) return false;
      const participants = (ev.participant_ids || []).map(Number);
      if (showMine) {
        if (!currentUID || Number(ev.created_by) === currentUID || participants.includes(currentUID) || (!participants.length && ev.category !== "personal")) {
          return true;
        }
      }
      if (activeMemberSet.size) {
        if (activeMemberSet.has(Number(ev.created_by)) || participants.some((uid) => activeMemberSet.has(uid))) {
          return true;
        }
      }
      return false;
    });
  }

  function workItemsForDays(days = []) {
    ensureSidebarPrefs();
    const currentUID = Number(getState()?.user?.id || 0);
    const activeMemberSet = activeSubscribedMemberSet();
    const showMyTasks = isCalendarChecked("my_tasks");

    const taskUsers = new Set(activeMemberSet);
    if (showMyTasks && currentUID > 0) taskUsers.add(currentUID);

    return buildWorkItemsByDate(resolvedTasks(), [], days, {
      showTasks: showMyTasks || activeMemberSet.size > 0,
      showBugs: false,
      taskUserIDs: currentUID > 0 ? taskUsers : null,
      bugUserIDs: null,
    });
  }

  function activeProjectID() {
    return Number(getState()?.activeProjectId || 0);
  }

  function activeProjectName() {
    const st = getState();
    const pid = activeProjectID();
    const proj = (st?.projects || []).find((p) => Number(p.id) === pid);
    return proj?.name || "当前项目";
  }

  function projectMembers() {
    const st = getState();
    const pid = activeProjectID();
    const usersById = new Map((st?.users || []).map((u) => [Number(u.id), u]));
    const list = [];
    const seen = new Set();
    for (const m of st?.members || []) {
      if (m.project_id && Number(m.project_id) !== pid) continue;
      const uid = Number(m.user_id || m.user?.id || m.id);
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      const u = usersById.get(uid) || m.user || m;
      if (u && u.status !== "disabled") list.push({ ...u, id: uid });
    }
    if (!list.length && st?.user?.id) list.push(st.user);
    return list;
  }

  function memberByID(id) {
    const uid = Number(id);
    const st = getState();
    return projectMembers().find((u) => Number(u.id) === uid)
      || (st?.users || []).find((u) => Number(u.id) === uid)
      || (Number(st?.user?.id) === uid ? st.user : null);
  }

  function renderAvatarHTML(userOrID, extraClass = "") {
    const u = typeof userOrID === "object" && userOrID ? userOrID : memberByID(userOrID);
    const name = u?.display_name || u?.username || `成员`;
    const initial = Array.from(String(name).trim())[0] || "员";
    if (u?.avatar_url) {
      return `<img class="pcal-av ${extraClass}" src="${escapeCalendarHTML(imageSource(u.avatar_url))}" alt="${escapeCalendarHTML(name)}" title="${escapeCalendarHTML(name)}" />`;
    }
    const bg = memberAvatarColor(u || { id: Number(userOrID) || 1 });
    return `<span class="pcal-av ${extraClass}" style="background:${escapeCalendarHTML(bg)};color:#ffffff" title="${escapeCalendarHTML(name)}">${escapeCalendarHTML(initial)}</span>`;
  }

  function renderAvatarStack(ids = []) {
    if (!ids?.length) return "";
    const shown = ids.slice(0, 4);
    const extra = ids.length - shown.length;
    return `<div class="pcal-avatars">${shown.map((id) => renderAvatarHTML(id)).join("")}${extra > 0 ? `<span class="pcal-av more">+${extra}</span>` : ""}</div>`;
  }

  function openDetailModalForCreate(prefill = {}) {
    const today = todayShanghaiISO();
    const currentUID = Number(getState()?.user?.id || 0);
    const startMin = Number.isInteger(prefill.start_minute) ? prefill.start_minute : 540;
    const endMin = Number.isInteger(prefill.end_minute) ? prefill.end_minute : Math.min(1440, startMin + 30);
    const startDate = prefill.event_date !== undefined ? prefill.event_date : today;
    const endDate = prefill.end_date || startDate;
    selectedEventID = 0;
    calendarModalState = null;
    modalState = {
      mode: "create",
      openPicker: "",
      memberQuery: "",
      uploadingFiles: false,
      saving: false,
      error: "",
      draft: {
        id: 0,
        calendar_id: Number(prefill.calendar_id || 0),
        title: prefill.title || "",
        icon: prefill.icon || "📅",
        category: prefill.category || "event",
        all_day: Boolean(prefill.all_day),
        event_date: startDate,
        end_date: endDate,
        start_minute: startMin,
        end_minute: endMin,
        repeat_rule: prefill.repeat_rule || "none",
        color: prefill.color || "",
        visibility: prefill.visibility || (prefill.category === "personal" ? "private" : "default"),
        bucket: prefill.bucket || "this_week",
        participant_ids: prefill.participant_ids || (currentUID ? [currentUID] : []),
        action_label: prefill.action_label || "",
        action_url: prefill.action_url || "",
        action_tone: prefill.action_tone || "blue",
        linked_type: prefill.linked_type || "",
        linked_id: Number(prefill.linked_id || 0),
        reminder_min: Number.isInteger(prefill.reminder_min) ? prefill.reminder_min : 5,
        reminders: Array.isArray(prefill.reminders) && prefill.reminders.length ? [...prefill.reminders] : [5],
        attachments: Array.isArray(prefill.attachments) ? [...prefill.attachments] : [],
        notes: prefill.notes || "",
      },
    };
    render();
    mainRoot?.querySelector("[data-pcal-input-title]")?.focus();
  }

  function openDetailModalForEdit(ev) {
    selectedEventID = 0;
    calendarModalState = null;
    const rems = Array.isArray(ev.reminders) && ev.reminders.length
      ? ev.reminders.map(Number)
      : (Number(ev.reminder_min) > 0 ? [Number(ev.reminder_min)] : [-1]);
    modalState = {
      mode: "edit",
      openPicker: "",
      memberQuery: "",
      uploadingFiles: false,
      saving: false,
      error: "",
      draft: {
        id: ev.id,
        calendar_id: Number(ev.calendar_id || 0),
        title: ev.title || "",
        icon: ev.icon || "📅",
        category: ev.category || "event",
        all_day: Boolean(ev.all_day),
        event_date: ev.event_date || "",
        end_date: ev.end_date || ev.event_date || "",
        start_minute: ev.start_minute || 540,
        end_minute: ev.end_minute || 600,
        repeat_rule: ev.repeat_rule || "none",
        color: ev.color || "",
        visibility: ev.visibility || (ev.category === "personal" ? "private" : "default"),
        bucket: ev.bucket || "this_week",
        participant_ids: [...(ev.participant_ids || [])],
        action_label: ev.action_label || "",
        action_url: ev.action_url || "",
        action_tone: ev.action_tone || "blue",
        linked_type: ev.linked_type || "",
        linked_id: Number(ev.linked_id || 0),
        reminder_min: Number(ev.reminder_min || 0),
        reminders: rems,
        attachments: Array.isArray(ev.attachments) ? ev.attachments.map((a) => ({ ...a })) : [],
        notes: ev.notes || "",
      },
    };
    render();
    mainRoot?.querySelector("[data-pcal-input-title]")?.focus();
  }

  function openCreateCalendarModal() {
    selectedEventID = 0;
    modalState = null;
    calendarModalState = {
      mode: "create",
      id: 0,
      name: "",
      color: CALENDAR_COLOR_PALETTE[0],
      description: "",
      avatar_url: "",
      members: [],
      colorMenuOpen: false,
      memberPickerOpen: false,
      memberQuery: "",
      roleMenuUserID: 0,
      saving: false,
      deleting: false,
      error: "",
    };
    renderMainGrid();
    mainRoot?.querySelector("[data-pcal-cal-name]")?.focus();
  }

  function openEditCalendarModal(cal) {
    if (!cal) return;
    const creatorID = Number(cal.created_by || getState()?.user?.id || 0);
    selectedEventID = 0;
    modalState = null;
    calendarModalState = {
      mode: "edit",
      id: Number(cal.id),
      created_by: creatorID,
      name: String(cal.name || ""),
      color: String(cal.color || CALENDAR_COLOR_PALETTE[0]).toUpperCase(),
      description: String(cal.description || ""),
      avatar_url: String(cal.avatar_url || ""),
      members: (cal.members || [])
        .filter((m) => Number(m.user_id) !== creatorID && Number(m.user_id) > 0)
        .map((m) => ({ user_id: Number(m.user_id), role: m.role || "editor" })),
      colorMenuOpen: false,
      memberPickerOpen: false,
      memberQuery: "",
      roleMenuUserID: 0,
      saving: false,
      deleting: false,
      error: "",
    };
    renderMainGrid();
    mainRoot?.querySelector("[data-pcal-cal-name]")?.focus();
  }

  function resizeAvatarFileToDataURL(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(file.type || "")) {
        reject(new Error("仅支持 PNG、JPG、WebP 或 GIF 格式图片"));
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        reject(new Error("图片大小不能超过 5MB"));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const src = String(reader.result || "");
        const img = new Image();
        img.onerror = () => reject(new Error("无法解析该图片"));
        img.onload = () => {
          const size = 128;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(src.length <= 90000 ? src : "");
            return;
          }
          const minSide = Math.min(img.width || size, img.height || size);
          const sx = Math.max(0, ((img.width || size) - minSide) / 2);
          const sy = Math.max(0, ((img.height || size) - minSide) / 2);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          let out = canvas.toDataURL("image/webp", 0.86);
          if (!out.startsWith("data:image/webp") || out.length > 90000) {
            out = canvas.toDataURL("image/jpeg", 0.84);
          }
          resolve(out);
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  }

  async function saveCalendarModal() {
    if (!calendarModalState || calendarModalState.saving) return;
    const st = calendarModalState;
    const name = String(st.name || "").trim();
    if (!name) {
      st.error = "请输入日历名称";
      renderMainGrid();
      mainRoot?.querySelector("[data-pcal-cal-name]")?.focus();
      return;
    }
    const creatorID = Number(st.created_by || getState()?.user?.id || 0);
    const payload = {
      name,
      color: st.color || CALENDAR_COLOR_PALETTE[0],
      description: String(st.description || "").trim().slice(0, 400),
      avatar_url: st.avatar_url || "",
      members: [
        ...(creatorID > 0 ? [{ user_id: creatorID, role: "admin" }] : []),
        ...st.members.map((m) => ({ user_id: Number(m.user_id), role: m.role || "editor" })),
      ],
    };
    st.saving = true;
    st.error = "";
    renderMainGrid();
    const pid = activeProjectID();
    try {
      if (st.mode === "edit" && st.id) {
        const res = await api(`/api/v1/projects/${pid}/calendars/${st.id}`, { method: "PATCH", body: payload });
        const updated = res?.calendar;
        if (updated) {
          customCalendars = customCalendars.map((c) => (Number(c.id) === Number(updated.id) ? updated : c));
        }
        calendarModalState = null;
        render();
        showToast("日历已更新");
      } else {
        const res = await api(`/api/v1/projects/${pid}/calendars`, { method: "POST", body: payload });
        const created = res?.calendar;
        if (created) {
          customCalendars = [...customCalendars.filter((c) => Number(c.id) !== Number(created.id)), created];
          ensureSidebarPrefs();
          calendarVisibility[`cal:${created.id}`] = true;
          saveSidebarPrefs();
        }
        calendarModalState = null;
        render();
        showToast(`已创建日历「${name}」`);
      }
    } catch (err) {
      if (calendarModalState) {
        calendarModalState.saving = false;
        calendarModalState.error = err?.message || "保存日历失败，请重试";
        renderMainGrid();
      }
    }
  }

  async function removeCustomCalendar(calID) {
    const id = Number(calID || 0);
    const cal = customCalendarByID(id);
    if (!cal) return;
    const confirmed = await openMacConfirm({
      title: `删除日历「${cal.name}」`,
      message: "删除后该日历及其下的专属日程将被一并清除，且无法恢复。",
      confirmText: "删除",
      tone: "danger",
    });
    if (!confirmed) return;
    const pid = activeProjectID();
    try {
      await api(`/api/v1/projects/${pid}/calendars/${id}`, { method: "DELETE" });
      customCalendars = customCalendars.filter((c) => Number(c.id) !== id);
      events = events.filter((ev) => Number(ev.calendar_id || 0) !== id);
      delete calendarVisibility[`cal:${id}`];
      saveSidebarPrefs();
      if (calendarModalState?.id === id) calendarModalState = null;
      render();
      showToast(`已删除日历「${cal.name}」`);
    } catch (err) {
      showToast(err?.message || "删除日历失败", true);
    }
  }

  let lastRenderedRevisitSig = "";
  function revisitRenderSignature(pid) {
    const st = getState();
    const uid = Number(st?.user?.id || 0);
    const liveTasks = resolvedTasks();
    const taskSig = liveTasks.map((t) => `${t.id}:${t.status || ""}:${t.start_date || ""}:${t.due_date || ""}:${t.assignee_id || ""}:${t.title || ""}`).join("|");
    const evSig = events.map((e) => `${e.id}:${e.event_date || ""}:${e.end_date || ""}:${e.start_minute || 0}:${e.end_minute || 0}:${e.calendar_id || 0}:${e.color || ""}:${e.title || ""}`).join("|");
    const calSig = customCalendars.map((c) => `${c.id}:${c.name || ""}:${c.color || ""}`).join("|");
    return `${pid}|${uid}|${activeProjectName()}|${viewMode}|${anchorISO}|${miniMonthISO}|${todayShanghaiISO()}|${sideSearchQuery}|${selectedEventID}|${Boolean(modalState)}|${Boolean(calendarModalState)}|${JSON.stringify(calendarVisibility)}|${subscribedMemberIDs.join(",")}|${calSig}|${evSig}|${taskSig}`;
  }

  async function refresh(force = false) {
    const pid = activeProjectID();
    if (!pid) {
      events = [];
      customCalendars = [];
      fetchedTasks = [];
      fetchedBugs = [];
      loadedProjectID = 0;
      lastRenderedRevisitSig = "";
      render();
      return;
    }
    if (!force && loadedProjectID === pid && !loadError) {
      const nextSig = revisitRenderSignature(pid);
      if (nextSig === lastRenderedRevisitSig && sideRoot?.childElementCount > 0 && mainRoot?.childElementCount > 0) {
        return;
      }
      render();
      return;
    }
    const rev = ++loadRevision;
    loading = true;
    loadError = "";
    render();
    try {
      const [calRes, customCalRes, tasksRes, bugsRes] = await Promise.allSettled([
        api(`/api/v1/projects/${pid}/calendar-events`),
        api(`/api/v1/projects/${pid}/calendars`),
        api(`/api/v1/projects/${pid}/tasks`),
        api(`/api/v1/projects/${pid}/bugs`),
      ]);
      if (rev !== loadRevision || activeProjectID() !== pid) return;
      if (calRes.status === "rejected") throw calRes.reason;
      events = Array.isArray(calRes.value?.events) ? calRes.value.events : [];
      customCalendars = customCalRes.status === "fulfilled" && Array.isArray(customCalRes.value?.calendars)
        ? customCalRes.value.calendars
        : [];
      if (tasksRes.status === "fulfilled" && Array.isArray(tasksRes.value?.tasks)) {
        fetchedTasks = tasksRes.value.tasks;
      }
      if (bugsRes.status === "fulfilled" && Array.isArray(bugsRes.value?.bugs)) {
        fetchedBugs = bugsRes.value.bugs;
      }
      loadedProjectID = pid;
      loading = false;
      render();
      ensureInitialScroll();
    } catch (err) {
      if (rev !== loadRevision || activeProjectID() !== pid) return;
      loading = false;
      loadError = err?.message || "加载日历日程失败";
      render();
    }
  }

  function reset() {
    events = [];
    customCalendars = [];
    fetchedTasks = [];
    fetchedBugs = [];
    loadedProjectID = 0;
    loadedPrefsProjectID = -1;
    loadRevision++;
    loading = false;
    loadError = "";
    selectedEventID = 0;
    modalState = null;
    calendarModalState = null;
    sideSearchQuery = "";
    expandedAllDayDates = new Set();
    expandedMonthDay = "";
    hasInitialScroll = false;
    lastRenderedRevisitSig = "";
    render();
  }

  async function createEvent(payload) {
    const pid = activeProjectID();
    if (!pid) return null;
    const res = await api(`/api/v1/projects/${pid}/calendar-events`, { method: "POST", body: payload });
    if (res?.event) {
      events = [...events.filter((e) => e.id !== res.event.id), res.event];
      render();
      return res.event;
    }
    return null;
  }

  async function patchEvent(eventID, patch) {
    const pid = activeProjectID();
    if (!pid) return null;
    const res = await api(`/api/v1/projects/${pid}/calendar-events/${eventID}`, { method: "PATCH", body: patch });
    if (res?.event) {
      events = events.map((e) => (e.id === res.event.id ? res.event : e));
      render();
      return res.event;
    }
    return null;
  }

  async function deleteEvent(eventID) {
    const pid = activeProjectID();
    if (!pid) return;
    await api(`/api/v1/projects/${pid}/calendar-events/${eventID}`, { method: "DELETE" });
    events = events.filter((e) => e.id !== eventID);
    if (selectedEventID === eventID) selectedEventID = 0;
    render();
    showToast("日程已删除");
  }

  async function saveTaskSpanDates(taskID, { nextStartISO = "", nextDueISO = "", prevStartISO = "", prevDueISO = "", isUndo = false } = {}) {
    const id = Number(taskID);
    if (!id || !nextDueISO) return false;
    const prevTask = resolvedTasks().find((t) => Number(t.id) === id);
    const applyLocal = (patch) => {
      const exists = fetchedTasks.some((t) => Number(t.id) === id);
      if (exists) {
        fetchedTasks = fetchedTasks.map((t) => (Number(t.id) === id ? { ...t, ...patch } : t));
      } else if (prevTask) {
        fetchedTasks = [...fetchedTasks, { ...prevTask, ...patch }];
      }
      render();
    };

    const body = { due_date: nextDueISO };
    if (nextStartISO) body.start_date = nextStartISO;
    applyLocal(body);

    try {
      const res = await api(`/api/v1/tasks/${id}/fields`, { method: "PATCH", body });
      const updated = res?.task;
      if (updated && Number(updated.id) === id) {
        fetchedTasks = fetchedTasks.some((t) => Number(t.id) === id)
          ? fetchedTasks.map((t) => (Number(t.id) === id ? { ...t, ...updated } : t))
          : [...fetchedTasks, updated];
        onTaskDatesUpdated?.(updated);
      }
      render();
      const effectiveStart = nextStartISO || prevStartISO || nextDueISO;
      const days = inclusiveDaySpan(effectiveStart, nextDueISO);
      if (isUndo) {
        showToast(`已撤销，任务 #${id} 截止恢复至 ${nextDueISO.slice(5)}`);
      } else {
        showToast(`已调整任务 #${id} 截止至 ${nextDueISO.slice(5)}（${days} 天）`, false, {
          actionLabel: "撤销",
          duration: 4000,
          onAction: () => {
            void saveTaskSpanDates(id, {
              nextStartISO: prevStartISO,
              nextDueISO: prevDueISO || prevStartISO,
              isUndo: true,
            });
          },
        });
      }
      return true;
    } catch (err) {
      if (prevTask) applyLocal({ start_date: prevTask.start_date, due_date: prevTask.due_date });
      showToast(err?.message || "调整任务排期失败", true);
      return false;
    }
  }

  function ensureInitialScroll() {
    if (hasInitialScroll) return;
    const scroller = mainRoot?.querySelector(".pcal-scroll-area");
    if (scroller) {
      scroller.scrollTop = Math.max(0, (9 - START_HOUR) * HOUR_HEIGHT - 12);
      hasInitialScroll = true;
    }
  }

  function renderSidePanel() {
    if (!sideRoot) return;
    ensureSidebarPrefs();
    const st = getState();
    const today = todayShanghaiISO();
    const miniDate = parseISODate(miniMonthISO) || parseISODate(anchorISO) || new Date();
    const miniTitle = `${miniDate.getFullYear()}年${miniDate.getMonth() + 1}月`;
    const miniDays = buildMiniMonthDays(formatISODate(miniDate), anchorISO, today);
    const currentUser = st?.user;
    const currentUserID = Number(currentUser?.id || 0);
    const ownerCalName = String(currentUser?.display_name || currentUser?.username || "我的日历").trim();
    const members = projectMembers();
    const q = sideSearchQuery.trim().toLowerCase();

    const managedCustom = customCalendars.filter((c) => canManageCustomCalendar(c)).map((c) => ({
      key: `cal:${c.id}`,
      calID: Number(c.id),
      label: c.name,
      color: c.color || CALENDAR_COLOR_PALETTE[0],
      editable: true,
    }));
    const sharedCustom = customCalendars.filter((c) => !canManageCustomCalendar(c)).map((c) => ({
      key: `cal:${c.id}`,
      calID: Number(c.id),
      label: c.name,
      color: c.color || CALENDAR_COLOR_PALETTE[0],
      roleLabel: CALENDAR_ROLE_LABELS[customCalendarRole(c)] || "可查看",
    }));

    const managedCalendars = [
      { key: "my_calendar", label: ownerCalName, color: "#2563EB" },
      { key: "my_tasks", label: "我的任务", color: "#22C55E" },
      ...managedCustom,
    ];

    const miniEvents = visibleEventsForGrid();
    const miniEventDates = new Set(miniEvents.map((ev) => ev.event_date).filter(Boolean));
    const { tasksByDate: miniTasksByDate } = workItemsForDays(miniDays);

    const subscribedMembers = subscribedMemberIDs
      .map((uid, idx) => {
        const m = memberByID(uid);
        if (!m) return null;
        return {
          key: `member:${uid}`,
          uid,
          label: m.display_name || m.username || `成员 #${uid}`,
          color: CALENDAR_SWATCHES[(idx + 2) % CALENDAR_SWATCHES.length],
        };
      })
      .filter(Boolean);

    const searchMembers = q
      ? members.filter((m) => {
          const uid = Number(m.id);
          if (uid === currentUserID) return false;
          const name = String(m.display_name || m.username || "").toLowerCase();
          return name.includes(q);
        })
      : [];

    const searchCalendars = q
      ? [...managedCalendars, ...sharedCustom].filter((c) => c.label.toLowerCase().includes(q))
      : [];

    const renderCheckRow = (item, removeAttr = "") => {
      const checked = isCalendarChecked(item.key);
      return `
        <div class="pcal-cal-item">
          <button type="button" class="pcal-cal-item-btn" role="checkbox" aria-checked="${checked}" data-pcal-toggle-cal="${escapeCalendarHTML(item.key)}">
            <span class="pcal-cal-box${checked ? " is-checked" : ""}" style="--cal-color:${escapeCalendarHTML(item.color)};" aria-hidden="true">
              ${checked ? '<svg viewBox="0 0 12 12"><path d="M2.4 6.2 4.9 8.7 9.6 3.5"/></svg>' : ""}
            </span>
            <span class="pcal-cal-name">${escapeCalendarHTML(item.label)}</span>
          </button>
          ${item.editable ? `<button type="button" class="pcal-cal-edit-btn" data-pcal-edit-calendar="${item.calID}" aria-label="编辑日历 ${escapeCalendarHTML(item.label)}" title="编辑日历">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1l-7.5 7.5-2.8.7.7-2.8 7.5-7.5Z"/></svg>
          </button>` : ""}
          ${removeAttr ? `<button type="button" class="pcal-cal-remove" ${removeAttr} aria-label="移除 ${escapeCalendarHTML(item.label)}" title="移除">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
          </button>` : ""}
        </div>`;
    };

    const prevInputFocus = sideRoot.querySelector("[data-pcal-side-search]") === document.activeElement;
    const prevSelStart = prevInputFocus ? sideRoot.querySelector("[data-pcal-side-search]")?.selectionStart : null;

    sideRoot.innerHTML = `
      <div class="pcal-side-pane pcal-mini-sidebar">
        <section class="pcal-mini-cal" aria-label="迷你月历">
          <div class="pcal-mini-head">
            <button type="button" class="pcal-mini-month-btn${miniCalendarCollapsed ? " is-collapsed" : ""}" data-pcal-toggle-mini aria-expanded="${!miniCalendarCollapsed}">
              <svg class="pcal-caret-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.25 6 7.75 9 4.25Z"/></svg>
              <span>${escapeCalendarHTML(miniTitle)}</span>
            </button>
            <div class="pcal-mini-nav">
              <button type="button" class="pcal-mini-nav-btn" data-pcal-mini-step="-1" aria-label="上个月" title="上个月">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.75 5.75 8 10 12.25"/></svg>
              </button>
              <button type="button" class="pcal-mini-nav-btn" data-pcal-mini-step="1" aria-label="下个月" title="下个月">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.75 10.25 8 6 12.25"/></svg>
              </button>
            </div>
          </div>
          ${miniCalendarCollapsed ? "" : `
            <div class="pcal-mini-weekdays" aria-hidden="true">
              ${WEEKDAY_LABELS.map((w) => `<span>${w.slice(1)}</span>`).join("")}
            </div>
            <div class="pcal-mini-grid" role="grid" aria-label="${escapeCalendarHTML(miniTitle)}">
              ${miniDays.map((d) => {
                const hasSchedule = miniEventDates.has(d.iso);
                const hasTask = Boolean(miniTasksByDate.get(d.iso)?.length);
                const dots = [
                  hasSchedule ? '<i class="pcal-mini-dot is-schedule"></i>' : "",
                  hasTask ? '<i class="pcal-mini-dot is-task"></i>' : "",
                ].join("");
                return `
                <div class="pcal-mini-day-cell">
                  <button type="button"
                          class="pcal-mini-day${d.inMonth ? "" : " is-outside"}${d.isToday ? " is-today" : ""}${d.isSelected ? " is-selected" : ""}"
                          data-pcal-mini-day="${d.iso}"
                          aria-label="${d.iso}"
                          aria-pressed="${d.isSelected}">${d.day}</button>
                  <span class="pcal-mini-dots" aria-hidden="true">${dots}</span>
                </div>`;
              }).join("")}
            </div>`}
        </section>

        <div class="pcal-side-search-wrap">
          <svg class="pcal-side-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7.25" cy="7.25" r="4.75"/><path d="m10.8 10.8 3 3"/></svg>
          <input type="text" class="pcal-side-search-input" data-pcal-side-search value="${escapeCalendarHTML(sideSearchQuery)}" placeholder="搜索联系人、公共日历" autocomplete="off" aria-label="搜索联系人、公共日历" />
          ${sideSearchQuery ? `<button type="button" class="pcal-side-search-clear" data-pcal-clear-search aria-label="清除搜索">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
          </button>` : ""}
        </div>

        <div class="pcal-side-scroll">
          ${q ? `
            <section class="pcal-search-results" aria-label="搜索结果">
              ${searchMembers.length ? `
                <div class="pcal-search-group-title">联系人</div>
                ${searchMembers.map((m) => {
                  const uid = Number(m.id);
                  const subscribed = subscribedMemberIDs.includes(uid);
                  return `<button type="button" class="pcal-search-hit" data-pcal-subscribe-member="${uid}">
                    ${renderAvatarHTML(m, "is-sm")}
                    <span class="pcal-search-hit-name">${escapeCalendarHTML(m.display_name || m.username)}</span>
                    <span class="pcal-search-hit-action">${subscribed ? "已订阅" : "+ 订阅"}</span>
                  </button>`;
                }).join("")}` : ""}
              ${searchCalendars.length ? `
                <div class="pcal-search-group-title">日历</div>
                ${searchCalendars.map((c) => renderCheckRow(c)).join("")}` : ""}
              ${!searchMembers.length && !searchCalendars.length ? '<div class="pcal-group-empty">未找到匹配的联系人或日历</div>' : ""}
            </section>
          ` : `
            <button type="button" class="pcal-create-cal-btn" data-pcal-open-create-calendar>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>
              <span>新建日历</span>
            </button>

            <section class="pcal-cal-group" aria-label="我管理的">
              <button type="button" class="pcal-cal-group-head${managedCollapsed ? " is-collapsed" : ""}" data-pcal-toggle-managed aria-expanded="${!managedCollapsed}">
                <svg class="pcal-caret-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.25 6 7.75 9 4.25Z"/></svg>
                <span>我管理的</span>
              </button>
              ${managedCollapsed ? "" : `
                <div class="pcal-cal-list">
                  ${managedCalendars.map((item) => renderCheckRow(item)).join("")}
                </div>`}
            </section>

            ${sharedCustom.length ? `
              <section class="pcal-cal-group" aria-label="共享给我的">
                <button type="button" class="pcal-cal-group-head${sharedCollapsed ? " is-collapsed" : ""}" data-pcal-toggle-shared aria-expanded="${!sharedCollapsed}">
                  <svg class="pcal-caret-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.25 6 7.75 9 4.25Z"/></svg>
                  <span>共享给我的</span>
                </button>
                ${sharedCollapsed ? "" : `
                  <div class="pcal-cal-list">
                    ${sharedCustom.map((item) => renderCheckRow(item)).join("")}
                  </div>`}
              </section>` : ""}

            ${subscribedMembers.length ? `
              <section class="pcal-cal-group" aria-label="已订阅的日历">
                <button type="button" class="pcal-cal-group-head${subscribedCollapsed ? " is-collapsed" : ""}" data-pcal-toggle-subscribed aria-expanded="${!subscribedCollapsed}">
                  <svg class="pcal-caret-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.25 6 7.75 9 4.25Z"/></svg>
                  <span>已订阅的日历</span>
                </button>
                ${subscribedCollapsed ? "" : `
                  <div class="pcal-cal-list">
                    ${subscribedMembers.map((item) => renderCheckRow(item, `data-pcal-unsub-member="${item.uid}"`)).join("")}
                  </div>`}
              </section>` : ""}
          `}
        </div>
      </div>`;

    if (prevInputFocus) {
      const inp = sideRoot.querySelector("[data-pcal-side-search]");
      if (inp) {
        inp.focus();
        if (Number.isInteger(prevSelStart)) inp.setSelectionRange(prevSelStart, prevSelStart);
      }
    }
  }

  function renderEventCard(placedItem) {
    const { event: ev, col, colCount } = placedItem;
    const clampedStart = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - MIN_DURATION, ev.start_minute));
    const clampedEnd = Math.max(clampedStart + MIN_DURATION, Math.min(END_HOUR * 60, ev.end_minute));
    const topPx = ((clampedStart - START_HOUR * 60) / 60) * HOUR_HEIGHT + 3;
    const heightPx = Math.max(46, ((clampedEnd - clampedStart) / 60) * HOUR_HEIGHT - 6);
    const widthPct = 100 / colCount;
    const leftCalc = colCount === 1 ? "8px" : `calc(${(col * widthPct).toFixed(2)}% + 5px)`;
    const widthCalc = colCount === 1 ? "calc(100% - 16px)" : `calc(${widthPct.toFixed(2)}% - 10px)`;
    const compact = heightPx < 92;
    const hideIcon = heightPx < 118;
    const hasCTA = Boolean(ev.action_label || (ev.linked_type && ev.linked_id > 0));
    const ctaLabel = ev.action_label || (ev.linked_type === "bug" ? `查看缺陷 #${ev.linked_id}` : (ev.linked_type === "task" ? `查看任务 #${ev.linked_id}` : ""));
    const ctaTone = ev.action_tone === "orange" ? "orange" : "blue";

    const customColor = eventCalendarColor(ev);
    const colorVar = customColor ? `--pcal-ev-color:${escapeCalendarHTML(customColor)};` : "";

    return `
      <article class="pcal-event${customColor ? " has-custom-color" : ""}${selectedEventID === ev.id ? " is-selected" : ""}${resizeState?.id === ev.id ? " is-resizing" : ""}${compact ? " is-compact" : ""}"
               style="${colorVar}top:${Math.round(topPx)}px;height:${Math.round(heightPx)}px;left:${leftCalc};width:${widthCalc};"
               tabindex="0"
               draggable="true"
               data-pcal-event-id="${ev.id}"
               aria-label="${escapeCalendarHTML(ev.title)} ${formatMinutes(ev.start_minute)}-${formatMinutes(ev.end_minute)}">
        ${hideIcon ? "" : `<span class="pcal-event-icon" aria-hidden="true">${escapeCalendarHTML(ev.icon || "📅")}</span>`}
        <div class="pcal-event-title">${hideIcon ? `<span class="pcal-event-inline-icon" aria-hidden="true">${escapeCalendarHTML(ev.icon || "📅")}</span>` : ""}${escapeCalendarHTML(ev.title)}</div>
        <div class="pcal-event-time">${formatMinutes(ev.start_minute)} - ${formatMinutes(ev.end_minute)}</div>
        ${!compact ? renderAvatarStack(ev.participant_ids) : ""}
        ${hasCTA && heightPx >= 132 ? `<button type="button" class="pcal-cta ${ctaTone}" data-pcal-event-cta="${ev.id}">${escapeCalendarHTML(ctaLabel)}</button>` : ""}
        <span class="pcal-resize-handle" data-pcal-resize-handle="${ev.id}" title="拖拽调整时长" aria-hidden="true"></span>
      </article>`;
  }

  function renderDetailPopover() {
    const ev = events.find((e) => e.id === selectedEventID);
    if (!ev) return "";
    const customCal = customCalendarByID(ev.calendar_id);
    const calendarRow = customCal ? `
        <div class="pcal-pop-row">
          <label>日历</label>
          <span class="pcal-pop-cal-tag"><i style="background:${escapeCalendarHTML(customCal.color || CALENDAR_COLOR_PALETTE[0])};"></i>${escapeCalendarHTML(customCal.name)}</span>
        </div>` : "";
    const linkedBadge = ev.linked_type && ev.linked_id > 0
      ? `<span class="pcal-pop-badge">${ev.linked_type === "bug" ? `关联缺陷 #${ev.linked_id}` : `关联任务 #${ev.linked_id}`}</span>`
      : "";
    const dateObj = parseISODate(ev.event_date);
    const weekday = dateObj ? ` (${WEEKDAY_LABELS[dateObj.getDay()]})` : "";
    const hasEndSpan = ev.end_date && ev.end_date > ev.event_date;
    const timeText = ev.event_date
      ? (hasEndSpan
        ? `${ev.event_date} ~ ${ev.end_date}${ev.all_day ? " 全天" : ` ${formatMinutes(ev.start_minute)} - ${formatMinutes(ev.end_minute)}`}`
        : `${ev.event_date}${weekday} ${ev.all_day ? "全天" : `${formatMinutes(ev.start_minute)} - ${formatMinutes(ev.end_minute)}`}`)
      : "未排期";
    const remList = Array.isArray(ev.reminders) && ev.reminders.length
      ? ev.reminders.filter((m) => Number(m) >= 0)
      : (ev.reminder_min > 0 ? [ev.reminder_min] : []);
    const reminderText = remList.length ? remList.map((m) => formatReminderLabel(m)).join("、") : "不提醒";
    const repeatOpt = CALENDAR_REPEAT_OPTIONS.find((r) => r.value === ev.repeat_rule);
    const repeatRow = repeatOpt && repeatOpt.value !== "none" ? `
        <div class="pcal-pop-row">
          <label>重复</label>
          <span class="pcal-pop-val">${escapeCalendarHTML(repeatOpt.label)}</span>
        </div>` : "";
    const attRow = Array.isArray(ev.attachments) && ev.attachments.length ? `
        <div class="pcal-pop-row pcal-pop-row-notes">
          <label>附件</label>
          <div class="pcal-pop-atts">${ev.attachments.map((a) => (a.url
            ? `<a class="pcal-pop-att-chip" href="${escapeCalendarHTML(a.url)}" target="_blank" rel="noopener noreferrer">${escapeCalendarHTML(a.name)}</a>`
            : `<span class="pcal-pop-att-chip">${escapeCalendarHTML(a.name)}</span>`)).join("")}</div>
        </div>` : "";
    const primaryAction = ev.linked_type && ev.linked_id > 0
      ? `<button type="button" class="pcal-pop-btn primary" data-pcal-event-cta="${ev.id}">${ev.linked_type === "bug" ? "查看缺陷" : "查看任务"}</button>`
      : (ev.action_url ? `<button type="button" class="pcal-pop-btn primary" data-pcal-event-cta="${ev.id}">${escapeCalendarHTML(ev.action_label || "打开链接")}</button>` : "");

    let posStyle = "";
    let anchorSide = "right";
    if (detailAnchorRect && mainRoot) {
      const rootRect = mainRoot.getBoundingClientRect();
      const popW = 344;
      const popH = 290;
      let left = detailAnchorRect.right - rootRect.left + 12;
      if (left + popW > rootRect.width - 16) {
        left = Math.max(16, detailAnchorRect.left - rootRect.left - popW - 12);
        anchorSide = "left";
      }
      let top = detailAnchorRect.top - rootRect.top;
      top = Math.max(76, Math.min(rootRect.height - popH - 16, top));
      const origin = anchorSide === "right" ? "left top" : "right top";
      posStyle = `style="left:${Math.round(left)}px;top:${Math.round(top)}px;transform-origin:${origin};"`;
    }

    return `
      <div class="pcal-popover" role="dialog" aria-label="日程详情" data-anchor-side="${anchorSide}" ${posStyle} data-pcal-detail-popover>
        <div class="pcal-pop-head">
          <div>
            <h3>${escapeCalendarHTML(ev.icon || "📅")} ${escapeCalendarHTML(ev.title)}</h3>
            ${linkedBadge}
          </div>
          <button type="button" class="pcal-pop-close" data-pcal-close-detail aria-label="关闭">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
          </button>
        </div>
        <div class="pcal-pop-row">
          <label>时间</label>
          <span class="pcal-pop-val">${escapeCalendarHTML(timeText)}</span>
        </div>
        ${repeatRow}
        ${calendarRow}
        ${ev.participant_ids?.length ? `
        <div class="pcal-pop-row">
          <label>参与人</label>
          ${renderAvatarStack(ev.participant_ids)}
        </div>` : ""}
        ${ev.action_url ? `
        <div class="pcal-pop-row">
          <label>入口</label>
          <button type="button" class="pcal-pop-link" data-pcal-event-cta="${ev.id}">${escapeCalendarHTML(ev.action_label || ev.action_url)}</button>
        </div>` : ""}
        <div class="pcal-pop-row">
          <label>提醒</label>
          <span class="pcal-pop-val">${reminderText}</span>
        </div>
        ${attRow}
        ${ev.notes ? `
        <div class="pcal-pop-row pcal-pop-row-notes">
          <label>备注</label>
          <span class="pcal-pop-val">${escapeCalendarHTML(ev.notes)}</span>
        </div>` : ""}
        <div class="pcal-pop-foot">
          <button type="button" class="pcal-pop-danger" data-pcal-delete-event="${ev.id}">删除日程</button>
          <div class="pcal-pop-actions">
            <button type="button" class="pcal-pop-btn" data-pcal-edit-event="${ev.id}">编辑</button>
            ${primaryAction}
          </div>
        </div>
      </div>`;
  }

  function renderModal() {
    if (!modalState) return "";
    const { mode, draft, openPicker, memberQuery = "", uploadingFiles = false, saving, error } = modalState;
    const members = projectMembers();
    const st = getState();
    const ownerCalName = String(st?.user?.display_name || st?.user?.username || "我的日历").trim();
    const writableCalendars = [
      { id: 0, name: ownerCalName, color: "#2563EB" },
      ...customCalendars.filter((c) => canWriteCustomCalendar(c)).map((c) => ({
        id: Number(c.id),
        name: c.name,
        color: c.color || CALENDAR_COLOR_PALETTE[0],
      })),
    ];
    const currentCalOpt = writableCalendars.find((c) => c.id === Number(draft.calendar_id || 0)) || writableCalendars[0];
    const effectiveColor = String(draft.color || currentCalOpt.color || "#2563EB").toUpperCase();
    const currentRepeat = CALENDAR_REPEAT_OPTIONS.find((r) => r.value === draft.repeat_rule) || CALENDAR_REPEAT_OPTIONS[0];
    const currentVis = CALENDAR_VISIBILITY_OPTIONS.find((v) => v.value === draft.visibility) || CALENDAR_VISIBILITY_OPTIONS[0];
    const remList = Array.isArray(draft.reminders) && draft.reminders.length ? draft.reminders : [-1];

    const selectedMembers = (draft.participant_ids || []).map((uid) => memberByID(uid)).filter(Boolean);
    const mq = String(memberQuery || "").trim().toLowerCase();
    const candidateMembers = members.filter((m) => {
      const uid = Number(m.id);
      if (draft.participant_ids.includes(uid)) return false;
      if (!mq) return true;
      return String(m.display_name || m.username || "").toLowerCase().includes(mq);
    });

    const renderTimeInline = (field, currentVal) => `
      <div class="pcal-custom-select pcal-ev-inline-select">
        <button type="button" class="pcal-ev-dt-pill${openPicker === field ? " is-open" : ""}" data-pcal-modal-picker="${field}" aria-expanded="${openPicker === field}">
          <span>${formatMinutes(currentVal)}</span>
        </button>
        ${openPicker === field ? `
          <div class="pcal-select-menu pcal-ev-time-menu" role="listbox">
            ${TIME_OPTIONS.filter((o) => o.value >= 360 && o.value <= 1380).map((o) => `
              <button type="button" class="pcal-select-opt${o.value === currentVal ? " is-selected" : ""}" data-pcal-set-time="${field}:${o.value}" role="option" aria-selected="${o.value === currentVal}" title="${o.label}"><span class="pcal-select-opt-text">${o.label}</span></button>`).join("")}
          </div>` : ""}
      </div>`;

    return `
      <div class="pcal-modal-backdrop" data-pcal-modal-backdrop>
        <form class="pcal-modal pcal-ev-create-modal" role="dialog" aria-modal="true" aria-label="${mode === "edit" ? "编辑日程" : "新建日程"}" data-pcal-modal-form>
          <header class="pcal-modal-head pcal-ev-modal-head">
            <h3>${mode === "edit" ? "编辑日程" : "新建日程"}</h3>
            <button type="button" class="pcal-pop-close" data-pcal-close-modal aria-label="关闭">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
            </button>
          </header>
          <div class="pcal-modal-body pcal-ev-modal-body">
            <div class="pcal-icon-row" role="radiogroup" aria-label="选择图标">
              ${DEFAULT_ICONS.map((ic) => `<button type="button" class="pcal-icon-choice${draft.icon === ic ? " is-active" : ""}" data-pcal-draft-icon="${ic}" aria-pressed="${draft.icon === ic}"><span class="pcal-icon-glyph" aria-hidden="true">${ic}</span></button>`).join("")}
            </div>

            <div class="pcal-ev-title-wrap">
              <input type="text" class="pcal-ev-title-input" name="title" data-pcal-input-title required maxlength="200" value="${escapeCalendarHTML(draft.title)}" placeholder="添加主题" autocomplete="off" />
            </div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><circle cx="7" cy="6" r="2.6"/><path d="M2.6 14.4c.5-2.3 2.2-3.6 4.4-3.6s3.9 1.3 4.4 3.6"/><circle cx="12.8" cy="6.6" r="2"/><path d="M12.4 10.8c1.7.2 3 1.3 3.4 3.4"/></svg>
              </span>
              <div class="pcal-ev-row-main">
                <div class="pcal-ev-member-box">
                  ${selectedMembers.map((m) => `
                    <span class="pcal-ev-member-tag">
                      ${renderAvatarHTML(m, "is-sm")}
                      <span>${escapeCalendarHTML(m.display_name || m.username)}</span>
                      <button type="button" class="pcal-ev-tag-x" data-pcal-draft-member="${Number(m.id)}" aria-label="移除 ${escapeCalendarHTML(m.display_name || m.username)}">
                        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                      </button>
                    </span>`).join("")}
                  <div class="pcal-ev-member-input-wrap">
                    <input type="text" class="pcal-ev-ghost-input" data-pcal-ev-member-search value="${escapeCalendarHTML(memberQuery)}" placeholder="${selectedMembers.length ? "继续添加参与人" : "添加参与人"}" autocomplete="off" />
                    ${openPicker === "members" ? `
                      <div class="pcal-ev-member-popover" role="listbox" aria-label="选择参与人">
                        ${candidateMembers.length ? candidateMembers.map((m) => `
                          <button type="button" class="pcal-cal-member-option" data-pcal-draft-member="${Number(m.id)}" role="option">
                            ${renderAvatarHTML(m, "is-sm")}
                            <span class="pcal-cal-member-opt-name">${escapeCalendarHTML(m.display_name || m.username)}</span>
                            <span class="pcal-cal-member-opt-add">+ 添加</span>
                          </button>`).join("") : `<div class="pcal-cal-member-empty">${mq ? "未找到匹配成员" : "项目成员均已加入"}</div>`}
                      </div>` : ""}
                  </div>
                </div>
              </div>
            </div>

            <div class="pcal-ev-divider"></div>

            <div class="pcal-ev-row pcal-ev-row-time">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.8"/><path d="M9 5.2V9l2.6 1.7"/></svg>
              </span>
              <div class="pcal-ev-row-main">
                <div class="pcal-ev-datetime-line">
                  <label class="pcal-ev-date-pill" title="开始日期">
                    <span class="pcal-ev-date-text">${escapeCalendarHTML(formatChineseDateLabel(draft.event_date))}</span>
                    <input type="date" class="pcal-ev-date-native" data-pcal-draft-date value="${escapeCalendarHTML(draft.event_date)}" aria-label="开始日期" />
                  </label>
                  ${!draft.all_day ? `
                    ${renderTimeInline("start_minute", draft.start_minute)}
                    <span class="pcal-ev-dt-sep" aria-hidden="true">—</span>
                    ${renderTimeInline("end_minute", draft.end_minute)}
                  ` : `<span class="pcal-ev-dt-sep" aria-hidden="true">—</span>`}
                  <label class="pcal-ev-date-pill" title="结束日期">
                    <span class="pcal-ev-date-text">${escapeCalendarHTML(formatChineseDateLabel(draft.end_date || draft.event_date))}</span>
                    <input type="date" class="pcal-ev-date-native" data-pcal-draft-end-date value="${escapeCalendarHTML(draft.end_date || draft.event_date)}" min="${escapeCalendarHTML(draft.event_date)}" aria-label="结束日期" />
                  </label>
                </div>

                <div class="pcal-ev-time-sub">
                  <label class="pcal-allday-toggle pcal-ev-allday">
                    <input type="checkbox" data-pcal-draft-allday ${draft.all_day ? "checked" : ""} />
                    <span>全天</span>
                  </label>
                  <span class="pcal-ev-vsep" aria-hidden="true"></span>
                  <span class="pcal-ev-tz" title="中国标准时间 (Asia/Shanghai, UTC+8)">时区：UTC+8</span>
                </div>

                <div class="pcal-ev-repeat-line">
                  <div class="pcal-custom-select pcal-ev-inline-select">
                    <button type="button" class="pcal-ev-flat-select${openPicker === "repeat" ? " is-open" : ""}" data-pcal-modal-picker="repeat" aria-expanded="${openPicker === "repeat"}">
                      <span>${escapeCalendarHTML(currentRepeat.label)}</span>
                      <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5"/></svg>
                    </button>
                    ${openPicker === "repeat" ? `
                      <div class="pcal-select-menu pcal-ev-compact-menu" role="listbox">
                        ${CALENDAR_REPEAT_OPTIONS.map((r) => `
                          <button type="button" class="pcal-select-opt${r.value === currentRepeat.value ? " is-selected" : ""}" data-pcal-set-repeat="${r.value}" role="option" aria-selected="${r.value === currentRepeat.value}"><span class="pcal-select-opt-text">${r.label}</span></button>`).join("")}
                      </div>` : ""}
                  </div>
                </div>
              </div>
            </div>

            <div class="pcal-ev-divider"></div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><path d="M3 4.5h12M3 9h12M3 13.5h8"/></svg>
              </span>
              <div class="pcal-ev-row-main">
                <textarea class="pcal-ev-desc-input" rows="2" maxlength="2000" data-pcal-draft-notes placeholder="添加描述" aria-label="添加描述">${escapeCalendarHTML(draft.notes)}</textarea>
              </div>
            </div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><path d="m14.2 8.4-5.5 5.5a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3l-5.8 5.8a1.1 1.1 0 0 1-1.6-1.6l5.2-5.2"/></svg>
              </span>
              <div class="pcal-ev-row-main">
                <button type="button" class="pcal-ev-attach-btn" data-pcal-ev-pick-files ${uploadingFiles ? "disabled" : ""}>
                  ${uploadingFiles ? "正在上传附件…" : "添加附件"}
                </button>
                <input type="file" multiple hidden data-pcal-ev-file-input />
                ${draft.attachments?.length ? `
                  <div class="pcal-ev-att-list">
                    ${draft.attachments.map((att, idx) => `
                      <span class="pcal-ev-att-chip">
                        <span class="pcal-ev-att-name" title="${escapeCalendarHTML(att.name)}">${escapeCalendarHTML(att.name)}</span>
                        ${att.size ? `<small>${escapeCalendarHTML(formatFileSizeShort(att.size))}</small>` : ""}
                        <button type="button" class="pcal-ev-tag-x" data-pcal-ev-remove-att="${idx}" aria-label="移除附件 ${escapeCalendarHTML(att.name)}">
                          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                        </button>
                      </span>`).join("")}
                  </div>` : ""}
              </div>
            </div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><path d="M13.5 11.8H4.5c.8-.9 1.3-2 1.3-4.1a3.2 3.2 0 1 1 6.4 0c0 2.1.5 3.2 1.3 4.1Z"/><path d="M7.6 14a1.5 1.5 0 0 0 2.8 0"/></svg>
              </span>
              <div class="pcal-ev-row-main pcal-ev-reminders-col">
                ${remList.map((remVal, idx) => {
                  const pKey = `reminder:${idx}`;
                  return `
                  <div class="pcal-ev-reminder-row">
                    <div class="pcal-custom-select pcal-ev-inline-select">
                      <button type="button" class="pcal-ev-flat-select${openPicker === pKey ? " is-open" : ""}" data-pcal-modal-picker="${pKey}" aria-expanded="${openPicker === pKey}">
                        <span>${escapeCalendarHTML(formatReminderLabel(remVal))}</span>
                        <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5"/></svg>
                      </button>
                      ${openPicker === pKey ? `
                        <div class="pcal-select-menu pcal-ev-compact-menu" role="listbox">
                          ${CALENDAR_REMINDER_OPTIONS.map((r) => `
                            <button type="button" class="pcal-select-opt${r.value === Number(remVal) ? " is-selected" : ""}" data-pcal-set-reminder="${idx}:${r.value}" role="option" aria-selected="${r.value === Number(remVal)}"><span class="pcal-select-opt-text">${r.label}</span></button>`).join("")}
                        </div>` : ""}
                    </div>
                    ${Number(remVal) >= 0 ? '<span class="pcal-ev-rem-suffix">提醒我</span>' : ""}
                    ${remList.length > 1 ? `<button type="button" class="pcal-ev-tag-x" data-pcal-ev-remove-reminder="${idx}" aria-label="删除提醒">
                      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                    </button>` : ""}
                  </div>`;
                }).join("")}
                ${remList.length < 3 ? `<button type="button" class="pcal-ev-add-rem-btn" data-pcal-ev-add-reminder>添加提醒</button>` : ""}
              </div>
            </div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><rect x="2.8" y="3.8" width="12.4" height="11.4" rx="2.2"/><path d="M2.8 7.6h12.4M6.2 2.4v2.6M11.8 2.4v2.6"/></svg>
              </span>
              <div class="pcal-ev-row-main pcal-ev-cal-color-row">
                <div class="pcal-custom-select pcal-ev-inline-select">
                  <button type="button" class="pcal-ev-flat-select${openPicker === "calendar" ? " is-open" : ""}" data-pcal-modal-picker="calendar" aria-expanded="${openPicker === "calendar"}">
                    <span>${escapeCalendarHTML(currentCalOpt.name)}</span>
                    <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5"/></svg>
                  </button>
                  ${openPicker === "calendar" ? `
                    <div class="pcal-select-menu pcal-ev-compact-menu" role="listbox">
                      ${writableCalendars.map((c) => `
                        <button type="button" class="pcal-select-opt${c.id === currentCalOpt.id ? " is-selected" : ""}" data-pcal-set-calendar="${c.id}" role="option" aria-selected="${c.id === currentCalOpt.id}">
                          <i class="pcal-cal-dot" style="background:${escapeCalendarHTML(c.color)};"></i>
                          <span class="pcal-select-opt-text">${escapeCalendarHTML(c.name)}</span>
                        </button>`).join("")}
                    </div>` : ""}
                </div>

                <div class="pcal-custom-select pcal-ev-inline-select pcal-ev-color-select">
                  <button type="button" class="pcal-ev-flat-select pcal-ev-swatch-trigger${openPicker === "event_color" ? " is-open" : ""}" data-pcal-modal-picker="event_color" aria-expanded="${openPicker === "event_color"}" aria-label="选择日程颜色">
                    <span class="pcal-ev-color-square" style="background:${escapeCalendarHTML(effectiveColor)};" aria-hidden="true"></span>
                    <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5"/></svg>
                  </button>
                  ${openPicker === "event_color" ? `
                    <div class="pcal-color-popover pcal-ev-color-popover" role="listbox" aria-label="选择日程颜色">
                      <div class="pcal-color-grid">
                        ${CALENDAR_COLOR_PALETTE.map((hex) => {
                          const selected = hex.toUpperCase() === effectiveColor;
                          return `<button type="button" class="pcal-color-swatch${selected ? " is-selected" : ""}" data-pcal-set-event-color="${hex}" role="option" aria-selected="${selected}" aria-label="颜色 ${hex}" style="background:${hex};">
                            ${selected ? '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.3 5.8 10.1 11 4.4"/></svg>' : ""}
                          </button>`;
                        }).join("")}
                      </div>
                    </div>` : ""}
                </div>
              </div>
            </div>

            <div class="pcal-ev-row">
              <span class="pcal-ev-row-icon" aria-hidden="true">
                <svg viewBox="0 0 18 18"><rect x="4" y="8" width="10" height="7.2" rx="1.8"/><path d="M6.2 8V6a2.8 2.8 0 0 1 5.6 0v2"/></svg>
              </span>
              <div class="pcal-ev-row-main">
                <div class="pcal-custom-select pcal-ev-inline-select">
                  <button type="button" class="pcal-ev-flat-select${openPicker === "visibility" ? " is-open" : ""}" data-pcal-modal-picker="visibility" aria-expanded="${openPicker === "visibility"}">
                    <span>${escapeCalendarHTML(currentVis.label)}</span>
                    <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5"/></svg>
                  </button>
                  ${openPicker === "visibility" ? `
                    <div class="pcal-select-menu pcal-ev-compact-menu pcal-ev-menu-up" role="listbox">
                      ${CALENDAR_VISIBILITY_OPTIONS.map((v) => `
                        <button type="button" class="pcal-select-opt${v.value === currentVis.value ? " is-selected" : ""}" data-pcal-set-visibility="${v.value}" role="option" aria-selected="${v.value === currentVis.value}"><span class="pcal-select-opt-text">${v.label}</span></button>`).join("")}
                    </div>` : ""}
                </div>
              </div>
            </div>

            ${error ? `<p class="pcal-modal-error" role="alert">${escapeCalendarHTML(error)}</p>` : ""}
          </div>
          <footer class="pcal-modal-foot pcal-ev-modal-foot">
            <button type="button" class="pcal-pop-btn" data-pcal-close-modal>取消</button>
            <button type="submit" class="pcal-pop-btn primary" data-pcal-ev-save-btn ${saving || uploadingFiles ? "disabled" : ""}>${saving ? "保存中…" : "保存"}</button>
          </footer>
        </form>
      </div>`;
  }

  function renderCalendarModal() {
    if (!calendarModalState) return "";
    const st = calendarModalState;
    const isEdit = st.mode === "edit";
    const currentUser = getState()?.user || {};
    const creatorID = Number(st.created_by || currentUser.id || 0);
    const creator = memberByID(creatorID) || currentUser;
    const creatorName = String(creator?.display_name || creator?.username || "当前用户").trim();
    const allMembers = projectMembers();
    const addedIDs = new Set([creatorID, ...st.members.map((m) => Number(m.user_id))]);
    const mq = String(st.memberQuery || "").trim().toLowerCase();
    const candidateMembers = allMembers.filter((m) => {
      const uid = Number(m.id);
      if (!uid || addedIDs.has(uid)) return false;
      if (!mq) return true;
      return String(m.display_name || m.username || "").toLowerCase().includes(mq);
    });
    const descLen = Array.from(String(st.description || "")).length;
    const canSubmit = Boolean(String(st.name || "").trim()) && !st.saving;
    const coverMarkup = st.avatar_url
      ? `<img class="pcal-cal-cover-img" src="${escapeCalendarHTML(st.avatar_url)}" alt="日历图标" />`
      : DEFAULT_CALENDAR_COVER_SVG;

    return `
      <div class="pcal-modal-backdrop" data-pcal-cal-modal-backdrop>
        <form class="pcal-modal pcal-cal-create-modal" role="dialog" aria-modal="true" aria-label="${isEdit ? "编辑日历" : "新建日历"}" data-pcal-cal-modal-form>
          <header class="pcal-modal-head pcal-cal-modal-head">
            <h3>${isEdit ? "编辑日历" : "新建日历"}</h3>
            <button type="button" class="pcal-pop-close" data-pcal-close-cal-modal aria-label="关闭">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
            </button>
          </header>
          <div class="pcal-modal-body pcal-cal-modal-body">
            <section class="pcal-cal-section" aria-label="基本信息">
              <h4 class="pcal-cal-section-title">基本信息</h4>
              <div class="pcal-cal-cover-row">
                <div class="pcal-cal-cover-wrap">
                  <button type="button" class="pcal-cal-cover-btn" data-pcal-cal-pick-avatar aria-label="上传日历图标" title="上传自定义日历图标">
                    ${coverMarkup}
                    <span class="pcal-cal-cover-cam" aria-hidden="true">
                      <svg viewBox="0 0 16 16"><path d="M2.5 5.2A1.4 1.4 0 0 1 3.9 3.8h1.5l.8-1.1c.25-.32.63-.5 1.03-.5h1.54c.4 0 .78.18 1.03.5l.8 1.1h1.5a1.4 1.4 0 0 1 1.4 1.4v6.2a1.4 1.4 0 0 1-1.4 1.4H3.9a1.4 1.4 0 0 1-1.4-1.4V5.2Z"/><circle cx="8" cy="8.2" r="2.2"/></svg>
                    </span>
                  </button>
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden data-pcal-cal-avatar-input />
                </div>
                ${st.avatar_url ? `<button type="button" class="pcal-cal-cover-reset" data-pcal-cal-reset-avatar>恢复默认图标</button>` : ""}
              </div>

              <div class="pcal-cal-field">
                <input type="text" class="pcal-cal-input" data-pcal-cal-name maxlength="60" value="${escapeCalendarHTML(st.name)}" placeholder="请输入日历名称" aria-label="日历名称" autocomplete="off" />
              </div>

              <div class="pcal-cal-field pcal-cal-color-field">
                <button type="button" class="pcal-cal-color-trigger${st.colorMenuOpen ? " is-open" : ""}" data-pcal-cal-toggle-color aria-expanded="${st.colorMenuOpen}" aria-haspopup="listbox">
                  <span class="pcal-cal-color-label">日历颜色</span>
                  <span class="pcal-cal-color-right">
                    <span class="pcal-cal-color-preview" style="background:${escapeCalendarHTML(st.color)};" aria-hidden="true"></span>
                    <svg class="pcal-cal-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.25 3.5 3.5 3.5-3.5"/></svg>
                  </span>
                </button>
                ${st.colorMenuOpen ? `
                  <div class="pcal-color-popover" role="listbox" aria-label="选择日历颜色">
                    <div class="pcal-color-grid">
                      ${CALENDAR_COLOR_PALETTE.map((hex) => {
                        const selected = hex.toUpperCase() === String(st.color || "").toUpperCase();
                        return `<button type="button" class="pcal-color-swatch${selected ? " is-selected" : ""}" data-pcal-cal-color="${hex}" role="option" aria-selected="${selected}" aria-label="颜色 ${hex}" style="background:${hex};">
                          ${selected ? '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.3 5.8 10.1 11 4.4"/></svg>' : ""}
                        </button>`;
                      }).join("")}
                    </div>
                  </div>` : ""}
              </div>

              <div class="pcal-cal-field pcal-cal-desc-wrap">
                <textarea class="pcal-cal-textarea" data-pcal-cal-desc rows="3" maxlength="400" placeholder="暂无描述" aria-label="日历描述">${escapeCalendarHTML(st.description)}</textarea>
                <span class="pcal-cal-desc-count" data-pcal-cal-desc-count>${descLen}/400</span>
              </div>
            </section>

            <section class="pcal-cal-section" aria-label="共享人">
              <h4 class="pcal-cal-section-title">共享人</h4>
              <div class="pcal-cal-share-action-wrap">
                <button type="button" class="pcal-cal-add-share-btn" data-pcal-cal-toggle-member-picker aria-expanded="${st.memberPickerOpen}">
                  <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9"/></svg>
                  <span>添加共享人</span>
                </button>
                ${st.memberPickerOpen ? `
                  <div class="pcal-cal-member-popover" role="dialog" aria-label="选择共享人">
                    <div class="pcal-cal-member-search-box">
                      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.8 10.8 2.8 2.8"/></svg>
                      <input type="search" data-pcal-cal-member-search value="${escapeCalendarHTML(st.memberQuery)}" placeholder="搜索项目成员…" autocomplete="off" />
                    </div>
                    <div class="pcal-cal-member-options" role="listbox">
                      ${candidateMembers.length ? candidateMembers.map((m) => `
                        <button type="button" class="pcal-cal-member-option" data-pcal-cal-add-member="${Number(m.id)}" role="option">
                          ${renderAvatarHTML(m, "is-sm")}
                          <span class="pcal-cal-member-opt-name">${escapeCalendarHTML(m.display_name || m.username)}</span>
                          <span class="pcal-cal-member-opt-add">+ 添加</span>
                        </button>`).join("") : `<div class="pcal-cal-member-empty">${mq ? "未找到匹配成员" : "项目成员均已添加"}</div>`}
                    </div>
                  </div>` : ""}
              </div>

              <div class="pcal-cal-share-list" role="list">
                <div class="pcal-cal-share-row is-owner" role="listitem">
                  <div class="pcal-cal-share-person">
                    ${renderAvatarHTML(creator, "is-md")}
                    <span class="pcal-cal-share-name">${escapeCalendarHTML(creatorName)}</span>
                  </div>
                  <span class="pcal-cal-share-role-static">管理员</span>
                </div>
                ${st.members.map((entry) => {
                  const member = memberByID(entry.user_id);
                  const displayName = String(member?.display_name || member?.username || `成员 #${entry.user_id}`).trim();
                  const roleOpen = st.roleMenuUserID === Number(entry.user_id);
                  return `
                    <div class="pcal-cal-share-row" role="listitem">
                      <div class="pcal-cal-share-person">
                        ${renderAvatarHTML(member || entry.user_id, "is-md")}
                        <span class="pcal-cal-share-name">${escapeCalendarHTML(displayName)}</span>
                      </div>
                      <div class="pcal-cal-share-controls">
                        <div class="pcal-cal-role-wrap">
                          <button type="button" class="pcal-cal-role-btn${roleOpen ? " is-open" : ""}" data-pcal-cal-toggle-role="${entry.user_id}" aria-expanded="${roleOpen}">
                            <span>${escapeCalendarHTML(CALENDAR_ROLE_LABELS[entry.role] || "可编辑")}</span>
                            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg>
                          </button>
                          ${roleOpen ? `
                            <div class="pcal-cal-role-menu" role="listbox">
                              ${[["editor", "可编辑"], ["viewer", "可查看"], ["admin", "管理员"]].map(([rv, rl]) => `
                                <button type="button" class="pcal-cal-role-opt${entry.role === rv ? " is-selected" : ""}" data-pcal-cal-set-role="${entry.user_id}:${rv}" role="option" aria-selected="${entry.role === rv}">${rl}</button>`).join("")}
                            </div>` : ""}
                        </div>
                        <button type="button" class="pcal-cal-share-remove" data-pcal-cal-remove-member="${entry.user_id}" aria-label="移除 ${escapeCalendarHTML(displayName)}" title="移除">
                          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                        </button>
                      </div>
                    </div>`;
                }).join("")}
              </div>
            </section>
            ${st.error ? `<p class="pcal-modal-error" role="alert">${escapeCalendarHTML(st.error)}</p>` : ""}
          </div>
          <footer class="pcal-modal-foot pcal-cal-modal-foot">
            ${isEdit ? `<button type="button" class="pcal-pop-danger" data-pcal-delete-calendar="${st.id}">删除日历</button>` : "<span></span>"}
            <div class="pcal-cal-foot-actions">
              <button type="button" class="pcal-pop-btn" data-pcal-close-cal-modal>取消</button>
              <button type="submit" class="pcal-pop-btn primary pcal-cal-save-btn" data-pcal-cal-save-btn ${canSubmit ? "" : "disabled"}>${st.saving ? "保存中…" : "保存 (Ctrl+Enter)"}</button>
            </div>
          </footer>
        </form>
      </div>`;
  }

  function buildSpanningItemsForDays(days = [], { includeTimedSchedules = true } = {}) {
    ensureSidebarPrefs();
    const currentUID = Number(getState()?.user?.id || 0);
    const activeMemberSet = activeSubscribedMemberSet();
    const showMyTasks = isCalendarChecked("my_tasks");
    const taskUsers = new Set(activeMemberSet);
    if (showMyTasks && currentUID > 0) taskUsers.add(currentUID);

    const matchesUsers = (item, userIDs) => {
      if (currentUID <= 0) return true;
      if (!userIDs.size) return false;
      for (const uid of userIDs) {
        if (belongsToCalendarUser(item, uid)) return true;
      }
      return false;
    };

    const items = [];
    for (const ev of visibleEventsForGrid()) {
      const dateISO = normalizeWorkDate(ev.event_date);
      if (!dateISO) continue;
      const rawEnd = normalizeWorkDate(ev.end_date);
      const endISO = rawEnd && rawEnd >= dateISO ? rawEnd : dateISO;
      const isMultiDay = endISO > dateISO;
      const isTimed = !ev.all_day && !isMultiDay && Number(ev.end_minute) > Number(ev.start_minute);
      if (isTimed && !includeTimedSchedules) continue;
      items.push({
        key: `schedule:${ev.id}`,
        kind: "schedule",
        id: Number(ev.id),
        title: ev.title || "未命名日程",
        startISO: dateISO,
        endISO,
        isTimed,
        startMinute: Number(ev.start_minute || 0),
        done: Boolean(ev.completed),
        tooltip: isMultiDay
          ? `日程：${ev.title}（${dateISO.slice(5)} ~ ${endISO.slice(5)}）`
          : (isTimed ? `日程：${ev.title}（${formatMinutes(ev.start_minute)} - ${formatMinutes(ev.end_minute)}）` : `日程：${ev.title}（全天）`),
        raw: ev,
      });
    }

    if (showMyTasks || activeMemberSet.size > 0) {
      for (const task of resolvedTasks()) {
        const id = Number(task?.id);
        if (!id || !matchesUsers(task, taskUsers)) continue;
        const range = resolveWorkItemDateRange(task);
        if (!range) continue;
        const previewEnd = spanResizeState && spanResizeState.taskID === id ? spanResizeState.nextEndISO : "";
        const effEndISO = previewEnd && previewEnd >= range.startISO ? previewEnd : range.endISO;
        const spanText = range.startISO !== effEndISO ? `${range.startISO.slice(5)} ~ ${effEndISO.slice(5)}` : range.startISO.slice(5);
        items.push({
          key: `task:${id}`,
          kind: "task",
          id,
          code: String(id),
          title: task.title || `任务 #${id}`,
          startISO: range.startISO,
          endISO: effEndISO,
          isTimed: false,
          startMinute: 0,
          done: CLOSED_WORK_STATUSES.has(String(task.status || "").toLowerCase()),
          tooltip: `任务 #${id} · ${task.title || ""}（${spanText}）`,
          raw: task,
        });
      }
    }

    return items;
  }

  function renderMainGrid() {
    if (!mainRoot) return;
    const today = todayShanghaiISO();
    const visibleDays = buildVisibleDays(anchorISO, viewMode, today);
    const anchorDate = parseISODate(anchorISO) || new Date();
    const monthLabel = `${anchorDate.getFullYear()}年${anchorDate.getMonth() + 1}月 · ${activeProjectName()}`;
    const visibleEvents = visibleEventsForGrid();

    const renderCircleIcon = (done) => (done
      ? '<span class="pcal-bar-check is-done" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M2.5 6.2 4.9 8.6 9.5 3.6"/></svg></span>'
      : '<span class="pcal-bar-check" aria-hidden="true"></span>');

    const allowSpanResize = Boolean(canResizeTasks?.());
    const renderSpanEntry = (seg, styleAttr = "", allowGrip = true) => {
      const contCls = `${seg.continuesLeft ? " is-cont-left" : ""}${seg.continuesRight ? " is-cont-right" : ""}`;
      if (seg.kind === "schedule") {
        const selCls = selectedEventID === seg.id ? " is-selected" : "";
        const customColor = eventCalendarColor(seg.raw);
        const colorCls = customColor ? " has-custom-color" : "";
        const mergedStyle = customColor
          ? (styleAttr
            ? styleAttr.replace(/style="/, `style="--pcal-ev-color:${escapeCalendarHTML(customColor)};`)
            : `style="--pcal-ev-color:${escapeCalendarHTML(customColor)};"`)
          : styleAttr;
        if (seg.isTimed) {
          return `<button type="button" class="pcal-span-timed is-schedule${colorCls}${selCls}" ${mergedStyle} data-pcal-event-id="${seg.id}" title="${escapeCalendarHTML(seg.tooltip)}">
            <span class="pcal-timed-dot" aria-hidden="true"></span>
            <time>${formatMinutes(seg.startMinute)}</time>
            <b>${escapeCalendarHTML(seg.title)}</b>
          </button>`;
        }
        return `<button type="button" class="pcal-span-bar is-schedule${colorCls}${contCls}${selCls}" ${mergedStyle} data-pcal-event-id="${seg.id}" title="${escapeCalendarHTML(seg.tooltip)}">
          <span class="pcal-span-label">${escapeCalendarHTML(seg.title)}</span>
        </button>`;
      }
      const kindCls = seg.kind === "bug" ? "is-bug" : "is-task";
      const isResizing = seg.kind === "task" && spanResizeState?.taskID === seg.id;
      const canGrip = allowGrip && allowSpanResize && seg.kind === "task" && !seg.continuesRight;
      const gripMarkup = canGrip
        ? `<span class="pcal-span-resize-grip" data-pcal-span-resize="${seg.id}" title="拖拽右边缘调整截止日期" aria-hidden="true"></span>`
        : "";
      return `<button type="button" class="pcal-span-bar is-workitem ${kindCls}${contCls}${seg.done ? " is-done" : ""}${isResizing ? " is-resizing" : ""}${canGrip ? " is-resizable" : ""}" ${styleAttr} data-pcal-open-workitem="${seg.kind}:${seg.id}" title="${escapeCalendarHTML(seg.tooltip)}">
        ${renderCircleIcon(seg.done)}
        <span class="pcal-span-label">${escapeCalendarHTML(seg.title)}</span>
        ${gripMarkup}
      </button>`;
    };

    const headerMarkup = `
      <header class="pcal-header">
        <div class="pcal-title-wrap">
          <h1 class="pcal-title">日程安排</h1>
          <span class="pcal-subtitle">${escapeCalendarHTML(monthLabel)}</span>
        </div>
        <div class="pcal-controls">
          <div class="pcal-view-switch" role="tablist" aria-label="日历视图切换">
            ${[["4day", "4天"], ["week", "周"], ["month", "月"]].map(([m, label]) => `
              <button type="button" role="tab" aria-selected="${viewMode === m}" class="${viewMode === m ? "is-active" : ""}" data-pcal-view-mode="${m}">${label}</button>`).join("")}
          </div>
          <button type="button" class="pcal-pill-btn" data-pcal-jump-today>今天</button>
          <div class="pcal-nav-pair">
            <button type="button" class="pcal-icon-btn" data-pcal-step="-1" aria-label="上一周期" title="上一周期">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.25 3.75 5.75 8l4.5 4.25"/></svg>
            </button>
            <button type="button" class="pcal-icon-btn" data-pcal-step="1" aria-label="下一周期" title="下一周期">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.75 3.75 10.25 8l-4.5 4.25"/></svg>
            </button>
          </div>
          <button type="button" class="pcal-create-btn" data-pcal-open-create>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.25v9.5M3.25 8h9.5"/></svg>
            <span>新建日程</span>
          </button>
        </div>
      </header>`;

    let canvasMarkup = "";
    if (!activeProjectID()) {
      canvasMarkup = `<div class="pcal-empty-state"><p>请先在左上角选择一个项目，再管理项目日历。</p></div>`;
    } else if (loadError) {
      canvasMarkup = `<div class="pcal-empty-state"><p>${escapeCalendarHTML(loadError)}</p><button type="button" class="pcal-pill-btn" data-pcal-retry>重新加载</button></div>`;
    } else if (viewMode === "month") {
      const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const monthItems = buildSpanningItemsForDays(visibleDays, { includeTimedSchedules: true });
      const weeks = [];
      for (let i = 0; i < visibleDays.length; i += 7) {
        weeks.push(visibleDays.slice(i, i + 7));
      }
      const slideCls = periodSlideDir ? ` is-d3m-cal-slide-${periodSlideDir}` : "";
      canvasMarkup = `
        <section class="pcal-month-wrap" aria-label="月视图日历">
          <div class="pcal-month-head">${weekdays.map((w) => `<span>${w}</span>`).join("")}</div>
          <div class="pcal-month-weeks${slideCls}">
            ${weeks.map((weekDays, wIdx) => {
              const { visible, overflowByCol, allByCol, laneCount } = layoutSpanningTracks(weekDays, monthItems, 4);
              const popCol = weekDays.findIndex((d) => d.iso === expandedMonthDay);
              const popItems = popCol >= 0 ? allByCol[popCol] : [];
              return `
                <div class="pcal-mweek">
                  <div class="pcal-mweek-bg">
                    ${weekDays.map((d) => `<div class="pcal-month-cell${d.inMonth ? "" : " is-outside"}${d.isToday ? " is-today" : ""}" data-pcal-month-day="${d.iso}"></div>`).join("")}
                  </div>
                  <div class="pcal-mweek-grid">
                    ${weekDays.map((d, cIdx) => {
                      const dayLabel = (d.day === 1 || (wIdx === 0 && cIdx === 0 && !d.inMonth)) ? `${d.month}月${d.day}日` : String(d.day);
                      return `
                        <div class="pcal-mweek-day-head${d.inMonth ? "" : " is-outside"}${d.isToday ? " is-today" : ""}" style="grid-column:${cIdx + 1};grid-row:1;">
                          <button type="button" class="pcal-month-day-num${dayLabel.length > 2 ? " is-wide" : ""}" data-pcal-focus-day="${d.iso}">${escapeCalendarHTML(dayLabel)}</button>
                          <button type="button" class="pcal-month-add" data-pcal-create-on-day="${d.iso}" aria-label="在 ${d.iso} 新建日程" title="新建日程">+</button>
                        </div>`;
                    }).join("")}
                    ${visible.map((seg) => renderSpanEntry(seg, `style="grid-column:${seg.startCol + 1} / span ${seg.span};grid-row:${seg.lane + 2};"`)).join("")}
                    ${overflowByCol.map((cnt, cIdx) => (cnt > 0
                      ? `<button type="button" class="pcal-month-more" style="grid-column:${cIdx + 1};grid-row:${laneCount + 2};" data-pcal-expand-month-day="${weekDays[cIdx].iso}">+${cnt} 更多</button>`
                      : "")).join("")}
                  </div>
                  ${popCol >= 0 && popItems.length ? `
                    <div class="pcal-month-day-popover${popCol >= 5 ? " is-right" : ""}" style="--pop-col:${popCol};" role="dialog" aria-label="${weekDays[popCol].iso} 全部事项">
                      <div class="pcal-month-day-popover-head">
                        <strong>${escapeCalendarHTML(weekDays[popCol].iso)}（共 ${popItems.length} 项）</strong>
                        <button type="button" class="pcal-pop-close" data-pcal-close-month-day aria-label="关闭">
                          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
                        </button>
                      </div>
                      <div class="pcal-month-day-popover-list">
                        ${popItems.map((seg) => renderSpanEntry({ ...seg, continuesLeft: false, continuesRight: false }, "", false)).join("")}
                      </div>
                    </div>` : ""}
                </div>`;
            }).join("")}
          </div>
        </section>`;
    } else {
      const colCount = visibleDays.length;
      const nowMin = nowShanghaiMinutes();
      const showNowLine = nowMin >= START_HOUR * 60 && nowMin <= END_HOUR * 60;
      const nowTopPx = ((nowMin - START_HOUR * 60) / 60) * HOUR_HEIGHT;
      const allDayItems = buildSpanningItemsForDays(visibleDays, { includeTimedSchedules: false });
      const allDayExpanded = expandedAllDayDates.has("__all__");
      const { visible: visibleAllDay, overflowByCol: allDayOverflow, laneCount: allDayLanes } = layoutSpanningTracks(
        visibleDays,
        allDayItems,
        allDayExpanded ? 99 : 4,
      );
      const anyAllDayOverflow = allDayOverflow.some((n) => n > 0);

      canvasMarkup = `
        <section class="pcal-grid-pane" style="--pcal-cols:${colCount};" aria-label="日程时间轴">
          <div class="pcal-scroll-area">
            <div class="pcal-sticky-top">
              <div class="pcal-days-header">
                <div class="pcal-tz-cell"><span class="pcal-tz-pill">UTC+8</span></div>
                ${visibleDays.map((d) => `
                  <div class="pcal-day-head${d.isToday ? " is-today" : ""}">
                    <span class="pcal-day-num">${d.day}</span>
                    <span class="pcal-day-week">${d.weekday}${d.isToday ? " · 今天" : ""}</span>
                  </div>`).join("")}
              </div>

              <div class="pcal-allday-row">
                <div class="pcal-allday-label">
                  <span>全天</span>
                  ${allDayExpanded && allDayLanes > 4 ? `<button type="button" class="pcal-allday-more" data-pcal-toggle-allday-expand="__all__">收起</button>` : ""}
                </div>
                <div class="pcal-allday-span-area">
                  <div class="pcal-allday-bg">
                    ${visibleDays.map((d) => `<div class="pcal-allday-cell" data-pcal-allday-date="${d.iso}"></div>`).join("")}
                  </div>
                  <div class="pcal-allday-tracks">
                    ${visibleAllDay.map((seg) => renderSpanEntry(seg, `style="grid-column:${seg.startCol + 1} / span ${seg.span};grid-row:${seg.lane + 1};"`)).join("")}
                    ${anyAllDayOverflow ? allDayOverflow.map((cnt, cIdx) => (cnt > 0
                      ? `<button type="button" class="pcal-allday-more" style="grid-column:${cIdx + 1};grid-row:${allDayLanes + 1};" data-pcal-toggle-allday-expand="__all__">+${cnt} 更多</button>`
                      : "")).join("") : ""}
                  </div>
                </div>
              </div>
            </div>

            <div class="pcal-hours-grid${periodSlideDir ? ` is-d3m-cal-slide-${periodSlideDir}` : ""}" style="height:${TOTAL_HOURS * HOUR_HEIGHT}px;">
              <div class="pcal-time-axis">
                ${Array.from({ length: TOTAL_HOURS }, (_, idx) => `<div class="pcal-time-slot-label">${String(START_HOUR + idx).padStart(2, "0")}:00</div>`).join("")}
              </div>
              ${visibleDays.map((d) => {
                const timed = visibleEvents.filter((ev) => ev.event_date === d.iso && !ev.all_day && ev.end_minute > ev.start_minute);
                const placed = layoutOverlappingEvents(timed);
                const previewMarkup = dropTarget && dropTarget.date === d.iso ? `
                  <div class="pcal-event-drop-preview" style="top:${Math.round(((dropTarget.startMinute - START_HOUR * 60) / 60) * HOUR_HEIGHT + 3)}px;height:${Math.max(44, Math.round(((dropTarget.endMinute - dropTarget.startMinute) / 60) * HOUR_HEIGHT - 6))}px;">
                    <strong>松手排期：${escapeCalendarHTML(dropTarget.title)}</strong>
                    <span>${d.iso.slice(5)} ${formatMinutes(dropTarget.startMinute)} - ${formatMinutes(dropTarget.endMinute)}</span>
                  </div>` : "";
                return `
                  <div class="pcal-day-col${d.isToday ? " is-today-col" : ""}" data-pcal-day-col="${d.iso}">
                    ${d.isToday && showNowLine ? `<div class="pcal-now-line" style="top:${Math.round(nowTopPx)}px;"></div>` : ""}
                    ${placed.map(renderEventCard).join("")}
                    ${previewMarkup}
                  </div>`;
              }).join("")}
            </div>
          </div>
        </section>`;
    }

    const spanHudMarkup = (() => {
      if (!spanResizeState || !mainRoot) return "";
      const rootRect = mainRoot.getBoundingClientRect();
      const days = inclusiveDaySpan(spanResizeState.origStartISO, spanResizeState.nextEndISO);
      const endLabel = String(spanResizeState.nextEndISO || "").slice(5);
      const left = Math.max(12, Math.min(rootRect.width - 156, spanResizeState.clientX - rootRect.left - 72));
      const top = Math.max(58, spanResizeState.clientY - rootRect.top - 50);
      return `<div class="pcal-span-drag-hud" role="status" style="left:${Math.round(left)}px;top:${Math.round(top)}px;">${days} 天 · 截止 ${escapeCalendarHTML(endLabel)}</div>`;
    })();

    const timeResizeHudMarkup = (() => {
      if (!resizeState || !mainRoot) return "";
      const rootRect = mainRoot.getBoundingClientRect();
      const durMin = Math.max(MIN_DURATION, resizeState.nextEnd - resizeState.startMin);
      const durLabel = durMin >= 60
        ? `${Number((durMin / 60).toFixed(1))} 小时`
        : `${durMin} 分钟`;
      const left = Math.max(12, Math.min(rootRect.width - 196, resizeState.clientX - rootRect.left - 84));
      const top = Math.max(58, Math.min(rootRect.height - 44, resizeState.clientY - rootRect.top + 14));
      return `<div class="pcal-time-resize-hud" role="status" style="left:${Math.round(left)}px;top:${Math.round(top)}px;">${formatMinutes(resizeState.startMin)} - ${formatMinutes(resizeState.nextEnd)} · ${durLabel}</div>`;
    })();

    const prevScroll = mainRoot.querySelector(".pcal-scroll-area")?.scrollTop;
    const prevModalScroll = mainRoot.querySelector(".pcal-modal-body")?.scrollTop;
    mainRoot.innerHTML = `
      <div class="pcal-shell${loading ? " is-loading" : ""}${spanResizeState ? " is-span-resizing" : ""}${resizeState ? " is-time-resizing" : ""}">
        ${headerMarkup}
        ${canvasMarkup}
        ${spanHudMarkup}
        ${timeResizeHudMarkup}
        ${renderDetailPopover()}
        ${renderModal()}
        ${renderCalendarModal()}
      </div>`;
    periodSlideDir = "";
    const nextScroller = mainRoot.querySelector(".pcal-scroll-area");
    if (nextScroller && Number.isFinite(prevScroll)) {
      nextScroller.scrollTop = prevScroll;
    }
    const nextModalBody = mainRoot.querySelector(".pcal-modal-body");
    if (nextModalBody && Number.isFinite(prevModalScroll)) {
      nextModalBody.scrollTop = prevModalScroll;
    }
  }

  function render() {
    renderSidePanel();
    renderMainGrid();
    lastRenderedRevisitSig = loadedProjectID ? revisitRenderSignature(loadedProjectID) : "";
  }

  function pointerMinuteInColumn(colEl, clientY) {
    const rect = colEl.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height - 1, clientY - rect.top));
    const rawMin = START_HOUR * 60 + (relY / HOUR_HEIGHT) * 60;
    return Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - MIN_DURATION, snapMinutes(rawMin)));
  }

  function handleCTA(eventID) {
    const ev = events.find((e) => e.id === Number(eventID));
    if (!ev) return;
    if (ev.linked_type === "task" && ev.linked_id > 0) {
      selectedEventID = 0;
      render();
      void openTaskDetail?.(ev.linked_id);
      return;
    }
    if (ev.linked_type === "bug" && ev.linked_id > 0) {
      selectedEventID = 0;
      render();
      void openBugDetail?.(ev.linked_id);
      return;
    }
    if (ev.action_url && /^https?:\/\//i.test(ev.action_url)) {
      window.open(ev.action_url, "_blank", "noopener,noreferrer");
    }
  }

  // ── Side Panel Event Listeners ──────────────────────────────────────────
  sideRoot?.addEventListener("click", (event) => {
    if (event.target.closest("[data-pcal-toggle-mini]")) {
      miniCalendarCollapsed = !miniCalendarCollapsed;
      renderSidePanel();
      return;
    }
    const miniStep = event.target.closest("[data-pcal-mini-step]");
    if (miniStep) {
      const dir = Number(miniStep.dataset.pcalMiniStep) || 1;
      const cur = parseISODate(miniMonthISO) || parseISODate(anchorISO) || new Date();
      miniMonthISO = formatISODate(new Date(cur.getFullYear(), cur.getMonth() + dir, 1));
      renderSidePanel();
      return;
    }
    const miniDay = event.target.closest("[data-pcal-mini-day]");
    if (miniDay) {
      const iso = miniDay.dataset.pcalMiniDay;
      if (iso) {
        anchorISO = iso;
        syncMiniMonthToAnchor();
        selectedEventID = 0;
        render();
      }
      return;
    }
    if (event.target.closest("[data-pcal-clear-search]")) {
      sideSearchQuery = "";
      renderSidePanel();
      sideRoot.querySelector("[data-pcal-side-search]")?.focus();
      return;
    }
    if (event.target.closest("[data-pcal-open-create-calendar]")) {
      lastTriggerEl = event.target.closest("button");
      openCreateCalendarModal();
      return;
    }
    const editCalBtn = event.target.closest("[data-pcal-edit-calendar]");
    if (editCalBtn) {
      event.stopPropagation();
      lastTriggerEl = editCalBtn;
      const cal = customCalendarByID(Number(editCalBtn.dataset.pcalEditCalendar));
      if (cal) openEditCalendarModal(cal);
      return;
    }
    if (event.target.closest("[data-pcal-toggle-managed]")) {
      managedCollapsed = !managedCollapsed;
      renderSidePanel();
      return;
    }
    if (event.target.closest("[data-pcal-toggle-shared]")) {
      sharedCollapsed = !sharedCollapsed;
      renderSidePanel();
      return;
    }
    if (event.target.closest("[data-pcal-toggle-subscribed]")) {
      subscribedCollapsed = !subscribedCollapsed;
      renderSidePanel();
      return;
    }
    const toggleCal = event.target.closest("[data-pcal-toggle-cal]");
    if (toggleCal) {
      ensureSidebarPrefs();
      const key = toggleCal.dataset.pcalToggleCal;
      calendarVisibility[key] = !isCalendarChecked(key);
      saveSidebarPrefs();
      render();
      return;
    }
    const subMember = event.target.closest("[data-pcal-subscribe-member]");
    if (subMember) {
      ensureSidebarPrefs();
      const uid = Number(subMember.dataset.pcalSubscribeMember);
      if (uid > 0) {
        if (!subscribedMemberIDs.includes(uid)) {
          subscribedMemberIDs = [...subscribedMemberIDs, uid];
          calendarVisibility[`member:${uid}`] = true;
          saveSidebarPrefs();
          showToast("已订阅成员日历");
        }
        sideSearchQuery = "";
        render();
      }
      return;
    }
    const unsubMember = event.target.closest("[data-pcal-unsub-member]");
    if (unsubMember) {
      ensureSidebarPrefs();
      const uid = Number(unsubMember.dataset.pcalUnsubMember);
      subscribedMemberIDs = subscribedMemberIDs.filter((x) => x !== uid);
      delete calendarVisibility[`member:${uid}`];
      saveSidebarPrefs();
      render();
    }
  });

  sideRoot?.addEventListener("input", (event) => {
    if (event.target.matches("[data-pcal-side-search]")) {
      sideSearchQuery = event.target.value;
      renderSidePanel();
    }
  });

  sideRoot?.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sideSearchQuery) {
      event.preventDefault();
      sideSearchQuery = "";
      renderSidePanel();
    }
  });

  // ── Main Grid Event Listeners ───────────────────────────────────────────
  mainRoot?.addEventListener("click", async (event) => {
    const modeBtn = event.target.closest("[data-pcal-view-mode]");
    if (modeBtn) {
      viewMode = modeBtn.dataset.pcalViewMode || "month";
      try { globalThis.localStorage?.setItem("qforge_pcal_view_mode_v1", viewMode); } catch {}
      selectedEventID = 0;
      expandedMonthDay = "";
      render();
      return;
    }
    if (event.target.closest("[data-pcal-jump-today]")) {
      anchorISO = todayShanghaiISO();
      syncMiniMonthToAnchor();
      selectedEventID = 0;
      render();
      return;
    }
    const stepBtn = event.target.closest("[data-pcal-step]");
    if (stepBtn) {
      const dir = Number(stepBtn.dataset.pcalStep) || 1;
      periodSlideDir = dir > 0 ? "next" : "prev";
      if (viewMode === "month") {
        const d = parseISODate(anchorISO) || new Date();
        anchorISO = formatISODate(new Date(d.getFullYear(), d.getMonth() + dir, 1));
      } else {
        anchorISO = addDaysISO(anchorISO, dir * (viewMode === "week" ? 7 : 4));
      }
      syncMiniMonthToAnchor();
      selectedEventID = 0;
      render();
      return;
    }
    if (event.target.closest("[data-pcal-open-create]")) {
      lastTriggerEl = event.target.closest("button");
      openDetailModalForCreate({ event_date: anchorISO, start_minute: 540, end_minute: 600 });
      return;
    }
    if (event.target.closest("[data-pcal-retry]")) {
      void refresh(true);
      return;
    }
    const workBtn = event.target.closest("[data-pcal-open-workitem]");
    if (workBtn) {
      event.stopPropagation();
      if (suppressNextWorkItemClick || event.target.closest("[data-pcal-span-resize]")) {
        suppressNextWorkItemClick = false;
        return;
      }
      const [kind, rawID] = String(workBtn.dataset.pcalOpenWorkitem || "").split(":");
      if (kind === "bug") void openBugDetail?.(Number(rawID));
      else void openTaskDetail?.(Number(rawID));
      return;
    }
    const ctaBtn = event.target.closest("[data-pcal-event-cta]");
    if (ctaBtn) {
      event.stopPropagation();
      handleCTA(ctaBtn.dataset.pcalEventCta);
      return;
    }
    const closeDetail = event.target.closest("[data-pcal-close-detail]");
    if (closeDetail) {
      selectedEventID = 0;
      renderMainGrid();
      lastTriggerEl?.focus?.();
      return;
    }
    const editBtn = event.target.closest("[data-pcal-edit-event]");
    if (editBtn) {
      const ev = events.find((e) => e.id === Number(editBtn.dataset.pcalEditEvent));
      if (ev) openDetailModalForEdit(ev);
      return;
    }
    const deleteBtn = event.target.closest("[data-pcal-delete-event]");
    if (deleteBtn) {
      try { await deleteEvent(Number(deleteBtn.dataset.pcalDeleteEvent)); }
      catch (err) { showToast(err?.message || "删除失败", true); }
      return;
    }

    // Create/Edit Custom Calendar modal controls
    if (calendarModalState) {
      if (event.target.closest("[data-pcal-close-cal-modal]") || event.target.matches("[data-pcal-cal-modal-backdrop]")) {
        calendarModalState = null;
        renderMainGrid();
        lastTriggerEl?.focus?.();
        return;
      }
      if (event.target.closest("[data-pcal-cal-pick-avatar]")) {
        mainRoot.querySelector("[data-pcal-cal-avatar-input]")?.click();
        return;
      }
      if (event.target.closest("[data-pcal-cal-reset-avatar]")) {
        calendarModalState.avatar_url = "";
        renderMainGrid();
        return;
      }
      if (event.target.closest("[data-pcal-cal-toggle-color]")) {
        calendarModalState.colorMenuOpen = !calendarModalState.colorMenuOpen;
        calendarModalState.memberPickerOpen = false;
        calendarModalState.roleMenuUserID = 0;
        renderMainGrid();
        return;
      }
      const colorSwatch = event.target.closest("[data-pcal-cal-color]");
      if (colorSwatch) {
        calendarModalState.color = colorSwatch.dataset.pcalCalColor || CALENDAR_COLOR_PALETTE[0];
        calendarModalState.colorMenuOpen = false;
        renderMainGrid();
        return;
      }
      if (event.target.closest("[data-pcal-cal-toggle-member-picker]")) {
        calendarModalState.memberPickerOpen = !calendarModalState.memberPickerOpen;
        calendarModalState.colorMenuOpen = false;
        calendarModalState.roleMenuUserID = 0;
        calendarModalState.memberQuery = "";
        renderMainGrid();
        if (calendarModalState.memberPickerOpen) {
          mainRoot.querySelector("[data-pcal-cal-member-search]")?.focus();
        }
        return;
      }
      const addMemberBtn = event.target.closest("[data-pcal-cal-add-member]");
      if (addMemberBtn) {
        const uid = Number(addMemberBtn.dataset.pcalCalAddMember);
        if (uid > 0 && !calendarModalState.members.some((m) => Number(m.user_id) === uid)) {
          calendarModalState.members = [...calendarModalState.members, { user_id: uid, role: "editor" }];
        }
        calendarModalState.memberPickerOpen = false;
        calendarModalState.memberQuery = "";
        renderMainGrid();
        return;
      }
      const toggleRoleBtn = event.target.closest("[data-pcal-cal-toggle-role]");
      if (toggleRoleBtn) {
        const uid = Number(toggleRoleBtn.dataset.pcalCalToggleRole);
        calendarModalState.roleMenuUserID = calendarModalState.roleMenuUserID === uid ? 0 : uid;
        calendarModalState.colorMenuOpen = false;
        calendarModalState.memberPickerOpen = false;
        renderMainGrid();
        return;
      }
      const setRoleBtn = event.target.closest("[data-pcal-cal-set-role]");
      if (setRoleBtn) {
        const [rawUid, role] = String(setRoleBtn.dataset.pcalCalSetRole || "").split(":");
        const uid = Number(rawUid);
        calendarModalState.members = calendarModalState.members.map((m) => (Number(m.user_id) === uid ? { ...m, role } : m));
        calendarModalState.roleMenuUserID = 0;
        renderMainGrid();
        return;
      }
      const removeMemberBtn = event.target.closest("[data-pcal-cal-remove-member]");
      if (removeMemberBtn) {
        const uid = Number(removeMemberBtn.dataset.pcalCalRemoveMember);
        calendarModalState.members = calendarModalState.members.filter((m) => Number(m.user_id) !== uid);
        calendarModalState.roleMenuUserID = 0;
        renderMainGrid();
        return;
      }
      const delCalBtn = event.target.closest("[data-pcal-delete-calendar]");
      if (delCalBtn) {
        void removeCustomCalendar(Number(delCalBtn.dataset.pcalDeleteCalendar));
        return;
      }
      if (calendarModalState.colorMenuOpen && !event.target.closest(".pcal-cal-color-field")) {
        calendarModalState.colorMenuOpen = false;
        renderMainGrid();
        return;
      }
      if (calendarModalState.memberPickerOpen && !event.target.closest(".pcal-cal-share-action-wrap")) {
        calendarModalState.memberPickerOpen = false;
        renderMainGrid();
        return;
      }
      if (calendarModalState.roleMenuUserID && !event.target.closest(".pcal-cal-role-wrap")) {
        calendarModalState.roleMenuUserID = 0;
        renderMainGrid();
        return;
      }
      return;
    }

    // Modal interactive controls
    if (event.target.closest("[data-pcal-close-modal]") || event.target.matches("[data-pcal-modal-backdrop]")) {
      modalState = null;
      renderMainGrid();
      lastTriggerEl?.focus?.();
      return;
    }
    const iconChoice = event.target.closest("[data-pcal-draft-icon]");
    if (iconChoice && modalState) {
      modalState.draft.icon = iconChoice.dataset.pcalDraftIcon;
      renderMainGrid();
      return;
    }
    const catBtn = event.target.closest("[data-pcal-draft-category]");
    if (catBtn && modalState) {
      modalState.draft.category = catBtn.dataset.pcalDraftCategory;
      if (modalState.draft.category === "personal") modalState.draft.bucket = "personal";
      renderMainGrid();
      return;
    }
    const toneBtn = event.target.closest("[data-pcal-draft-tone]");
    if (toneBtn && modalState) {
      modalState.draft.action_tone = toneBtn.dataset.pcalDraftTone;
      renderMainGrid();
      return;
    }
    const memberChip = event.target.closest("[data-pcal-draft-member]");
    if (memberChip && modalState) {
      const uid = Number(memberChip.dataset.pcalDraftMember);
      const list = modalState.draft.participant_ids;
      modalState.draft.participant_ids = list.includes(uid) ? list.filter((x) => x !== uid) : [...list, uid];
      modalState.memberQuery = "";
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    if (event.target.matches("[data-pcal-ev-member-search]") && modalState) {
      if (modalState.openPicker !== "members") {
        modalState.openPicker = "members";
        renderMainGrid();
        mainRoot.querySelector("[data-pcal-ev-member-search]")?.focus();
      }
      return;
    }
    if (event.target.closest("[data-pcal-ev-pick-files]") && modalState) {
      mainRoot.querySelector("[data-pcal-ev-file-input]")?.click();
      return;
    }
    const rmAttBtn = event.target.closest("[data-pcal-ev-remove-att]");
    if (rmAttBtn && modalState) {
      const idx = Number(rmAttBtn.dataset.pcalEvRemoveAtt);
      modalState.draft.attachments = (modalState.draft.attachments || []).filter((_, i) => i !== idx);
      renderMainGrid();
      return;
    }
    if (event.target.closest("[data-pcal-ev-add-reminder]") && modalState) {
      const cur = Array.isArray(modalState.draft.reminders) ? [...modalState.draft.reminders] : [-1];
      const defaults = [15, 30, 60, 1440];
      const nextVal = defaults.find((v) => !cur.includes(v)) ?? 30;
      modalState.draft.reminders = [...cur.filter((v) => v >= 0), nextVal].slice(0, 3);
      renderMainGrid();
      return;
    }
    const rmRemBtn = event.target.closest("[data-pcal-ev-remove-reminder]");
    if (rmRemBtn && modalState) {
      const idx = Number(rmRemBtn.dataset.pcalEvRemoveReminder);
      const next = (modalState.draft.reminders || []).filter((_, i) => i !== idx);
      modalState.draft.reminders = next.length ? next : [-1];
      renderMainGrid();
      return;
    }
    const pickerBtn = event.target.closest("[data-pcal-modal-picker]");
    if (pickerBtn && modalState) {
      const key = pickerBtn.dataset.pcalModalPicker;
      modalState.openPicker = modalState.openPicker === key ? "" : key;
      renderMainGrid();
      if (modalState.openPicker) {
        mainRoot.querySelector(".pcal-select-menu .is-selected")?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    const setTimeBtn = event.target.closest("[data-pcal-set-time]");
    if (setTimeBtn && modalState) {
      const [field, raw] = setTimeBtn.dataset.pcalSetTime.split(":");
      const mins = Number(raw);
      modalState.draft[field] = mins;
      const sameDay = !modalState.draft.end_date || modalState.draft.end_date === modalState.draft.event_date;
      if (field === "start_minute" && sameDay && modalState.draft.end_minute <= mins) {
        modalState.draft.end_minute = Math.min(1440, mins + 30);
      }
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    const setRepeatBtn = event.target.closest("[data-pcal-set-repeat]");
    if (setRepeatBtn && modalState) {
      modalState.draft.repeat_rule = setRepeatBtn.dataset.pcalSetRepeat || "none";
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    const setVisBtn = event.target.closest("[data-pcal-set-visibility]");
    if (setVisBtn && modalState) {
      const vis = setVisBtn.dataset.pcalSetVisibility || "default";
      modalState.draft.visibility = vis;
      modalState.draft.category = vis === "private" ? "personal" : "event";
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    const setEventColorBtn = event.target.closest("[data-pcal-set-event-color]");
    if (setEventColorBtn && modalState) {
      modalState.draft.color = setEventColorBtn.dataset.pcalSetEventColor || "";
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    const setCalBtn = event.target.closest("[data-pcal-set-calendar]");
    if (setCalBtn && modalState) {
      modalState.draft.calendar_id = Number(setCalBtn.dataset.pcalSetCalendar || 0);
      modalState.draft.color = "";
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    const setRemBtn = event.target.closest("[data-pcal-set-reminder]");
    if (setRemBtn && modalState) {
      const parts = String(setRemBtn.dataset.pcalSetReminder || "").split(":");
      if (parts.length === 2) {
        const idx = Number(parts[0]);
        const val = Number(parts[1]);
        const next = Array.isArray(modalState.draft.reminders) ? [...modalState.draft.reminders] : [-1];
        next[idx] = val;
        modalState.draft.reminders = next;
      } else {
        modalState.draft.reminders = [Number(parts[0] || -1)];
      }
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }
    if (modalState?.openPicker && !event.target.closest(".pcal-custom-select, .pcal-ev-member-input-wrap")) {
      modalState.openPicker = "";
      renderMainGrid();
      return;
    }

    // Month view & all-day overflow triggers
    const expandAllDay = event.target.closest("[data-pcal-toggle-allday-expand]");
    if (expandAllDay) {
      const iso = expandAllDay.dataset.pcalToggleAlldayExpand;
      if (expandedAllDayDates.has(iso)) expandedAllDayDates.delete(iso);
      else expandedAllDayDates.add(iso);
      renderMainGrid();
      return;
    }
    const expandMonth = event.target.closest("[data-pcal-expand-month-day]");
    if (expandMonth) {
      const iso = expandMonth.dataset.pcalExpandMonthDay;
      expandedMonthDay = expandedMonthDay === iso ? "" : iso;
      renderMainGrid();
      return;
    }
    if (event.target.closest("[data-pcal-close-month-day]")) {
      expandedMonthDay = "";
      renderMainGrid();
      return;
    }
    if (expandedMonthDay && !event.target.closest(".pcal-month-day-popover")) {
      expandedMonthDay = "";
      renderMainGrid();
    }
    const focusDay = event.target.closest("[data-pcal-focus-day]");
    if (focusDay) {
      anchorISO = focusDay.dataset.pcalFocusDay;
      syncMiniMonthToAnchor();
      viewMode = "4day";
      selectedEventID = 0;
      expandedMonthDay = "";
      render();
      return;
    }
    const createDay = event.target.closest("[data-pcal-create-on-day]");
    if (createDay) {
      lastTriggerEl = createDay;
      openDetailModalForCreate({ event_date: createDay.dataset.pcalCreateOnDay, start_minute: 540, end_minute: 600 });
      return;
    }

    // Event card selection
    const eventEl = event.target.closest("[data-pcal-event-id]");
    if (eventEl && !event.target.closest("[data-pcal-resize-handle]")) {
      const id = Number(eventEl.dataset.pcalEventId);
      lastTriggerEl = eventEl;
      if (selectedEventID === id) {
        selectedEventID = 0;
      } else {
        selectedEventID = id;
        detailAnchorRect = eventEl.getBoundingClientRect();
      }
      renderMainGrid();
      return;
    }

    // Click inside empty day column → quick create at that exact hour slot!
    const dayCol = event.target.closest("[data-pcal-day-col]");
    if (dayCol && !event.target.closest(".pcal-event, .pcal-popover, .pcal-modal-backdrop")) {
      if (selectedEventID) {
        selectedEventID = 0;
        renderMainGrid();
        return;
      }
      const dateISO = dayCol.dataset.pcalDayCol;
      const startMin = pointerMinuteInColumn(dayCol, event.clientY);
      openDetailModalForCreate({ event_date: dateISO, start_minute: startMin, end_minute: Math.min(END_HOUR * 60, startMin + 60) });
      return;
    }

    const allDayCell = event.target.closest("[data-pcal-allday-date]");
    if (allDayCell && !event.target.closest("button")) {
      openDetailModalForCreate({ event_date: allDayCell.dataset.pcalAlldayDate, all_day: true });
      return;
    }

    const monthBgCell = event.target.closest("[data-pcal-month-day]");
    if (monthBgCell && !event.target.closest("button, .pcal-month-day-popover, .pcal-popover, .pcal-modal-backdrop")) {
      openDetailModalForCreate({ event_date: monthBgCell.dataset.pcalMonthDay, start_minute: 540, end_minute: 600 });
    }
  });

  mainRoot?.addEventListener("input", (event) => {
    if (calendarModalState) {
      if (event.target.matches("[data-pcal-cal-name]")) {
        calendarModalState.name = event.target.value;
        const saveBtn = mainRoot.querySelector("[data-pcal-cal-save-btn]");
        if (saveBtn) saveBtn.disabled = !String(calendarModalState.name || "").trim() || calendarModalState.saving;
        return;
      }
      if (event.target.matches("[data-pcal-cal-desc]")) {
        calendarModalState.description = event.target.value;
        const counter = mainRoot.querySelector("[data-pcal-cal-desc-count]");
        if (counter) counter.textContent = `${Array.from(calendarModalState.description).length}/400`;
        return;
      }
      if (event.target.matches("[data-pcal-cal-member-search]")) {
        calendarModalState.memberQuery = event.target.value;
        const pos = event.target.selectionStart;
        renderMainGrid();
        const inp = mainRoot.querySelector("[data-pcal-cal-member-search]");
        if (inp) {
          inp.focus();
          if (Number.isInteger(pos)) inp.setSelectionRange(pos, pos);
        }
        return;
      }
    }
    if (!modalState) return;
    if (event.target.matches("[data-pcal-input-title]")) modalState.draft.title = event.target.value;
    else if (event.target.matches("[data-pcal-draft-notes]")) modalState.draft.notes = event.target.value;
    else if (event.target.matches("[data-pcal-ev-member-search]")) {
      modalState.memberQuery = event.target.value;
      modalState.openPicker = "members";
      const pos = event.target.selectionStart;
      renderMainGrid();
      const inp = mainRoot.querySelector("[data-pcal-ev-member-search]");
      if (inp) {
        inp.focus();
        if (Number.isInteger(pos)) inp.setSelectionRange(pos, pos);
      }
    }
  });

  mainRoot?.addEventListener("change", async (event) => {
    if (calendarModalState && event.target.matches("[data-pcal-cal-avatar-input]")) {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const dataURL = await resizeAvatarFileToDataURL(file);
        if (calendarModalState) {
          calendarModalState.avatar_url = dataURL;
          calendarModalState.error = "";
          renderMainGrid();
        }
      } catch (err) {
        if (calendarModalState) {
          calendarModalState.error = err?.message || "上传图标失败";
          renderMainGrid();
        }
      }
      return;
    }
    if (!modalState) return;
    if (event.target.matches("[data-pcal-ev-file-input]")) {
      const files = Array.from(event.target.files || []);
      event.target.value = "";
      if (!files.length) return;
      const pid = activeProjectID();
      modalState.uploadingFiles = true;
      modalState.error = "";
      renderMainGrid();
      const added = [];
      for (const file of files) {
        let entry = { id: 0, name: file.name, size: Number(file.size || 0), url: "" };
        if (typeof uploadForm === "function" && pid) {
          try {
            const fd = new FormData();
            fd.append("file", file, file.name);
            fd.append("folder", "project");
            const res = await uploadForm(`/api/v1/projects/${pid}/documents`, fd);
            const docItem = res?.attachment || res?.item || res?.items?.[0];
            if (docItem?.id) {
              entry = {
                id: Number(docItem.id),
                name: docItem.file_name || file.name,
                size: Number(docItem.file_size || file.size || 0),
                url: `/api/v1/attachments/${docItem.id}/download`,
              };
            }
          } catch {
            // Keep attachment metadata when direct project document upload permission is restricted
          }
        }
        added.push(entry);
      }
      if (modalState) {
        modalState.uploadingFiles = false;
        modalState.draft.attachments = [...(modalState.draft.attachments || []), ...added].slice(0, 20);
        renderMainGrid();
      }
      return;
    }
    if (event.target.matches("[data-pcal-draft-allday]")) {
      modalState.draft.all_day = event.target.checked;
      renderMainGrid();
    } else if (event.target.matches("[data-pcal-draft-date]")) {
      const prevStart = modalState.draft.event_date;
      const nextStart = event.target.value;
      modalState.draft.event_date = nextStart;
      if (!modalState.draft.end_date || modalState.draft.end_date === prevStart || (nextStart && modalState.draft.end_date < nextStart)) {
        modalState.draft.end_date = nextStart;
      }
      renderMainGrid();
    } else if (event.target.matches("[data-pcal-draft-end-date]")) {
      const nextEnd = event.target.value;
      modalState.draft.end_date = nextEnd && modalState.draft.event_date && nextEnd < modalState.draft.event_date
        ? modalState.draft.event_date
        : nextEnd;
      renderMainGrid();
    }
  });

  mainRoot?.addEventListener("submit", async (event) => {
    if (event.target.matches("[data-pcal-cal-modal-form]") && calendarModalState) {
      event.preventDefault();
      await saveCalendarModal();
      return;
    }
    if (!event.target.matches("[data-pcal-modal-form]") || !modalState || modalState.saving || modalState.uploadingFiles) return;
    event.preventDefault();
    const d = modalState.draft;
    const title = String(d.title || "").trim();
    if (!title) {
      modalState.error = "请填写日程主题";
      renderMainGrid();
      return;
    }
    const endDate = d.end_date || d.event_date || "";
    if (d.event_date && endDate && endDate < d.event_date) {
      modalState.error = "结束日期不能早于开始日期";
      renderMainGrid();
      return;
    }
    const sameDay = !endDate || endDate === d.event_date;
    if (d.event_date && !d.all_day && sameDay && d.end_minute <= d.start_minute) {
      modalState.error = "结束时间需晚于开始时间";
      renderMainGrid();
      return;
    }
    modalState.saving = true;
    modalState.error = "";
    renderMainGrid();
    const activeReminders = (Array.isArray(d.reminders) ? d.reminders : [])
      .map(Number)
      .filter((m) => Number.isFinite(m) && m >= 0);
    const vis = d.visibility || "default";
    const category = vis === "private" ? "personal" : (d.category === "todo" ? "todo" : "event");
    const payload = {
      calendar_id: Number(d.calendar_id || 0),
      title,
      icon: d.icon,
      category,
      all_day: Boolean(d.all_day),
      event_date: d.event_date || "",
      end_date: endDate,
      start_minute: d.all_day || !d.event_date ? 0 : Number(d.start_minute),
      end_minute: d.all_day || !d.event_date ? 0 : Number(d.end_minute),
      repeat_rule: d.repeat_rule || "none",
      color: d.color || "",
      visibility: vis,
      bucket: category === "personal" ? "personal" : (d.event_date ? "this_week" : "unscheduled"),
      participant_ids: d.participant_ids,
      action_label: String(d.action_label || "").trim(),
      action_url: String(d.action_url || "").trim(),
      action_tone: d.action_tone || "blue",
      linked_type: d.linked_type || "",
      linked_id: Number(d.linked_id || 0),
      reminder_min: activeReminders.length ? activeReminders[0] : 0,
      reminders: activeReminders,
      attachments: Array.isArray(d.attachments) ? d.attachments : [],
      notes: String(d.notes || "").trim(),
    };
    try {
      if (modalState.mode === "edit" && d.id) {
        await patchEvent(d.id, payload);
        showToast("日程已更新");
      } else {
        await createEvent(payload);
        showToast("日程已创建");
      }
      modalState = null;
      render();
    } catch (err) {
      if (modalState) {
        modalState.saving = false;
        modalState.error = err?.message || "保存失败，请重试";
        renderMainGrid();
      }
    }
  });

  // Drag existing card on grid
  mainRoot?.addEventListener("dragstart", (event) => {
    const card = event.target.closest(".pcal-event[data-pcal-event-id]");
    if (!card || resizeState) return;
    const id = Number(card.dataset.pcalEventId);
    const ev = events.find((e) => e.id === id);
    if (!ev) return;
    dragPayload = {
      key: `event:${id}`,
      source: "event",
      id,
      title: ev.title,
      icon: ev.icon || "📅",
      duration: Math.max(MIN_DURATION, (ev.end_minute || 600) - (ev.start_minute || 540)),
      event: ev,
    };
    event.dataTransfer?.setData("text/plain", dragPayload.key);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });

  mainRoot?.addEventListener("dragover", (event) => {
    const col = event.target.closest("[data-pcal-day-col]");
    if (!col || !dragPayload) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const date = col.dataset.pcalDayCol;
    const startMinute = pointerMinuteInColumn(col, event.clientY);
    const endMinute = Math.min(END_HOUR * 60, startMinute + dragPayload.duration);
    if (!dropTarget || dropTarget.date !== date || dropTarget.startMinute !== startMinute) {
      dropTarget = { date, startMinute, endMinute, title: dragPayload.title };
      renderMainGrid();
    }
  });

  mainRoot?.addEventListener("drop", async (event) => {
    const col = event.target.closest("[data-pcal-day-col]");
    if (!col || !dragPayload) return;
    event.preventDefault();
    const payload = dragPayload;
    const date = col.dataset.pcalDayCol;
    const startMinute = pointerMinuteInColumn(col, event.clientY);
    const endMinute = Math.min(END_HOUR * 60, startMinute + payload.duration);
    dragPayload = null;
    dropTarget = null;
    try {
      if (payload.source === "event") {
        await patchEvent(payload.id, {
          event_date: date,
          all_day: false,
          start_minute: startMinute,
          end_minute: endMinute,
          bucket: payload.event?.category === "personal" ? "personal" : "this_week",
        });
        showToast(`已排期至 ${date.slice(5)} ${formatMinutes(startMinute)}`);
      } else {
        await createEvent({
          title: payload.title,
          icon: payload.icon,
          category: "event",
          all_day: false,
          event_date: date,
          start_minute: startMinute,
          end_minute: endMinute,
          bucket: "this_week",
          participant_ids: getState()?.user?.id ? [Number(getState().user.id)] : [],
          linked_type: payload.source,
          linked_id: payload.id,
          action_label: payload.source === "bug" ? `查看缺陷 #${payload.id}` : `查看任务 #${payload.id}`,
          action_tone: "blue",
          reminder_min: 15,
        });
        showToast(`已将${payload.source === "bug" ? "缺陷" : "任务"}排期至 ${date.slice(5)} ${formatMinutes(startMinute)}`);
      }
    } catch (err) {
      showToast(err?.message || "排期保存失败", true);
      render();
    }
  });

  mainRoot?.addEventListener("dragend", () => {
    dragPayload = null;
    dropTarget = null;
    renderMainGrid();
  });

  // Right-edge horizontal pointer resize for multi-day green task bars in Month / All-day tracks
  mainRoot?.addEventListener("pointerdown", (event) => {
    const spanGrip = event.target.closest("[data-pcal-span-resize]");
    if (spanGrip) {
      if (!canResizeTasks?.()) return;
      const taskID = Number(spanGrip.dataset.pcalSpanResize);
      const task = resolvedTasks().find((t) => Number(t.id) === taskID);
      const range = resolveWorkItemDateRange(task);
      if (!task || !range) return;
      event.preventDefault();
      event.stopPropagation();
      const origRawStart = normalizeWorkDate(task.start_date);
      const origRawDue = normalizeWorkDate(task.due_date);
      spanResizeState = {
        taskID,
        origStartISO: range.startISO,
        origEndISO: range.endISO,
        origRawStart,
        origRawDue,
        nextEndISO: range.endISO,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
      };
      renderMainGrid();

      const resolveHoveredDayISO = (clientX, clientY) => {
        const stack = document.elementsFromPoint?.(clientX, clientY) || [];
        for (const el of stack) {
          const dayCell = el.closest?.("[data-pcal-month-day], [data-pcal-allday-date]");
          if (dayCell && mainRoot.contains(dayCell)) {
            return dayCell.dataset.pcalMonthDay || dayCell.dataset.pcalAlldayDate || "";
          }
        }
        return "";
      };

      const onSpanMove = (e) => {
        if (!spanResizeState) return;
        spanResizeState.clientX = e.clientX;
        spanResizeState.clientY = e.clientY;
        const hoveredISO = resolveHoveredDayISO(e.clientX, e.clientY);
        if (hoveredISO && hoveredISO >= spanResizeState.origStartISO) {
          if (hoveredISO !== spanResizeState.nextEndISO) {
            spanResizeState.nextEndISO = hoveredISO;
            spanResizeState.moved = true;
          }
        }
        renderMainGrid();
      };

      const cleanupSpan = () => {
        window.removeEventListener("pointermove", onSpanMove);
        window.removeEventListener("pointerup", onSpanUp);
        window.removeEventListener("pointercancel", onSpanCancel);
        window.removeEventListener("keydown", onSpanKey);
      };

      const onSpanCancel = () => {
        cleanupSpan();
        spanResizeState = null;
        renderMainGrid();
      };

      const onSpanKey = (keyEv) => {
        if (keyEv.key === "Escape") {
          keyEv.preventDefault();
          onSpanCancel();
        }
      };

      const onSpanUp = async () => {
        cleanupSpan();
        const finished = spanResizeState;
        spanResizeState = null;
        if (!finished) return;
        suppressNextWorkItemClick = true;
        setTimeout(() => { suppressNextWorkItemClick = false; }, 220);
        if (finished.nextEndISO && finished.nextEndISO !== finished.origEndISO) {
          await saveTaskSpanDates(finished.taskID, {
            nextStartISO: finished.origRawStart ? "" : finished.origStartISO,
            nextDueISO: finished.nextEndISO,
            prevStartISO: finished.origRawStart || finished.origStartISO,
            prevDueISO: finished.origRawDue || finished.origEndISO,
          });
        } else {
          renderMainGrid();
        }
      };

      window.addEventListener("pointermove", onSpanMove);
      window.addEventListener("pointerup", onSpanUp);
      window.addEventListener("pointercancel", onSpanCancel);
      window.addEventListener("keydown", onSpanKey, true);
      return;
    }

    const handle = event.target.closest("[data-pcal-resize-handle]");
    if (!handle) return;
    event.preventDefault();
    event.stopPropagation();
    const id = Number(handle.dataset.pcalResizeHandle);
    const ev = events.find((e) => e.id === id);
    if (!ev) return;
    resizeState = {
      id,
      startY: event.clientY,
      origEnd: ev.end_minute,
      nextEnd: ev.end_minute,
      startMin: ev.start_minute,
      clientX: event.clientX,
      clientY: event.clientY,
    };
    renderMainGrid();
    const onMove = (e) => {
      if (!resizeState) return;
      resizeState.clientX = e.clientX;
      resizeState.clientY = e.clientY;
      const deltaMin = snapMinutes(((e.clientY - resizeState.startY) / HOUR_HEIGHT) * 60);
      const nextEnd = Math.max(resizeState.startMin + MIN_DURATION, Math.min(END_HOUR * 60, resizeState.origEnd + deltaMin));
      resizeState.nextEnd = nextEnd;
      events = events.map((item) => (item.id === resizeState.id ? { ...item, end_minute: nextEnd } : item));
      renderMainGrid();
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (!resizeState) return;
      const finalState = resizeState;
      resizeState = null;
      renderMainGrid();
      if (finalState.nextEnd !== finalState.origEnd) {
        try {
          await patchEvent(finalState.id, { end_minute: finalState.nextEnd });
          showToast(`已调整时长为 ${formatMinutes(finalState.startMin)} - ${formatMinutes(finalState.nextEnd)}`, false, {
            actionLabel: "撤销",
            duration: 4000,
            onAction: async () => {
              try {
                await patchEvent(finalState.id, { end_minute: finalState.origEnd });
                showToast(`已撤销，时长恢复为 ${formatMinutes(finalState.startMin)} - ${formatMinutes(finalState.origEnd)}`);
              } catch (err) {
                showToast(err?.message || "撤销失败", true);
              }
            },
          });
        } catch (err) {
          showToast(err?.message || "调整时长失败", true);
          void refresh(true);
        }
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  // Keyboard navigation on cards & Escape / Ctrl+Enter dismissal
  mainRoot?.addEventListener("keydown", async (event) => {
    if (calendarModalState && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void saveCalendarModal();
      return;
    }
    if (event.key === "Escape") {
      if (calendarModalState?.colorMenuOpen || calendarModalState?.memberPickerOpen || calendarModalState?.roleMenuUserID) {
        event.preventDefault();
        calendarModalState.colorMenuOpen = false;
        calendarModalState.memberPickerOpen = false;
        calendarModalState.roleMenuUserID = 0;
        renderMainGrid();
        return;
      }
      if (calendarModalState) {
        event.preventDefault();
        calendarModalState = null;
        renderMainGrid();
        lastTriggerEl?.focus?.();
        return;
      }
      if (expandedMonthDay) {
        event.preventDefault();
        expandedMonthDay = "";
        renderMainGrid();
        return;
      }
      if (modalState?.openPicker) {
        event.preventDefault();
        modalState.openPicker = "";
        renderMainGrid();
        return;
      }
      if (modalState) {
        event.preventDefault();
        modalState = null;
        renderMainGrid();
        lastTriggerEl?.focus?.();
        return;
      }
      if (selectedEventID) {
        event.preventDefault();
        selectedEventID = 0;
        renderMainGrid();
        lastTriggerEl?.focus?.();
        return;
      }
    }
    const card = event.target.closest(".pcal-event[data-pcal-event-id]");
    if (!card) return;
    const id = Number(card.dataset.pcalEventId);
    const ev = events.find((e) => e.id === id);
    if (!ev) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectedEventID = id;
      detailAnchorRect = card.getBoundingClientRect();
      lastTriggerEl = card;
      renderMainGrid();
      return;
    }
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      const nextDate = addDaysISO(ev.event_date, event.key === "ArrowRight" ? 1 : -1);
      try { await patchEvent(id, { event_date: nextDate }); } catch {}
      return;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 30 : -30;
      const dur = ev.end_minute - ev.start_minute;
      const nextStart = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - dur, ev.start_minute + delta));
      try { await patchEvent(id, { start_minute: nextStart, end_minute: nextStart + dur }); } catch {}
    }
  });

  nowTimer = setInterval(() => {
    if (document.body.dataset.activeView === "calendar" && viewMode !== "month" && !modalState && !calendarModalState) {
      renderMainGrid();
    }
  }, 60000);

  return {
    refresh,
    render,
    reset,
    destroy() { if (nowTimer) clearInterval(nowTimer); },
  };
}
