import { BUG_RICH_TEXT_MARKER, bugRichTextToPlainText } from "./bug-rich-text.js?v=20260908-format-draft-v16";

const INDENT = "";
const DEFAULT_PLACEHOLDERS = new Set(["系统按预期展示或处理", "当前行为不符合预期"]);
const NUMBERED_PREFIX = /^\d+[、．.]/;

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function isNumberedItemStart(chars, pos) {
  if (pos >= chars.length || !isDigit(chars[pos])) return false;
  if (pos > 0 && (isDigit(chars[pos - 1]) || chars[pos - 1] === "." || chars[pos - 1] === "．")) {
    return false;
  }
  let j = pos;
  while (j < chars.length && isDigit(chars[j])) j += 1;
  if (j >= chars.length) return false;
  const sep = chars[j];
  if (sep === "、" || sep === "．") return true;
  if (sep === ".") {
    // Avoid splitting version numbers or decimals like 1.8.0.0 or 3.5.
    return j + 1 >= chars.length || !isDigit(chars[j + 1]);
  }
  return false;
}

function hasNonWhitespaceBeforeOnLine(chars, pos) {
  for (let i = pos - 1; i >= 0; i -= 1) {
    if (chars[i] === "\n") return false;
    if (!/\s/.test(chars[i])) return true;
  }
  return false;
}

export function insertNewlinesBeforeNumberedItems(text) {
  const chars = Array.from(String(text ?? "").replace(/\r\n?/g, "\n"));
  let out = "";
  for (let i = 0; i < chars.length; i += 1) {
    if (isNumberedItemStart(chars, i) && hasNonWhitespaceBeforeOnLine(chars, i)) {
      out += "\n";
    }
    out += chars[i];
  }
  return out;
}

export function formatBugStructuredSectionLines(raw) {
  const plain = bugRichTextToPlainText(String(raw ?? "")).trim();
  if (!plain || DEFAULT_PLACEHOLDERS.has(plain)) {
    return [`${INDENT}1、`];
  }
  const split = insertNewlinesBeforeNumberedItems(plain);
  const lines = [];
  let nextIndex = 1;
  for (const part of split.split("\n")) {
    const line = part.trim();
    if (!line) continue;
    if (NUMBERED_PREFIX.test(line)) {
      lines.push(`${INDENT}${line}`);
    } else {
      lines.push(`${INDENT}${nextIndex}、${line}`);
    }
    nextIndex += 1;
  }
  return lines.length ? lines : [`${INDENT}1、`];
}

export function buildBugStructuredDescriptionHTML(bug = {}) {
  const sections = [];
  const preconditionPlain = bugRichTextToPlainText(String(bug?.precondition ?? "")).trim();
  if (preconditionPlain) {
    sections.push(["前置条件:", bug.precondition]);
  }
  sections.push(
    ["复现步骤:", bug?.reproduce_steps || ""],
    ["预期结果:", bug?.expected_result || ""],
    ["实际结果:", bug?.actual_result || ""],
  );
  const parts = [];
  sections.forEach(([heading, value], idx) => {
    if (idx > 0) parts.push("<p><br></p>");
    parts.push(`<p>${escapeHTML(heading)}</p>`);
    for (const line of formatBugStructuredSectionLines(value)) {
      parts.push(`<p>${escapeHTML(line)}</p>`);
    }
  });
  return `<div ${BUG_RICH_TEXT_MARKER}>${parts.join("")}</div>`;
}
