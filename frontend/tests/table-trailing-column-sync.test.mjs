import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");

function extractFunctionBody(source, signatureRegex) {
  const match = signatureRegex.exec(source);
  assert.ok(match, `missing function matching ${signatureRegex}`);
  const openBrace = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  throw new Error("unterminated function body");
}

function buildResizerHarness({ storedEntries = [], userId = 1, wrapWidth = 1662 } = {}) {
  const storageKeyBody = extractFunctionBody(appJs, /\bfunction\s+globalColumnWidthsStorageKey\s*\(\s*tableKey\s*\)\s*\{/);
  const widthsForTableBody = extractFunctionBody(appJs, /\bfunction\s+globalColumnWidthsForTable\s*\(\s*tableKey\s*\)\s*\{/);
  const saveWidthsBody = extractFunctionBody(appJs, /\bfunction\s+saveGlobalColumnWidths\s*\(\s*tableKey\s*\)\s*\{/);
  const columnKeyBody = extractFunctionBody(appJs, /\bfunction\s+globalColumnKeyForHeader\s*\(\s*header\s*,\s*index\s*\)\s*\{/);
  const syncBody = extractFunctionBody(appJs, /\bfunction\s+synchronizeGlobalColumnResizeTableWidth\s*\(\s*table\s*,\s*headers\s*,\s*widths\s*\)\s*\{/);
  const initBody = extractFunctionBody(appJs, /\bfunction\s+initializeGlobalColumnResizers\s*\(\s*root\s*=\s*document\s*,\s*\{\s*reuse\s*=\s*false\s*\}\s*=\s*\{\}\s*\)\s*\{/);
  const refitBody = extractFunctionBody(appJs, /\bfunction\s+refitGlobalColumnResizers\s*\(\s*\)\s*\{/);

  const stored = new Map(storedEntries);
  const localStorage = {
    getItem: (key) => (stored.has(key) ? stored.get(key) : null),
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: (key) => stored.delete(key),
  };
  const state = { user: { id: userId }, activeProjectId: 1 };
  const globalColumnWidthsByTable = new Map();
  const wrapper = { clientWidth: wrapWidth };

  const createHandle = () => ({
    className: "",
    dataset: {},
    attributes: {},
    isConnected: false,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    remove() { this.isConnected = false; },
  });
  const createHeader = (label, naturalWidth) => ({
    kind: "header",
    dataset: {},
    hidden: false,
    style: { width: "" },
    textContent: label,
    naturalWidth,
    handles: [],
    getBoundingClientRect() {
      const parsed = parseFloat(this.style.width);
      return { width: Number.isFinite(parsed) && parsed > 0 ? parsed : this.naturalWidth };
    },
    append(handle) {
      handle.isConnected = true;
      this.handles.push(handle);
    },
  });

  const makeTable = (tableKey, headerSpecs) => {
    const headers = headerSpecs.map(([label, naturalWidth]) => createHeader(label, naturalWidth));
    const columns = headers.map(() => ({ style: { width: "" } }));
    const table = {
      dataset: { globalColumnResizeTable: tableKey },
      style: { width: "" },
      headers,
      columns,
      closest: (sel) => (sel === ".table-wrap" ? wrapper : null),
      matches: (sel) => sel === "table[data-global-column-resize-table]",
      getBoundingClientRect: () => ({ width: parseFloat(table.style.width) || wrapper.clientWidth }),
    };
    return table;
  };

  let activeTable = null;
  const selectOne = (sel) => (sel === ".view.active" ? { kind: "view" } : null);
  const selectAll = (sel, root) => {
    if (root?.kind === "view" && sel === "table[data-global-column-resize-table]") return activeTable ? [activeTable] : [];
    if (root === activeTable && sel === "thead th") return activeTable.headers;
    if (root === activeTable && sel === "colgroup > col") return activeTable.columns;
    if (root?.kind === "header" && sel === ".global-column-resize-handle") return root.handles.filter((h) => h.isConnected);
    return [];
  };

  const factory = new Function(
    "state", "localStorage", "globalColumnWidthsByTable", "globalColumnResizeMinWidth", "$", "$$", "document", "window",
    `var globalColumnLayoutCache;
     var activeGlobalColumnResize = null;
     function persistFieldLayout() {}
     function ensureGlobalColumnResizeGuide() { return {}; }
     function synchronizeBugTableRowLineExtensions() {}
     function globalColumnWidthsStorageKey(tableKey) {${storageKeyBody}}
     function globalColumnWidthsForTable(tableKey) {${widthsForTableBody}}
     function saveGlobalColumnWidths(tableKey) {${saveWidthsBody}}
     function globalColumnKeyForHeader(header, index) {${columnKeyBody}}
     function synchronizeGlobalColumnResizeTableWidth(table, headers, widths) {${syncBody}}
     function initializeGlobalColumnResizers(root = document, { reuse = false } = {}) {${initBody}}
     function refitGlobalColumnResizers() {${refitBody}}
     return { globalColumnWidthsStorageKey, globalColumnWidthsForTable, saveGlobalColumnWidths, initializeGlobalColumnResizers, refitGlobalColumnResizers };`,
  );

  const api = factory(
    state,
    localStorage,
    globalColumnWidthsByTable,
    40,
    selectOne,
    selectAll,
    { createElement: () => createHandle() },
    { innerHeight: 900 },
  );

  return {
    ...api,
    stored,
    wrapper,
    globalColumnWidthsByTable,
    makeTable,
    setActiveTable(table) { activeTable = table; },
  };
}

test("stale pre-v261 case-review-v3 saved widths compact trailing 操作 to 114px and eliminate right-edge void", () => {
  const key = "global-table-column-widths:1:case-review-v3";
  const stale = {
    "column-0": 44, "column-1": 59, "column-2": 123, "column-3": 189, "column-4": 50,
    "column-5": 244, "column-6": 263, "column-7": 332, "column-8": 178, "column-9": 180,
  };
  const h = buildResizerHarness({ storedEntries: [[key, JSON.stringify(stale)]], wrapWidth: 1662 });
  const table = h.makeTable("case-review-v3", [
    ["", 44], ["序号", 72], ["模块", 116], ["测试点", 220], ["等级", 68],
    ["前置条件", 220], ["操作步骤", 220], ["预期结果", 220], ["备注", 220], ["操作", 114],
  ]);
  h.setActiveTable(table);

  h.initializeGlobalColumnResizers(table);

  assert.equal(table.headers[9].style.width, "114px", "bloated 操作 column must compact to 114px");
  assert.equal(table.columns[9].style.width, "114px", "colgroup slot must match 114px");
  assert.equal(table.headers[7].style.width, "398px", "freed 66px must expand widest flexible column (预期结果)");
  assert.equal(table.style.width, "1662px", "table must fill wrapper width with zero trailing void");

  const persisted = JSON.parse(h.stored.get(key));
  assert.equal(persisted["column-9"], 114);
  assert.equal(persisted["column-7"], 398);
  assert.equal(h.stored.get(`global-table-trailing-sync:v1:${key}`), "1");

  // Subsequent manual drag of 操作 to 156px must be respected on reload once synced.
  persisted["column-9"] = 156;
  h.stored.set(key, JSON.stringify(persisted));
  h.globalColumnWidthsByTable.clear();
  h.initializeGlobalColumnResizers(table);
  assert.equal(table.headers[9].style.width, "156px", "post-migration manual drag must be preserved");
});

test("stale saved widths from a narrower viewport also eliminate trailing corridor on fixed-action tables", () => {
  const key = "global-table-column-widths:1:system-users";
  const staleNarrow = {
    "column-0": 88, "column-1": 140, "column-2": 120, "column-3": 260,
    "column-4": 140, "column-5": 112, "column-6": 120,
  };
  const h = buildResizerHarness({ storedEntries: [[key, JSON.stringify(staleNarrow)]], wrapWidth: 1474 });
  const table = h.makeTable("system-users", [
    ["ID", 88], ["用户名", 200], ["姓名", 200], ["邮箱", 360], ["项目角色", 140], ["状态", 112], ["操作", 114],
  ]);
  h.setActiveTable(table);

  h.initializeGlobalColumnResizers(table);

  assert.equal(table.headers[6].style.width, "114px");
  assert.equal(table.style.width, "1474px", "stale narrow snapshot must expand to fill current wrapper width");
});

test("unsaved non-case-library tables re-measure cleanly when viewport widens instead of freezing old widths", () => {
  const h = buildResizerHarness({ wrapWidth: 1200 });
  const table = h.makeTable("case-review-v3", [
    ["", 44], ["序号", 72], ["模块", 116], ["测试点", 156], ["等级", 68],
    ["前置条件", 156], ["操作步骤", 156], ["预期结果", 156], ["备注", 162], ["操作", 114],
  ]);
  h.setActiveTable(table);

  h.initializeGlobalColumnResizers(table);
  assert.equal(table.style.width, "1200px");
  assert.equal(h.globalColumnWidthsForTable("case-review-v3").size, 0, "auto-measured widths must not pollute savedWidths");

  // Simulate user maximizing browser window: natural CSS widths expand to fill 1662px.
  h.wrapper.clientWidth = 1662;
  for (const idx of [3, 5, 6, 7, 8]) table.headers[idx].naturalWidth = idx === 8 ? 252 : 249;
  h.refitGlobalColumnResizers();

  assert.equal(table.style.width, "1662px", "refit must re-measure unsaved tables to fill widened viewport");
  assert.equal(table.headers[9].style.width, "114px");
});
