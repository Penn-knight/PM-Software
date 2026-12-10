const DEFAULT_TTL = 5000;

export function createDateReminderQueue(options = {}) {
  const ttl = options.ttl || DEFAULT_TTL;
  const clock = options.clock || Date.now;
  const setTimer = options.setTimeout || globalThis.setTimeout.bind(globalThis);
  const clearTimer = options.clearTimeout || globalThis.clearTimeout.bind(globalThis);
  const ack = options.ack || (() => Promise.resolve());
  const navigate = options.navigate || (() => {});
  const visible = [];
  const queued = [];
  const known = new Set();
  const acknowledged = new Set();
  const acknowledging = new Map();
  let onChange = options.onChange || (() => {});

  const notify = () => onChange(snapshot());
  const snapshot = () => ({ visible: visible.map(({ timer, ...card }) => ({ ...card })), queued: queued.map((card) => ({ ...card })) });
  const schedule = (card) => {
    if (card.navigationPending || card.navigationFailed) return;
    card.startedAt = clock();
    card.timer = setTimer(() => dismiss(card.delivery_id, "auto"), card.remaining);
  };
  const fill = () => { while (visible.length < 3 && queued.length) { const card = queued.shift(); visible.push(card); schedule(card); } };
  const acknowledgeOnce = (card) => {
    const id = card.delivery_id;
    if (acknowledged.has(id) || acknowledging.has(id)) return acknowledging.get(id);
    let request;
    try { request = Promise.resolve(ack(card)); } catch (error) { request = Promise.reject(error); }
    const pending = request.then(() => {
      acknowledged.add(id);
      acknowledging.delete(id);
    }, () => {
      acknowledging.delete(id);
      known.delete(id);
    });
    acknowledging.set(id, pending);
    return pending;
  };
  const dismiss = (id, reason = "manual") => {
    const index = visible.findIndex((card) => Number(card.delivery_id) === Number(id));
    if (index < 0) return;
    const [card] = visible.splice(index, 1); clearTimer(card.timer); acknowledgeOnce(card); fill(); notify();
  };
  const enqueue = (cards = []) => { for (const source of cards) { const id = Number(source?.delivery_id || 0); if (!id || known.has(id) || acknowledged.has(id) || acknowledging.has(id)) continue; known.add(id); queued.push({ ...source, delivery_id: id, remaining: ttl, startedAt: 0, timer: null, navigationPending: false, navigationFailed: false }); } fill(); notify(); };
  const pause = (id) => { const card = visible.find((item) => item.delivery_id === Number(id)); if (!card || card.timer == null) return; clearTimer(card.timer); card.timer = null; card.remaining = Math.max(0, card.remaining - (clock() - card.startedAt)); };
  const resume = (id) => { const card = visible.find((item) => item.delivery_id === Number(id)); if (!card || card.timer != null || card.navigationPending || card.navigationFailed) return; schedule(card); };
  const click = async (id) => {
    const card = visible.find((item) => item.delivery_id === Number(id));
    if (!card || card.navigationPending) return;
    card.navigationPending = true;
    card.navigationFailed = false;
    clearTimer(card.timer);
    card.timer = null;
    try { await navigate(card); } catch (_) { card.navigationPending = false; card.navigationFailed = true; notify(); return; }
    dismiss(id, "click");
  };
  const clear = ({ ack: shouldAck = false } = {}) => { for (const card of visible) { clearTimer(card.timer); if (shouldAck && !card.navigationFailed) acknowledgeOnce(card); } if (shouldAck) queued.forEach(acknowledgeOnce); visible.splice(0); queued.splice(0); known.clear(); notify(); };
  return { enqueue, pause, resume, click, dismiss, clear, snapshot, setOnChange(listener) { onChange = listener || (() => {}); notify(); } };
}

export function createDateReminderToastRenderer({ container, queue }) {
  const cardFrom = (target) => target?.closest?.("[data-reminder-card]");
  const idFrom = (target) => Number(cardFrom(target)?.dataset?.reminderId || 0);
  container.addEventListener("mouseover", (event) => queue.pause(idFrom(event.target)));
  container.addEventListener("mouseout", (event) => queue.resume(idFrom(event.target)));
  container.addEventListener("click", (event) => { const id = idFrom(event.target); if (!id) return; if (event.target.matches?.("[data-reminder-close]")) queue.dismiss(id, "manual"); else queue.click(id); });
  container.addEventListener("keydown", (event) => { if ((event.key === "Enter" || event.key === " ") && idFrom(event.target)) { event.preventDefault(); queue.click(idFrom(event.target)); } });
  const render = ({ visible }) => { container.innerHTML = visible.map((card) => `<article class="date-reminder-toast" role="status" aria-live="polite" tabindex="0" data-reminder-card data-reminder-id="${Number(card.delivery_id)}"><button class="date-reminder-toast__close" type="button" data-reminder-close aria-label="关闭提醒">×</button><strong>${escapeText(card.title || "日期提醒")}</strong><span>${escapeText(card.remind_at || card.due_at || "")}</span></article>`).join(""); };
  queue.setOnChange?.(render);
  return { render };
}

export function createDateReminderPoller(options) {
  const setTimer = options.setTimeout || globalThis.setTimeout.bind(globalThis), clearTimer = options.clearTimeout || globalThis.clearTimeout.bind(globalThis);
  const base = options.baseDelay || 15000, max = options.maxDelay || 120000;
  let timer = null, running = false, failures = 0, failureLogged = false;
  const run = async () => { if (!running) return; try { const result = await options.request(); if (!running) return; options.queue.enqueue(result?.date_reminders || []); failures = 0; failureLogged = false; timer = setTimer(run, base); } catch (error) { if (!running) return; failures += 1; if (!failureLogged) { options.logError?.(error); failureLogged = true; } timer = setTimer(run, Math.min(max, base * (2 ** (failures - 1)))); } };
  return { start() { if (running) return; running = true; void run(); }, stop({ clear = false } = {}) { running = false; if (timer != null) clearTimer(timer); timer = null; failures = 0; failureLogged = false; if (clear) options.queue.clear({ ack: true }); } };
}

export function mountDateReminderToasts({ container, request, acknowledge, navigate, logError }) {
  const queue = createDateReminderQueue({ ack: acknowledge, navigate });
  createDateReminderToastRenderer({ container, queue });
  const poller = createDateReminderPoller({ queue, request, logError });
  return { start: () => poller.start(), stop: (options) => poller.stop(options), queue };
}

function escapeText(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char])); }
