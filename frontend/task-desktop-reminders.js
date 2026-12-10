export function reminderHeading(card) {
  if (card?.kind === "doc_invite" || card?.kind === "folder_invite") return "文档协作通知";
  if (card?.kind === "bug_assigned") return "缺陷助手";
  if (card?.kind === "case_assigned") return "用例助手";
  if (card?.kind === "task_mention" || card?.kind === "bug_mention" || card?.kind === "doc_mention") return "提及提醒";
  return "任务助手";
}

export function reminderMessage(card) {
  const actor = card?.actor_name || "项目成员";
  if (card?.kind === "task_mention" || card?.kind === "bug_mention" || card?.kind === "doc_mention") {
    const scope = card.kind === "bug_mention" ? "缺陷" : card.kind === "doc_mention" ? "文档" : "任务";
    const title = card.title || scope;
    const snippet = String(card.message || "").trim();
    return `${actor}在${scope}「${title}」中 @ 了你${snippet ? `：${snippet}` : ""}`;
  }
  if (card?.message) return card.message;
  if (card.kind === "doc_invite") {
    return `${actor}将你添加为文档「${card.title || "未命名文档"}」的协作者`;
  }
  if (card.kind === "folder_invite") {
    return `${actor}将你添加为文件夹「${card.title || "文件夹"}」的协作者`;
  }
  const messages = {
    assigned: `${actor}将你添加为负责人`,
    bug_assigned: `${actor}给你分配了缺陷`,
    case_assigned: `${actor}给你分配了测试用例`,
    completed: `${actor}已完成你负责的任务`,
    start: "你负责的任务已到开始时间",
    due: "你负责的任务已到截止时间",
  };
  return `${messages[card.kind] || `${actor}发送了一条通知`} · ${card.title}`;
}

// Claim only one item. The server releases an unfinished claim after a tab closes.
export function mountTaskDesktopReminders({ element, claim, acknowledge, navigate, excludedProjects, onError, onReminder,
  page = document, host = window }) {
  const titleEl = element.querySelector("[data-task-reminder-title]") || element.querySelector(".task-reminder-copy strong");
  const message = element.querySelector("[data-task-reminder-message]");
  let running = false;
  let generation = 0;
  let timer;
  let current = null;
  let native = null;
  let busy = false;

  function syncMountTarget(visible) {
    if (!element || typeof page.querySelector !== "function" || !page.body) return;
    if (visible) {
      const officeDialog = page.querySelector("#documentOfficeEditor[open]");
      const targetParent = officeDialog || page.body;
      if (element.parentElement !== targetParent) targetParent.append(element);
    } else if (element.parentElement && element.parentElement !== page.body) {
      page.body.append(element);
    }
  }

  function clearCard() {
    host.clearTimeout(timer);
    element.hidden = true;
    syncMountTarget(false);
    current = null;
    closeNative();
  }

  function closeNative() {
    if (!native) return;
    native.onclick = native.onclose = native.onerror = null;
    native.close();
    native = null;
  }

  function schedule(delay) {
    host.clearTimeout(timer);
    if (running) timer = host.setTimeout(poll, delay);
  }

  function stop() {
    running = false;
    generation++;
    busy = false;
    clearCard();
  }

  function start() {
    stop();
    running = true;
    schedule(0);
  }

  async function finish(openTask) {
    const card = current;
    if (!card) return;
    const version = generation;
    clearCard();
    busy = true;
    if (openTask) {
      host.focus();
      navigate(card).catch(onError);
    }
    let delay = 0;
    try {
      await acknowledge(card);
    } catch {
      delay = 5000;
    } finally {
      if (version === generation) {
        busy = false;
        schedule(delay);
      }
    }
  }

  function canShowNative() {
    return host.Notification?.permission === "granted";
  }

  function present() {
    const heading = reminderHeading(current);
    const text = reminderMessage(current);
    if (page.hidden) {
      if (!canShowNative()) return false;
      try {
        native = new host.Notification(heading, { body: text, tag: "task-reminder-" + current.id,
          icon: "/task-assistant.svg", silent: true });
        native.onclick = () => finish(true);
        native.onclose = () => finish(false);
        native.onerror = () => { clearCard(); schedule(10000); };
      } catch { return false; }
    } else {
      if (titleEl) titleEl.textContent = heading;
      message.textContent = text;
      syncMountTarget(true);
      element.hidden = false;
    }
    return true;
  }

  async function poll() {
    if (!running || busy || current || (page.hidden && !canShowNative())) return;
    const version = generation;
    busy = true;
    try {
      const { reminder } = await claim(excludedProjects());
      if (version !== generation) return;
      if (reminder && !excludedProjects().includes(reminder.project_id)) {
        current = reminder;
        try { onReminder?.(reminder); } catch { /* Listener errors must not break reminder delivery. */ }
        if (present()) {
          timer = host.setTimeout(() => finish(false), 5000);
          return;
        }
        clearCard();
      }
    } catch {
      // Keep pending messages on the server until a connection is available.
    } finally {
      if (version === generation) {
        busy = false;
        if (!current) schedule(10000);
      }
    }
  }

  element.querySelector("[data-task-reminder-open]").addEventListener("click", () => finish(true));
  element.querySelector("[data-task-reminder-close]").addEventListener("click", () => finish(false));
  page.addEventListener("visibilitychange", () => {
    if (!running) return;
    if (current && page.hidden && !native) {
      element.hidden = true;
      syncMountTarget(false);
      if (!present()) clearCard();
    } else if (current && !page.hidden && native) {
      closeNative();
      present();
    }
    if (!current && !busy) schedule(0);
  });
  return { start, stop, settingsChanged() {
    if (current && excludedProjects().includes(current.project_id)) clearCard();
    if (running && !current && !busy) schedule(0);
  } };
}
