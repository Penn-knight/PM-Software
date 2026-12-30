import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CALENDAR_COLOR_PALETTE,
  CALENDAR_ROLE_LABELS,
  addDaysISO,
  belongsToCalendarUser,
  buildMiniMonthDays,
  buildVisibleDays,
  classifyTodoBuckets,
  formatMinutes,
  layoutOverlappingEvents,
  layoutSpanningTracks,
  parseTimeString,
  pickBalancedCalendarItems,
  resolveWorkItemDateRange,
  resolveWorkItemVisibleDates,
  snapMinutes,
  startOfWeekMondayISO,
} from "../project-calendar.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const calendarJs = readFileSync(new URL("../project-calendar.js", import.meta.url), "utf8");
const macCss = readFileSync(new URL("../mac-interface.css", import.meta.url), "utf8");

test("project-calendar date & time utilities compute 4-day, Monday-first week, and month grids accurately", () => {
  assert.equal(formatMinutes(540), "09:00");
  assert.equal(formatMinutes(645), "10:45");
  assert.equal(parseTimeString("14:30"), 870);
  assert.equal(parseTimeString("25:00"), null);
  assert.equal(snapMinutes(548), 555);
  assert.equal(addDaysISO("2026-12-29", 3), "2027-01-01");
  assert.equal(startOfWeekMondayISO("2026-12-29"), "2026-12-28");

  const fourDay = buildVisibleDays("2026-12-29", "4day", "2026-12-29");
  assert.deepEqual(fourDay.map((d) => d.iso), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  assert.equal(fourDay[1].isToday, true);

  const week = buildVisibleDays("2026-12-29", "week", "2026-12-29");
  assert.equal(week.length, 7);
  assert.equal(week[0].iso, "2026-12-28");
  assert.equal(week[0].weekday, "周一");
  assert.equal(week[6].iso, "2027-01-03");

  const month = buildVisibleDays("2026-12-29", "month", "2026-12-29");
  assert.ok(month.length === 35 || month.length === 42);
  assert.equal(month.filter((d) => d.inMonth).length, 31);
  assert.equal(month.find((d) => d.iso === "2026-12-29")?.isToday, true);
});

test("layoutOverlappingEvents places concurrent events side-by-side and keeps disjoint events full width", () => {
  const layout = layoutOverlappingEvents([
    { id: 1, start_minute: 540, end_minute: 660 },
    { id: 2, start_minute: 600, end_minute: 720 },
    { id: 3, start_minute: 780, end_minute: 840 },
  ]);
  const e1 = layout.find((x) => x.event.id === 1);
  const e2 = layout.find((x) => x.event.id === 2);
  const e3 = layout.find((x) => x.event.id === 3);
  assert.equal(e1.colCount, 2);
  assert.equal(e2.colCount, 2);
  assert.notEqual(e1.col, e2.col);
  assert.equal(e3.colCount, 1);
  assert.equal(e3.col, 0);
});

test("classifyTodoBuckets merges custom events, personal todos, and Q-FORGE tasks/bugs while deduplicating scheduled links", () => {
  const events = [
    { id: 1, title: "每日站会", category: "event", bucket: "this_week", event_date: "2026-12-29", start_minute: 540, end_minute: 570, completed: true },
    { id: 2, title: "个人复盘", category: "personal", bucket: "personal", event_date: "", completed: false },
    { id: 3, title: "未排期讨论", category: "todo", bucket: "unscheduled", event_date: "", completed: false },
    { id: 4, title: "已排期的关联任务", category: "event", bucket: "this_week", event_date: "2026-12-30", linked_type: "task", linked_id: 10002 },
  ];
  const tasks = [
    { id: 10001, title: "未排期开放任务", status: "new", due_date: "" },
    { id: 10002, title: "已在日历排期的任务", status: "in_progress", due_date: "" },
    { id: 10003, title: "已关闭任务", status: "closed", due_date: "" },
    { id: 10004, title: "本月截止任务", status: "new", due_date: "2026-12-15" },
  ];
  const bugs = [
    { id: 201, bug_code: "100025", title: "未排期开放缺陷", status: "new", due_date: "" },
    { id: 202, bug_code: "100026", title: "已关闭缺陷", status: "closed", due_date: "" },
  ];

  const buckets = classifyTodoBuckets(events, tasks, bugs, "2026-12-29", "all");
  assert.equal(buckets.personal.length, 1);
  assert.equal(buckets.personal[0].title, "个人复盘");
  assert.deepEqual(
    buckets.unscheduled.map((x) => x.title),
    ["未排期讨论", "未排期开放任务", "未排期开放缺陷"],
  );
  assert.ok(buckets.this_month.some((x) => x.title === "本月截止任务"));
  assert.equal(classifyTodoBuckets(events, tasks, bugs, "2026-12-29", "custom").unscheduled.map((x) => x.title).join(","), "未排期讨论");
});

test("calendar management is mounted directly below 项目管理 in the primary rail with zero raw <select> controls", () => {
  const idxProjects = indexHtml.indexOf('data-view="projects"');
  const idxCalendar = indexHtml.indexOf('data-view="calendar"');
  const idxTasks = indexHtml.indexOf('data-view="tasks"');
  assert.ok(idxProjects > 0 && idxCalendar > idxProjects && idxTasks > idxCalendar, "日程安排 must sit between 项目管理 and 任务管理 in primary rail");
  assert.match(indexHtml, /data-view="calendar"[^>]*title="日程安排"[\s\S]*?<span class="rail-label">日程安排<\/span>/);
  assert.match(calendarJs, /<h1 class="pcal-title">日程安排<\/h1>/);
  assert.match(indexHtml, /id="calendarSidePanel"/);
  assert.match(indexHtml, /id="calendarView"/);
  assert.doesNotMatch(calendarJs, /<select\b/i, "calendar module must use custom macOS popovers instead of raw <select>");
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\)\[data-active-view="calendar"\]\s*\{[^}]*--ui-context-width:\s*264px;/);
  assert.match(macCss, /body\.ui-a-theme \.pcal-select-opt\s*\{[^}]*flex:\s*0 0 auto;[^}]*min-height:\s*32px;/, "dropdown options must not flex-shrink and slice text");
  assert.match(macCss, /body\.ui-a-theme \.pcal-icon-choice\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*justify-content:\s*center;/, "icon picker buttons must center their glyphs");
  assert.match(macCss, /body\.ui-a-theme \.pcal-allday-toggle > input\[type="checkbox"\]\s*\{[^}]*width:\s*16px;[^}]*height:\s*16px;/, "all-day checkbox must keep compact 16px dimensions");
});

