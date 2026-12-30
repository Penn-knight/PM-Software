import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { mountProjectActivityHistory } from "../project-activity-history.js";

test("message center template removes top-right filter buttons", () => {
  const html = fs.readFileSync(path.resolve("frontend/index.html"), "utf8");
  const start = html.indexOf('<template id="widget-template-notifications">');
  const end = html.indexOf("</template>", start);
  assert.ok(start > 0 && end > start, "notifications widget template should exist");
  const block = html.slice(start, end);
  assert.equal(block.includes("data-message-mode"), false);
  assert.equal(block.includes("全部通知"), false);
  assert.equal(block.includes("未读"), false);
  assert.equal(block.includes("@我的"), false);
  assert.equal(block.includes('id="instrumentActivity"'), true);
});

function setupHistory(t, readPage) {
  const listeners = new Map();
  let observedTarget = null;
  let observerCallback = null;
  let observerRoot = null;
  const origIO = globalThis.IntersectionObserver;
  const origCS = globalThis.getComputedStyle;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;

  class MockNode {
    constructor() {
      this.innerHTML = "";
      this.hidden = false;
      this.textContent = "";
      this.attrs = {};
      this.scrollTop = 0;
      this.clientHeight = 500;
      this.scrollHeight = 2000;
      this.parentElement = null;
      this.onclick = null;
      this.children = {};
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    querySelector(sel) { return this.children[sel] || null; }
    addEventListener(evt, fn) { listeners.set(evt, fn); }
    removeEventListener(evt) { listeners.delete(evt); }
  }

  const root = new MockNode();
  const content = new MockNode();
  const sentinel = new MockNode();
  const failure = new MockNode();
  const errorNode = new MockNode();
  const retry = new MockNode();
  root.children = {
    "[data-history-content]": content,
    "[data-history-sentinel]": sentinel,
    "[data-history-failure]": failure,
    "[data-history-error]": errorNode,
    "[data-history-retry]": retry,
  };

  globalThis.document = { body: {}, documentElement: { scrollHeight: 2000 } };
  globalThis.window = { scrollY: 0, innerHeight: 500, addEventListener() {}, removeEventListener() {} };
  globalThis.getComputedStyle = (node) => ({ overflowY: node === root ? "auto" : "visible" });
  globalThis.IntersectionObserver = class {
    constructor(cb, opts) {
      observerCallback = cb;
      observerRoot = opts?.root ?? null;
    }
    observe(target) { observedTarget = target; }
    disconnect() { observedTarget = null; }
  };

  t.after(() => {
    globalThis.IntersectionObserver = origIO;
    globalThis.getComputedStyle = origCS;
    globalThis.document = origDoc;
    globalThis.window = origWin;
  });
  const ctx = { key: "p1", projectID: 1, valid: true };
  const history = mountProjectActivityHistory(root, {
    getContext: () => ({...ctx}),
    readPage,
    renderTimeline: rows => rows.map(row => row.id).join(","),
    bindLinks: () => {},
  });
  assert.equal(observerRoot, root, "IntersectionObserver should use scrollable root container");
  assert.equal(typeof observerCallback, "function");
  return {ctx, history, root, content, listeners, sentinel, failure, retry, observed: () => observedTarget};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function pendingHistory(t) {
  const reads = [];
  const panel = setupHistory(t, ({before_id}, context) => {
    const request = Promise.withResolvers();
    reads.push({...request, before_id, revision:context.revision});
    return request.promise;
  });
  return {...panel, reads};
}

test("navigation reuses the first page and only confirmed empty reads show the empty message", async t => {
  const {history, content, reads, failure} = pendingHistory(t);
  history.ensure();
  history.ensure("navigate");
  history.ensure("navigate");
  assert.equal(reads.length, 1);
  assert.equal(content.attrs["aria-busy"], "true");
  assert.match(content.innerHTML, /正在加载项目动态/);
  reads[0].resolve({activity_logs:[]});
  await settle();
  assert.equal(reads.length, 1, "no queued second read for navigation");
  assert.match(content.innerHTML, /暂无项目动态/);
  history.ensure("navigate");
  history.redraw();
  assert.doesNotMatch(content.innerHTML, /暂无项目动态/);
  reads[1].resolve({activity_logs:[{id:1}]});
  await settle();
  history.ensure("navigate");
  history.ensure("navigate");
  assert.equal(content.innerHTML, "1");
  reads[2].resolve({});
  await settle();
  assert.equal(failure.hidden, false, "an incomplete response is not proof of an empty timeline");
  assert.equal(content.innerHTML, "1");
  assert.equal(reads.length, 3);
});

test("a changed data revision supersedes in-flight reads without clearing same-project rows", async t => {
  const {history, content, ctx, reads, failure} = pendingHistory(t);
  ctx.revision = 1;
  history.ensure();
  reads[0].resolve({activity_logs:[{id:1}]});
  await settle();
  history.ensure("navigate");
  ctx.revision = 2;
  history.ensure(true);
  assert.equal(content.innerHTML, "1");
  assert.deepEqual(reads.map(read => read.revision), [1,1,2]);
  reads[2].resolve({activity_logs:[{id:2}]});
  await settle();
  reads[1].resolve({activity_logs:[]});
  await settle();
  assert.equal(content.innerHTML, "2");
  history.ensure(true);
  ctx.revision = 3;
  reads[3].resolve({activity_logs:[{id:3}]});
  await settle();
  assert.equal(content.innerHTML, "2", "a write mid-read automatically schedules another head read");
  assert.equal(reads[4].revision, 3);
  assert.equal(reads[4].before_id, "");
  reads[4].resolve({activity_logs:[{id:4}]});
  await settle();
  assert.equal(content.innerHTML, "4");
  assert.equal(failure.hidden, true);
  history.ensure(true);
  history.destroy();
  assert.equal(content.innerHTML, "");
  reads[5].resolve({activity_logs:[{id:5}]});
  await settle();
  assert.equal(content.innerHTML, "");
});

test("project activity history scrolls through all pages of the active project", async t => {
  const pages = [
    { activity_logs: [{ id: 3 }, { id: 2 }], has_more: true, next_cursor: 2 },
    { activity_logs: [{ id: 1 }], has_more: false, next_cursor: 0 },
  ];
  let readCount = 0;
  const {history, root, content, listeners, observed, sentinel} = setupHistory(t, async () => pages[readCount++]);
  history.ensure();
  await settle();
  assert.equal(content.innerHTML, "3,2");
  assert.equal(observed(), sentinel);

  // Scroll to bottom via scroll fallback loads remaining page
  root.scrollTop = 1400;
  listeners.get("scroll")();
  await settle();
  assert.equal(content.innerHTML, "3,2,1");
  assert.equal(readCount, 2);
  assert.equal(observed(), null, "stops observing once all project messages are loaded");
  history.destroy();
  assert.equal(listeners.has("scroll"), false);
});

test("a refresh during any page read coalesces and updates the head without losing older rows", async t => {
  const reads = [];
  const {history, root, content, listeners} = setupHistory(t, ({before_id}) => {
    const pending = Promise.withResolvers();
    reads.push({...pending, before_id});
    return pending.promise;
  });
  history.ensure();
  history.ensure(true);
  history.ensure(true);
  assert.equal(reads.length, 1);
  reads[0].resolve({activity_logs:[{id:3},{id:2}], has_more:true, next_cursor:2});
  await settle();
  assert.equal(reads.length, 2);
  reads[1].resolve({activity_logs:[{id:4},{id:3}], has_more:true, next_cursor:3});
  await settle();
  assert.equal(content.innerHTML, "4,3,2");
  root.scrollTop = 1400;
  listeners.get("scroll")();
  history.ensure(true);
  reads[2].resolve({activity_logs:[{id:1}], has_more:false});
  await settle();
  reads[3].resolve({activity_logs:[{id:5},{id:4}], has_more:true, next_cursor:4});
  await settle();
  assert.deepEqual(reads.map(r => r.before_id), ["", "", 2, ""]);
  assert.equal(content.innerHTML, "5,4,3,2,1");
});

test("an access error clears cached activity and resets pagination, a network error preserves it", async t => {
  const cursors = [];
  let status = 0;
  const {history, content, retry, failure} = setupHistory(t, async ({before_id}) => {
    cursors.push(before_id);
    if (status) throw Object.assign(new Error("unavailable"), {status});
    return {activity_logs:[{id:5}], has_more:true, next_cursor:5};
  });
  history.ensure();
  await settle();
  status = 503;
  history.ensure(true);
  await settle();
  assert.equal(failure.hidden, false);
  assert.equal(content.innerHTML, "5");
  status = 403;
  retry.onclick();
  await settle();
  history.redraw();
  assert.equal(content.innerHTML, "");
  assert.equal(failure.hidden, false);
  status = 0;
  retry.onclick();
  await settle();
  assert.equal(failure.hidden, true);
  assert.equal(content.innerHTML, "5");
  assert.deepEqual(cursors, ["", "", "", ""]);
});

test("queued refreshes do not leak across projects", async t => {
  const slow = Promise.withResolvers();
  const projects = [];
  const {ctx, history, content} = setupHistory(t, async (_, {projectID}) => {
    projects.push(projectID);
    if (projectID === 1) return slow.promise;
    return {activity_logs:[{id:20}]};
  });
  history.ensure();
  history.ensure(true);
  Object.assign(ctx, {key:"p2", projectID:2});
  history.ensure();
  await settle();
  slow.resolve({activity_logs:[{id:10}]});
  await settle();
  assert.equal(content.innerHTML, "20");
  assert.deepEqual(projects, [1,2]);
});

test("loading older messages does not delay refreshing an outdated first page", async t => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const cursors = [];
  const {history, root, listeners} = setupHistory(t, async ({before_id}) => {
    cursors.push(before_id);
    return before_id ? {activity_logs:[{id:1}]} : {activity_logs:[{id:2}], has_more:true, next_cursor:2};
  });
  history.ensure();
  await settle();
  now += 61000;
  root.scrollTop = 1400;
  listeners.get("scroll")();
  await settle();
  history.ensure();
  await settle();
  assert.deepEqual(cursors, ["", 2, ""]);
});

test("invalidating the session mid-refresh clears the cached rows and discards the response", async t => {
  const slow = Promise.withResolvers();
  let reads = 0;
  const {ctx, history, content} = setupHistory(t, async () => ++reads === 1 ? {activity_logs:[{id:1}]} : slow.promise);
  history.ensure();
  await settle();
  assert.equal(content.innerHTML, "1");
  history.ensure(true);
  history.ensure(true);
  ctx.valid = false;
  slow.resolve({activity_logs:[{id:2}]});
  await settle();
  assert.equal(content.innerHTML, "");
  assert.equal(reads, 2);
  assert.equal(content.attrs["aria-busy"], "false");
});
