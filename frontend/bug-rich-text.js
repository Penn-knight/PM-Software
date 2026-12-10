export const BUG_RICH_TEXT_MARKER = 'data-pm-rich-text="1"';

const ALLOWED_ELEMENTS = new Set([
  "p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "u", "s",
  "ol", "ul", "li", "blockquote", "a", "span", "div",
]);
const BLOCK_ELEMENTS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ol", "ul", "li", "blockquote", "div"]);
const DANGEROUS_ELEMENTS = new Set([
  "script", "style", "iframe", "object", "embed", "svg", "math", "template",
]);
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const FONT_SIZES = new Set(["8px", "10px", "12px", "14px", "16px", "18px", "24px", "30px", "32px", "36px", "48px"]);
const LINE_HEIGHTS = new Set(["1", "1.1", "1.5", "2"]);
const FONT_FAMILY_OPTIONS = [
  ["Microsoft YaHei", "微软雅黑"],
  ["PingFang SC", "苹果苹方"],
  ["SimSun", "宋体"],
  ["FangSong", "仿宋体"],
  ["SimHei", "黑体"],
  ["Arial", "Arial"],
  ["Arial Black", "Arial Black"],
  ["Comic Sans MS", "Comic Sans MS"],
  ["Courier New", "Courier New"],
  ["Helvetica", "Helvetica"],
  ["Symbol", "Συμβολ"],
  ["Tahoma", "Tahoma"],
  ["Times New Roman", "Times New Roman"],
];
const FONT_FAMILIES = new Map([...FONT_FAMILY_OPTIONS, ["system-ui", "系统"]].map(([value]) => [value.toLowerCase(), value]));
const TEXT_ALIGNMENTS = new Set(["left", "center", "right"]);
const ALIGNABLE_BLOCK_ELEMENTS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "div"]);
const PARAGRAPH_OPTIONS = [
  ["h1", "标题1"], ["h2", "标题2"], ["h3", "标题3"],
  ["h4", "标题4"], ["h5", "标题5"], ["h6", "标题6"], ["p", "正文"],
];
const PARAGRAPH_VALUES = new Set(PARAGRAPH_OPTIONS.map(([value]) => value));
const TEXT_COLOR_PALETTE = [
  "#1f2937", "#334155", "#475569", "#64748b", "#94a3b8", "#cbd5e1", "#e2e8f0", "#000000",
  "#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#0f766e", "#246bfd", "#4f46e5", "#7c3aed",
  "#fecaca", "#fed7aa", "#fef3c7", "#dcfce7", "#ccfbf1", "#dbeafe", "#e0e7ff", "#f3e8ff",
  "#ef4444", "#f97316", "#facc15", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7",
  "#f87171", "#fb923c", "#fbbf24", "#4ade80", "#2dd4bf", "#60a5fa", "#818cf8", "#c084fc",
  "#b91c1c", "#c2410c", "#a16207", "#15803d", "#0d9488", "#1d4ed8", "#4338ca", "#6d28d9",
  "#7f1d1d", "#9a3412", "#854d0e", "#166534", "#115e59", "#1e3a8a", "#312e81", "#581c87",
];
const BACKGROUND_COLOR_BASE_PALETTE = [
  "#fff3bf", "#dbeafe", "#dcfce7", "#fee2e2", "#f3e8ff", "#fecaca", "#fed7aa", "#fef3c7",
  "#ffedd5", "#fef9c3", "#ecfccb", "#ccfbf1", "#cffafe", "#e0f2fe", "#e0e7ff", "#fae8ff",
  "#fde68a", "#bfdbfe", "#bbf7d0", "#fecdd3", "#ddd6fe", "#bae6fd", "#a7f3d0", "#f5d0fe",
];
const BACKGROUND_COLOR_PALETTE = [
  ...BACKGROUND_COLOR_BASE_PALETTE,
  ...TEXT_COLOR_PALETTE.filter((color) => !BACKGROUND_COLOR_BASE_PALETTE.includes(color)).slice(0, 32),
];
const TEXT_COLORS = new Set(TEXT_COLOR_PALETTE);
const BACKGROUND_COLORS = new Set(BACKGROUND_COLOR_PALETTE);
const CANONICAL_CSS_COLORS = new Map();
for (const color of [...TEXT_COLORS, ...BACKGROUND_COLORS]) {
  const red = Number.parseInt(color.slice(1, 3), 16);
  const green = Number.parseInt(color.slice(3, 5), 16);
  const blue = Number.parseInt(color.slice(5, 7), 16);
  CANONICAL_CSS_COLORS.set(color, color);
  CANONICAL_CSS_COLORS.set(`rgb(${red}, ${green}, ${blue})`, color);
  CANONICAL_CSS_COLORS.set(`rgb(${red},${green},${blue})`, color);
}
const MAX_MANAGED_DEPTH = 256;
const PARAGRAPH_CLOSING_START_ELEMENTS = new Set([
  "address", "article", "aside", "blockquote", "details", "dialog", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4",
  "h5", "h6", "header", "hgroup", "hr", "li", "main", "menu", "nav", "ol", "p",
  "pre", "search", "section", "table", "ul",
]);

function decodeCharacterReferences(value) {
  return String(value).replace(/&(?:#(x[0-9a-f]+|[0-9]+)|amp|lt|gt|quot|apos|nbsp);/gi, (reference, numeric) => {
    if (numeric) {
      const hexadecimal = numeric[0].toLowerCase() === "x";
      const codePoint = Number.parseInt(hexadecimal ? numeric.slice(1) : numeric, hexadecimal ? 16 : 10);
      if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        return "\ufffd";
      }
      return String.fromCodePoint(codePoint);
    }

    switch (reference.slice(1, -1).toLowerCase()) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "quot": return '"';
      case "apos": return "'";
      case "nbsp": return "\u00a0";
      default: return reference;
    }
  });
}

function escapeText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(value) {
  return escapeText(value).replaceAll("\u00a0", "&#160;");
}

function parseAttributes(source) {
  const attributes = [];
  let offset = 0;

  while (offset < source.length) {
    while (/\s/.test(source[offset] || "")) offset += 1;
    if (offset >= source.length || source[offset] === "/") break;

    const nameMatch = /^[^\s=/>]+/.exec(source.slice(offset));
    if (!nameMatch) {
      offset += 1;
      continue;
    }

    const name = nameMatch[0].toLowerCase();
    offset += nameMatch[0].length;
    while (/\s/.test(source[offset] || "")) offset += 1;

    let value = "";
    if (source[offset] === "=") {
      offset += 1;
      while (/\s/.test(source[offset] || "")) offset += 1;
      const quote = source[offset];
      if (quote === '"' || quote === "'") {
        offset += 1;
        const end = source.indexOf(quote, offset);
        if (end === -1) {
          value = source.slice(offset);
          offset = source.length;
        } else {
          value = source.slice(offset, end);
          offset = end + 1;
        }
      } else {
        const valueMatch = /^[^\s>]+/.exec(source.slice(offset));
        value = valueMatch?.[0] || "";
        offset += value.length;
      }
    }
    attributes.push({ name, value: decodeCharacterReferences(value) });
  }

  return attributes;
}

function readTag(source, start) {
  let quote = "";
  for (let offset = start + 1; offset < source.length; offset += 1) {
    const character = source[offset];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return { raw: source.slice(start, offset + 1), end: offset + 1 };
    }
  }
  return null;
}

function parseTag(raw) {
  if (/^<!--/.test(raw) || /^<![^-]/.test(raw) || /^<\?/.test(raw)) return { type: "ignored" };

  const endMatch = /^<\s*\/\s*([a-z][a-z0-9:-]*)[^>]*>$/i.exec(raw);
  if (endMatch) return { type: "end", name: endMatch[1].toLowerCase() };

  const startMatch = /^<\s*([a-z][a-z0-9:-]*)([\s\S]*?)>$/i.exec(raw);
  if (!startMatch) return null;
  const tail = startMatch[2];
  return {
    type: "start",
    name: startMatch[1].toLowerCase(),
    attributes: parseAttributes(tail.replace(/\/\s*$/, "")),
    selfClosing: /\/\s*$/.test(tail),
  };
}

