const types = { task: "任务", bug: "缺陷", test_case: "用例评审" };
const bucketLabels = { "": "全部待办", in_progress: "进行中", today: "今日到期", overdue: "已逾期", undated: "未设截止时间" };
const filters = new WeakMap();
const chinaDayFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
export function dateBucket(value, now = new Date(), today) {
  if (!value) return "undated";
  today ??= chinaDayFormatter.format(now);
  const day = String(value).slice(0, 10);
  if (day < today || (String(value).length > 10 && Date.parse(value) < now.getTime())) return "overdue";
  return day === today ? "today" : "future";
}
export function todoItems(work) {
  const items = new Map();
  for (const [key, kind] of [["tasks", "task"], ["bugs", "bug"], ["verify_bugs", "bug"], ["test_cases", "test_case"]]) {
    for (const row of work[key] || []) {
      if (kind === "task" && ["done", "closed", "cancelled"].includes(row.status)) continue;
      if (kind === "bug" && ["closed", "verified"].includes(row.status)) continue;
      if (kind === "test_case" && row.status !== "pending_review") continue;
      items.set(`${kind}:${row.id}`, { ...row, kind, verify: key === "verify_bugs" });
    }
  }
  return [...items.values()].sort((a, b) => {
    const dates = (a.due_date || "9999").localeCompare(b.due_date || "9999");
    return dates || (a.priority || "P4").localeCompare(b.priority || "P4") || a.id - b.id;
  });
}
export function mountTodo(root, work, options) {
  const e = options.escape;
  const filter = filters.get(root) || { bucket: "", sort: "due", descending: false };
  filters.set(root, filter);
  const items = todoItems(work);
  const render = () => {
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
      return `<th${active ? ` aria-sort="${direction}"` : ""}><button type="button" data-todo-sort="${key}">${label} <span aria-hidden="true">${active ? (filter.descending ? "↓" : "↑") : "↕"}</span></button></th>`;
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
          render,
        })
      : visible;
    const contentHTML = `
      <div class="todo-stats">${Object.entries(bucketLabels).map(([key, name]) => {
        const count = counts[key];
        return `<button type="button" data-todo-bucket="${key}" aria-controls="todoDetailHeading"><span>${name}</span><strong class="${key === "overdue" && count ? "instrument-danger" : ""}">${count}</strong></button>`;
      }).join("")}</div>
      <section class="todo-list-card">
        <div class="todo-list-card-head">
          <h3 id="todoDetailHeading" class="todo-detail-heading" tabindex="-1">${bucketLabels[filter.bucket]} <small>${visible.length} 项</small></h3>
        </div>
        ${paged.length ? `<div class="todo-table-wrap"><table class="todo-table"><thead><tr><th>类型</th><th>ID</th><th>标题</th><th>状态</th>${sortHeading("priority", "优先级")}${sortHeading("due", "截止时间")}</tr></thead><tbody>${paged.map(item => {
          const bucket = dateBucket(item.due_date, now, today);
          const priority = String(item.priority || "");
          const status = `todo-status status-${String(item.status).replaceAll("_", "-")}`;
          return `<tr><td><span class="todo-type" data-kind="${e(item.kind)}">${types[item.kind]}</span></td><td class="todo-id">${e(options.displayID?.(item) ?? item.id)}</td><td><button type="button" class="todo-title" data-todo-open="${item.kind}:${Number(item.id)}">${e(item.title)}</button>${item.verify ? "<small>待我验证</small>" : ""}</td><td>${options.badge?.(item, "status") || `<span class="${e(status)}">${e(options.status(item))}</span>`}</td><td>${options.badge?.(item, "priority") || `<span class="task-priority-badge priority-${e(priority.toLowerCase())}">${e(priority ? options.priority(priority) : "—")}</span>`}</td><td class="${bucket === "overdue" ? "todo-overdue" : ""}">${item.due_date ? `${e(item.due_date.replace("T", " ").replace(/Z$/, ""))}${bucket === "overdue" ? " · 已逾期" : bucket === "today" ? " · 今天" : ""}` : "未设置"}</td></tr>`;
        }).join("")}</tbody></table></div>` : `<div class="todo-empty mac-empty-state"><svg class="mac-empty-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5.1"/></svg><strong>${items.length ? "没有符合条件的待办" : "暂无待办，当前事项已处理完"}</strong><p>${items.length ? "试试其他筛选条件或重置查看全部。" : "分配给你的任务、缺陷和待审核用例将在这里显示。"}</p>${items.length ? '<button class="ghost-button" type="button" data-todo-reset>清除筛选</button>' : ""}</div>`}
      </section>`;
    let host = root.querySelector("[data-todo-content]");
    if (!host) {
      root.innerHTML = `<div data-todo-content></div>`;
      host = root.querySelector("[data-todo-content]");
      if (navEl) root.append(navEl);
    }
    host.innerHTML = contentHTML;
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
          render,
        });
      }
    }
    function showDetails(bucket) {
      filter.bucket = bucket;
      render();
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
      render();
      root.querySelector(`[data-todo-sort="${key}"]`).focus({preventScroll:true});
    });
    root.querySelectorAll("[data-todo-open]").forEach(button => button.onclick = () => options.open(items.find(i => `${i.kind}:${i.id}` === button.dataset.todoOpen)));
  };
  render();
}
