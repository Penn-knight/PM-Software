import { completedStatus, workItemsWithStatus } from './workbench-status.js?v=3';
import { deadlineBucket } from './work-deadline.js?v=1';
import { rollElementText } from './d3motion.js?v=2';

const types = { task: "任务", bug: "缺陷", test_case: "用例评审" };
const bucketLabels = { "": "全部待办", in_progress: "进行中", today: "今日到期", overdue: "已逾期", undated: "未设截止时间" };
const filters = new WeakMap();
const chinaDayFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
export function dateBucket(value, now = new Date(), today) {
  return deadlineBucket(value, now.getTime(), today ?? chinaDayFormatter.format(now));
}
export function todoItems(work, configuredLabel) {
  const items = new Map();
  const tasks = workItemsWithStatus(work.tasks, work.task_groups, "task", configuredLabel);
  const bugs = workItemsWithStatus([...(work.bugs || []), ...(work.verify_bugs || [])], work.bug_groups, "bug", configuredLabel);
  // A defect may be assigned to its verifier. Prefer the assigned copy and count it once.
  for (const row of tasks.concat(bugs)) {
    const key = `${row.kind}:${row.id}`;
    if (!items.has(key)) items.set(key, row);
  }
  for (const row of work.test_cases || []) {
    if (row.status === "pending_review") items.set(`test_case:${row.id}`, {...row, kind:"test_case"});
  }
  return [...items.values()].filter(row => !completedStatus(row.kind, row.status)).sort((a, b) => {
    const dates = (a.due_date || "9999").localeCompare(b.due_date || "9999");
    return dates || (a.priority || "P4").localeCompare(b.priority || "P4") || a.id - b.id;
  });
}
export function showTodoPending(root, error, retry) {
  const summary = root.closest("section")?.querySelector("#dashboardWorkSummary");
  if (summary) summary.textContent = error ? "" : "正在加载待办…";
  root.setAttribute("aria-busy", String(!error));
  // No response yet. Reserve the same space as the real cards without
  // announcing that the user has already finished all their work.
  root.innerHTML = `<div data-todo-content>
    <div class="todo-stats">${Object.values(bucketLabels).map(name =>
      `<button type="button" disabled><span>${name}</span><strong>—</strong></button>`).join("")}</div>
    ${error ? '<div class="mac-empty-state" role="status"><strong></strong><button type="button" class="ghost-button" data-todo-retry>重试</button></div>' : ""}
  </div>`;
  if (error) {
    root.querySelector('[role="status"] strong').textContent = error;
    root.querySelector("[data-todo-retry]").onclick = retry;
  }
}