function parseFragment(source) {
  const documentNode = { type: "document", children: [] };
  const stack = [{ name: "#document", node: documentNode, dropped: false }];
  let offset = 0;

  const append = (node) => {
    const parent = stack.at(-1);
    if (!parent.dropped) parent.node.children.push(node);
  };

  const closeStackAt = (index) => {
    for (let cursor = stack.length - 1; cursor >= index; cursor -= 1) {
      if (stack[cursor].node.type === "element") stack[cursor].node.closed = true;
    }
    stack.length = index;
  };

  const closeOpenParagraph = (nextName) => {
    if (!PARAGRAPH_CLOSING_START_ELEMENTS.has(nextName)) return;
    for (let index = stack.length - 1; index > 0; index -= 1) {
      if (stack[index].name === "p") {
        closeStackAt(index);
        return;
      }
    }
  };

  const closeOpenListItem = () => {
    let listBoundary = 0;
    for (let index = stack.length - 1; index > 0; index -= 1) {
      if (stack[index].name === "ul" || stack[index].name === "ol") {
        listBoundary = index;
        break;
      }
    }
    for (let index = stack.length - 1; index > listBoundary; index -= 1) {
      if (stack[index].name === "li") {
        closeStackAt(index);
        return;
      }
    }
  };

  while (offset < source.length) {
    const tagStart = source.indexOf("<", offset);
    if (tagStart === -1) {
      if (offset < source.length) append({ type: "text", value: decodeCharacterReferences(source.slice(offset)) });
      break;
    }
    if (tagStart > offset) append({ type: "text", value: decodeCharacterReferences(source.slice(offset, tagStart)) });

    if (source.startsWith("<!--", tagStart)) {
      const commentEnd = source.indexOf("-->", tagStart + 4);
      if (commentEnd === -1) break;
      offset = commentEnd + 3;
      continue;
    }

    const token = readTag(source, tagStart);
    if (!token) {
      append({ type: "text", value: "<" });
      offset = tagStart + 1;
      continue;
    }
    const tag = parseTag(token.raw);
    if (!tag) {
      append({ type: "text", value: decodeCharacterReferences(token.raw) });
    } else if (tag.type === "start") {
      let parentDropped = stack.at(-1).dropped;
      if (!parentDropped) {
        closeOpenParagraph(tag.name);
        if (tag.name === "li") closeOpenListItem();
        parentDropped = stack.at(-1).dropped;
      }
      const dangerous = DANGEROUS_ELEMENTS.has(tag.name);
      const node = dangerous
        ? { type: "dangerous", name: tag.name, children: [] }
        : { type: "element", name: tag.name, attributes: tag.attributes, children: [], closed: tag.selfClosing || VOID_ELEMENTS.has(tag.name) };
      if (!parentDropped) append(node);
      if (dangerous || (!tag.selfClosing && !VOID_ELEMENTS.has(tag.name))) {
        if (stack.length > MAX_MANAGED_DEPTH) return null;
        stack.push({ name: tag.name, node, dropped: parentDropped || dangerous });
      }
    } else if (tag.type === "end") {
      let match = -1;
      let boundary = 1;
      if (stack.at(-1).dropped) {
        for (let index = stack.length - 1; index > 0; index -= 1) {
          if (stack[index].node.type === "dangerous") {
            boundary = index;
            break;
          }
        }
      }
      for (let index = stack.length - 1; index >= boundary; index -= 1) {
        if (stack[index].name === tag.name) {
          match = index;
          break;
        }
      }
      if (match !== -1) {
        if (stack[match].node.type === "element") stack[match].node.closed = true;
        stack.length = match;
      }
    }
    offset = token.end;
  }

  return documentNode;
}

function attributeValues(node, name) {
  return node.attributes.filter((attribute) => attribute.name === name).map((attribute) => attribute.value);
}

function containsNestedMarker(node) {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (attributeValues(child, "data-pm-rich-text").length > 0 || containsNestedMarker(child)) return true;
  }
  return false;
}

function managedRoot(value) {
  const parsed = parseFragment(value);
  if (!parsed) return null;
  const meaningful = parsed.children.filter((node) => node.type !== "text" || node.value.trim() !== "");
  if (meaningful.length !== 1) return null;

  const root = meaningful[0];
  if (root.type !== "element" || root.name !== "div" || !root.closed) return null;
  const markers = attributeValues(root, "data-pm-rich-text");
  if (markers.length !== 1 || markers[0] !== "1" || containsNestedMarker(root)) return null;
  return root;
}

function safeStyle(node) {
  const styleAttribute = node.attributes.find((attribute) => attribute.name === "style");
  if (!styleAttribute) return "";

  const declarations = new Map();
  for (const declaration of styleAttribute.value.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator === -1) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim().toLowerCase();
    declarations.set(property, value);
  }

  const kept = [];
  if (node.name === "span" || ALIGNABLE_BLOCK_ELEMENTS.has(node.name)) {
    if (FONT_SIZES.has(declarations.get("font-size"))) kept.push(`font-size:${declarations.get("font-size")}`);
    if (LINE_HEIGHTS.has(declarations.get("line-height"))) kept.push(`line-height:${declarations.get("line-height")}`);
    const fontFamily = FONT_FAMILIES.get(declarations.get("font-family"));
    if (fontFamily) kept.push(`font-family:${fontFamily}`);
    const textColor = CANONICAL_CSS_COLORS.get(declarations.get("color"));
    const backgroundColor = CANONICAL_CSS_COLORS.get(declarations.get("background-color"));
    if (TEXT_COLORS.has(textColor)) kept.push(`color:${textColor}`);
    if (BACKGROUND_COLORS.has(backgroundColor)) kept.push(`background-color:${backgroundColor}`);
  }
  if (ALIGNABLE_BLOCK_ELEMENTS.has(node.name) && TEXT_ALIGNMENTS.has(declarations.get("text-align"))) {
    kept.push(`text-align:${declarations.get("text-align")}`);
  }
  return kept.join(";");
}