test("buildMiniMonthDays produces a Sunday-first 42-cell month grid matching Feishu sidebar layout", () => {
  const feb2027 = buildMiniMonthDays("2027-02-01", "2027-02-24", "2027-02-24");
  assert.equal(feb2027.length, 42);
  assert.equal(feb2027[0].iso, "2027-01-31");
  assert.equal(feb2027[0].inMonth, false);
  assert.equal(feb2027[1].iso, "2027-02-01");
  assert.equal(feb2027[1].inMonth, true);
  assert.equal(feb2027[41].iso, "2027-03-13");
  assert.equal(feb2027[41].inMonth, false);
  assert.equal(feb2027.find((d) => d.iso === "2027-02-24")?.isSelected, true);
  assert.match(calendarJs, /搜索联系人、公共日历/);
  assert.doesNotMatch(calendarJs, /添加日历|data-pcal-toggle-add-cal/, "添加日历 button and feature must be removed");
  assert.match(calendarJs, /我管理的/);
  assert.match(calendarJs, /我的任务/);
  assert.doesNotMatch(calendarJs, /我的缺陷|my_bugs/, "我的缺陷 feature must be removed from calendar management");
  assert.match(calendarJs, /class="pcal-scroll-area"[\s\S]*?class="pcal-sticky-top"[\s\S]*?class="pcal-allday-row"/, "sticky header and all-day row must live inside pcal-scroll-area so column borders never drift by scrollbar width");
  assert.match(macCss, /\.pcal-sticky-top\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/);
  assert.match(macCss, /\.pcal-allday-chip\.is-task\s*\{[^}]*#ECFDF5[^}]*#15803D/);
  assert.match(macCss, /\.pcal-allday-chip\.is-bug\s*\{[^}]*#FEF2F2[^}]*#DC2626/);
  assert.match(macCss, /\.pcal-event\s*\{[^}]*#EFF6FF[^}]*#2563EB/);
  assert.match(macCss, /\.pcal-span-bar\.is-task\s*\{[^}]*#CCF5D1/);
  assert.match(macCss, /\.pcal-span-bar\.is-schedule\s*\{[^}]*#DCE8FF[^}]*#2563EB/);
  assert.match(macCss, /\.pcal-span-bar\.is-bug\s*\{[^}]*#FEE2E2/);
});

test("layoutSpanningTracks packs multi-day tasks, schedules, and bugs into continuous week-spanning lanes without overlap", () => {
  const monthDays = buildVisibleDays("2026-12-29", "month", "2026-12-29");
  assert.equal(monthDays[0].weekday, "周日", "month view must start on Sunday matching reference layout");
  const week4 = monthDays.slice(21, 28); // 2026-12-20 .. 2026-12-26
  assert.deepEqual(resolveWorkItemDateRange({ start_date: "2026-12-18", due_date: "2026-12-24" }), { startISO: "2026-12-18", endISO: "2026-12-24" });

  const layout = layoutSpanningTracks(week4, [
    { key: "task:1", kind: "task", id: 1, title: "版本验收", startISO: "2026-12-18", endISO: "2026-12-24", isTimed: false },
    { key: "schedule:2", kind: "schedule", id: 2, title: "1.11.0.0版本", startISO: "2026-12-20", endISO: "2026-12-23", isTimed: false },
    { key: "bug:3", kind: "bug", id: 3, title: "概率异常", startISO: "2026-12-24", endISO: "2026-12-26", isTimed: false },
    { key: "schedule:4", kind: "schedule", id: 4, title: "站会", startISO: "2026-12-25", endISO: "2026-12-25", isTimed: true, startMinute: 600 },
  ], 4);

  const taskBar = layout.visible.find((x) => x.key === "task:1");
  const schedBar = layout.visible.find((x) => x.key === "schedule:2");
  const bugBar = layout.visible.find((x) => x.key === "bug:3");
  const timedRow = layout.visible.find((x) => x.key === "schedule:4");
  assert.equal(taskBar.startCol, 0);
  assert.equal(taskBar.span, 5);
  assert.equal(taskBar.continuesLeft, true);
  assert.equal(taskBar.continuesRight, false);
  assert.equal(schedBar.startCol, 0);
  assert.equal(schedBar.span, 4);
  assert.notEqual(schedBar.lane, taskBar.lane);
  assert.equal(bugBar.startCol, 4);
  assert.equal(bugBar.span, 3);
  assert.equal(timedRow.isTimed, true);
});

test("calendar work-item matching, multi-day date spans, and balanced tri-color display work accurately", () => {
  assert.equal(belongsToCalendarUser({ assignee_id: 2, created_by: 4 }, 2), true);
  assert.equal(belongsToCalendarUser({ assignee_id: 4, created_by: 2 }, 2), true);
  assert.equal(belongsToCalendarUser({ assignee_id: 4, created_by: 5, follower_ids: [2, 3] }, 2), true);
  assert.equal(belongsToCalendarUser({ assignee_id: 4, created_by: 5, follower_ids: [3] }, 2), false);

  const days = buildVisibleDays("2026-12-29", "4day", "2026-12-29");
  assert.deepEqual(
    resolveWorkItemVisibleDates({ start_date: "2026-12-28", due_date: "2026-12-30" }, days),
    ["2026-12-28", "2026-12-29", "2026-12-30"],
  );
  assert.deepEqual(
    resolveWorkItemVisibleDates({ start_date: "", due_date: "", created_at: "2026-12-29T10:00:00+08:00" }, days),
    ["2026-12-29"],
  );

  const balanced = pickBalancedCalendarItems(
    [{ id: 1 }],
    [{ id: 11 }, { id: 12 }, { id: 13 }],
    [{ id: 21 }, { id: 22 }],
    3,
  );
  assert.equal(balanced.shown.map((x) => x.type).join(","), "schedule,task,bug");
  assert.equal(balanced.overflow, 3);
});

test("create-calendar button sits above 我管理的 and exposes the 12-color swatch palette without redacted permission fields", () => {
  assert.equal(CALENDAR_COLOR_PALETTE.length, 12);
  assert.equal(CALENDAR_ROLE_LABELS.admin, "管理员");
  const idxCreateBtn = calendarJs.indexOf("data-pcal-open-create-calendar");
  const idxManagedHead = calendarJs.indexOf('aria-label="我管理的"');
  assert.ok(idxCreateBtn > 0 && idxManagedHead > idxCreateBtn, "+ 新建日历 must appear directly above 我管理的");
  assert.match(calendarJs, /<span>新建日历<\/span>/);
  assert.match(calendarJs, /请输入日历名称/);
  assert.match(calendarJs, /日历颜色/);
  assert.match(calendarJs, /暂无描述/);
  assert.match(calendarJs, /添加共享人/);
  assert.match(calendarJs, /保存 \(Ctrl\+Enter\)/);
  assert.doesNotMatch(calendarJs, /<select\b/i);
});

test("create-event modal matches Figure 1 layout with Figure 2 icon row and excludes boxed meeting fields", () => {
  assert.match(calendarJs, /class="pcal-icon-row"[\s\S]*?placeholder="添加主题"/);
  assert.match(calendarJs, /添加参与人/);
  assert.match(calendarJs, /不重复/);
  assert.match(calendarJs, /添加描述/);
  assert.match(calendarJs, /添加附件/);
  assert.match(calendarJs, /添加提醒/);
  assert.match(calendarJs, /默认的公开范围/);
  assert.doesNotMatch(calendarJs, /飞书视频会议|添加会议室|无需签到|创建会议群|创建会议纪要/);
});
