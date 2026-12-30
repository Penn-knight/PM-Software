import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createGlobalDatePanel } from "../global-date-panel.js";
import { mountWorkBoardDrag } from "../work-board-drag.js";

const macCss = readFileSync(new URL("../mac-interface.css", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const datePanelJs = readFileSync(new URL("../global-date-panel.js", import.meta.url), "utf8");
const navSlidingPillJs = readFileSync(new URL("../nav-sliding-pill.js", import.meta.url), "utf8");

class MiniEl {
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
  }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      n.parentNode = this;
      this.children.push(n);
    }
  }
  prepend(...nodes) {
    for (const n of [...nodes].reverse()) {
      if (!n) continue;
      n.parentNode = this;
      this.children.unshift(n);
    }
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  removeAttribute(k) { this.attributes.delete(k); }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatch(type, init = {}) {
    const ev = { type, target: this, preventDefault() {}, stopPropagation() {}, ...init };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
    return ev;
  }
  contains(t) { return t === this || this.children.some((c) => c.contains?.(t)); }
  focus() { this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return { left: 20, top: 30, right: 120, bottom: 50, width: 100, height: 20 }; }
}

class MiniDoc {
  constructor() {
    this.body = new MiniEl("body", this);
    this.activeElement = this.body;
    this.listeners = new Map();
    this.defaultView = { innerWidth: 1280, innerHeight: 800, scrollX: 0, scrollY: 0 };
  }
  createElement(tag) { return new MiniEl(tag, this); }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== fn));
  }
  dispatch(type, init = {}) {
    const ev = { type, target: this.body, key: "", preventDefault() {}, stopPropagation() {}, ...init };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

const walk = (root) => [root, ...root.children.flatMap(walk)];
const findByClass = (root, cls) => walk(root).filter((n) => n.className.split(/\s+/).includes(cls));

test("global date panel exposes Asia/Shanghai badge, quick range presets, and WCAG keyboard navigation", async () => {
  const doc = new MiniDoc();
  const anchor = doc.createElement("button");
  doc.body.append(anchor);
  const saves = [];
  const panel = createGlobalDatePanel({ document: doc });

  panel.open({
    anchor,
    mode: "full",
    value: { start_at: "2026-12-28T00:00:00+08:00" },
    today: "2026-12-28",
    onSave: async (v) => saves.push(v),
  });

  // Timezone badge & 3 quick presets
  const tz = findByClass(doc.body, "global-date-panel-tz");
  assert.equal(tz.length, 1);
  assert.equal(tz[0].textContent, "Asia/Shanghai");

  const presets = findByClass(doc.body, "global-date-panel-preset");
  assert.deepEqual(presets.map((b) => b.textContent), ["今天", "本周", "+7天"]);

  // WCAG Home / End / PageDown keyboard traversal
  assert.equal(doc.activeElement.getAttribute("data-date"), "2026-12-28");
  doc.activeElement.dispatch("keydown", { key: "Home" });
  assert.equal(doc.activeElement.getAttribute("data-date"), "2026-12-27");
  doc.activeElement.dispatch("keydown", { key: "End" });
  assert.equal(doc.activeElement.getAttribute("data-date"), "2027-01-02");
  doc.activeElement.dispatch("keydown", { key: "PageDown" });
  assert.equal(doc.activeElement.getAttribute("data-date"), "2027-02-02");

  // Quick preset "+7天" updates both endpoints cleanly (2026-12-28 .. 2027-01-03)
  const sprintBtn = findByClass(doc.body, "global-date-panel-preset").find((b) => b.textContent === "+7天");
  sprintBtn.dispatch("click");
  const inputs = findByClass(doc.body, "global-date-panel-input");
  assert.deepEqual(inputs.map((i) => i.value), ["2026/12/28", "2027/01/03"]);

  doc.dispatch("pointerdown", { target: doc.body });
  await new Promise((r) => setImmediate(r));
  assert.equal(saves.length, 1);
  assert.equal(saves[0].start_at, "2026-12-28T00:00:00+08:00");
  assert.equal(saves[0].end_at, "2027-01-03T00:00:00+08:00");
});

test("kanban board supports Shift+ArrowLeft/Right keyboard column transfer", () => {
  const moved = [];
  const listeners = new Map();
  const colTodo = { dataset: { macBoardCol: "new" } };
  const colDoing = { dataset: { macBoardCol: "in_progress" } };
  const colDone = { dataset: { macBoardCol: "fixed" } };
  const card = {
    dataset: { macBoardId: "100241" },
    closest(sel) { return sel === ".board-card" ? card : sel === ".board-column" ? colDoing : null; },
  };
  const board = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    contains(node) { return node === card; },
    querySelectorAll(sel) { return sel === ":scope > .board-column" ? [colTodo, colDoing, colDone] : []; },
    hasPointerCapture() { return false; },
    classList: { remove() {}, add() {} },
  };

  mountWorkBoardDrag(board, {
    getScope: () => "tasks",
    canMove: () => true,
    move: (id, status) => moved.push([id, status]),
    chooseStatus: () => {},
  });

  const onKeydown = listeners.get("keydown");
  assert.equal(typeof onKeydown, "function");
  onKeydown({ shiftKey: true, key: "ArrowRight", target: card, preventDefault() {} });
  onKeydown({ shiftKey: true, key: "ArrowLeft", target: card, preventDefault() {} });
  assert.deepEqual(moved, [[100241, "fixed"], [100241, "new"]]);
});