function normalizeHttpUrl(value) {
  const href = String(value ?? "").trim();
  if (!href || !/^https?:\/\//i.test(href)) return "";
  try {
    const parsed = new URL(href);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function safeHref(node) {
  return normalizeHttpUrl(node.attributes.find((attribute) => attribute.name === "href")?.value);
}

function serializeChildren(node) {
  return node.children.map(serializeNode).join("");
}

function serializeNode(node) {
  if (node.type === "text") return escapeText(node.value);
  if (node.type === "dangerous") return "";

  const content = serializeChildren(node);
  if (!ALLOWED_ELEMENTS.has(node.name)) return content;
  if (node.name === "br") return "<br>";
  if (node.name === "a") {
    const href = safeHref(node);
    return href
      ? `<a href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${content}</a>`
      : content;
  }
  const style = safeStyle(node);
  if (node.name === "span") {
    return style ? `<span style="${style}">${content}</span>` : `<span>${content}</span>`;
  }
  if (ALIGNABLE_BLOCK_ELEMENTS.has(node.name) && style) return `<${node.name} style="${style}">${content}</${node.name}>`;
  return `<${node.name}>${content}</${node.name}>`;
}

function legacyRichText(value) {
  const lines = String(value ?? "").replace(/\r\n?/g, "\n").split("\n");
  return `<div ${BUG_RICH_TEXT_MARKER}>${lines.map((line) => `<p>${escapeText(line)}</p>`).join("")}</div>`;
}

export function normalizeBugRichText(value) {
  const source = String(value ?? "");
  const root = managedRoot(source);
  if (!root) return legacyRichText(source);
  return `<div ${BUG_RICH_TEXT_MARKER}>${serializeChildren(root)}</div>`;
}

function collectPlainText(node, output) {
  if (node.type === "text") {
    output.push(node.value);
    return;
  }
  if (node.type === "dangerous") return;
  if (node.name === "br") {
    output.push("\n");
    return;
  }

  const block = BLOCK_ELEMENTS.has(node.name);
  if (block && output.length > 0 && !output.at(-1).endsWith("\n")) output.push("\n");
  for (const child of node.children) collectPlainText(child, output);
  if (block && output.length > 0 && !output.at(-1).endsWith("\n")) output.push("\n");
}

export function bugRichTextToPlainText(value) {
  const source = String(value ?? "");
  const root = managedRoot(source);
  if (!root) return source.replace(/\r\n?/g, "\n");

  const output = [];
  for (const child of root.children) collectPlainText(child, output);
  return output.join("").replace(/\n{2,}/g, "\n").replace(/^\n|\n$/g, "");
}

const COMMAND_ACTIONS = new Map([
  ["undo", ["undo"]],
  ["redo", ["redo"]],
  ["bold", ["bold"]],
  ["italic", ["italic"]],
  ["underline", ["underline"]],
  ["strike", ["strikeThrough"]],
  ["ordered-list", ["insertOrderedList"]],
  ["unordered-list", ["insertUnorderedList"]],
  ["task-list", ["insertText", "☐ "]],
  ["multilevel-list", ["insertOrderedList"]],
  ["outdent", ["outdent"]],
  ["indent", ["indent"]],
  ["quote", ["formatBlock", "blockquote"]],
  ["align-left", ["justifyLeft"]],
  ["align-center", ["justifyCenter"]],
  ["align-right", ["justifyRight"]],
]);

export function applyBugRichTextCommand(action, value, dependencies) {
  let mutation;
  let mutationDependency;

  if (action === "paragraph" && PARAGRAPH_VALUES.has(value)) {
    mutationDependency = "execCommand";
    mutation = () => dependencies.execCommand("formatBlock", value);
  } else if (COMMAND_ACTIONS.has(action)) {
    const [command, commandValue] = COMMAND_ACTIONS.get(action);
    mutationDependency = "execCommand";
    mutation = () => dependencies.execCommand(command, commandValue);
  } else if (action === "font-size" && FONT_SIZES.has(value)) {
    mutationDependency = "applyStyle";
    mutation = () => dependencies.applyStyle("font-size", value);
  } else if (action === "line-height" && LINE_HEIGHTS.has(value)) {
    mutationDependency = "applyStyle";
    mutation = () => dependencies.applyStyle("line-height", value);
  } else if (action === "font-family" && FONT_FAMILIES.has(String(value || "").toLowerCase())) {
    mutationDependency = "applyStyle";
    mutation = () => dependencies.applyStyle("font-family", FONT_FAMILIES.get(String(value).toLowerCase()));
  } else if (action === "text-color" && TEXT_COLORS.has(value)) {
    mutationDependency = "applyStyle";
    mutation = () => dependencies.applyStyle("color", value);
  } else if (action === "highlight" && (value === "" || BACKGROUND_COLORS.has(value))) {
    mutationDependency = "applyStyle";
    mutation = () => dependencies.applyStyle("background-color", value);
  } else if (action === "link") {
    const href = normalizeHttpUrl(value);
    if (!href) return false;
    mutationDependency = "applyLink";
    mutation = () => dependencies.applyLink(href);
  } else if (action === "clear") {
    mutationDependency = "clearFormatting";
    mutation = () => dependencies.clearFormatting();
  } else if (action === "fullscreen") {
    mutationDependency = "toggleFullscreen";
    mutation = () => dependencies.toggleFullscreen();
  } else {
    return false;
  }

  const requiredDependencies = ["restoreSelection", mutationDependency, "sync", "focus"];
  if (!dependencies || requiredDependencies.some((name) => typeof dependencies[name] !== "function")) return false;

  dependencies.restoreSelection();
  mutation();
  dependencies.sync();
  dependencies.focus();
  return true;
}

const TOOLBAR_MARKUP = {
  chevron: '<svg class="bug-rich-text-trigger-chevron" viewBox="0 0 10 8" aria-hidden="true"><path d="m2 3 3 3 3-3"/></svg>',
  underline: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M5.5 3.5v5a3.5 3.5 0 0 0 7 0v-5M4 14.5h10"/></svg>',
  strike: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M12.7 5.2c-.7-1-1.8-1.5-3.2-1.5-2 0-3.3.9-3.3 2.3 0 1.2 1.3 1.8 3.4 2.2 2 .4 3.2 1 3.2 2.4 0 1.6-1.5 2.5-3.5 2.5-1.6 0-2.9-.5-3.7-1.6M3.8 8.5h10.4"/></svg>',
  textColor: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5.5 12.5 3.3-9h.5l3.3 9M6.8 9h4.4"/><path class="bug-rich-text-icon-accent" d="M4 15h10"/></svg>',
  highlight: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="m4 12.7 6.8-6.8 3.3 3.3-6.8 6.8-3 .5zM10.8 5.9 12 4.7a1.2 1.2 0 0 1 1.7 0l.9.9a1.2 1.2 0 0 1 0 1.7l-.5.5"/><path class="bug-rich-text-icon-accent" d="M3.5 16h10"/></svg>',
  orderedList: '<svg viewBox="0 0 22 18" aria-hidden="true"><path d="M7 4h8M7 9h8M7 14h8"/><text x="1" y="5">1</text><text x="1" y="10">2</text><text x="1" y="15">3</text><path d="m18 7 2 2 2-2"/></svg>',
  unorderedList: '<svg viewBox="0 0 22 18" aria-hidden="true"><circle cx="2.5" cy="4" r=".8"/><circle cx="2.5" cy="9" r=".8"/><circle cx="2.5" cy="14" r=".8"/><path d="M7 4h8M7 9h8M7 14h8m3-7 2 2 2-2"/></svg>',
  taskList: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="1.5"/><path d="m6 9 2 2 4-5"/></svg>',
  alignment: '<svg viewBox="0 0 22 18" aria-hidden="true"><path d="M2 4h12M2 8h9M2 12h12M2 16h8m8-9 2 2 2-2"/></svg>',
  alignLeft: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4h12M3 8h8M3 12h12M3 16h8"/></svg>',
  alignCenter: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4h12M5 8h8M3 12h12M5 16h8"/></svg>',
  alignRight: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4h12M7 8h8M3 12h12M7 16h8"/></svg>',
  outdent: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M8 4h7M8 8h7M8 12h7M8 16h7M6 7 3 9l3 2"/></svg>',
  indent: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4h7M3 8h7M3 12h7M3 16h7m2-9 3 2-3 2"/></svg>',
};

const TOOLBAR_CONTROLS = [
  { kind: "button", action: "undo", label: "撤销", text: "↶", hidden: true },
  { kind: "button", action: "redo", label: "重做", text: "↷", hidden: true },
  { kind: "button", action: "clear", label: "清除格式", text: "⌫", hidden: true },
  {
    kind: "paragraph-picker",
    action: "paragraph",
    label: "段落样式",
    defaultValue: "p",
    options: PARAGRAPH_OPTIONS,
  },
  {
    kind: "font-picker",
    action: "font-family",
    label: "字体",
    defaultValue: "SimHei",
    dividerBefore: 5,
    options: FONT_FAMILY_OPTIONS,
    groupStart: true,
  },
  {
    kind: "font-size-picker",
    action: "font-size",
    label: "字号",
    defaultValue: "12px",
    options: [...FONT_SIZES].map((value) => [value, value.replace("px", "")]),
    groupStart: true,
  },
  { kind: "button", action: "bold", label: "加粗", text: "B", groupStart: true },
  { kind: "button", action: "italic", label: "斜体", text: "I" },
  { kind: "button", action: "underline", label: "下划线", markup: TOOLBAR_MARKUP.underline },
  { kind: "button", action: "strike", label: "删除线", markup: TOOLBAR_MARKUP.strike },
  {
    kind: "color-picker",
    action: "text-color",
    label: "文字颜色",
    markup: TOOLBAR_MARKUP.textColor + TOOLBAR_MARKUP.chevron,
    defaultValue: "#ef4444",
    options: TEXT_COLOR_PALETTE.map((value) => [value, value]),
    groupStart: true,
  },
  {
    kind: "color-picker",
    action: "highlight",
    label: "高亮颜色",
    markup: TOOLBAR_MARKUP.highlight + TOOLBAR_MARKUP.chevron,
    defaultValue: "#fff3bf",
    options: [["", "清除高亮"], ...BACKGROUND_COLOR_PALETTE.map((value) => [value, value])],
  },
  { kind: "button", action: "ordered-list", label: "有序列表", markup: TOOLBAR_MARKUP.orderedList, groupStart: true },
  { kind: "button", action: "unordered-list", label: "无序列表", markup: TOOLBAR_MARKUP.unorderedList },
  { kind: "button", action: "quote", label: "引用", text: "❝", hidden: true },
  { kind: "button", action: "task-list", label: "任务列表", markup: TOOLBAR_MARKUP.taskList, groupStart: true },
  { kind: "button", action: "align-left", label: "左对齐", markup: TOOLBAR_MARKUP.alignLeft, groupStart: true },
  { kind: "button", action: "align-center", label: "居中对齐", markup: TOOLBAR_MARKUP.alignCenter },
  { kind: "button", action: "align-right", label: "右对齐", markup: TOOLBAR_MARKUP.alignRight },
];
let richTextEditorId = 0;
const TOGGLE_ACTIONS = new Set([
  "bold", "italic", "underline", "strike",
  "ordered-list", "unordered-list", "quote", "fullscreen",
]);
const ACTIVE_ELEMENT_ACTIONS = new Map([
  ["strong", "bold"],
  ["em", "italic"],
  ["u", "underline"],
  ["s", "strike"],
  ["ol", "ordered-list"],
  ["ul", "unordered-list"],
  ["blockquote", "quote"],
]);
const ALIGNMENT_BLOCK_NAMES = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "div"]);

function managedInnerHtml(value) {
  const prefix = `<div ${BUG_RICH_TEXT_MARKER}>`;
  return value.slice(prefix.length, -"</div>".length);
}

export function createBugRichTextEditor({
  host,
  input,
  label = "富文本编辑器",
  documentRef,
  promptForLink,
}) {
  const doc = documentRef
    || host?.ownerDocument
    || (typeof document === "undefined" ? null : document);
  if (!host || !input || !doc) throw new TypeError("host, input, and document are required");

  const toolbar = host.querySelector("[data-bug-rich-text-toolbar]");
  const editable = host.querySelector("[data-bug-rich-text-editable]");
  if (!toolbar || !editable) throw new TypeError("rich-text host is missing its toolbar or editable element");

  const listeners = [];
  const controls = [];
  let savedRange = null;
  let fullscreen = false;
  let destroyed = false;
  let composing = false;
  const editorId = ++richTextEditorId;

  const listen = (target, type, listener, options) => {
    target.addEventListener(type, listener, options);
    listeners.push([target, type, listener, options]);
  };

  const focus = () => editable.focus();

  const controlledValue = () => normalizeBugRichText(`<div ${BUG_RICH_TEXT_MARKER}>${editable.innerHTML}</div>`);

  const syncHidden = () => {
    const normalized = controlledValue();
    input.value = normalized;
    return normalized;
  };

  const sanitizeAndSync = () => {
    if (composing) return syncHidden();
    const normalized = controlledValue();
    const safeInner = managedInnerHtml(normalized);
    if (editable.innerHTML !== safeInner) {
      const bookmark = captureSelectionBookmark();
      editable.innerHTML = safeInner;
      if (bookmark) restoreSelectionBookmark(bookmark);
      else savedRange = null;
    }
    input.value = normalized;
    return normalized;
  };

  const ownsRange = (range) => {
    const container = range?.commonAncestorContainer;
    return Boolean(container && (container === editable || editable.contains(container)));
  };

  const saveSelection = () => {
    const selection = doc.getSelection?.();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (ownsRange(range)) {
      savedRange = range.cloneRange();
      updateToolbarState(range);
    }
  };

  const restoreSelection = () => {
    if (!savedRange) return;
    const selection = doc.getSelection?.();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(savedRange.cloneRange());
  };

  const nodeText = (node) => {
    if (node.nodeType === 3) return String(node.nodeValue ?? "");
    if (node.tagName?.toLowerCase() === "br") return "\n";
    return [...node.childNodes].map(nodeText).join("");
  };

  const nodeTextLength = (node) => nodeText(node).length;

  const textOffsetAtBoundary = (container, offset) => {
    let total = 0;
    let found = false;
    const visit = (node) => {
      if (found) return;
      if (node === container) {
        if (node.nodeType === 3) {
          total += Math.max(0, Math.min(Number.isInteger(offset) ? offset : 0, String(node.nodeValue ?? "").length));
        } else {
          const limit = Math.max(0, Math.min(Number.isInteger(offset) ? offset : 0, node.childNodes.length));
          for (let index = 0; index < limit; index += 1) total += nodeTextLength(node.childNodes[index]);
        }
        found = true;
        return;
      }
      if (node.nodeType === 3 || node.tagName?.toLowerCase() === "br") {
        total += nodeTextLength(node);
        return;
      }
      for (const child of node.childNodes) visit(child);
    };
    visit(editable);
    return found ? total : null;
  };

  const formatContextAt = (node) => {
    const context = [];
    let element = node?.nodeType === 1 ? node : node?.parentElement;
    while (element && element !== editable) {
      const action = ACTIVE_ELEMENT_ACTIONS.get(element.tagName?.toLowerCase());
      if (action) context.push(action);
      element = element.parentElement;
    }
    return context.sort();
  };

  const boundaryDescriptor = (container, offset) => {
    let affinity = "inside";
    if (container?.nodeType === 3) {
      const length = String(container.nodeValue ?? "").length;
      if (offset === 0) affinity = "forward";
      else if (offset === length) affinity = "backward";
    } else if (container) {
      if (offset === 0) affinity = "forward";
      else if (offset === container.childNodes.length) affinity = "backward";
    }
    return { affinity, context: formatContextAt(container) };
  };

  const captureSelectionBookmark = () => {
    const range = selectedRange();
    if (!range) return null;
    const start = textOffsetAtBoundary(range.startContainer, range.startOffset);
    const end = textOffsetAtBoundary(range.endContainer, range.endOffset);
    if (start === null || end === null) return null;
    const text = nodeText(editable);
    return {
      start,
      end,
      collapsed: range.collapsed,
      startBoundary: boundaryDescriptor(range.startContainer, range.startOffset),
      endBoundary: boundaryDescriptor(range.endContainer, range.endOffset),
      selected: text.slice(start, end),
      before: text.slice(Math.max(0, start - 48), start),
      after: text.slice(end, end + 48),
    };
  };

  const matchingPrefixLength = (left, right) => {
    const limit = Math.min(left.length, right.length);
    let length = 0;
    while (length < limit && left[length] === right[length]) length += 1;
    return length;
  };

  const matchingSuffixLength = (left, right) => matchingPrefixLength([...left].reverse().join(""), [...right].reverse().join(""));

  const restoredTextOffsets = (bookmark, text) => {
    if (bookmark.selected) {
      let bestIndex = -1;
      let bestScore = -1;
      for (let index = text.indexOf(bookmark.selected); index !== -1; index = text.indexOf(bookmark.selected, index + 1)) {
        const score = matchingSuffixLength(bookmark.before, text.slice(0, index))
          + matchingPrefixLength(bookmark.after, text.slice(index + bookmark.selected.length));
        if (score > bestScore) {
          bestIndex = index;
          bestScore = score;
        }
      }
      if (bestIndex !== -1) return [bestIndex, bestIndex + bookmark.selected.length];
    }
    if (bookmark.after) {
      const afterIndex = text.indexOf(bookmark.after);
      if (afterIndex !== -1) return [afterIndex, afterIndex];
    }
    if (bookmark.before) {
      const beforeIndex = text.lastIndexOf(bookmark.before);
      if (beforeIndex !== -1) {
        const offset = beforeIndex + bookmark.before.length;
        return [offset, offset];
      }
    }
    const fallback = Math.max(0, Math.min(bookmark.start, text.length));
    return [fallback, fallback];
  };

  const boundaryCandidatesAtTextOffset = (offset) => {
    const segments = [];
    const collect = (node) => {
      if (node.nodeType === 3) segments.push({ type: "text", node });
      else if (node.tagName?.toLowerCase() === "br") segments.push({ type: "br", node });
      else for (const child of node.childNodes) collect(child);
    };
    collect(editable);
    if (segments.length === 0) {
      return [{ node: editable, offset: 0, affinity: "inside", context: [], order: 0 }];
    }
    const candidates = [];
    let consumed = 0;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      const node = segment.node;
      if (segment.type === "br") {
        const childIndex = [...node.parentNode.childNodes].indexOf(node);
        if (offset === consumed) {
          candidates.push({
            node: node.parentNode,
            offset: childIndex,
            affinity: "forward",
            context: formatContextAt(node.parentNode),
            order: index * 2,
          });
        }
        consumed += 1;
        if (offset === consumed) {
          candidates.push({
            node: node.parentNode,
            offset: childIndex + 1,
            affinity: "backward",
            context: formatContextAt(node.parentNode),
            order: index * 2 + 1,
          });
        }
        continue;
      }
      const length = String(node.nodeValue ?? "").length;
      const end = consumed + length;
      if (offset >= consumed && offset <= end) {
        const nodeOffset = Math.max(0, offset - consumed);
        candidates.push({
          node,
          offset: nodeOffset,
          affinity: nodeOffset === 0 ? "forward" : nodeOffset === length ? "backward" : "inside",
          context: formatContextAt(node),
          order: index * 2 + (nodeOffset === length ? 1 : 0),
        });
      }
      consumed = end;
    }
    if (candidates.length > 0) return candidates;
    const last = segments.at(-1).node;
    if (last.nodeType === 3) {
      return [{
        node: last,
        offset: String(last.nodeValue ?? "").length,
        affinity: "backward",
        context: formatContextAt(last),
        order: segments.length * 2,
      }];
    }
    const childIndex = [...last.parentNode.childNodes].indexOf(last);
    return [{
      node: last.parentNode,
      offset: childIndex + 1,
      affinity: "backward",
      context: formatContextAt(last.parentNode),
      order: segments.length * 2,
    }];
  };

  const boundaryAtTextOffset = (offset, descriptor, preferNext) => {
    const candidates = boundaryCandidatesAtTextOffset(offset);
    const contextKey = descriptor?.context?.join("|") ?? "";
    let best = candidates[0];
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const candidate of candidates) {
      let score = candidate.context.join("|") === contextKey ? 100 : 0;
      if (candidate.affinity === descriptor?.affinity) score += 10;
      score += preferNext ? candidate.order / 1000 : -candidate.order / 1000;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    return [best.node, best.offset];
  };

  const restoreSelectionBookmark = (bookmark) => {
    const selection = doc.getSelection?.();
    const fail = () => {
      savedRange = null;
      selection?.removeAllRanges?.();
      return false;
    };
    if (!selection || typeof doc.createRange !== "function") return fail();
    const [startOffset, endOffset] = restoredTextOffsets(bookmark, nodeText(editable));
    const [startNode, startNodeOffset] = boundaryAtTextOffset(startOffset, bookmark.startBoundary, true);
    if (!startNode) return fail();
    const range = doc.createRange();
    try {
      range.setStart(startNode, startNodeOffset);
      if (bookmark.collapsed) {
        range.collapse(true);
      } else {
        const [endNode, endNodeOffset] = boundaryAtTextOffset(endOffset, bookmark.endBoundary, false);
        if (!endNode) return fail();
        range.setEnd(endNode, endNodeOffset);
      }
    } catch {
      return fail();
    }
    selection.removeAllRanges();
    selection.addRange(range);
    savedRange = range.cloneRange();
    updateToolbarState(range);
    return true;
  };

  const selectedRange = () => {
    const selection = doc.getSelection?.();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return ownsRange(range) ? range : null;
  };

  const surroundRange = (range, wrapper) => {
    const wasCollapsed = range.collapsed;
    if (wasCollapsed) {
      wrapper.appendChild(doc.createTextNode(""));
      range.insertNode(wrapper);
    } else {
      try {
        range.surroundContents(wrapper);
      } catch {
        const fragment = range.extractContents();
        wrapper.appendChild(fragment);
        range.insertNode(wrapper);
      }
    }
    range.selectNodeContents(wrapper);
    if (wasCollapsed) range.collapse(true);
    const selection = doc.getSelection?.();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    savedRange = range.cloneRange();
  };

  const inlineCommandElements = new Map([
    ["bold", "strong"],
    ["italic", "em"],
    ["underline", "u"],
    ["strikeThrough", "s"],
  ]);

  const closestInlineElement = (range, elementName) => {
    let element = range.commonAncestorContainer;
    if (element?.nodeType !== 1) element = element?.parentElement;
    while (element && element !== editable) {
      if (element.tagName?.toLowerCase() === elementName) return element;
      element = element.parentElement;
    }
    return null;
  };

  const hasInlineContent = (element) => [...element.childNodes].some((node) => node.nodeType !== 3 || node.nodeValue !== "");

  const removeInlineFromRange = (element, range) => {
    const parent = element.parentNode;
    if (!parent) return;
    const collapsed = range.collapsed;
    const selected = collapsed ? null : range.extractContents();
    const marker = doc.createTextNode("");
    range.insertNode(marker);

    const before = element.cloneNode(false);
    const after = element.cloneNode(false);
    while (element.firstChild && element.firstChild !== marker) before.appendChild(element.firstChild);
    if (marker.parentNode === element) element.removeChild(marker);
    while (element.firstChild) after.appendChild(element.firstChild);

    if (hasInlineContent(before)) parent.insertBefore(before, element);
    const selectedNodes = selected ? [...selected.childNodes] : [marker];
    for (const node of selectedNodes) parent.insertBefore(node, element);
    if (hasInlineContent(after)) parent.insertBefore(after, element);
    parent.removeChild(element);

    if (collapsed) {
      range.selectNodeContents(marker);
      range.collapse(true);
    } else if (selectedNodes.length > 0) {
      range.setStartBefore(selectedNodes[0]);
      range.setEndAfter(selectedNodes.at(-1));
    }
    const selection = doc.getSelection?.();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    savedRange = range.cloneRange();
  };

  const execCommand = (command, value) => {
    const elementName = inlineCommandElements.get(command);
    if (!elementName) {
      try {
        return doc.execCommand?.(command, false, value) === true;
      } catch {
        return false;
      }
    }
    const range = selectedRange();
    if (!range) return false;
    const existing = closestInlineElement(range, elementName);
    if (existing) {
      removeInlineFromRange(existing, range);
      return true;
    }
    surroundRange(range, doc.createElement(elementName));
    return true;
  };

  const removeStyleFromSelection = (property) => {
    const range = selectedRange();
    if (!range) return;
    for (const span of editable.querySelectorAll("span")) {
      let intersects = false;
      try {
        intersects = typeof range.intersectsNode === "function" && range.intersectsNode(span);
      } catch {
        intersects = false;
      }
      if (intersects) span.style.removeProperty(property);
    }
  };

  const applyStyle = (property, value) => {
    if (!value) {
      removeStyleFromSelection(property);
      return;
    }
    const range = selectedRange();
    if (!range) return;
    const span = doc.createElement("span");
    span.setAttribute("style", `${property}:${value}`);
    surroundRange(range, span);
    // Only the selected fragment is inside this wrapper; leave surrounding text intact.
    for (const descendant of span.querySelectorAll("[style]")) {
      descendant.style.removeProperty(property);
      if (!descendant.getAttribute("style")) descendant.removeAttribute("style");
    }
  };

  const applyLink = (href) => {
    const range = selectedRange();
    if (!range) return;
    const anchor = doc.createElement("a");
    anchor.setAttribute("href", href);
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
    if (range.collapsed) anchor.appendChild(doc.createTextNode(href));
    surroundRange(range, anchor);
  };

  const clearFormatting = () => {
    execCommand("removeFormat");
    execCommand("unlink");
  };

  const fullscreenControl = () => controls.find((control) => control.getAttribute("data-rich-text-action") === "fullscreen");

  const activeActionsAt = (node) => {
    const active = new Set();
    let element = node?.nodeType === 1 ? node : node?.parentElement;
    while (element && element !== editable) {
      const action = ACTIVE_ELEMENT_ACTIONS.get(element.tagName?.toLowerCase());
      if (action) active.add(action);
      element = element.parentElement;
    }
    return active;
  };

  const closestAlignmentBlock = (node) => {
    let element = node?.nodeType === 1 ? node : node?.parentElement;
    while (element && element !== editable) {
      if (ALIGNMENT_BLOCK_NAMES.has(element.tagName?.toLowerCase())) return element;
      element = element.parentElement;
    }
    return null;
  };

  const alignmentForBlock = (element) => {
    const value = element?.style?.getPropertyValue?.("text-align")
      || element?.style?.textAlign
      || element?.getAttribute?.("align")
      || (element ? doc.defaultView?.getComputedStyle?.(element)?.textAlign : "")
      || "";
    const normalized = String(value).trim().toLowerCase();
    if (normalized === "center" || normalized === "-webkit-center") return "align-center";
    if (normalized === "right" || normalized === "end") return "align-right";
    return "align-left";
  };

  const activeAlignmentForRange = (range) => {
    if (!range || !ownsRange(range)) return "align-left";
    const blocks = new Set();
    const addBlock = (node) => {
      const block = closestAlignmentBlock(node);
      if (block) blocks.add(block);
    };
    addBlock(range.startContainer);
    addBlock(range.endContainer);
    if (!range.collapsed && typeof range.intersectsNode === "function") {
      const visit = (node) => {
        const children = node.childNodes || node.children || [];
        if (node !== editable && (node.nodeType === 3 || children.length === 0)) {
          try {
            if (range.intersectsNode(node)) addBlock(node);
          } catch {
            // Ignore browser boundary errors and retain the endpoint blocks.
          }
        }
        for (const child of children) {
          visit(child);
        }
      };
      visit(editable);
    }
    if (blocks.size === 0) return "align-left";
    const alignments = new Set([...blocks].map(alignmentForBlock));
    return alignments.size === 1 ? alignments.values().next().value : "";
  };

  const updateToolbarState = (range = selectedRange()) => {
    const start = range && ownsRange(range) ? activeActionsAt(range.startContainer) : new Set();
    const end = range && ownsRange(range) ? activeActionsAt(range.endContainer) : new Set();
    for (const control of controls) {
      const action = control.getAttribute("data-rich-text-action");
      if (!TOGGLE_ACTIONS.has(action)) continue;
      const active = action === "fullscreen" ? fullscreen : start.has(action) && end.has(action);
      control.setAttribute("aria-pressed", String(active));
    }
    const alignment = activeAlignmentForRange(range);
    for (const control of controls) {
      const action = control.getAttribute("data-rich-text-action");
      if (action?.startsWith("align-")) {
        control.setAttribute("aria-pressed", String(action === alignment));
      }
    }
  };

  const setFullscreen = (nextValue) => {
    fullscreen = Boolean(nextValue);
    host.classList.toggle("bug-rich-text--fullscreen", fullscreen);
    fullscreenControl()?.setAttribute("aria-expanded", String(fullscreen));
    updateToolbarState();
  };

  const toggleFullscreen = () => setFullscreen(!fullscreen);
  const leaveFullscreen = (restoreEditor) => {
    setFullscreen(false);
    if (restoreEditor) {
      restoreSelection();
      focus();
      updateToolbarState();
    }
  };
  const exitFullscreen = () => leaveFullscreen(true);

  const dependencies = {
    restoreSelection,
    execCommand,
    applyStyle,
    applyLink,
    clearFormatting,
    toggleFullscreen,
    sync: sanitizeAndSync,
    focus,
  };

  const runAction = (control, actionOverride) => {
    if (control.disabled) return false;
    const action = actionOverride ?? control.getAttribute("data-rich-text-action");
    let value = control.value;
    if (action === "link") {
      const ask = promptForLink
        || doc.defaultView?.prompt?.bind(doc.defaultView);
      value = ask ? ask("请输入以 http:// 或 https:// 开头的链接") : "";
    }
    const applied = applyBugRichTextCommand(action, value, dependencies);
    if (applied) {
      updateToolbarState();
      // DOM-based formatting does not emit the native input event used by draft owners.
      editable.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
    }
    return applied;
  };

  const colorPickers = new Map();
  const paragraphPickers = new Map();
  const fontPickers = new Map();
  const fontSizePickers = new Map();
  const pickerOptionActivators = new WeakMap();
  let openColorPicker = null;
  let openParagraphPicker = null;
  let openFontPicker = null;
  let openFontSizePicker = null;
  const pickerCollections = () => [
    colorPickers,
    paragraphPickers,
    fontPickers,
    fontSizePickers,
  ];
  const positionPickerMenu = (control, picker) => {
    if (!picker?.menu.classList.contains("bug-rich-text-menu--portal")) return false;
    const triggerRect = control.getBoundingClientRect?.();
    if (!triggerRect) return false;
    const menuRect = picker.menu.getBoundingClientRect?.();
    const menuWidth = menuRect?.width || picker.menu.offsetWidth || 0;
    const menuHeight = menuRect?.height || picker.menu.offsetHeight || 0;
    const viewportWidth = doc.defaultView?.innerWidth || menuWidth + 16;
    const viewportHeight = doc.defaultView?.innerHeight || menuHeight + 16;
    const margin = 8;
    const gap = 5;
    const preferredLeft = triggerRect.left;
    const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
    const left = Math.max(margin, Math.min(preferredLeft, maxLeft));
    const below = triggerRect.bottom + gap;
    const top = menuHeight > 0 && below + menuHeight > viewportHeight - margin
      ? Math.max(margin, triggerRect.top - menuHeight - gap)
      : below;
    picker.menu.style.setProperty("left", `${Math.round(left)}px`);
    picker.menu.style.setProperty("top", `${Math.round(top)}px`);
    picker.menu.style.setProperty("right", "auto");
    picker.menu.style.setProperty("bottom", "auto");
    return true;
  };
  const portalPickerMenu = (control, picker) => {
    const portal = doc.body;
    if (!portal) return false;
    picker.menu.classList.add("bug-rich-text-menu--portal");
    portal.appendChild(picker.menu);
    positionPickerMenu(control, picker);
    return true;
  };
  const restorePickerMenu = (control, picker) => {
    picker.menu.classList.remove("bug-rich-text-menu--portal");
    picker.menu.style.removeProperty("left");
    picker.menu.style.removeProperty("top");
    picker.menu.style.removeProperty("right");
    picker.menu.style.removeProperty("bottom");
    const owner = control.parentElement;
    if (owner && picker.menu.parentElement !== owner) owner.appendChild(picker.menu);
  };
  const repositionOpenPickerMenus = () => {
    for (const collection of pickerCollections()) {
      for (const [control, picker] of collection) {
        if (!picker.menu.hasAttribute("hidden")) positionPickerMenu(control, picker);
      }
    }
  };
  const containsOpenPickerMenu = (target) => pickerCollections().some((collection) =>
    [...collection.values()].some((picker) =>
      !picker.menu.hasAttribute("hidden") && picker.menu.contains(target)));
  const updateRadioPickerSelection = (control, picker) => {
    for (const option of picker.options) {
      const selected = option.value === control.value;
      option.setAttribute("aria-checked", String(selected));
      option.setAttribute("tabindex", selected ? "0" : "-1");
    }
  };
  const focusSelectedPickerOption = (control, picker) => {
    const selected = picker.options.find((option) => option.value === control.value)
      || picker.options[0];
    if (!selected) return;
    for (const option of picker.options) {
      option.setAttribute("tabindex", option === selected ? "0" : "-1");
    }
    selected.focus();
  };
  const restorePickerTriggerFocus = (control, picker, restoreFocus) => {
    if (restoreFocus && picker.options.includes(doc.activeElement)) control.focus();
  };
  const escapeToolbarLabel = (value) => String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const renderTextPickerTrigger = (control, value) => {
    control.innerHTML = `<span class="bug-rich-text-trigger-label">${escapeToolbarLabel(value)}</span>${TOOLBAR_MARKUP.chevron}`;
  };
  const setPickerIdentity = (definition, control, menu) => {
    const pickerId = `bug-rich-text-${editorId}-${definition.action}`;
    control.setAttribute("id", `${pickerId}-trigger`);
    menu.setAttribute("id", `${pickerId}-menu`);
    control.setAttribute("aria-controls", menu.getAttribute("id"));
    menu.setAttribute("aria-labelledby", control.getAttribute("id"));
  };
  const setColorPickerOpen = (control, nextOpen, { restoreFocus = true } = {}) => {
    const picker = colorPickers.get(control);
    if (!picker) return false;
    if (nextOpen) {
      closeParagraphPickers();
      closeFontPickers();
      closeFontSizePickers();
      for (const [otherControl, otherPicker] of colorPickers) {
        if (otherControl === control) continue;
        setColorPickerOpen(otherControl, false);
      }
      picker.menu.removeAttribute("hidden");
      portalPickerMenu(control, picker);
      control.setAttribute("aria-expanded", "true");
      openColorPicker = control;
      focusSelectedPickerOption(control, picker);
      return true;
    }
    picker.menu.setAttribute("hidden", "");
    restorePickerMenu(control, picker);
    control.setAttribute("aria-expanded", "false");
    updateRadioPickerSelection(control, picker);
    restorePickerTriggerFocus(control, picker, restoreFocus);
    if (openColorPicker === control) openColorPicker = null;
    return true;
  };
  const closeColorPickers = ({ restoreFocus = true } = {}) => {
    let changed = false;
    for (const [control, picker] of colorPickers) {
      if (!picker.menu.hasAttribute("hidden")) changed = true;
      setColorPickerOpen(control, false, { restoreFocus });
    }
    return changed;
  };
  const updateColorPickerSelection = (control) => {
    const picker = colorPickers.get(control);
    if (!picker) return;
    updateRadioPickerSelection(control, picker);
    const activeColor = control.value || control.style.getPropertyValue("--bug-rich-text-selected-color") || "transparent";
    picker.defaultSwatch?.style.setProperty("--bug-rich-text-swatch-color", activeColor);
    picker.recentSwatch?.style.setProperty("--bug-rich-text-swatch-color", activeColor);
  };
  const setParagraphPickerOpen = (control, nextOpen, { restoreFocus = true } = {}) => {
    const picker = paragraphPickers.get(control);
    if (!picker) return false;
    if (nextOpen) {
      closeColorPickers();
      closeFontPickers();
      closeFontSizePickers();
      picker.menu.removeAttribute("hidden");
      portalPickerMenu(control, picker);
      control.setAttribute("aria-expanded", "true");
      openParagraphPicker = control;
      focusSelectedPickerOption(control, picker);
      return true;
    }
    picker.menu.setAttribute("hidden", "");
    restorePickerMenu(control, picker);
    control.setAttribute("aria-expanded", "false");
    updateRadioPickerSelection(control, picker);
    restorePickerTriggerFocus(control, picker, restoreFocus);
    if (openParagraphPicker === control) openParagraphPicker = null;
    return true;
  };
  const closeParagraphPickers = ({ restoreFocus = true } = {}) => {
    let changed = false;
    for (const [control, picker] of paragraphPickers) {
      if (!picker.menu.hasAttribute("hidden")) changed = true;
      setParagraphPickerOpen(control, false, { restoreFocus });
    }
    return changed;
  };
  const updateParagraphPickerSelection = (control) => {
    const picker = paragraphPickers.get(control);
    if (!picker) return;
    updateRadioPickerSelection(control, picker);
    const selected = picker.options.find((option) => option.value === control.value);
    if (selected) renderTextPickerTrigger(control, selected.getAttribute("data-bug-rich-text-paragraph-label"));
  };
  const setFontPickerOpen = (control, nextOpen, { restoreFocus = true } = {}) => {
    const picker = fontPickers.get(control);
    if (!picker) return false;
    if (nextOpen) {
      closeColorPickers();
      closeParagraphPickers();
      closeFontSizePickers();
      picker.menu.removeAttribute("hidden");
      portalPickerMenu(control, picker);
      control.setAttribute("aria-expanded", "true");
      openFontPicker = control;
      focusSelectedPickerOption(control, picker);
      return true;
    }
    picker.menu.setAttribute("hidden", "");
    restorePickerMenu(control, picker);
    control.setAttribute("aria-expanded", "false");
    updateRadioPickerSelection(control, picker);
    restorePickerTriggerFocus(control, picker, restoreFocus);
    if (openFontPicker === control) openFontPicker = null;
    return true;
  };
  const closeFontPickers = ({ restoreFocus = true } = {}) => {
    let changed = false;
    for (const [control, picker] of fontPickers) {
      if (!picker.menu.hasAttribute("hidden")) changed = true;
      setFontPickerOpen(control, false, { restoreFocus });
    }
    return changed;
  };
  const updateFontPickerSelection = (control) => {
    const picker = fontPickers.get(control);
    if (!picker) return;
    updateRadioPickerSelection(control, picker);
    const selected = picker.options.find((option) => option.value === control.value);
    if (selected) renderTextPickerTrigger(control, selected.getAttribute("data-bug-rich-text-font-label"));
  };
  const setFontSizePickerOpen = (control, nextOpen, { restoreFocus = true } = {}) => {
    const picker = fontSizePickers.get(control);
    if (!picker) return false;
    if (nextOpen) {
      closeColorPickers();
      closeParagraphPickers();
      closeFontPickers();
      picker.menu.removeAttribute("hidden");
      portalPickerMenu(control, picker);
      control.setAttribute("aria-expanded", "true");
      openFontSizePicker = control;
      focusSelectedPickerOption(control, picker);
      return true;
    }
    picker.menu.setAttribute("hidden", "");
    restorePickerMenu(control, picker);
    control.setAttribute("aria-expanded", "false");
    updateRadioPickerSelection(control, picker);
    restorePickerTriggerFocus(control, picker, restoreFocus);
    if (openFontSizePicker === control) openFontSizePicker = null;
    return true;
  };
  const closeFontSizePickers = ({ restoreFocus = true } = {}) => {
    let changed = false;
    for (const [control, picker] of fontSizePickers) {
      if (!picker.menu.hasAttribute("hidden")) changed = true;
      setFontSizePickerOpen(control, false, { restoreFocus });
    }
    return changed;
  };
  const updateFontSizePickerSelection = (control) => {
    const picker = fontSizePickers.get(control);
    if (!picker) return;
    updateRadioPickerSelection(control, picker);
    const selected = picker.options.find((option) => option.value === control.value);
    if (selected) renderTextPickerTrigger(control, selected.getAttribute("data-bug-rich-text-font-size-label"));
  };
  const closePickerControl = (control) => {
    if (colorPickers.has(control)) return setColorPickerOpen(control, false);
    if (paragraphPickers.has(control)) return setParagraphPickerOpen(control, false);
    if (fontPickers.has(control)) return setFontPickerOpen(control, false);
    if (fontSizePickers.has(control)) return setFontSizePickerOpen(control, false);
    return false;
  };
  const wireRadioPicker = (definition, control, menu, options, axis = "vertical") => {
    setPickerIdentity(definition, control, menu);
    const nextKey = axis === "horizontal" ? "ArrowRight" : "ArrowDown";
    const previousKey = axis === "horizontal" ? "ArrowLeft" : "ArrowUp";
    for (const option of options) {
      listen(option, "keydown", (event) => {
        const index = options.indexOf(option);
        let nextIndex = -1;
        if (event.key === nextKey) nextIndex = (index + 1) % options.length;
        else if (event.key === previousKey) nextIndex = (index - 1 + options.length) % options.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = options.length - 1;
        if (nextIndex >= 0) {
          event.preventDefault();
          options.forEach((candidate, candidateIndex) => {
            candidate.setAttribute("tabindex", candidateIndex === nextIndex ? "0" : "-1");
          });
          options[nextIndex].focus();
          return;
        }
        if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
          event.preventDefault();
          pickerOptionActivators.get(option)?.();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closePickerControl(control);
        }
      });
    }
  };

  const toolbarItems = [];
  for (const definition of TOOLBAR_CONTROLS) {
    const control = doc.createElement(["color-picker", "paragraph-picker", "font-picker", "font-size-picker"].includes(definition.kind) ? "button" : definition.kind);
    control.setAttribute("data-rich-text-action", definition.action);
    control.setAttribute("aria-label", `${label}：${definition.label}`);
    control.setAttribute("title", definition.label);
    if (definition.kind === "button") {
      control.setAttribute("type", "button");
      if (TOGGLE_ACTIONS.has(definition.action)) control.setAttribute("aria-pressed", "false");
      if (definition.action.startsWith("align-")) {
        control.classList.add("bug-rich-text-alignment-trigger");
        control.setAttribute("data-bug-rich-text-alignment-value", definition.action);
        control.setAttribute("aria-pressed", "false");
      }
      if (definition.markup) control.innerHTML = definition.markup;
      else control.textContent = definition.text;
      listen(control, "mousedown", (event) => event.preventDefault());
      listen(control, "click", () => runAction(control));
      controls.push(control);
      toolbarItems.push(control);
    } else if (definition.kind === "paragraph-picker") {
      const picker = doc.createElement("div");
      const menu = doc.createElement("div");
      const options = [];
      picker.classList.add("bug-rich-text-paragraph-picker");
      picker.setAttribute("data-bug-rich-text-paragraph-picker", definition.action);
      control.classList.add("bug-rich-text-paragraph-trigger");
      control.setAttribute("type", "button");
      control.setAttribute("aria-haspopup", "menu");
      control.setAttribute("aria-expanded", "false");
      control.value = definition.defaultValue;
      menu.classList.add("bug-rich-text-paragraph-menu");
      menu.setAttribute("data-bug-rich-text-paragraph-menu", definition.action);
      menu.setAttribute("role", "menu");
      menu.setAttribute("hidden", "");
      picker.appendChild(control);
      picker.appendChild(menu);
      paragraphPickers.set(control, { menu, options });
      for (const [optionValue, optionLabel] of definition.options) {
        const option = doc.createElement("button");
        option.setAttribute("type", "button");
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("data-bug-rich-text-paragraph-option", definition.action);
        option.setAttribute("data-bug-rich-text-paragraph-value", optionValue);
        option.setAttribute("data-bug-rich-text-paragraph-label", optionLabel);
        option.setAttribute("aria-label", `${definition.label}：${optionLabel}`);
        option.value = optionValue;
        option.textContent = optionLabel;
        option.classList.add("bug-rich-text-paragraph-option");
        listen(option, "mousedown", (event) => event.preventDefault());
        const applyOption = () => {
          if (option.disabled) return;
          control.value = optionValue;
          updateParagraphPickerSelection(control);
          setParagraphPickerOpen(control, false);
          runAction(control);
        };
        pickerOptionActivators.set(option, applyOption);
        listen(option, "click", applyOption);
        options.push(option);
        controls.push(option);
        menu.appendChild(option);
      }
      updateParagraphPickerSelection(control);
      wireRadioPicker(definition, control, menu, options);
      listen(control, "mousedown", (event) => event.preventDefault());
      listen(control, "click", () => {
        if (control.disabled) return;
        setParagraphPickerOpen(control, menu.hasAttribute("hidden"));
      });
      controls.push(control);
      toolbarItems.push(picker);
    } else if (definition.kind === "font-picker") {
      const picker = doc.createElement("div");
      const menu = doc.createElement("div");
      const options = [];
      picker.classList.add("bug-rich-text-font-picker");
      picker.setAttribute("data-bug-rich-text-font-picker", definition.action);
      control.classList.add("bug-rich-text-font-trigger");
      control.setAttribute("type", "button");
      control.setAttribute("aria-haspopup", "menu");
      control.setAttribute("aria-expanded", "false");
      control.value = definition.defaultValue;
      menu.classList.add("bug-rich-text-font-menu");
      menu.setAttribute("data-bug-rich-text-font-menu", definition.action);
      menu.setAttribute("role", "menu");
      menu.setAttribute("hidden", "");
      picker.appendChild(control);
      picker.appendChild(menu);
      fontPickers.set(control, { menu, options });
      for (const [index, [optionValue, optionLabel]] of definition.options.entries()) {
        if (index === definition.dividerBefore) {
          const separator = doc.createElement("div");
          separator.classList.add("bug-rich-text-font-separator");
          separator.setAttribute("role", "separator");
          separator.setAttribute("data-bug-rich-text-font-separator", "");
          menu.appendChild(separator);
        }
        const option = doc.createElement("button");
        option.setAttribute("type", "button");
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("data-bug-rich-text-font-option", definition.action);
        option.setAttribute("data-bug-rich-text-font-value", optionValue);
        option.setAttribute("data-bug-rich-text-font-label", optionLabel);
        option.setAttribute("aria-label", `${definition.label}：${optionLabel}`);
        option.value = optionValue;
        option.textContent = optionLabel;
        option.classList.add("bug-rich-text-font-option");
        listen(option, "mousedown", (event) => event.preventDefault());
        const applyOption = () => {
          if (option.disabled) return;
          control.value = optionValue;
          updateFontPickerSelection(control);
          setFontPickerOpen(control, false);
          runAction(control);
        };
        pickerOptionActivators.set(option, applyOption);
        listen(option, "click", applyOption);
        options.push(option);
        controls.push(option);
        menu.appendChild(option);
      }
      updateFontPickerSelection(control);
      wireRadioPicker(definition, control, menu, options);
      listen(control, "mousedown", (event) => event.preventDefault());
      listen(control, "click", () => {
        if (control.disabled) return;
        setFontPickerOpen(control, menu.hasAttribute("hidden"));
      });
      controls.push(control);
      toolbarItems.push(picker);
    } else if (definition.kind === "font-size-picker") {
      const picker = doc.createElement("div");
      const menu = doc.createElement("div");
      const options = [];
      picker.classList.add("bug-rich-text-font-size-picker");
      picker.setAttribute("data-bug-rich-text-font-size-picker", definition.action);
      control.classList.add("bug-rich-text-font-size-trigger");
      control.setAttribute("type", "button");
      control.setAttribute("aria-haspopup", "menu");
      control.setAttribute("aria-expanded", "false");
      control.value = definition.defaultValue;
      menu.classList.add("bug-rich-text-font-size-menu");
      menu.setAttribute("data-bug-rich-text-font-size-menu", definition.action);
      menu.setAttribute("role", "menu");
      menu.setAttribute("hidden", "");
      picker.appendChild(control);
      picker.appendChild(menu);
      fontSizePickers.set(control, { menu, options });
      for (const [optionValue, optionLabel] of definition.options) {
        const option = doc.createElement("button");
        option.setAttribute("type", "button");
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("data-bug-rich-text-font-size-option", definition.action);
        option.setAttribute("data-bug-rich-text-font-size-value", optionValue);
        option.setAttribute("data-bug-rich-text-font-size-label", `${optionLabel}px`);
        option.setAttribute("aria-label", `${definition.label}：${optionLabel}px`);
        option.value = optionValue;
        option.textContent = `${optionLabel}px`;
        option.classList.add("bug-rich-text-font-size-option");
        listen(option, "mousedown", (event) => event.preventDefault());
        const applyOption = () => {
          if (option.disabled) return;
          control.value = optionValue;
          updateFontSizePickerSelection(control);
          setFontSizePickerOpen(control, false);
          runAction(control);
        };
        pickerOptionActivators.set(option, applyOption);
        listen(option, "click", applyOption);
        options.push(option);
        controls.push(option);
        menu.appendChild(option);
      }
      updateFontSizePickerSelection(control);
      wireRadioPicker(definition, control, menu, options);
      listen(control, "mousedown", (event) => event.preventDefault());
      listen(control, "click", () => {
        if (control.disabled) return;
        setFontSizePickerOpen(control, menu.hasAttribute("hidden"));
      });
      controls.push(control);
      toolbarItems.push(picker);
    } else if (definition.kind === "color-picker") {
      const picker = doc.createElement("div");
      const menu = doc.createElement("div");
      const defaultRow = doc.createElement("div");
      const defaultSwatch = doc.createElement("span");
      const palette = doc.createElement("div");
      const recentRow = doc.createElement("div");
      const recentSwatch = doc.createElement("span");
      const customRow = doc.createElement("div");
      const options = [];
      picker.classList.add("bug-rich-text-color-picker");
      picker.setAttribute("data-bug-rich-text-color-picker", definition.action);
      control.classList.add("bug-rich-text-color-trigger");
      control.setAttribute("type", "button");
      control.setAttribute("aria-haspopup", "menu");
      control.setAttribute("aria-expanded", "false");
      if (definition.markup) control.innerHTML = definition.markup;
      else control.textContent = definition.text;
      control.value = definition.defaultValue;
      control.style.setProperty("--bug-rich-text-selected-color", definition.defaultValue);
      menu.classList.add("bug-rich-text-color-menu");
      menu.setAttribute("data-bug-rich-text-color-menu", definition.action);
      menu.setAttribute("role", "menu");
      menu.setAttribute("hidden", "");
      defaultRow.classList.add("bug-rich-text-color-menu-default");
      defaultSwatch.classList.add("bug-rich-text-color-default-swatch");
      defaultSwatch.setAttribute("aria-hidden", "true");
      defaultRow.appendChild(defaultSwatch);
      defaultRow.appendChild(doc.createTextNode("默认"));
      palette.classList.add("bug-rich-text-color-swatch-grid");
      recentRow.classList.add("bug-rich-text-color-menu-recent");
      recentRow.textContent = "最近使用";
      recentSwatch.classList.add("bug-rich-text-color-recent-swatch");
      recentSwatch.setAttribute("aria-hidden", "true");
      recentRow.appendChild(recentSwatch);
      customRow.classList.add("bug-rich-text-color-menu-custom");
      customRow.setAttribute("aria-hidden", "true");
      customRow.textContent = "自定义颜色";
      menu.appendChild(defaultRow);
      menu.appendChild(palette);
      menu.appendChild(recentRow);
      menu.appendChild(customRow);
      picker.appendChild(control);
      picker.appendChild(menu);
      colorPickers.set(control, { menu, options, defaultSwatch, recentSwatch });
      for (const [optionValue, optionLabel] of definition.options) {
        const option = doc.createElement("button");
        option.setAttribute("type", "button");
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("data-bug-rich-text-color-option", definition.action);
        option.setAttribute("data-bug-rich-text-color-value", optionValue);
        option.setAttribute("aria-label", `${definition.label}：${optionLabel}`);
        option.setAttribute("title", optionLabel);
        option.value = optionValue;
        option.classList.add("bug-rich-text-color-swatch");
        if (optionValue) option.style.setProperty("--bug-rich-text-swatch-color", optionValue);
        else option.classList.add("is-clear");
        listen(option, "mousedown", (event) => event.preventDefault());
        const applyOption = () => {
          if (option.disabled) return;
          control.value = optionValue;
          control.style.setProperty("--bug-rich-text-selected-color", optionValue || "transparent");
          updateColorPickerSelection(control);
          setColorPickerOpen(control, false);
          runAction(control);
        };
        pickerOptionActivators.set(option, applyOption);
        listen(option, "click", applyOption);
        options.push(option);
        controls.push(option);
        palette.appendChild(option);
      }
      updateColorPickerSelection(control);
      wireRadioPicker(definition, control, menu, options);
      listen(control, "mousedown", (event) => event.preventDefault());
      listen(control, "click", () => {
        if (control.disabled) return;
        const isOpen = !menu.hasAttribute("hidden");
        setColorPickerOpen(control, !isOpen);
      });
      controls.push(control);
      toolbarItems.push(picker);
    } else {
      for (const [optionValue, optionLabel] of definition.options) {
        const option = doc.createElement("option");
        option.value = optionValue;
        option.textContent = optionLabel;
        control.appendChild(option);
      }
      control.value = definition.options[0][0];
      listen(control, "change", () => runAction(control));
      controls.push(control);
      toolbarItems.push(control);
    }
    const toolbarItem = toolbarItems[toolbarItems.length - 1];
    if (definition.hidden) control.setAttribute("hidden", "");
    if (definition.groupStart) toolbarItem.setAttribute("data-bug-rich-text-group-start", definition.action);
    if (definition.action === "fullscreen") control.setAttribute("aria-expanded", "false");
  }
  toolbar.replaceChildren(...toolbarItems);
  listen(doc, "scroll", repositionOpenPickerMenus, true);
  if (doc.defaultView?.addEventListener) {
    listen(doc.defaultView, "resize", repositionOpenPickerMenus);
    listen(doc.defaultView, "scroll", repositionOpenPickerMenus);
  }

  editable.setAttribute("contenteditable", "true");
  editable.setAttribute("role", "textbox");
  editable.setAttribute("aria-multiline", "true");
  editable.setAttribute("aria-label", label);
  editable.setAttribute("data-pm-rich-text", "1");

  listen(editable, "input", syncHidden);
  listen(editable, "keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || composing) return;
    if (!selectedRange()) return;
    if (!execCommand("insertParagraph")) return;
    event.preventDefault();
    saveSelection();
    syncHidden();
    updateToolbarState();
  });
  listen(editable, "blur", sanitizeAndSync);
  listen(editable, "compositionstart", () => {
    composing = true;
  });
  listen(editable, "compositionend", () => {
    composing = false;
    sanitizeAndSync();
  });
  listen(editable, "mouseup", saveSelection);
  listen(editable, "keyup", saveSelection);
  listen(editable, "paste", (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") || "";
    restoreSelection();
    focus();
    const inserted = doc.execCommand?.("insertText", false, text);
    if (!inserted) {
      const range = selectedRange();
      if (range) {
        const textNode = doc.createTextNode(text);
        range.deleteContents();
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        const selection = doc.getSelection?.();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
    sanitizeAndSync();
  });
  listen(editable, "drop", (event) => {
    event.preventDefault();
    const text = event.dataTransfer?.getData("text/plain") || "";
    restoreSelection();
    focus();
    const inserted = doc.execCommand?.("insertText", false, text);
    if (!inserted) {
      const range = selectedRange();
      if (range) {
        const textNode = doc.createTextNode(text);
        range.deleteContents();
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
      }
    }
    sanitizeAndSync();
  });
  listen(editable, "beforeinput", (event) => {
    if (event.inputType === "insertFromDrop") event.preventDefault();
  });
  listen(doc, "selectionchange", saveSelection);
  listen(doc, "mousedown", (event) => {
    if (
      (openColorPicker || openParagraphPicker || openFontPicker || openFontSizePicker)
      && !toolbar.contains(event.target)
      && !containsOpenPickerMenu(event.target)
    ) {
      closeColorPickers();
      closeParagraphPickers();
      closeFontPickers();
      closeFontSizePickers();
    }
  });
  listen(doc, "keydown", (event) => {
    if (event.key !== "Escape") return;
    const closedColorPicker = closeColorPickers();
    const closedParagraphPicker = closeParagraphPickers();
    const closedFontPicker = closeFontPickers();
    const closedFontSizePicker = closeFontSizePickers();
    if (closedColorPicker || closedParagraphPicker || closedFontPicker || closedFontSizePicker) {
      event.preventDefault();
      return;
    }
    if (fullscreen) exitFullscreen();
  });

  const setValue = (value) => {
    const normalized = normalizeBugRichText(value);
    editable.innerHTML = managedInnerHtml(normalized);
    input.value = normalized;
    return normalized;
  };

  const getValue = () => sanitizeAndSync();

  const clear = () => {
    editable.innerHTML = "<p></p>";
    sanitizeAndSync();
  };

  const setDisabled = (disabled) => {
    const nextValue = Boolean(disabled);
    if (nextValue) {
      closeColorPickers();
      closeParagraphPickers();
      closeFontPickers();
      closeFontSizePickers();
    }
    editable.setAttribute("contenteditable", String(!nextValue));
    input.disabled = nextValue;
    for (const control of controls) control.disabled = nextValue;
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    closeColorPickers({ restoreFocus: false });
    closeParagraphPickers({ restoreFocus: false });
    closeFontPickers({ restoreFocus: false });
    closeFontSizePickers({ restoreFocus: false });
    for (const [target, type, listener, options] of listeners.splice(0)) {
      target.removeEventListener(type, listener, options);
    }
    leaveFullscreen(false);
    savedRange = null;
  };

  setValue(input.value);
  updateToolbarState();

  return {
    setValue,
    getValue,
    clear,
    focus,
    setDisabled,
    exitFullscreen,
    isFullscreen: () => fullscreen,
    destroy,
  };
}