export function mountTodo(root, work, options) {
  root.removeAttribute("aria-busy");
  const e = options.escape;
  const filter = filters.get(root) || { bucket: "", sort: "due", descending: false };
  filters.set(root, filter);
  const items = todoItems(work, options.configuredLabel);
  let lastRenderedBucket = filter.bucket;

  const render = (reason = "init") => {
    const now = new Date();
    const today = chinaDayFormatter.format(now);
    const counts = { "": items.length, in_progress: 0, today: 0, overdue: 0, undated: 0, future: 0 };
    const visible = [];
    for (const item of items) {
      const bucket = dateBucket(item.due_date, now, today);
      counts[bucket]++;
      const inProgress = item.status === "in_progress";
      if (inProgress) counts.in_progress++;
      if (!filter.bucket || filter.bucket === bucket || (filter.bucket === "in_progress" && inProgress)) {
        visible.push(item);
      }
    }
    if (filter.sort === "priority") visible.sort((a,b) => (a.priority || "P4").localeCompare(b.priority || "P4") * (filter.descending ? -1 : 1));
    else if (filter.descending) visible.sort((a,b) => Number(!a.due_date) - Number(!b.due_date) || (b.due_date || "").localeCompare(a.due_date || ""));
    const sortHeading = (key, label) => {
      const active = filter.sort === key;
      const direction = filter.descending ? "descending" : "ascending";
      return `<th${active ? ` aria-sort="${direction}"` : ""}><button type="button" data-todo-sort="${key}">${label} <span class="todo-sort-arrow${active ? " is-active" : ""}" aria-hidden="true">${active ? (filter.descending ? "↓" : "↑") : "↕"}</span></button></th>`;
    };
    const summary = root.closest("section")?.querySelector("#dashboardWorkSummary");
    if (summary) summary.textContent = filter.bucket
      ? `当前 ${visible.length} 项 / 共 ${items.length} 项待办`
      : `${items.length} 项待办`;
    let navEl = root.querySelector("#dashboardTodoListPagination");
    if (!navEl && typeof document !== "undefined") {
      navEl = document.createElement("nav");
      navEl.id = "dashboardTodoListPagination";
      navEl.className = "work-item-pagination";
      navEl.setAttribute("aria-label", "待办列表分页");
      root.append(navEl);
    }
    const paged = typeof options.paginate === "function" && visible.length
      ? options.paginate(visible, {
          target: "dashboardTodo",
          table: null,
          key: "dashboard-todo-page-size",
          workView: true,
          defaultSize: 30,
          signature: [filter.bucket, filter.sort, filter.descending].join("|"),
          label: "待办列表分页",
          render: () => render("page"),
        })
      : visible;

    const listBodyHTML = paged.length
      ? `<div class="todo-table-wrap"><table class="todo-table"><thead><tr><th>类型</th><th>ID</th><th>标题</th><th>状态</th>${sortHeading("priority", "优先级")}${sortHeading("due", "截止时间")}</tr></thead><tbody>${paged.map(item => {
          const bucket = dateBucket(item.due_date, now, today);
          const priority = String(item.priority || "");
          const status = `todo-status status-${String(item.status).replaceAll("_", "-")}`;
          return `<tr><td><span class="todo-type" data-kind="${e(item.kind)}">${types[item.kind]}</span></td><td class="todo-id">${e(options.displayID?.(item) ?? item.id)}</td><td><button type="button" class="todo-title" data-todo-open="${item.kind}:${Number(item.id)}">${e(item.title)}</button></td><td>${options.badge?.(item, "status") || `<span class="${e(status)}">${e(item.statusLabel || options.status(item))}</span>`}</td><td>${options.badge?.(item, "priority") || `<span class="task-priority-badge priority-${e(priority.toLowerCase())}">${e(priority ? options.priority(priority) : "—")}</span>`}</td><td class="${bucket === "overdue" ? "todo-overdue" : ""}">${item.due_date ? `${e(item.due_date.replace("T", " ").replace(/Z$/, ""))}${bucket === "today" ? " · 今天" : ""}` : '<span class="qf-empty-dash">—</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>`
      : `<div class="todo-empty mac-empty-state"><svg class="mac-empty-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5.1"/></svg><strong>${items.length ? "没有符合条件的待办" : "暂无待办，当前事项已处理完"}</strong><p>${items.length ? "试试其他筛选条件或重置查看全部。" : "分配给你的任务、缺陷和待审核用例将在这里显示。"}</p>${items.length ? '<button class="ghost-button" type="button" data-todo-reset>清除筛选</button>' : ""}</div>`;

    let host = root.querySelector("[data-todo-content]");
    if (!host) {
      root.innerHTML = `<div data-todo-content></div>`;
      host = root.querySelector("[data-todo-content]");
      if (navEl) root.append(navEl);
    }

    const existingStats = typeof host.querySelector === "function"
      ? host.querySelector(":scope > .todo-stats[data-todo-stats-mounted]")
      : null;
    const existingCard = typeof host.querySelector === "function"
      ? host.querySelector(":scope > .todo-list-card")
      : null;
    const bucketChanged = reason === "bucket" || lastRenderedBucket !== filter.bucket;

    if (existingStats && existingCard) {
      // Keep the 5 stat bucket cards stationary as an anchor; update counts & active state in place.
      for (const [key] of Object.entries(bucketLabels)) {
        const btn = existingStats.querySelector(`[data-todo-bucket="${key}"]`);
        if (!btn) continue;
        const count = counts[key];
        const isAlert = key === "overdue" && count > 0;
        const isZero = key !== "" && count === 0;
        const isActive = filter.bucket === key;
        btn.classList.toggle("is-alert", isAlert);
        btn.classList.toggle("is-zero", isZero);
        btn.classList.toggle("is-active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
        const strong = btn.querySelector("strong");
        if (strong) {
          strong.classList.toggle("instrument-danger", isAlert);
          const prevStr = strong.dataset?.d3mTargetText ?? strong.textContent ?? "";
          const nextStr = String(count);
          if (prevStr !== nextStr) rollElementText(strong, prevStr, nextStr, { duration: 220 });
        }
      }
      const heading = existingCard.querySelector("#todoDetailHeading");
      const titleSpan = heading?.querySelector("[data-todo-heading-title]");
      const countSmall = heading?.querySelector("small");
      if (titleSpan) titleSpan.textContent = bucketLabels[filter.bucket];
      if (countSmall) {
        const prevCount = countSmall.dataset?.d3mTargetText ?? countSmall.textContent ?? "";
        const nextCount = `${visible.length} 项`;
        if (prevCount !== nextCount) rollElementText(countSmall, prevCount, nextCount, { duration: 220 });
      }
      let bodySlot = existingCard.querySelector("[data-todo-list-body]");
      if (!bodySlot) {
        bodySlot = document.createElement("div");
        bodySlot.dataset.todoListBody = "";
        existingCard.append(bodySlot);
      }
      bodySlot.innerHTML = listBodyHTML;
      if (bucketChanged || reason === "sort") {
        bodySlot.classList.remove("is-d3m-feed-enter");
        void bodySlot.offsetWidth;
        bodySlot.classList.add("is-d3m-feed-enter");
        setTimeout(() => bodySlot.classList.remove("is-d3m-feed-enter"), 240);
      }
    } else {
      const statsHTML = `<div class="todo-stats" data-todo-stats-mounted>${Object.entries(bucketLabels).map(([key, name]) => {
        const count = counts[key];
        const isAlert = key === "overdue" && count > 0;
        const isZero = key !== "" && count === 0;
        const isActive = filter.bucket === key;
        const cls = [isAlert ? "is-alert" : "", isZero ? "is-zero" : "", isActive ? "is-active" : ""].filter(Boolean).join(" ");
        return `<button type="button" data-todo-bucket="${key}"${cls ? ` class="${cls}"` : ""} aria-pressed="${isActive}" aria-controls="todoDetailHeading"><span>${name}</span><strong class="${isAlert ? "instrument-danger" : ""}">${count}</strong></button>`;
      }).join("")}</div>`;
      const cardHTML = `<section class="todo-list-card">
        <div class="todo-list-card-head">
          <h3 id="todoDetailHeading" class="todo-detail-heading" tabindex="-1"><span data-todo-heading-title>${bucketLabels[filter.bucket]}</span> <small>${visible.length} 项</small></h3>
        </div>
        <div data-todo-list-body>${listBodyHTML}</div>
      </section>`;
      host.innerHTML = statsHTML + cardHTML;
    }
    lastRenderedBucket = filter.bucket;

    if (navEl) {
      navEl.hidden = !visible.length;
      if (visible.length && typeof options.paginate === "function") {
        options.paginate(visible, {
          target: "dashboardTodo",
          table: host.querySelector(".todo-table"),
          key: "dashboard-todo-page-size",
          workView: true,
          defaultSize: 30,
          signature: [filter.bucket, filter.sort, filter.descending].join("|"),
          label: "待办列表分页",
          render: () => render("page"),
        });
      }
    }
    function showDetails(bucket) {
      filter.bucket = bucket;
      render("bucket");
      const heading = root.querySelector("#todoDetailHeading");
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "nearest" });
    }
    root.querySelectorAll("[data-todo-bucket]").forEach(button => button.onclick = () => showDetails(button.dataset.todoBucket));
    root.querySelector("[data-todo-reset]")?.addEventListener("click", () => showDetails(""));
    root.querySelectorAll("[data-todo-sort]").forEach(button => button.onclick = () => {
      const key = button.dataset.todoSort;
      filter.descending = filter.sort === key && !filter.descending;
      filter.sort = key;
      render("sort");
      root.querySelector(`[data-todo-sort="${key}"]`)?.focus({preventScroll:true});
    });
    root.querySelectorAll("[data-todo-open]").forEach(button => button.onclick = () => options.open(items.find(i => `${i.kind}:${i.id}` === button.dataset.todoOpen)));
  };
  render("init");
  return items;
}
