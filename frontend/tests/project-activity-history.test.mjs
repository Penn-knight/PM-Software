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

test("project activity history scrolls through all pages of the active project", async () => {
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

  try {
    const pages = [
      { activity_logs: [{ id: 3 }, { id: 2 }], has_more: true, next_cursor: 2 },
      { activity_logs: [{ id: 1 }], has_more: false, next_cursor: 0 },
    ];
    let readCount = 0;
    let rendered = [];
    const ctx = { key: "p1", projectID: 1, valid: true };
    const history = mountProjectActivityHistory(root, {
      getContext: () => ctx,
      readPage: async () => pages[readCount++],
      renderTimeline: (rows) => {
        rendered = rows.map((r) => r.id);
        return rendered.join(",");
      },
      bindLinks: () => {},
    });

    assert.equal(observerRoot, root, "IntersectionObserver should use scrollable root container");
    history.ensure();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(rendered, [3, 2]);
    assert.equal(observedTarget, sentinel);

    // Scroll to bottom via scroll fallback loads remaining page
    root.scrollTop = 1400;
    listeners.get("scroll")();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(rendered, [3, 2, 1]);
    assert.equal(readCount, 2);
    assert.equal(observedTarget, null, "stops observing once all project messages are loaded");
    assert.equal(typeof observerCallback, "function");

    history.destroy();
    assert.equal(listeners.has("scroll"), false);
  } finally {
    globalThis.IntersectionObserver = origIO;
    globalThis.getComputedStyle = origCS;
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
});