test("mac-interface.css enforces full-system table widths, touch drag-handle restoration, toast anti-collision, and Noto Sans SC font", () => {
  assert.match(indexHtml, /mac-interface\.css\?v=3\d{2,}/);
  assert.match(macCss, /--mac-font:\s*"Noto Sans SC"/);
  assert.match(macCss, /#taskTable thead th\.task-title-heading\s*\{[^}]*width:\s*320px/);
  assert.match(macCss, /@media \(hover: none\), \(pointer: coarse\)\s*\{[\s\S]*?\[data-board-drag-handle\][\s\S]*?touch-action:\s*none/);
  assert.match(macCss, /\.has-global-date-panel\s+\.date-reminder-toasts\s*\{[^}]*right:\s*332px/);
  assert.match(datePanelJs, /classList\?\.add\(["']has-global-date-panel["']\)/);
  assert.match(datePanelJs, /classList\?\.remove\(["']has-global-date-panel["']\)/);
  assert.match(macCss, /\.date-reminder-toasts\s*\{[^}]*bottom:\s*58px/);
});

test("board cards place priority/severity tags above the gray divider, assignee bottom-left, and counts bottom-right", () => {
  const cardTpl = appJs.match(/<article class="board-card[\s\S]*?<\/article>/g)?.find((tpl) => tpl.includes("data-mac-board-kind"));
  assert.ok(cardTpl, "inline board card template should exist");
  const idxId = cardTpl.indexOf("board-card-id");
  const idxTitle = cardTpl.indexOf("board-card-title");
  const idxTags = cardTpl.indexOf("board-card-tags");
  const idxFooter = cardTpl.indexOf("board-card-footer");
  const idxAssignee = cardTpl.indexOf("board-card-assignee");
  const idxCounts = cardTpl.indexOf("boardCardCountsMarkup");
  assert.ok(idxId < idxTitle && idxTitle < idxTags && idxTags < idxFooter, "tags must sit above board-card-footer divider");
  assert.ok(idxFooter < idxAssignee && idxAssignee < idxCounts, "assignee sits left and subtask/comment counts sit right inside footer");
  assert.match(macCss, /\.board-card-footer\s*\{[^}]*border-top:\s*1px solid var\(--mac-hairline\)/);
});

test("primary navigation rail and structure tree radii match the 12px board column radius", () => {
  assert.match(macCss, /--mac-r-group:\s*12px;/);
  assert.match(macCss, /body\.ui-a-theme \.rail-item\s*\{[^}]*border-radius:\s*var\(--mac-r-group,\s*12px\);/);
  assert.match(macCss, /body\.ui-a-theme \.side-panel :is\([^)]*\.menu-item[^)]*\)\s*\{[^}]*border-radius:\s*var\(--mac-r-group,\s*12px\);/);
  assert.match(macCss, /body\.ui-a-theme \[data-sliding-pill="ready"\] > \.nav-sliding-pill\s*\{[^}]*border-radius:\s*var\(--nav-pill-radius,\s*var\(--mac-r-group,\s*12px\)\);/);
  const pillRadii = [...navSlidingPillJs.matchAll(/radius:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(pillRadii.length >= 7, "all nav sliding pill groups should define a radius");
  assert.ok(pillRadii.every((r) => r === "12px"), `expected every nav sliding pill radius to be 12px, got ${pillRadii.join(", ")}`);
  assert.match(appJs, /\.\/nav-sliding-pill\.js\?v=\d+/);
});

test("dashboard risk and drilldown sticky table headers preserve top and bottom hairlines on vertical scroll", () => {
  assert.match(macCss, /#dashboardView \.instrument-table-wrap table\s*\{[^}]*border-collapse:\s*separate !important;[^}]*border-spacing:\s*0 !important;/);
  assert.match(macCss, /#dashboardView \.instrument-details > \.instrument-card > \.instrument-card-head\s*\{[^}]*border-bottom:\s*1px solid var\(--feishu-hairline\) !important;/);
  assert.match(macCss, /#dashboardView \.instrument-details > \.instrument-card > \.instrument-table-wrap thead th[\s\S]*?border-top:\s*0 !important;[\s\S]*?border-bottom:\s*1px solid var\(--instrument-thead-border, var\(--border-subtle\)\) !important;/);
});

test("primary navigation rail uses 17px typography while keeping structure tree items at 14px", () => {
  assert.match(macCss, /--ui-sidebar-item-font-size:\s*14px;/);
  assert.match(macCss, /--ui-sidebar-row-height:\s*36px;/);
  assert.match(macCss, /--ui-sidebar-row-gap:\s*8px;/);
  assert.match(macCss, /--ui-sidebar-icon-size:\s*21px;/);
  assert.match(macCss, /body\.ui-a-theme \.rail-nav\s*\{[^}]*--ui-primary-nav-font-size:\s*17px;[^}]*gap:\s*11px;/);
  assert.match(macCss, /body\.ui-a-theme \.rail-item\s*\{[^}]*height:\s*40px;[^}]*font-size:\s*var\(--ui-primary-nav-font-size,\s*17px\);/);
  assert.match(macCss, /body\.ui-a-theme \.rail-item \.rail-symbol svg\.nav-icon\s*\{[^}]*width:\s*26px;[^}]*height:\s*26px;/);
  assert.match(macCss, /body\.ui-a-theme \.rail-nav-group-title\s*\{[^}]*margin:\s*0;[^}]*padding:\s*7px 14px 6px;[^}]*font-size:\s*14px;/);
  assert.match(macCss, /body\.ui-a-theme\.nav-collapsed \.rail-nav-group-title\s*\{[^}]*height:\s*1px;/);
  assert.match(macCss, /--feishu-active-bg:\s*color-mix\(in srgb, var\(--accent-primary\) 14%, #ffffff\);/);
  assert.match(macCss, /body\.ui-a-theme \.rail-nav\[data-sliding-pill="ready"\] > \.nav-sliding-pill::before\s*\{[^}]*width:\s*4px;[^}]*border-radius:\s*0 4px 4px 0;[^}]*background:\s*var\(--accent-primary\);/);
  assert.doesNotMatch(macCss, /\.side-panel \[data-sliding-pill="ready"\] > \.nav-sliding-pill::before/);
});

test("narrow dashboard card headers stay single-row at medium widths and only expand vertically when ultra-narrow", () => {
  assert.match(macCss, /@container instrument-card \(max-width: 475px\)\s*\{[\s\S]*?\.instrument-date-range-btn\s*\{[^}]*font-size:\s*11\.5px !important;/);
  assert.match(macCss, /@container instrument-card \(max-width: 365px\)\s*\{[\s\S]*?content:\s*attr\(data-short-range\);/);
  assert.match(macCss, /@container instrument-card \(max-width: 285px\)\s*\{[\s\S]*?\.instrument-card-head:has\(\.instrument-range\)\s*\{[^}]*height:\s*auto !important;[^}]*max-height:\s*none !important;/);
});

test("topbar notification bell uses a borderless dark outline icon with an overlapping red unread badge", () => {
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.topbar-bell-button\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*color:\s*#161a3a;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.topbar-bell-button > svg\s*\{[^}]*width:\s*23px;[^}]*height:\s*23px;[^}]*stroke-width:\s*1\.9 !important;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.topbar-bell-badge\s*\{[^}]*top:\s*0;[^}]*right:\s*0;[^}]*background:\s*#ea223b;/);
});

test("resizable table row hover extensions sync immediately across all views via .is-hover without transition lag", () => {
  assert.match(appJs, /function updateListRowExtensionHover\(row, hovered\)[\s\S]*?span\.classList\.toggle\('is-hover', i === index\)/);
  assert.doesNotMatch(appJs, /function updateListRowExtensionHover\(row, hovered\)[\s\S]{0,400}getComputedStyle\(row\.lastElementChild\)\.backgroundColor/);
  assert.match(macCss, /\.table-wrap\.table-row-extension-surface > \.bug-table-row-line-extensions > span\.is-hover:not\(\.group-heading-extension\)\s*\{[^}]*background-color:\s*var\(--mac-row-hover\);/);
  assert.match(macCss, /\.bug-table-row-line-extensions > span\.is-hover:not\(\.group-heading-extension\)[\s\S]*?background-color:\s*var\(--feishu-row-hover\) !important;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.table-wrap tbody tr td\s*\{[^}]*transition:\s*color 160ms/);
});

test("date picker, word calendar, and gantt navigation arrows use centered SVG chevrons and centered preset chips", () => {
  const datePanelJs = readFileSync(new URL("../global-date-panel.js", import.meta.url), "utf8");
  const wordDateJs = readFileSync(new URL("../document-word-date-reminder.js", import.meta.url), "utf8");
  const wordBaseJs = readFileSync(new URL("../document-word-base.js", import.meta.url), "utf8");
  assert.match(datePanelJs, /M10\.25 3\.75 5\.75 8l4\.5 4\.25/);
  assert.match(datePanelJs, /M5\.75 3\.75 10\.25 8l-4\.5 4\.25/);
  assert.match(wordDateJs, /M10\.25 3\.75 5\.75 8l4\.5 4\.25/);
  assert.match(wordBaseJs, /M10\.25 3\.75 5\.75 8l4\.5 4\.25/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.global-date-panel-nav\s*\{[^}]*display:\s*inline-flex !important;[^}]*align-items:\s*center !important;[^}]*justify-content:\s*center !important;[^}]*padding:\s*0 !important;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.global-date-panel-nav > svg\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.global-date-panel-preset\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*justify-content:\s*center;/);
  assert.match(macCss, /body\.ui-a-theme:not\(\.is-login\) \.word-date-panel header > button\.word-date-nav/);
});

test("task and bug detail drawers share a unified 280px metadata sidebar width with responsive fallback", () => {
  assert.match(macCss, /:is\(#bugDetailDrawer, #taskDetailDrawer\) \.bug-detail-drawer-body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+280px;/);
  assert.match(macCss, /@media \(max-width: 760px\)\s*\{[\s\S]*?:is\(#bugDetailDrawer, #taskDetailDrawer\) \.bug-detail-drawer-body\s*\{[^}]*grid-template-columns:\s*1fr;/);
  assert.match(macCss, /:is\(#bugDetailDrawer, #taskDetailDrawer\) \.bug-detail-content-column > :is\(\.bug-detail-title-row, \.task-detail-summary\)\s*\{[^}]*flex:\s*0 0 auto;/);
  assert.match(appJs, /<section class="bug-detail-content-column">\s*<div class="bug-detail-title-row">[\s\S]*?<section class="bug-detail-main"/);
  assert.match(appJs, /<section class="bug-detail-content-column">\s*\$\{renderTaskDetailParentBreadcrumb\(\)\}\s*<section class="task-detail-summary"[\s\S]*?<section class="bug-detail-main">/);
  assert.match(macCss, /:is\(\.bug-detail-title-row, \.task-detail-summary\) > :is\(\.bug-detail-title, \.task-detail-title-button\)\s*\{[^}]*white-space:\s*normal !important;[^}]*overflow-wrap:\s*anywhere;/);
});

test("detail drawers place followers above comments and expose the Fig-2 open multi-line comment composer", () => {
  const bugDrawerIdx = appJs.indexOf("function renderBugDetailDrawer(");
  const bugDrawerEnd = appJs.indexOf("function bugDetailAttachmentCanStart(");
  const bugDrawerFn = appJs.slice(bugDrawerIdx, bugDrawerEnd);
  const bugDrawerMarkup = bugDrawerFn.slice(bugDrawerFn.indexOf("elements.bugDetailDrawerBody.innerHTML ="));
  assert.ok(
    bugDrawerMarkup.indexOf("data-detail-followers") > 0
      && bugDrawerMarkup.indexOf("data-detail-followers") < bugDrawerMarkup.indexOf("data-bug-comment-section"),
    "bug detail drawer must render followers before comments",
  );

  const taskDrawerIdx = appJs.indexOf("function renderTaskDetailDrawer(");
  const taskDrawerEnd = appJs.indexOf("function openTaskDetailDrawer(");
  const taskDrawerFn = appJs.slice(taskDrawerIdx, taskDrawerEnd);
  const taskDrawerMarkup = taskDrawerFn.slice(taskDrawerFn.indexOf("taskDetailDrawerBody.innerHTML ="));
  assert.ok(
    taskDrawerMarkup.indexOf("data-detail-followers") > 0
      && taskDrawerMarkup.indexOf("data-detail-followers") < taskDrawerMarkup.indexOf("data-task-comment-section"),
    "task detail drawer must render followers before comments",
  );

  assert.match(appJs, /请输入评论，Enter 发送 \/ Ctrl \+ Enter 换行/);
  assert.match(appJs, /function handleDetailCommentKeydown\(event, scope\)/);
  assert.match(appJs, /function renderDetailCommentSubmitSplit\(scope, menuOpen = false\)/);
  assert.match(appJs, /function detailCommentFileCategory\(fileName, contentType = ""\)/);
  assert.match(appJs, /添加附件（支持视频、文档、表格、图片等）/);
  assert.match(macCss, /\.bug-detail-comment-bottom \.bug-comment-composer-avatar[\s\S]*?\[data-task-detail-comment-tool="text"\][\s\S]*?\[data-task-detail-comment-tool="image"\][\s\S]*?display:\s*none !important;/);
  assert.match(macCss, /\.bug-detail-comment-bottom \.task-detail-comment-tool-panel\s*\{[^}]*left:\s*0;[^}]*right:\s*auto;/);
  assert.match(bugDrawerMarkup, /<section class="bug-detail-side-attachment-section"[^>]*data-bug-attachment-section[^>]*\bhidden>/);
  assert.match(taskDrawerMarkup, /<section class="task-detail-reference-section task-detail-attachment-section bug-detail-side-attachment-section"[^>]*data-task-attachment-section[^>]*\bhidden>/);
  assert.match(macCss, /#bugDetailDrawer \[data-bug-attachment-section\]/);
  assert.match(macCss, /#taskDetailDrawer \[data-task-attachment-section\]/);
  assert.match(macCss, /\.bug-detail-main > :is\(\.task-detail-attachment-section,\s*\.bug-detail-side-attachment-section\)\s*\{[^}]*display:\s*none !important;/);
  assert.match(macCss, /\.bug-detail-main > \.detail-followers\s*\{[^}]*border-top:\s*1px solid var\(--mac-hairline,\s*#E5E7EB\) !important;[^}]*border-bottom:\s*1px solid var\(--mac-hairline,\s*#E5E7EB\) !important;/);
  assert.match(macCss, /:is\(\.task-detail-comment-list,\s*\.detail-feed-timeline\) > \.bug-comment-thread,[\s\S]*?border-bottom:\s*0 !important;/);
  assert.match(macCss, /\.bug-detail-content-column > \.bug-detail-comment-bottom\s*\{[^}]*border-top:\s*1px solid var\(--mac-hairline,\s*#E5E7EB\) !important;/);
  assert.match(macCss, /\.detail-comment-attachment-badge\[data-file-kind="video"\]/);
  assert.match(macCss, /\.detail-comment-attachment-badge\[data-file-kind="sheet"\]/);
  assert.match(macCss, /\.detail-comment-attachment-badge\[data-file-kind="doc"\]/);
  assert.match(appJs, /function renderDetailFeedTabs\(scope, activeTab = "all"\)[\s\S]*?所有动态[\s\S]*?仅评论[\s\S]*?仅附件/);
  assert.match(appJs, /function filterCommentsOnlyFeed\(comments\)[\s\S]*?trim\(\)\.length > 0[\s\S]*?attachments:\s*\[\]/);
  assert.match(appJs, /function renderWorkItemDetailFeed\(scope,[\s\S]*?if \(tab === "comments"\)[\s\S]*?filterCommentsOnlyFeed\(comments\)/);
  assert.match(appJs, /function renderTaskDetailCommentMarkdown\(content\)\s*\{\s*const raw = String\(content \?\? ""\);\s*if \(!raw\.trim\(\)\) return "";/);
  assert.match(appJs, /class="detail-comment-card-thumb"/);
  assert.match(appJs, /class="detail-comment-card-size"/);
  assert.match(macCss, /\.bug-comment-heading \+ \.task-detail-comment-attachments\s*\{[^}]*margin-top:\s*4px;/);
  assert.match(macCss, /\.detail-comment-card-thumb > \.task-detail-comment-image-preview\s*\{[^}]*width:\s*44px !important;[^}]*height:\s*44px !important;/);
  assert.match(macCss, /\.detail-activity-tabs\s*\{[^}]*display:\s*flex;/);
  assert.match(macCss, /\.detail-activity-tab\.is-active/);
});

test("detail drawers collapse earlier activity logs and comments above the feed and display the latest 5 by default", () => {
  assert.match(appJs, /const DETAIL_COMMENT_VISIBLE_LIMIT = 5;/);
  assert.match(appJs, /function renderDetailEarlierCommentsToggle\([\s\S]*?收起较早的 \$\{count\} 条\$\{unit\}[\s\S]*?显示较早的 \$\{count\} 条\$\{unit\}/);
  assert.match(appJs, /const totalCount = activityEntries\.length \+ topLevelCommentCount;/);
  assert.match(appJs, /return `\$\{toggleMarkup\}<div class="task-detail-comment-list bug-detail-comment-list">\$\{threadMarkup\}<\/div>`;/);
  assert.match(appJs, /return `\$\{toggleMarkup\}\$\{activityMarkup\}<div class="task-detail-comment-list bug-detail-comment-list">\$\{threadMarkup\}<\/div>`;/);
  assert.match(macCss, /:is\(\[data-bug-comment-section\],\s*\[data-task-comment-section\]\)\[data-expanded="false"\]\s+\[data-detail-feed-earlier="true"\]\s*\{[^}]*display:\s*none !important;/);
  assert.match(macCss, /\.detail-earlier-comments-toggle\s*\{/);
});
