import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const moduleSource = await readFile(new URL("../bug-rich-text.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(moduleSource).toString("base64")}`;
const {
  BUG_RICH_TEXT_MARKER,
  normalizeBugRichText,
  bugRichTextToPlainText,
  applyBugRichTextCommand,
  createBugRichTextEditor,
} = await import(moduleUrl);

class FakeEventTarget {
  constructor(registry) {
    this.registry = registry;
    this.listeners = new Map();
    this.listenerCaptures = new Map();
    this.listenerTokens = new Map();
  }

  addEventListener(type, listener, options) {
    const capture = options === true || Boolean(options?.capture);
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
    if (!this.listenerCaptures.has(type)) this.listenerCaptures.set(type, new Map());
    this.listenerCaptures.get(type).set(listener, capture);
    if (!this.listenerTokens.has(type)) this.listenerTokens.set(type, new Map());
    if (!this.listenerTokens.get(type).has(listener)) {
      const token = { target: this, type, listener, capture };
      this.listenerTokens.get(type).set(listener, token);
      this.registry.add(token);
    }
  }

  removeEventListener(type, listener, options) {
    const capture = options === true || Boolean(options?.capture);
    if (this.listenerCaptures.get(type)?.get(listener) !== capture) return;
    this.listeners.get(type)?.delete(listener);
    this.listenerCaptures.get(type)?.delete(listener);
    const token = this.listenerTokens.get(type)?.get(listener);
    if (token) this.registry.delete(token);
    this.listenerTokens.get(type)?.delete(listener);
  }

  dispatchListeners(event, capture) {
    event.currentTarget = this;
    for (const listener of [...(this.listeners.get(event.type) || [])]) {
      if (capture !== undefined && this.listenerCaptures.get(event.type)?.get(listener) !== capture) continue;
      listener(event);
      if (event.propagationStopped) break;
    }
  }

  dispatchEvent(event) {
    event.target ??= this;
    const ownerDocument = this.ownerDocument && this.ownerDocument !== this ? this.ownerDocument : null;
    if (ownerDocument) ownerDocument.dispatchListeners(event, true);
    if (!event.propagationStopped) this.dispatchListeners(event);
    if (event.bubbles && !event.propagationStopped && ownerDocument) {
      ownerDocument.dispatchListeners(event, false);
    }
    return !event.defaultPrevented;
  }
}

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
  toggle(value, force) {
    const enabled = force === undefined ? !this.values.has(value) : Boolean(force);
    if (enabled) this.values.add(value);
    else this.values.delete(value);
    return enabled;
  }
}

class FakeStyle {
  constructor() {
    this.values = new Map();
    this.setCounts = new Map();
  }

  setProperty(name, value) {
    this.values.set(name, value);
    this.setCounts.set(name, (this.setCounts.get(name) || 0) + 1);
  }
  removeProperty(name) { this.values.delete(name); }
  getPropertyValue(name) { return this.values.get(name) || ""; }
  getSetCount(name) { return this.setCounts.get(name) || 0; }
  get length() { return this.values.size; }
}

class FakeNode extends FakeEventTarget {
  constructor(registry, ownerDocument, tagName = "") {
    super(registry);
    this.ownerDocument = ownerDocument;
    this.tagName = tagName.toUpperCase();
    this.nodeType = tagName ? 1 : 3;
    this.parentNode = null;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.style = new FakeStyle();
    this._innerHTML = "";
    this.innerHTMLWriteCount = 0;
    this.parseAssignedHtml = false;
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.focusCount = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.boundingRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child, reference) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = this.children.indexOf(reference);
    if (index === -1) return this.appendChild(child);
    child.parentNode = this;
    child.parentElement = this;
    this.children.splice(index, 0, child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index !== -1) this.children.splice(index, 1);
    child.parentNode = null;
    child.parentElement = null;
    return child;
  }

  get firstChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = String(value);
    this.textContent = this._innerHTML.replace(/<[^>]*>/g, "");
    this.innerHTMLWriteCount += 1;
    if (this.parseAssignedHtml) parseFakeHtmlInto(this, this._innerHTML);
  }

  cloneNode(deep = false) {
    const clone = new FakeNode(this.registry, this.ownerDocument, this.tagName.toLowerCase());
    for (const [name, value] of this.attributes) clone.setAttribute(name, value);
    for (const [name, value] of this.style.values) clone.style.setProperty(name, value);
    if (deep) for (const child of this.children) clone.appendChild(child.cloneNode(true));
    return clone;
  }

  replaceChildren(...children) {
    for (const child of this.children) {
      child.parentNode = null;
      child.parentElement = null;
    }
    this.children = [];
    for (const child of children) this.appendChild(child);
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }

  contains(node) {
    for (let current = node; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const attribute = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
    const matches = (node) => {
      if (!attribute) return node.tagName.toLowerCase() === selector.toLowerCase();
      const [, name, value] = attribute;
      return node.hasAttribute(name) && (value === undefined || node.getAttribute(name) === value);
    };
    const output = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matches(child)) output.push(child);
        visit(child);
      }
    };
    visit(this);
    return output;
  }

  focus() {
    this.focusCount += 1;
    this.ownerDocument.activeElement = this;
  }

  getBoundingClientRect() { return { ...this.boundingRect }; }
}

class FakeTextNode extends FakeNode {
  constructor(registry, ownerDocument, value) {
    super(registry, ownerDocument);
    this.nodeValue = value;
    this.textContent = value;
  }

  cloneNode() { return new FakeTextNode(this.registry, this.ownerDocument, this.nodeValue); }
}

class FakeRange {
  constructor(container, id = "range") {
    this.commonAncestorContainer = container;
    this.startContainer = container;
    this.endContainer = container;
    this.id = id;
    this.collapsed = false;
    this.surroundedBy = [];
    this.inserted = [];
    this.intersectingNodes = new Set();
    this.deleted = false;
    this.collapsedAtEnd = false;
    this.selectedNode = null;
    this.startOffset = null;
    this.endOffset = null;
    this.insertionParent = null;
    this.insertionReference = null;
  }

  cloneRange() {
    const clone = new FakeRange(this.commonAncestorContainer, this.id);
    clone.startContainer = this.startContainer;
    clone.endContainer = this.endContainer;
    clone.collapsed = this.collapsed;
    clone.intersectingNodes = new Set(this.intersectingNodes);
    clone.selectedNode = this.selectedNode;
    clone.startOffset = this.startOffset;
    clone.endOffset = this.endOffset;
    clone.onSurroundContents = this.onSurroundContents;
    return clone;
  }

  surroundContents(node) {
    this.surroundedBy.push(node);
    this.onSurroundContents?.(node);
  }
  extractContents() {
    const container = this.startContainer;
    const doc = container.ownerDocument;
    const fragment = new FakeNode(container.registry, doc, "fragment");
    fragment.nodeType = 11;
    if (container.nodeType === 3 && this.startOffset !== null && this.endOffset !== null) {
      const source = container.nodeValue;
      const before = source.slice(0, this.startOffset);
      const selected = source.slice(this.startOffset, this.endOffset);
      const after = source.slice(this.endOffset);
      container.nodeValue = before;
      container.textContent = before;
      const parent = container.parentNode;
      const afterNode = doc.createTextNode(after);
      parent.insertBefore(afterNode, parent.children[parent.children.indexOf(container) + 1] || null);
      this.insertionParent = parent;
      this.insertionReference = afterNode;
      fragment.appendChild(doc.createTextNode(selected));
      return fragment;
    }
    fragment.appendChild(new FakeTextNode(container.registry, doc, "selected"));
    return fragment;
  }
  insertNode(node) {
    this.inserted.push(node);
    if (!this.insertionParent && this.startContainer.nodeType === 3 && this.startOffset !== null) {
      const container = this.startContainer;
      const parent = container.parentNode;
      const after = container.ownerDocument.createTextNode(container.nodeValue.slice(this.startOffset));
      container.nodeValue = container.nodeValue.slice(0, this.startOffset);
      container.textContent = container.nodeValue;
      const next = parent.children[parent.children.indexOf(container) + 1] || null;
      parent.insertBefore(node, next);
      parent.insertBefore(after, next);
      this.insertionParent = parent;
      this.insertionReference = after;
    } else if (this.insertionParent) {
      this.insertionParent.insertBefore(node, this.insertionReference);
    }
  }
  intersectsNode(node) { return this.intersectingNodes.has(node); }
  deleteContents() { this.deleted = true; }
  setStartAfter() { this.collapsedAtEnd = true; }
  collapse() {
    this.collapsed = true;
    this.endContainer = this.startContainer;
    this.endOffset = this.startOffset;
  }
  selectNodeContents(node) {
    this.selectedNode = node;
    this.collapsed = false;
  }
  setStartBefore(node) { this.startBoundary = node; }
  setEndAfter(node) { this.endBoundary = node; }
  setStart(node, offset) {
    this.startContainer = node;
    this.commonAncestorContainer = node;
    this.startOffset = offset;
  }
  setEnd(node, offset) {
    this.endContainer = node;
    this.endOffset = offset;
  }
  setOffsets(start, end) {
    this.startOffset = start;
    this.endOffset = end;
    this.collapsed = start === end;
  }
}

class FakeSelection {
  constructor() {
    this.range = null;
    this.restored = [];
  }

  get rangeCount() { return this.range ? 1 : 0; }
  getRangeAt() { return this.range; }
  removeAllRanges() { this.range = null; }
  addRange(range) {
    this.range = range;
    this.restored.push(range.id);
  }
}

class FakeWindow extends FakeEventTarget {
  constructor(registry) {
    super(registry);
    this.innerWidth = 1024;
    this.innerHeight = 768;
  }
}

class FakeDocument extends FakeEventTarget {
  constructor(registry) {
    super(registry);
    this.selection = new FakeSelection();
    this.defaultView = new FakeWindow(registry);
    this.defaultView.Event = class { constructor(type, options) { this.type = type; Object.assign(this, options); } };
    this.body = new FakeNode(registry, this, "body");
    this.activeElement = null;
    this.commands = [];
    this.commandStates = new Map();
  }

  createElement(tagName) { return new FakeNode(this.registry, this, tagName); }
  createTextNode(value) { return new FakeTextNode(this.registry, this, value); }
  createRange() { return new FakeRange(null, "restored-bookmark"); }
  getSelection() { return this.selection; }
  execCommand(command, _showUI, value) {
    this.commands.push([command, value]);
    const alignment = new Map([
      ["justifyLeft", "left"],
      ["justifyCenter", "center"],
      ["justifyRight", "right"],
    ]).get(command);
    if (alignment) {
      const blockNames = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "div"]);
      let block = this.selection.range?.startContainer;
      if (block?.nodeType !== 1) block = block?.parentElement;
      while (block && !blockNames.has(block.tagName?.toLowerCase())) block = block.parentElement;
      block?.style.setProperty("text-align", alignment);
    }
    if (command === "insertText" && this.activeElement) {
      const range = this.selection.range;
      if (range?.startContainer?.nodeType === 3) {
        const node = range.startContainer;
        const offset = range.startOffset ?? node.nodeValue.length;
        node.nodeValue = `${node.nodeValue.slice(0, offset)}${value}${node.nodeValue.slice(offset)}`;
        node.textContent = node.nodeValue;
        range.startOffset = offset + String(value).length;
        range.endOffset = range.startOffset;
      } else {
        const escaped = String(value)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        this.activeElement.innerHTML += escaped;
      }
    }
    return true;
  }
  queryCommandState(command) { return this.commandStates.get(command) || false; }
}

function fakeEvent(type, properties = {}) {
  return {
    type,
    bubbles: false,
    propagationStopped: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...properties,
  };
}

function fakeTextContent(node) {
  return node.nodeType === 3 ? node.nodeValue : node.children.map(fakeTextContent).join("");
}

function parseFakeHtmlInto(root, html) {
  root.replaceChildren();
  const stack = [root];
  const tokenPattern = /<\/?([a-z][a-z0-9-]*)[^>]*>|([^<]+)/gi;
  let match;
  while ((match = tokenPattern.exec(html))) {
    if (match[2] !== undefined) {
      stack.at(-1).appendChild(root.ownerDocument.createTextNode(match[2]));
      continue;
    }
    const raw = match[0];
    const name = match[1].toLowerCase();
    if (raw.startsWith("</")) {
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].tagName.toLowerCase() === name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }
    const element = root.ownerDocument.createElement(name);
    stack.at(-1).appendChild(element);
    if (name !== "br" && !raw.endsWith("/>")) stack.push(element);
  }
}

function createEditorHarness(label = "问题描述", environment = {}) {
  const registry = environment.registry || new Set();
  const documentRef = environment.documentRef || new FakeDocument(registry);
  const host = documentRef.createElement("div");
  const toolbar = documentRef.createElement("div");
  toolbar.setAttribute("data-bug-rich-text-toolbar", "");
  const editable = documentRef.createElement("div");
  editable.setAttribute("data-bug-rich-text-editable", "");
  const input = documentRef.createElement("textarea");
  host.appendChild(toolbar);
  host.appendChild(editable);
  return {
    registry,
    documentRef,
    host,
    toolbar,
    editable,
    input,
    label,
    listenerCount: () => registry.size,
    control(action) {
      return toolbar.querySelector(`[data-rich-text-action="${action}"]`);
    },
  };
}

function makeCommandDependencies() {
  const calls = [];
  return {
    calls,
    dependencies: {
      restoreSelection: () => calls.push(["restore"]),
      execCommand: (command, value) => calls.push(["command", command, value]),
      applyStyle: (property, value) => calls.push(["style", property, value]),
      applyLink: (value) => calls.push(["link", value]),
      clearFormatting: () => calls.push(["clear"]),
      toggleFullscreen: () => calls.push(["fullscreen"]),
      sync: () => calls.push(["sync"]),
      focus: () => calls.push(["focus"]),
    },
  };
}

function legacyExpected(value) {
  const escaped = String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  return `<div data-pm-rich-text="1">${escaped.split(/\r\n?|\n/).map((line) => `<p>${line}</p>`).join("")}</div>`;
}

test("exports the stable managed-rich-text marker", () => {
  assert.equal(BUG_RICH_TEXT_MARKER, 'data-pm-rich-text="1"');
});

test("keeps compact picker implementation out of the rich-text editor source", () => {
  assert.doesNotMatch(moduleSource, /compactPickers|openCompactPicker|compact-picker|compact-menu/);
});

test("normalizes legacy text by escaping markup and preserving lines as paragraphs", () => {
  assert.equal(
    normalizeBugRichText('第一行\n<img src=x onerror="alert(1)">'),
    '<div data-pm-rich-text="1"><p>第一行</p><p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p></div>',
  );
});

test("keeps only supported rich-text elements, safe span styles, and the controlled root", () => {
  const value = [
    '<div data-pm-rich-text="1" class="editor" onclick="evil()">',
    '<h1 id="title">Heading <strong onmouseover="evil()">bold</strong></h1>',
    '<h2>Two</h2><h3>Three</h3>',
    '<p><em>em</em><u>under</u><s>strike</s><br data-x="1">next</p>',
    '<ol start="9"><li value="2">one</li></ol><ul><li>two</li></ul>',
    '<blockquote cite="bad">quote</blockquote>',
    '<span style="position:fixed; font-size: 18px; color: #246BFD; background-color:#fff3bf; left:0" onfocus="evil()">styled</span>',
    '</div>',
  ].join("");

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><h1>Heading <strong>bold</strong></h1><h2>Two</h2><h3>Three</h3><p><em>em</em><u>under</u><s>strike</s><br>next</p><ol><li>one</li></ol><ul><li>two</li></ul><blockquote>quote</blockquote><span style="font-size:18px;color:#246bfd;background-color:#fff3bf">styled</span></div>',
  );
});

test("persists every heading style exposed by the paragraph menu", () => {
  const value = '<div data-pm-rich-text="1"><h1>一</h1><h2>二</h2><h3>三</h3><h4>四</h4><h5>五</h5><h6>六</h6><p>正文</p></div>';

  assert.equal(normalizeBugRichText(value), value);
  assert.equal(bugRichTextToPlainText(value), "一\n二\n三\n四\n五\n六\n正文");
});

test("persists every font size exposed by the size menu", () => {
  const sizes = ["8px", "10px", "12px", "14px", "16px", "18px", "24px", "30px", "32px", "36px", "48px"];
  const value = `<div data-pm-rich-text="1">${sizes.map((size) => `<span style="font-size:${size}">${size}</span>`).join("")}</div>`;

  assert.equal(normalizeBugRichText(value), value);
});

test("preserves only approved rich-text line spacing", () => {
  const value = '<div data-pm-rich-text="1"><p><span style="line-height:1.1">compact</span><span style="line-height:9">unsafe</span></p></div>';
  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p><span style="line-height:1.1">compact</span><span>unsafe</span></p></div>',
  );
});

test("drops unsupported span declarations and values", () => {
  const value = '<div data-pm-rich-text="1"><span style="font-size:13px;color:red;background-color:#000;position:absolute">unsafe</span><span style="font-size:24px;color:#7c3aed;background-color:#f3e8ff">safe</span></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><span>unsafe</span><span style="font-size:24px;color:#7c3aed;background-color:#f3e8ff">safe</span></div>',
  );
});

test("canonicalizes browser CSSOM rgb colors back to the approved hex palette", () => {
  const value = '<div data-pm-rich-text="1"><span style="color: rgb(36, 107, 253); background-color: rgb(255, 243, 191)">browser colors</span></div>';
  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><span style="color:#246bfd;background-color:#fff3bf">browser colors</span></div>',
  );
});

test("normalizes absolute web links and unwraps every other URL scheme", () => {
  const value = [
    '<div data-pm-rich-text="1"><p>',
    '<a href="HTTPS://Example.COM/a?x=1&amp;y=2#z" onclick="evil()" target="same" rel="opener">web</a>',
    '<a href="http://example.com">http</a>',
    '<a href="javascript:alert(1)">js</a>',
    '<a href="data:text/html,bad">data</a>',
    '<a href="//example.com/path">relative protocol</a>',
    '<a href="/local">relative</a>',
    '</p></div>',
  ].join("");

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p><a href="https://example.com/a?x=1&amp;y=2#z" target="_blank" rel="noopener noreferrer">web</a><a href="http://example.com/" target="_blank" rel="noopener noreferrer">http</a>jsdatarelative protocolrelative</p></div>',
  );
});

test("rejects character-reference-obfuscated script URLs", () => {
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><a href="java&#x73;cript:alert(1)">click</a></div>'),
    '<div data-pm-rich-text="1">click</div>',
  );
});

test("removes dangerous elements together with all of their content", () => {
  const value = '<div data-pm-rich-text="1"><p>before<script><b>script body</b></script><style>css</style><iframe>frame</iframe><object>object</object><embed>embed</embed><svg><text>svg</text></svg><math>math</math><template>template</template>after</p></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p>beforeafter</p></div>',
  );
});

test("treats self-closing syntax on dangerous non-void elements as a blocking start tag", () => {
  const value = '<div data-pm-rich-text="1"><p>before<script/>script secret</script><iframe/>frame secret</iframe><script/>outer<iframe/>inner</iframe>end</script>after</p></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p>beforeafter</p></div>',
  );
});

test("does not let mismatched ancestor end tags escape a dangerous subtree", () => {
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><p>before<script>secret</p>LEAK</script>after</div>'),
    '<div data-pm-rich-text="1"><p>beforeafter</p></div>',
  );
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><p>before<style>css</p>LEAK</style>after</div>'),
    '<div data-pm-rich-text="1"><p>beforeafter</p></div>',
  );
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><p>before<script>outer<iframe>inner</script>LEAK</iframe>still</script>after</p></div>'),
    '<div data-pm-rich-text="1"><p>beforeafter</p></div>',
  );
});

test("converts managed blocks, breaks, and list items to readable plain text", () => {
  const value = '<div data-pm-rich-text="1"><h2>Heading</h2><p>first<br>second</p><ul><li>alpha<strong>!</strong></li><li>beta</li></ul><blockquote>quote</blockquote></div>';

  assert.equal(
    bugRichTextToPlainText(value),
    'Heading\nfirst\nsecond\nalpha!\nbeta\nquote',
  );
});

test("continues to treat unmarked legacy markup as literal plain text", () => {
  assert.equal(
    normalizeBugRichText("legacy <b>bold</b>"),
    '<div data-pm-rich-text="1"><p>legacy &lt;b&gt;bold&lt;/b&gt;</p></div>',
  );
  assert.equal(bugRichTextToPlainText("legacy <b>bold</b>"), "legacy <b>bold</b>");
});

test("repairs malformed nesting and unwraps unknown containers without keeping their attributes", () => {
  const value = '<div data-pm-rich-text="1"><section class="x"><p>alpha<strong>bold</p>tail</strong><custom onclick="evil()"><em>safe</em></custom></section></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p>alpha<strong>bold</strong></p>tail<em>safe</em></div>',
  );
});

test("implicitly closes an open paragraph before a new paragraph or block", () => {
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><p>one<p>two</p>three</p></div>'),
    '<div data-pm-rich-text="1"><p>one</p><p>two</p>three</div>',
  );
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><p>lead<strong>bold<blockquote>quote</blockquote>tail</strong></p></div>'),
    '<div data-pm-rich-text="1"><p>lead<strong>bold</strong></p><blockquote>quote</blockquote>tail</div>',
  );
});

test("implicitly closes consecutive list items without breaking nested lists", () => {
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><ul><li>one<li>two</li>three</li></ul></div>'),
    '<div data-pm-rich-text="1"><ul><li>one</li><li>two</li>three</ul></div>',
  );
  assert.equal(
    normalizeBugRichText('<div data-pm-rich-text="1"><ul><li>outer<ul><li>inner<li>next</ul>tail<li>last</ul></div>'),
    '<div data-pm-rich-text="1"><ul><li>outer<ul><li>inner</li><li>next</li></ul>tail</li><li>last</li></ul></div>',
  );
});

test("decodes safe entities before canonical escaping", () => {
  const value = '<div data-pm-rich-text="1"><p>&lt;safe&gt; &amp; &#35; &#x1F600; &unknown;</p></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p>&lt;safe&gt; &amp; # 😀 &amp;unknown;</p></div>',
  );
  assert.equal(bugRichTextToPlainText(value), '<safe> & # 😀 &unknown;');
});

test("handles empty values and out-of-range numeric entities without throwing", () => {
  for (const value of [undefined, null, ""]) {
    assert.equal(normalizeBugRichText(value), '<div data-pm-rich-text="1"><p></p></div>');
    assert.equal(bugRichTextToPlainText(value), "");
  }

  const invalidEntities = '<div data-pm-rich-text="1"><p>&#x110000; &#55296; &#0;</p></div>';
  assert.doesNotThrow(() => normalizeBugRichText(invalidEntities));
  assert.equal(
    normalizeBugRichText(invalidEntities),
    '<div data-pm-rich-text="1"><p>� � �</p></div>',
  );
});

test("safely falls back to escaped legacy text when managed nesting exceeds the depth limit", () => {
  const value = `<div data-pm-rich-text="1"><p>${"<unknown>".repeat(3000)}deep${"</unknown>".repeat(3000)}</p></div>`;

  assert.doesNotThrow(() => normalizeBugRichText(value));
  assert.doesNotThrow(() => bugRichTextToPlainText(value));
  assert.equal(normalizeBugRichText(value), legacyExpected(value));
  assert.equal(bugRichTextToPlainText(value), value);
});

test("requires exactly one managed root and treats multiple roots as legacy text", () => {
  const value = '<div data-pm-rich-text="1"><p>one</p></div><div data-pm-rich-text="1"><p>two</p></div>';

  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p>&lt;div data-pm-rich-text=&quot;1&quot;&gt;&lt;p&gt;one&lt;/p&gt;&lt;/div&gt;&lt;div data-pm-rich-text=&quot;1&quot;&gt;&lt;p&gt;two&lt;/p&gt;&lt;/div&gt;</p></div>',
  );
});

test("rejects duplicate markers, nested markers, and an unclosed managed root", () => {
  const values = [
    '<div data-pm-rich-text="1" data-pm-rich-text="1"><p>duplicate</p></div>',
    '<div data-pm-rich-text="1"><section data-pm-rich-text="1">nested</section></div>',
    '<div data-pm-rich-text="1"><p>unclosed</p>',
  ];

  for (const value of values) {
    assert.equal(normalizeBugRichText(value), legacyExpected(value));
    assert.equal(bugRichTextToPlainText(value), value);
  }
});

test("dispatches every supported rich-text action in restore, mutate, sync, focus order", () => {
  const cases = [
    ["undo", undefined, ["command", "undo", undefined]],
    ["redo", undefined, ["command", "redo", undefined]],
    ...["p", "h1", "h2", "h3", "h4", "h5", "h6"].map((value) => ["paragraph", value, ["command", "formatBlock", value]]),
    ["bold", undefined, ["command", "bold", undefined]],
    ["italic", undefined, ["command", "italic", undefined]],
    ["underline", undefined, ["command", "underline", undefined]],
    ["strike", undefined, ["command", "strikeThrough", undefined]],
    ["ordered-list", undefined, ["command", "insertOrderedList", undefined]],
    ["unordered-list", undefined, ["command", "insertUnorderedList", undefined]],
    ["quote", undefined, ["command", "formatBlock", "blockquote"]],
    ["align-left", undefined, ["command", "justifyLeft", undefined]],
    ["align-center", undefined, ["command", "justifyCenter", undefined]],
    ["align-right", undefined, ["command", "justifyRight", undefined]],
    ...["8px", "10px", "12px", "14px", "16px", "18px", "24px", "30px", "32px", "36px", "48px"].map((value) => ["font-size", value, ["style", "font-size", value]]),
    ...["system-ui", "Microsoft YaHei", "PingFang SC", "SimSun", "FangSong", "SimHei", "Arial", "Arial Black", "Comic Sans MS", "Courier New", "Helvetica", "Symbol", "Tahoma", "Times New Roman"].map((value) => ["font-family", value, ["style", "font-family", value]]),
    ...["#1f2937", "#246bfd", "#16a34a", "#ea580c", "#dc2626", "#7c3aed"].map((value) => ["text-color", value, ["style", "color", value]]),
    ...["#fff3bf", "#dbeafe", "#dcfce7", "#fee2e2", "#f3e8ff", ""].map((value) => ["highlight", value, ["style", "background-color", value]]),
    ["link", "HTTPS://Example.COM/path", ["link", "https://example.com/path"]],
    ["clear", undefined, ["clear"]],
    ["fullscreen", undefined, ["fullscreen"]],
  ];

  for (const [action, value, mutation] of cases) {
    const { calls, dependencies } = makeCommandDependencies();
    assert.equal(applyBugRichTextCommand(action, value, dependencies), true, `${action}:${value ?? ""}`);
    assert.deepEqual(calls, [["restore"], mutation, ["sync"], ["focus"]], `${action}:${value ?? ""}`);
  }
});

test("dispatches retained toolbar actions and hidden compatibility actions", () => {
  const cases = [
    ["task-list", undefined, ["command", "insertText", "☐ "]],
    ["multilevel-list", undefined, ["command", "insertOrderedList", undefined]],
    ["outdent", undefined, ["command", "outdent", undefined]],
    ["indent", undefined, ["command", "indent", undefined]],
    ["line-height", "1.1", ["style", "line-height", "1.1"]],
    ["line-height", "1.5", ["style", "line-height", "1.5"]],
  ];
  for (const [action, value, expectedMutation] of cases) {
    const { calls, dependencies } = makeCommandDependencies();
    assert.equal(applyBugRichTextCommand(action, value, dependencies), true, `${action}:${value}`);
    assert.deepEqual(calls, [
      ["restore"],
      expectedMutation,
      ["sync"],
      ["focus"],
    ]);
  }

  const { calls, dependencies } = makeCommandDependencies();
  assert.equal(applyBugRichTextCommand("line-height", "9", dependencies), false);
  assert.deepEqual(calls, []);
});

test("rejects unsupported rich-text actions and values without any side effects", () => {
  const cases = [
    ["paragraph", "h7"],
    ["font-size", "13px"],
    ["text-color", "red"],
    ["text-color", "#ffffff"],
    ["highlight", "transparent"],
    ["link", "javascript:alert(1)"],
    ["link", "//example.com/path"],
    ["unknown", "anything"],
  ];

  for (const [action, value] of cases) {
    const { calls, dependencies } = makeCommandDependencies();
    assert.equal(applyBugRichTextCommand(action, value, dependencies), false, `${action}:${value}`);
    assert.deepEqual(calls, [], `${action}:${value}`);
  }
});

test("validates dispatcher dependencies before restoring selection", () => {
  const calls = [];
  assert.equal(applyBugRichTextCommand("bold", undefined, {
    restoreSelection: () => calls.push("restore"),
    sync: () => calls.push("sync"),
    focus: () => calls.push("focus"),
  }), false);
  assert.deepEqual(calls, []);
});

test("omits the multilevel-list control and its 1.1 icon while retaining dispatcher compatibility", () => {
  const toolbarMarkupSource = moduleSource.match(/const TOOLBAR_MARKUP = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const toolbarControlsSource = moduleSource.match(/const TOOLBAR_CONTROLS = \[([\s\S]*?)\n\];/)?.[1] ?? "";

  assert.notEqual(toolbarMarkupSource, "", "TOOLBAR_MARKUP source must remain inspectable");
  assert.notEqual(toolbarControlsSource, "", "TOOLBAR_CONTROLS source must remain inspectable");
  assert.doesNotMatch(toolbarMarkupSource, /multilevelList|1\.1/);
  assert.doesNotMatch(toolbarControlsSource, /multilevel-list|TOOLBAR_MARKUP\.multilevelList/);
  assert.match(moduleSource, /\["multilevel-list",\s*\["insertOrderedList"\]\]/);
});

test("renders task-list and alignment as direct standard toolbar buttons", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const actions = ["task-list", "align-left", "align-center", "align-right"];

  assert.equal(harness.control("more"), null);
  assert.equal(harness.host.querySelector('[data-bug-rich-text-more-menu="more"]'), null);
  assert.ok(actions.every((action) => harness.control(action)));
  assert.equal(harness.control("task-list").getAttribute("aria-pressed"), null);
  assert.equal(harness.control("align-left").getAttribute("aria-pressed"), "true");
  assert.equal(harness.control("align-center").getAttribute("aria-pressed"), "false");
  assert.equal(harness.control("align-right").getAttribute("aria-pressed"), "false");

  editor.destroy();
});

test("creates the simplified accessible toolbar and keeps value, disabled, focus, and clear state synchronized", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  assert.equal(harness.toolbar.children.length, 19);
  assert.deepEqual(
    harness.toolbar.querySelectorAll("[data-rich-text-action]")
      .filter((control) => !control.getAttribute("role")?.startsWith("menuitem") && !control.hasAttribute("hidden"))
      .map((control) => control.getAttribute("data-rich-text-action")),
    ["paragraph", "font-family", "font-size", "bold", "italic", "underline", "strike", "text-color", "highlight", "ordered-list", "unordered-list", "task-list", "align-left", "align-center", "align-right"],
  );
  assert.deepEqual(
    harness.toolbar.querySelectorAll("[data-rich-text-action]")
      .filter((control) => control.hasAttribute("hidden"))
      .map((control) => control.getAttribute("data-rich-text-action")),
    ["undo", "redo", "clear", "quote"],
  );
  for (const action of ["underline", "strike", "text-color", "highlight", "ordered-list", "unordered-list", "task-list", "align-left", "align-center", "align-right"]) {
    assert.ok(harness.control(action).innerHTML.includes("<svg"), action);
  }
  assert.deepEqual(
    harness.toolbar.children
      .filter((item) => item.hasAttribute("data-bug-rich-text-group-start"))
      .map((item) => item.getAttribute("data-bug-rich-text-group-start")),
    ["font-family", "font-size", "bold", "text-color", "ordered-list", "task-list", "align-left"],
  );
  for (const control of harness.toolbar.querySelectorAll("[data-rich-text-action]")) {
    assert.ok(control.getAttribute("aria-label"), control.getAttribute("data-rich-text-action"));
    const action = control.getAttribute("data-rich-text-action");
    if (["bold", "italic", "underline", "strike", "ordered-list", "unordered-list", "quote"].includes(action)) {
      assert.equal(control.getAttribute("aria-pressed"), "false");
    } else if (action.startsWith("align-")) {
      assert.equal(control.getAttribute("aria-pressed"), action === "align-left" ? "true" : "false");
    } else if (control.tagName === "BUTTON") {
      assert.equal(control.getAttribute("aria-pressed"), null);
    }
  }
  for (const action of ["link", "line-height", "fullscreen", "multilevel-list", "alignment", "outdent", "indent"]) {
    assert.equal(harness.control(action), null, `${action} has no toolbar control`);
  }

  editor.setValue('legacy <img src=x onerror="evil()">');
  assert.equal(harness.editable.innerHTML, '<p>legacy &lt;img src=x onerror=&quot;evil()&quot;&gt;</p>');
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><p>legacy &lt;img src=x onerror=&quot;evil()&quot;&gt;</p></div>');
  harness.editable.innerHTML = "<h2>Changed</h2>";
  harness.editable.dispatchEvent(fakeEvent("input"));
  assert.equal(editor.getValue(), '<div data-pm-rich-text="1"><h2>Changed</h2></div>');
  harness.editable.innerHTML = "<p>Blurred</p>";
  harness.editable.dispatchEvent(fakeEvent("blur"));
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><p>Blurred</p></div>');
  harness.editable.innerHTML = '<span style="font-size: 12px;">Browser style</span>';
  harness.editable.dispatchEvent(fakeEvent("blur"));
  assert.equal(harness.editable.innerHTML, '<span style="font-size:12px">Browser style</span>');
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><span style="font-size:12px">Browser style</span></div>');

  editor.focus();
  assert.equal(harness.documentRef.activeElement, harness.editable);
  editor.setDisabled(true);
  assert.equal(harness.editable.getAttribute("contenteditable"), "false");
  assert.ok(harness.toolbar.querySelectorAll("button").every((control) => control.disabled));
  editor.setDisabled(false);
  assert.equal(harness.editable.getAttribute("contenteditable"), "true");
  assert.ok(harness.toolbar.querySelectorAll("button").every((control) => !control.disabled));

  editor.clear();
  assert.equal(harness.editable.innerHTML, "<p></p>");
  assert.equal(editor.getValue(), '<div data-pm-rich-text="1"><p></p></div>');
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("renders the figure-2 native chevron on every text and color picker trigger", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  for (const action of ["paragraph", "font-family", "font-size", "text-color", "highlight"]) {
    const trigger = harness.control(action);
    assert.match(trigger.innerHTML, /<svg\b[^>]*class="bug-rich-text-trigger-chevron"/, `${action} uses an inline SVG chevron`);
    assert.match(trigger.innerHTML, /<path\b[^>]*d="m2 3 3 3 3-3"/, `${action} chevron uses the shared target path`);
  }
  editor.destroy();
});

test("portals floating rich-text menus outside the toolbar and restores them on close", () => {
  const cases = [
    ["paragraph", '[data-bug-rich-text-paragraph-menu="paragraph"]'],
    ["font-family", '[data-bug-rich-text-font-menu="font-family"]'],
    ["font-size", '[data-bug-rich-text-font-size-menu="font-size"]'],
    ["text-color", '[data-bug-rich-text-color-menu="text-color"]'],
    ["highlight", '[data-bug-rich-text-color-menu="highlight"]'],
  ];

  for (const [action, menuSelector] of cases) {
    const harness = createEditorHarness();
    const editor = createBugRichTextEditor(harness);
    const trigger = harness.control(action);
    const menu = harness.toolbar.querySelector(menuSelector);
    menu.offsetWidth = 120;
    menu.offsetHeight = 90;
    trigger.boundingRect = { left: 40, top: 20, right: 80, bottom: 48, width: 40, height: 28 };

    trigger.dispatchEvent(fakeEvent("click"));

    assert.equal(menu.hasAttribute("hidden"), false, `${action} opens`);
    assert.equal(harness.toolbar.contains(menu), false, `${action} menu must escape the scroll container`);
    assert.equal(harness.documentRef.body.contains(menu), true, `${action} menu must use the document portal`);
    assert.equal(menu.classList.contains("bug-rich-text-menu--portal"), true, `${action} menu gets fixed portal styling`);

    trigger.dispatchEvent(fakeEvent("click"));

    assert.equal(menu.hasAttribute("hidden"), true, `${action} closes`);
    assert.equal(harness.toolbar.contains(menu), true, `${action} menu returns to its picker`);
    assert.equal(harness.documentRef.body.contains(menu), false, `${action} portal is reclaimed`);
    assert.equal(menu.classList.contains("bug-rich-text-menu--portal"), false, `${action} portal styling is removed`);
    editor.destroy();
    assert.equal(harness.listenerCount(), 0, `${action} listeners are released`);
  }
});

test("keeps portaled menus interactive, clamped, repositioned, and reclaimed across lifecycle transitions", () => {
  const harness = createEditorHarness();
  harness.documentRef.defaultView.innerWidth = 320;
  harness.documentRef.defaultView.innerHeight = 240;
  const editor = createBugRichTextEditor(harness);
  const fontSizeTrigger = harness.control("font-size");
  const fontSizeMenu = harness.toolbar.querySelector('[data-bug-rich-text-font-size-menu="font-size"]');
  const fontSizeOption = fontSizeMenu.querySelectorAll('[data-bug-rich-text-font-size-option="font-size"]')[0];
  fontSizeTrigger.boundingRect = { left: 260, top: 190, right: 300, bottom: 218, width: 40, height: 28 };
  fontSizeMenu.offsetWidth = 76;
  fontSizeMenu.offsetHeight = 100;

  fontSizeTrigger.dispatchEvent(fakeEvent("click"));

  assert.equal(fontSizeMenu.style.getPropertyValue("left"), "236px", "menu stays inside the viewport");
  assert.equal(fontSizeMenu.style.getPropertyValue("top"), "85px", "menu flips above when below would overflow");
  harness.documentRef.dispatchEvent(fakeEvent("mousedown", { target: fontSizeOption }));
  assert.equal(fontSizeMenu.hasAttribute("hidden"), false, "pointer interaction inside a portaled menu is not outside-click");

  fontSizeTrigger.boundingRect = { left: 0, top: 20, right: 40, bottom: 48, width: 40, height: 28 };
  harness.toolbar.dispatchEvent(fakeEvent("scroll"));
  assert.equal(fontSizeMenu.style.getPropertyValue("left"), "8px", "toolbar scrolling reclamps the open menu");
  assert.equal(fontSizeMenu.style.getPropertyValue("top"), "53px", "toolbar scrolling keeps the menu attached below its trigger");

  fontSizeTrigger.boundingRect = { left: 100, top: 30, right: 140, bottom: 58, width: 40, height: 28 };
  harness.documentRef.defaultView.dispatchEvent(fakeEvent("resize"));
  assert.equal(fontSizeMenu.style.getPropertyValue("left"), "100px", "window resize repositions the open menu");
  assert.equal(fontSizeMenu.style.getPropertyValue("top"), "63px");

  fontSizeTrigger.boundingRect = { left: 150, top: 40, right: 190, bottom: 68, width: 40, height: 28 };
  harness.documentRef.defaultView.dispatchEvent(fakeEvent("scroll"));
  assert.equal(fontSizeMenu.style.getPropertyValue("left"), "150px", "window scrolling keeps the portal attached");
  assert.equal(fontSizeMenu.style.getPropertyValue("top"), "73px");

  fontSizeTrigger.dispatchEvent(fakeEvent("click"));
  const paragraphTrigger = harness.control("paragraph");
  const paragraphMenu = harness.toolbar.querySelector('[data-bug-rich-text-paragraph-menu="paragraph"]');
  paragraphTrigger.boundingRect = { left: 20, top: 30, right: 68, bottom: 58, width: 48, height: 28 };
  paragraphMenu.offsetWidth = 136;
  paragraphMenu.offsetHeight = 180;
  paragraphTrigger.dispatchEvent(fakeEvent("click"));
  editor.setDisabled(true);
  assert.equal(paragraphMenu.hasAttribute("hidden"), true, "disabling closes every picker type");
  assert.equal(harness.toolbar.contains(paragraphMenu), true, "disabling reclaims the portaled menu");
  assert.equal(paragraphTrigger.getAttribute("aria-expanded"), "false");

  editor.setDisabled(false);
  const fontTrigger = harness.control("font-family");
  const fontMenu = harness.toolbar.querySelector('[data-bug-rich-text-font-menu="font-family"]');
  fontTrigger.boundingRect = { left: 40, top: 20, right: 112, bottom: 48, width: 72, height: 28 };
  fontMenu.offsetWidth = 164;
  fontMenu.offsetHeight = 300;
  fontTrigger.dispatchEvent(fakeEvent("click"));
  editor.destroy();
  assert.equal(fontMenu.hasAttribute("hidden"), true, "destroy closes an open portal");
  assert.equal(harness.toolbar.contains(fontMenu), true, "destroy returns the menu to its owner");
  assert.equal(harness.documentRef.body.contains(fontMenu), false);
  assert.equal(harness.listenerCount(), 0, "portal positioning listeners do not leak");
});

test("captures every non-bubbling element scroll once and stops repositioning closed or destroyed portals", () => {
  const harness = createEditorHarness();
  const scrollAncestor = harness.documentRef.createElement("form");
  harness.documentRef.body.appendChild(scrollAncestor);
  scrollAncestor.appendChild(harness.host);
  const editor = createBugRichTextEditor(harness);
  const trigger = harness.control("font-size");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-font-size-menu="font-size"]');
  menu.offsetWidth = 76;
  menu.offsetHeight = 100;
  trigger.boundingRect = { left: 100, top: 30, right: 140, bottom: 58, width: 40, height: 28 };
  trigger.dispatchEvent(fakeEvent("click"));

  trigger.boundingRect = { left: 150, top: 40, right: 190, bottom: 68, width: 40, height: 28 };
  const ancestorWrites = menu.style.getSetCount("left");
  scrollAncestor.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getPropertyValue("left"), "150px", "a scrolling modal/form ancestor repositions the portal");
  assert.equal(menu.style.getSetCount("left"), ancestorWrites + 1, "one element scroll causes one layout update");

  trigger.boundingRect = { left: 200, top: 50, right: 240, bottom: 78, width: 40, height: 28 };
  const bodyWrites = menu.style.getSetCount("left");
  harness.documentRef.body.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getPropertyValue("left"), "200px", "the document capture path covers arbitrary scrolling elements");
  assert.equal(menu.style.getSetCount("left"), bodyWrites + 1);

  trigger.boundingRect = { left: 80, top: 60, right: 120, bottom: 88, width: 40, height: 28 };
  const toolbarWrites = menu.style.getSetCount("left");
  harness.toolbar.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getPropertyValue("left"), "80px");
  assert.equal(menu.style.getSetCount("left"), toolbarWrites + 1, "toolbar scrolling is not handled twice");

  const captureTokens = () => [...harness.registry].filter((token) =>
    token.target === harness.documentRef && token.type === "scroll" && token.capture);
  assert.equal(captureTokens().length, 1, "one editor owns one document capture listener");

  trigger.dispatchEvent(fakeEvent("click"));
  const closedWrites = menu.style.getSetCount("left");
  scrollAncestor.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getSetCount("left"), closedWrites, "closed menus skip scroll positioning");

  trigger.dispatchEvent(fakeEvent("click"));
  editor.setDisabled(true);
  const disabledWrites = menu.style.getSetCount("left");
  harness.documentRef.body.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getSetCount("left"), disabledWrites, "disabled menus skip scroll positioning");

  editor.setDisabled(false);
  trigger.dispatchEvent(fakeEvent("click"));
  const destroyedWrites = menu.style.getSetCount("left");
  editor.destroy();
  assert.equal(captureTokens().length, 0, "destroy removes the capture listener with matching options");
  scrollAncestor.dispatchEvent(fakeEvent("scroll", { bubbles: false }));
  assert.equal(menu.style.getSetCount("left"), destroyedWrites, "destroyed editors never reposition");
  assert.equal(harness.listenerCount(), 0);
});

test("gives all five picker menus unique ARIA ownership and an option focus target", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const cases = [
    ["paragraph", '[data-bug-rich-text-paragraph-menu="paragraph"]', '[data-bug-rich-text-paragraph-option="paragraph"]'],
    ["font-family", '[data-bug-rich-text-font-menu="font-family"]', '[data-bug-rich-text-font-option="font-family"]'],
    ["font-size", '[data-bug-rich-text-font-size-menu="font-size"]', '[data-bug-rich-text-font-size-option="font-size"]'],
    ["text-color", '[data-bug-rich-text-color-menu="text-color"]', '[data-bug-rich-text-color-option="text-color"]'],
    ["highlight", '[data-bug-rich-text-color-menu="highlight"]', '[data-bug-rich-text-color-option="highlight"]'],
  ];
  const ids = new Set();

  for (const [action, menuSelector, optionSelector] of cases) {
    const trigger = harness.control(action);
    const menu = harness.toolbar.querySelector(menuSelector);
    const options = menu.querySelectorAll(optionSelector);
    assert.ok(trigger.getAttribute("id"), `${action} trigger has an id`);
    assert.ok(menu.getAttribute("id"), `${action} menu has an id`);
    assert.equal(trigger.getAttribute("aria-controls"), menu.getAttribute("id"), `${action} owns its menu`);
    assert.equal(menu.getAttribute("aria-labelledby"), trigger.getAttribute("id"), `${action} menu is labelled by its trigger`);
    ids.add(trigger.getAttribute("id"));
    ids.add(menu.getAttribute("id"));
    const selected = options.filter((option) => option.getAttribute("aria-checked") === "true");
    const focusTarget = options.find((option) => option.getAttribute("tabindex") === "0");
    assert.ok(focusTarget, `${action} has a focus target`);
    assert.equal(focusTarget.getAttribute("tabindex"), "0", `${action} focus target is the roving tab stop`);
    assert.ok(options.filter((option) => option !== focusTarget).every((option) => option.getAttribute("tabindex") === "-1"));

    trigger.dispatchEvent(fakeEvent("click"));
    assert.equal(
      harness.documentRef.body.contains(menu),
      action !== "more",
      `${action} uses the expected ${action === "more" ? "inline row" : "portal"}`,
    );
    assert.ok(harness.documentRef.activeElement === focusTarget, `${action} focuses its option target`);
    const escape = fakeEvent("keydown", { key: "Escape", bubbles: true });
    focusTarget.dispatchEvent(escape);
    assert.equal(escape.defaultPrevented, true, `${action} Escape is consumed`);
    assert.equal(escape.propagationStopped, true, `${action} Escape stops before document handling`);
    assert.equal(menu.hasAttribute("hidden"), true, `${action} Escape closes the menu`);
    assert.ok(harness.documentRef.activeElement === trigger, `${action} Escape restores trigger focus`);
  }

  assert.equal(ids.size, cases.length * 2, "every trigger and menu id is unique");
  editor.destroy();
});

test("shares wrapping navigation, single activation, and safe cross-picker focus across portaled menus", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const paragraph = harness.control("paragraph");
  const paragraphMenu = harness.toolbar.querySelector('[data-bug-rich-text-paragraph-menu="paragraph"]');
  const paragraphOptions = paragraphMenu.querySelectorAll('[data-bug-rich-text-paragraph-option="paragraph"]');
  const paragraphOption = (value) => paragraphOptions.find((option) => option.value === value);
  harness.documentRef.selection.range = new FakeRange(harness.editable, "shared-picker-owned");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  paragraph.dispatchEvent(fakeEvent("click"));
  paragraphOption("p").dispatchEvent(fakeEvent("keydown", { key: "ArrowDown" }));
  assert.ok(harness.documentRef.activeElement === paragraphOption("h1"), "ArrowDown wraps to the first option");
  paragraphOption("h1").dispatchEvent(fakeEvent("keydown", { key: "ArrowUp" }));
  assert.ok(harness.documentRef.activeElement === paragraphOption("p"), "ArrowUp wraps to the last option");
  paragraphOption("p").dispatchEvent(fakeEvent("keydown", { key: "Home" }));
  assert.ok(harness.documentRef.activeElement === paragraphOption("h1"));
  paragraphOption("h1").dispatchEvent(fakeEvent("keydown", { key: "End" }));
  assert.ok(harness.documentRef.activeElement === paragraphOption("p"));

  paragraphOption("p").dispatchEvent(fakeEvent("keydown", { key: "Home" }));
  paragraphOption("h1").dispatchEvent(fakeEvent("keydown", { key: "ArrowDown" }));
  const enter = fakeEvent("keydown", { key: "Enter" });
  const beforeEnter = harness.documentRef.commands.length;
  paragraphOption("h2").dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true);
  assert.equal(harness.documentRef.commands.length, beforeEnter + 1, "Enter activates exactly once");
  assert.deepEqual(harness.documentRef.commands.at(-1), ["formatBlock", "h2"]);
  assert.equal(paragraphMenu.hasAttribute("hidden"), true);

  paragraph.dispatchEvent(fakeEvent("click"));
  paragraphOption("h2").dispatchEvent(fakeEvent("keydown", { key: "ArrowDown" }));
  const space = fakeEvent("keydown", { key: " " });
  const beforeSpace = harness.documentRef.commands.length;
  paragraphOption("h3").dispatchEvent(space);
  assert.equal(space.defaultPrevented, true);
  assert.equal(harness.documentRef.commands.length, beforeSpace + 1, "Space activates exactly once");
  assert.deepEqual(harness.documentRef.commands.at(-1), ["formatBlock", "h3"]);

  paragraph.dispatchEvent(fakeEvent("click"));
  const font = harness.control("font-family");
  const fontMenu = harness.toolbar.querySelector('[data-bug-rich-text-font-menu="font-family"]');
  const selectedFont = fontMenu.querySelectorAll('[data-bug-rich-text-font-option="font-family"]')
    .find((option) => option.getAttribute("aria-checked") === "true");
  font.dispatchEvent(fakeEvent("click"));
  assert.equal(paragraphMenu.hasAttribute("hidden"), true, "cross-picker open closes the previous portal");
  assert.equal(harness.toolbar.contains(paragraphMenu), true, "closed cross-picker menu is reclaimed");
  assert.ok(harness.documentRef.activeElement === selectedFont, "focus moves into the newly opened picker");

  const fontSize = harness.control("font-size");
  const fontSizeMenu = harness.toolbar.querySelector('[data-bug-rich-text-font-size-menu="font-size"]');
  const documentEscape = fakeEvent("keydown", { key: "Escape" });
  harness.documentRef.dispatchEvent(documentEscape);
  assert.equal(documentEscape.defaultPrevented, true, "document Escape closes the active font menu");
  assert.equal(documentEscape.propagationStopped, false, "document Escape has no parent propagation to stop");
  assert.equal(fontMenu.hasAttribute("hidden"), true, "document Escape closes the font menu");
  assert.equal(harness.documentRef.activeElement, font, "document Escape restores the font trigger focus");
  fontSize.dispatchEvent(fakeEvent("click"));
  harness.documentRef.dispatchEvent(fakeEvent("mousedown", { target: harness.host }));
  assert.equal(fontSizeMenu.hasAttribute("hidden"), true, "outside click closes a non-compact portal");
  assert.ok(harness.documentRef.activeElement === fontSize, "outside close restores trigger focus");

  paragraph.dispatchEvent(fakeEvent("click"));
  paragraphOption("h3").dispatchEvent(fakeEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(paragraphMenu.hasAttribute("hidden"), true, "picker Escape closes without bubbling");
  editor.destroy();
});

test("resets picker roving state to the selected option on close, disable, and destroy", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const cases = [
    ["paragraph", '[data-bug-rich-text-paragraph-menu="paragraph"]', '[data-bug-rich-text-paragraph-option="paragraph"]', "escape"],
    ["font-family", '[data-bug-rich-text-font-menu="font-family"]', '[data-bug-rich-text-font-option="font-family"]', "disable"],
    ["font-size", '[data-bug-rich-text-font-size-menu="font-size"]', '[data-bug-rich-text-font-size-option="font-size"]', "destroy"],
  ];

  for (const [action, menuSelector, optionSelector, transition] of cases) {
    const trigger = harness.control(action);
    const menu = harness.toolbar.querySelector(menuSelector);
    const options = menu.querySelectorAll(optionSelector);
    const selected = options.find((option) => option.getAttribute("aria-checked") === "true");
    const next = options[(options.indexOf(selected) + 1) % options.length];
    trigger.dispatchEvent(fakeEvent("click"));
    selected.dispatchEvent(fakeEvent("keydown", { key: "ArrowDown" }));
    assert.equal(next.getAttribute("tabindex"), "0", `${action} moves its roving tab stop`);

    if (transition === "escape") {
      next.dispatchEvent(fakeEvent("keydown", { key: "Escape", bubbles: true }));
    } else if (transition === "disable") {
      editor.setDisabled(true);
      editor.setDisabled(false);
    } else {
      editor.destroy();
    }

    assert.equal(selected.getAttribute("tabindex"), "0", `${transition} restores the selected tab stop`);
    assert.equal(next.getAttribute("tabindex"), "-1", `${transition} clears the temporary roving tab stop`);
  }

  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("replaces native color selects with compact accessible color palettes", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const textColor = harness.control("text-color");
  const highlight = harness.control("highlight");
  const textMenu = harness.toolbar.querySelector('[data-bug-rich-text-color-menu="text-color"]');
  const highlightMenu = harness.toolbar.querySelector('[data-bug-rich-text-color-menu="highlight"]');

  assert.equal(textColor.tagName, "BUTTON");
  assert.equal(highlight.tagName, "BUTTON");
  assert.equal(highlight.textContent, "", "the highlighter must be a fixed SVG icon rather than a rendered pencil glyph");
  assert.equal(textColor.getAttribute("aria-haspopup"), "menu");
  assert.equal(highlight.getAttribute("aria-haspopup"), "menu");
  assert.equal(textMenu.hasAttribute("hidden"), true);
  assert.equal(highlightMenu.hasAttribute("hidden"), true);
  const menuSection = (className) => textMenu.children.find((section) => section.classList.contains(className));
  assert.equal(menuSection("bug-rich-text-color-menu-default").children[1].nodeValue, "默认");
  assert.equal(menuSection("bug-rich-text-color-menu-recent").textContent, "最近使用");
  assert.equal(menuSection("bug-rich-text-color-menu-custom").textContent, "自定义颜色");
  assert.equal(
    textMenu.querySelectorAll('[data-bug-rich-text-color-option="text-color"]').length,
    56,
    "the reference palette keeps eight color columns through seven rows",
  );
  assert.equal(harness.toolbar.querySelectorAll("select").map((control) => control.getAttribute("data-rich-text-action")).includes("text-color"), false);
  assert.equal(harness.toolbar.querySelectorAll("select").map((control) => control.getAttribute("data-rich-text-action")).includes("highlight"), false);

  textColor.dispatchEvent(fakeEvent("click"));
  assert.equal(textMenu.hasAttribute("hidden"), false);
  assert.equal(textColor.getAttribute("aria-expanded"), "true");
  const redText = textMenu.querySelectorAll('[data-bug-rich-text-color-option="text-color"]')
    .find((option) => option.value === "#dc2626");
  assert.ok(redText);
  harness.documentRef.selection.range = new FakeRange(harness.editable);
  redText.dispatchEvent(fakeEvent("click"));
  assert.equal(textMenu.hasAttribute("hidden"), true);
  assert.equal(textColor.value, "#dc2626");
  assert.equal(textColor.style.getPropertyValue("--bug-rich-text-selected-color"), "#dc2626");

  highlight.dispatchEvent(fakeEvent("click"));
  assert.equal(highlightMenu.hasAttribute("hidden"), false);
  const clearHighlight = highlightMenu.querySelectorAll('[data-bug-rich-text-color-option="highlight"]')
    .find((option) => option.value === "");
  assert.ok(clearHighlight);
  clearHighlight.dispatchEvent(fakeEvent("click"));
  assert.equal(highlightMenu.hasAttribute("hidden"), true);
  assert.equal(highlight.value, "");

  textColor.dispatchEvent(fakeEvent("click"));
  harness.documentRef.dispatchEvent(fakeEvent("keydown", { key: "Escape" }));
  assert.equal(textMenu.hasAttribute("hidden"), true);
  editor.destroy();
});

test("replaces the paragraph select with the reference heading-style menu", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const paragraph = harness.control("paragraph");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-paragraph-menu="paragraph"]');
  const options = menu.querySelectorAll('[data-bug-rich-text-paragraph-option="paragraph"]');

  assert.equal(paragraph.tagName, "BUTTON");
  assert.equal(paragraph.textContent, "正文");
  assert.equal(paragraph.getAttribute("aria-haspopup"), "menu");
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.deepEqual(options.map((option) => option.value), ["h1", "h2", "h3", "h4", "h5", "h6", "p"]);
  assert.equal(options.find((option) => option.value === "p").getAttribute("aria-checked"), "true");
  assert.equal(harness.toolbar.querySelectorAll("select").some((control) => control.getAttribute("data-rich-text-action") === "paragraph"), false);

  paragraph.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), false);
  const headingFour = options.find((option) => option.value === "h4");
  harness.documentRef.selection.range = new FakeRange(harness.editable);
  headingFour.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.equal(paragraph.textContent, "标题4");
  assert.equal(paragraph.value, "h4");
  assert.equal(headingFour.getAttribute("aria-checked"), "true");

  paragraph.dispatchEvent(fakeEvent("click"));
  harness.documentRef.dispatchEvent(fakeEvent("keydown", { key: "Escape" }));
  assert.equal(menu.hasAttribute("hidden"), true);
  editor.destroy();
});

test("replaces the font select with the reference Chinese and English font menu", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const font = harness.control("font-family");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-font-menu="font-family"]');
  const options = menu.querySelectorAll('[data-bug-rich-text-font-option="font-family"]');

  assert.equal(font.tagName, "BUTTON");
  assert.equal(font.textContent, "黑体");
  assert.equal(font.value, "SimHei");
  assert.equal(font.getAttribute("aria-haspopup"), "menu");
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.deepEqual(
    options.map((option) => option.value),
    ["Microsoft YaHei", "PingFang SC", "SimSun", "FangSong", "SimHei", "Arial", "Arial Black", "Comic Sans MS", "Courier New", "Helvetica", "Symbol", "Tahoma", "Times New Roman"],
  );
  assert.equal(menu.querySelector('[role="separator"]')?.getAttribute("data-bug-rich-text-font-separator"), "");
  assert.equal(options.find((option) => option.value === "SimHei").getAttribute("aria-checked"), "true");
  assert.equal(options.find((option) => option.value === "PingFang SC").getAttribute("aria-checked"), "false");
  assert.equal(harness.toolbar.querySelectorAll("select").some((control) => control.getAttribute("data-rich-text-action") === "font-family"), false);

  font.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), false);
  const arialBlack = options.find((option) => option.value === "Arial Black");
  harness.documentRef.selection.range = new FakeRange(harness.editable);
  arialBlack.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.equal(font.textContent, "Arial Black");
  assert.equal(font.value, "Arial Black");
  assert.equal(arialBlack.getAttribute("aria-checked"), "true");

  font.dispatchEvent(fakeEvent("click"));
  harness.documentRef.dispatchEvent(fakeEvent("keydown", { key: "Escape" }));
  assert.equal(menu.hasAttribute("hidden"), true);
  editor.destroy();
});

test("replaces the font-size select with the reference size menu", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const fontSize = harness.control("font-size");

  assert.equal(fontSize.tagName, "BUTTON");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-font-size-menu="font-size"]');
  const options = menu.querySelectorAll('[data-bug-rich-text-font-size-option="font-size"]');
  assert.equal(fontSize.textContent, "12px");
  assert.equal(fontSize.getAttribute("aria-haspopup"), "menu");
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.deepEqual(options.map((option) => option.value), ["8px", "10px", "12px", "14px", "16px", "18px", "24px", "30px", "32px", "36px", "48px"]);
  assert.equal(options.find((option) => option.value === "12px").getAttribute("aria-checked"), "true");
  assert.equal(harness.toolbar.querySelectorAll("select").some((control) => control.getAttribute("data-rich-text-action") === "font-size"), false);

  fontSize.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), false);
  const fortyEight = options.find((option) => option.value === "48px");
  harness.documentRef.selection.range = new FakeRange(harness.editable);
  fortyEight.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.equal(fontSize.textContent, "48px");
  assert.equal(fontSize.value, "48px");
  assert.equal(fortyEight.getAttribute("aria-checked"), "true");

  fontSize.dispatchEvent(fakeEvent("click"));
  harness.documentRef.dispatchEvent(fakeEvent("keydown", { key: "Escape" }));
  assert.equal(menu.hasAttribute("hidden"), true);
  editor.destroy();
});

test("direct task-list and alignment buttons execute commands and expose state", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const taskList = harness.control("task-list");
  const alignLeft = harness.control("align-left");
  const alignCenter = harness.control("align-center");
  const alignRight = harness.control("align-right");

  assert.equal(harness.control("more"), null);
  assert.equal(taskList.getAttribute("aria-pressed"), null);
  assert.equal(alignLeft.getAttribute("aria-pressed"), "true");
  assert.equal(alignCenter.getAttribute("aria-pressed"), "false");
  assert.equal(alignRight.getAttribute("aria-pressed"), "false");
  assert.equal(harness.control("alignment"), null);
  assert.equal(harness.control("outdent"), null);
  assert.equal(harness.control("indent"), null);

  harness.documentRef.selection.range = new FakeRange(harness.editable);
  taskList.dispatchEvent(fakeEvent("click"));
  assert.deepEqual(harness.documentRef.commands.at(-1), ["insertText", "☐ "]);

  const centerBlock = harness.documentRef.createElement("p");
  const centerText = harness.documentRef.createTextNode("center me");
  centerBlock.appendChild(centerText);
  harness.editable.appendChild(centerBlock);
  harness.documentRef.selection.range = new FakeRange(centerText, "center-command");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  alignCenter.dispatchEvent(fakeEvent("click"));
  assert.equal(alignCenter.getAttribute("aria-pressed"), "true");
  assert.deepEqual(harness.documentRef.commands.at(-1), ["justifyCenter", undefined]);

  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("bug rich text reloads legacy tags as text and preserves controlled content", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);

  editor.setValue("legacy <tag>\n第二行");
  assert.equal(harness.editable.innerHTML, "<p>legacy &lt;tag&gt;</p><p>第二行</p>");
  assert.equal(
    editor.getValue(),
    '<div data-pm-rich-text="1"><p>legacy &lt;tag&gt;</p><p>第二行</p></div>',
  );

  const managed = '<div data-pm-rich-text="1"><h2>标题</h2><p><strong>正文</strong></p></div>';
  editor.setValue(managed);
  assert.equal(harness.editable.innerHTML, "<h2>标题</h2><p><strong>正文</strong></p>");
  assert.equal(editor.getValue(), managed);

  assert.equal(harness.input.value, managed);
  assert.equal(editor.getValue(), managed);

  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("selection changes from keyboard and mouse refresh inline, list, and quote toggle states from DOM ancestry", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const strong = harness.documentRef.createElement("strong");
  const em = harness.documentRef.createElement("em");
  const inlineText = harness.documentRef.createTextNode("inline");
  em.appendChild(inlineText);
  strong.appendChild(em);
  harness.editable.appendChild(strong);
  const ordered = harness.documentRef.createElement("ol");
  const item = harness.documentRef.createElement("li");
  const listText = harness.documentRef.createTextNode("item");
  item.appendChild(listText);
  ordered.appendChild(item);
  harness.editable.appendChild(ordered);
  const quote = harness.documentRef.createElement("blockquote");
  const quoteText = harness.documentRef.createTextNode("quote");
  quote.appendChild(quoteText);
  harness.editable.appendChild(quote);
  const plainText = harness.documentRef.createTextNode("plain");
  harness.editable.appendChild(plainText);

  harness.documentRef.selection.range = new FakeRange(inlineText, "keyboard-inline");
  harness.editable.dispatchEvent(fakeEvent("keyup"));
  assert.equal(harness.control("bold").getAttribute("aria-pressed"), "true");
  assert.equal(harness.control("italic").getAttribute("aria-pressed"), "true");

  harness.documentRef.selection.range = new FakeRange(listText, "mouse-list");
  harness.editable.dispatchEvent(fakeEvent("mouseup"));
  assert.equal(harness.control("bold").getAttribute("aria-pressed"), "false");
  assert.equal(harness.control("ordered-list").getAttribute("aria-pressed"), "true");
  assert.equal(harness.control("unordered-list").getAttribute("aria-pressed"), "false");

  harness.documentRef.selection.range = new FakeRange(quoteText, "document-quote");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  assert.equal(harness.control("ordered-list").getAttribute("aria-pressed"), "false");
  assert.equal(harness.control("quote").getAttribute("aria-pressed"), "true");

  harness.documentRef.selection.range = new FakeRange(plainText, "plain");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  for (const action of ["bold", "italic", "underline", "strike", "ordered-list", "unordered-list", "quote"]) {
    assert.equal(harness.control(action).getAttribute("aria-pressed"), "false", action);
  }
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("selection changes synchronize direct alignment buttons from the active block", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const options = ["align-left", "align-center", "align-right"].map((action) => harness.control(action));
  const checked = () => options.find((option) => option.getAttribute("aria-pressed") === "true")?.getAttribute("data-rich-text-action");
  const paragraph = (text, alignment) => {
    const block = harness.documentRef.createElement("p");
    const node = harness.documentRef.createTextNode(text);
    if (alignment) block.style.setProperty("text-align", alignment);
    block.appendChild(node);
    harness.editable.appendChild(block);
    return node;
  };
  const centered = paragraph("centered", "center");
  const right = paragraph("right", "right");
  const plain = paragraph("plain");

  harness.documentRef.selection.range = new FakeRange(centered, "centered-block");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  assert.equal(checked(), "align-center");

  harness.documentRef.selection.range = new FakeRange(right, "right-block");
  harness.editable.dispatchEvent(fakeEvent("keyup"));
  assert.equal(checked(), "align-right");

  harness.documentRef.selection.range = new FakeRange(plain, "default-left-block");
  harness.editable.dispatchEvent(fakeEvent("mouseup"));
  assert.equal(checked(), "align-left", "an unaligned block keeps the default-left semantic");

  const mixed = new FakeRange(centered, "mixed-alignment-blocks");
  mixed.endContainer = right;
  harness.documentRef.selection.range = mixed;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  assert.equal(checked(), undefined, "mixed block alignment has no unified checked option");
  assert.ok(
    options.every((option) => option.getAttribute("aria-pressed") === "false"),
  );

  const plainEnd = paragraph("plain end");
  const sameEndpointsWithMixedMiddle = new FakeRange(plain, "left-center-left");
  sameEndpointsWithMixedMiddle.endContainer = plainEnd;
  sameEndpointsWithMixedMiddle.intersectingNodes.add(centered);
  harness.documentRef.selection.range = sameEndpointsWithMixedMiddle;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  assert.equal(checked(), undefined, "a differing middle block prevents a false left consensus");

  const rootSelection = new FakeRange(harness.editable, "root-selection");
  rootSelection.intersectingNodes.add(centered);
  rootSelection.intersectingNodes.add(right);
  rootSelection.intersectingNodes.add(plain);
  harness.documentRef.selection.range = rootSelection;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  assert.equal(checked(), undefined, "a root-node selection derives alignment from intersecting blocks");

  for (const containerName of ["blockquote", "div", "li"]) {
    const container = harness.documentRef.createElement(containerName);
    container.style.setProperty("text-align", "left");
    const inner = harness.documentRef.createElement("p");
    inner.style.setProperty("text-align", "right");
    const nestedText = harness.documentRef.createTextNode(`${containerName} nested text`);
    inner.appendChild(nestedText);
    container.appendChild(inner);
    harness.editable.appendChild(container);
    const nestedSelection = new FakeRange(nestedText, `${containerName}-nested-selection`);
    nestedSelection.intersectingNodes.add(container);
    nestedSelection.intersectingNodes.add(inner);
    nestedSelection.intersectingNodes.add(nestedText);
    harness.documentRef.selection.range = nestedSelection;
    harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
    assert.equal(checked(), "align-right", `${containerName} delegates alignment state to its innermost content block`);
  }

  editor.destroy();
});

test("Enter inserts one semantic paragraph command in paragraphs and lists", () => {
  const contexts = [
    { tagName: "p", html: "<p>正文</p>", text: "正文" },
    { tagName: "ol", html: "<ol><li>第一项</li></ol>", text: "第一项" },
    { tagName: "ul", html: "<ul><li>第一项</li></ul>", text: "第一项" },
  ];

  for (const context of contexts) {
    const harness = createEditorHarness();
    const editor = createBugRichTextEditor(harness);
    const container = harness.documentRef.createElement(context.tagName);
    const textNode = harness.documentRef.createTextNode(context.text);
    if (context.tagName === "p") {
      container.appendChild(textNode);
    } else {
      const item = harness.documentRef.createElement("li");
      item.appendChild(textNode);
      container.appendChild(item);
    }
    harness.editable.appendChild(container);
    harness.editable.innerHTML = context.html;
    harness.documentRef.selection.range = new FakeRange(textNode, `enter-${context.tagName}`);
    harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

    const enter = fakeEvent("keydown", { key: "Enter" });
    harness.editable.dispatchEvent(enter);

    assert.equal(enter.defaultPrevented, true, context.tagName);
    assert.deepEqual(harness.documentRef.commands, [["insertParagraph", undefined]], context.tagName);
    assert.equal(
      harness.input.value,
      `<div data-pm-rich-text="1">${context.html}</div>`,
      context.tagName,
    );
    editor.destroy();
    assert.equal(harness.listenerCount(), 0, context.tagName);
  }
});

test("Enter keeps soft breaks, composition, foreign selection, and failed commands native", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const paragraph = harness.documentRef.createElement("p");
  const textNode = harness.documentRef.createTextNode("正文");
  paragraph.appendChild(textNode);
  harness.editable.appendChild(paragraph);
  harness.editable.innerHTML = "<p>正文</p>";
  const selectOwnedText = (id) => {
    const range = new FakeRange(textNode, id);
    harness.documentRef.selection.range = range;
    harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
    return range;
  };
  selectOwnedText("enter-owned");

  const softBreak = fakeEvent("keydown", { key: "Enter", shiftKey: true });
  harness.editable.dispatchEvent(softBreak);
  assert.equal(softBreak.defaultPrevented, false, "Shift+Enter");

  const composingEvent = fakeEvent("keydown", { key: "Enter", isComposing: true });
  harness.editable.dispatchEvent(composingEvent);
  assert.equal(composingEvent.defaultPrevented, false, "event.isComposing");

  harness.editable.dispatchEvent(fakeEvent("compositionstart"));
  const activeComposition = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(activeComposition);
  assert.equal(activeComposition.defaultPrevented, false, "compositionstart state");
  harness.editable.dispatchEvent(fakeEvent("compositionend"));

  harness.documentRef.selection.range = null;
  const noSelection = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(noSelection);
  assert.equal(noSelection.defaultPrevented, false, "no selection");

  const foreignText = harness.documentRef.createTextNode("outside");
  harness.host.appendChild(foreignText);
  harness.documentRef.selection.range = new FakeRange(foreignText, "enter-foreign");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  const foreignSelection = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(foreignSelection);
  assert.equal(foreignSelection.defaultPrevented, false, "foreign selection");

  const attempts = [];
  selectOwnedText("enter-command-false");
  harness.documentRef.execCommand = (command, _showUI, value) => {
    attempts.push([command, value]);
    return false;
  };
  const failedCommand = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(failedCommand);
  assert.equal(failedCommand.defaultPrevented, false, "execCommand false");

  selectOwnedText("enter-command-throws");
  harness.documentRef.execCommand = (command, _showUI, value) => {
    attempts.push([command, value]);
    throw new Error("insertParagraph unavailable");
  };
  const thrownCommand = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(thrownCommand);
  assert.equal(thrownCommand.defaultPrevented, false, "execCommand throws");

  assert.deepEqual(harness.documentRef.commands, []);
  assert.deepEqual(attempts, [
    ["insertParagraph", undefined],
    ["insertParagraph", undefined],
  ]);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("blur removes unsafe visible attributes and styles while restoring an equivalent owned selection", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.innerHTML = '<p onclick="evil()"><span style="font-size:13px;position:fixed" onmouseover="evil()">Safe text</span></p>';
  const paragraph = harness.documentRef.createElement("p");
  const span = harness.documentRef.createElement("span");
  const textNode = harness.documentRef.createTextNode("Safe text");
  span.appendChild(textNode);
  paragraph.appendChild(span);
  harness.editable.appendChild(paragraph);
  const range = new FakeRange(textNode, "unsafe-selection");
  range.setOffsets(1, 5);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  const expectedInner = "<p><span>Safe text</span></p>";
  assert.equal(harness.editable.innerHTML, expectedInner);
  assert.equal(harness.input.value, `<div data-pm-rich-text="1">${expectedInner}</div>`);
  assert.equal(harness.editable.contains(harness.documentRef.selection.range.startContainer), true);
  assert.equal(harness.documentRef.selection.range.startOffset, 1);
  assert.equal(harness.documentRef.selection.range.endOffset, 5);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("input updates only the hidden value and IME composition defers every visible rewrite until compositionend", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.innerHTML = '<p onclick="evil()">typing</p>';
  const writesAfterTyping = harness.editable.innerHTMLWriteCount;

  harness.editable.dispatchEvent(fakeEvent("input"));

  assert.equal(harness.editable.innerHTMLWriteCount, writesAfterTyping);
  assert.equal(harness.editable.innerHTML, '<p onclick="evil()">typing</p>');
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><p>typing</p></div>');

  harness.editable.dispatchEvent(fakeEvent("compositionstart"));
  harness.editable.innerHTML = '<p onclick="evil()">拼音输入中</p>';
  const writesDuringComposition = harness.editable.innerHTMLWriteCount;
  harness.editable.dispatchEvent(fakeEvent("input"));
  harness.editable.dispatchEvent(fakeEvent("blur"));
  assert.equal(harness.editable.innerHTMLWriteCount, writesDuringComposition);
  assert.equal(harness.editable.innerHTML, '<p onclick="evil()">拼音输入中</p>');

  harness.editable.dispatchEvent(fakeEvent("compositionend"));
  assert.equal(harness.editable.innerHTML, "<p>拼音输入中</p>");
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><p>拼音输入中</p></div>');
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("selection bookmark survives removal of preceding dangerous content and unwrapping of unknown siblings", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = "<p><script>danger</script><unknown>lead</unknown><strong>target</strong></p>";
  const originalTarget = harness.editable.querySelector("strong").children[0];
  const range = new FakeRange(originalTarget, "danger-before-selection");
  range.setOffsets(0, 6);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  assert.equal(harness.editable.innerHTML, "<p>lead<strong>target</strong></p>");
  assert.equal(harness.editable.contains(originalTarget), false);
  assert.equal(harness.editable.contains(harness.documentRef.selection.range.startContainer), true);
  assert.notEqual(harness.documentRef.selection.range.startContainer, originalTarget);
  assert.equal(harness.documentRef.selection.range.startContainer.nodeValue, "target");
  assert.equal(harness.documentRef.selection.range.startOffset, 0);
  assert.equal(harness.documentRef.selection.range.endOffset, 6);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("selection bookmark survives sanitizer unwrapping the selected text ancestor", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = "<p><unknown><em>target</em></unknown> tail</p>";
  const originalTarget = harness.editable.querySelector("em").children[0];
  const range = new FakeRange(originalTarget, "unwrap-selection-ancestor");
  range.setOffsets(1, 5);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  assert.equal(harness.editable.innerHTML, "<p><em>target</em> tail</p>");
  assert.equal(harness.editable.contains(originalTarget), false);
  assert.equal(harness.editable.contains(harness.documentRef.selection.range.startContainer), true);
  assert.equal(harness.documentRef.selection.range.startContainer.nodeValue, "target");
  assert.equal(harness.documentRef.selection.range.startOffset, 1);
  assert.equal(harness.documentRef.selection.range.endOffset, 5);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("a failed bookmark restoration clears the stale detached range before later commands", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = '<p onclick="evil()"><strong>target</strong></p>';
  const originalTarget = harness.editable.querySelector("strong").children[0];
  const range = new FakeRange(originalTarget, "stale-bookmark");
  range.setOffsets(0, 6);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.documentRef.createRange = undefined;

  harness.editable.dispatchEvent(fakeEvent("blur"));
  assert.equal(harness.documentRef.selection.range, null);
  const restoreCount = harness.documentRef.selection.restored.length;
  harness.control("bold").dispatchEvent(fakeEvent("click"));
  assert.equal(harness.documentRef.selection.range, null);
  assert.equal(harness.documentRef.selection.restored.length, restoreCount);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("text-offset bookmark restores a selection after a br logical unit", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = '<p onclick="evil()">before<br><strong>target</strong></p>';
  const originalTarget = harness.editable.querySelector("strong").children[0];
  const range = new FakeRange(originalTarget, "after-br");
  range.setOffsets(0, 6);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  const restored = harness.documentRef.selection.range;
  assert.equal(restored.startContainer.nodeValue, "target");
  assert.equal(restored.startOffset, 0);
  assert.equal(restored.endContainer.nodeValue, "target");
  assert.equal(restored.endOffset, 6);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("text-offset bookmark restores both endpoints of a selection crossing br", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = '<p onclick="evil()">before<br><strong>target</strong></p>';
  const paragraph = harness.editable.querySelector("p");
  const before = paragraph.children[0];
  const target = harness.editable.querySelector("strong").children[0];
  const range = new FakeRange(paragraph, "across-br");
  range.startContainer = before;
  range.startOffset = 5;
  range.endContainer = target;
  range.endOffset = 1;
  range.collapsed = false;
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  const restored = harness.documentRef.selection.range;
  assert.equal(restored.startContainer.nodeValue, "before");
  assert.equal(restored.startOffset, 5);
  assert.equal(restored.endContainer.nodeValue, "target");
  assert.equal(restored.endOffset, 1);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("collapsed bookmark at a plain-to-strong boundary stays on the plain formatting side", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = '<p onclick="evil()">plain<strong>bold</strong></p>';
  const paragraph = harness.editable.querySelector("p");
  const originalPlain = paragraph.children[0];
  const range = new FakeRange(originalPlain, "plain-boundary");
  range.setOffsets(5, 5);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  const restored = harness.documentRef.selection.range;
  assert.equal(restored.collapsed, true);
  assert.equal(restored.startContainer.nodeValue, "plain");
  assert.equal(restored.startOffset, 5);
  assert.equal(harness.control("bold").getAttribute("aria-pressed"), "false");
  editor.focus();
  harness.documentRef.execCommand("insertText", false, "X");
  assert.equal(restored.startContainer.nodeValue, "plainX");
  assert.equal(harness.editable.querySelector("strong").children[0].nodeValue, "bold");
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("collapsed bookmark at a strong-to-plain boundary stays on the strong formatting side", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  harness.editable.parseAssignedHtml = true;
  harness.editable.innerHTML = '<p onclick="evil()"><strong>bold</strong>plain</p>';
  const originalBold = harness.editable.querySelector("strong").children[0];
  const range = new FakeRange(originalBold, "strong-boundary");
  range.setOffsets(4, 4);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  harness.editable.dispatchEvent(fakeEvent("blur"));

  const restored = harness.documentRef.selection.range;
  assert.equal(restored.collapsed, true);
  assert.equal(restored.startContainer.nodeValue, "bold");
  assert.equal(restored.startOffset, 4);
  assert.equal(harness.control("bold").getAttribute("aria-pressed"), "true");
  editor.focus();
  harness.documentRef.execCommand("insertText", false, "X");
  assert.equal(restored.startContainer.nodeValue, "boldX");
  assert.equal(harness.editable.querySelector("p").children.at(-1).nodeValue, "plain");
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("toolbar mousedown protects selection and commands restore only a range owned by the editable", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const insideNode = harness.documentRef.createTextNode("inside");
  const outsideNode = harness.documentRef.createTextNode("outside");
  harness.editable.appendChild(insideNode);
  harness.host.appendChild(outsideNode);
  const ownedRange = new FakeRange(insideNode, "owned");
  harness.documentRef.selection.range = ownedRange;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  const mouseDown = fakeEvent("mousedown");
  harness.control("bold").dispatchEvent(mouseDown);
  assert.equal(mouseDown.defaultPrevented, true);

  harness.documentRef.selection.range = new FakeRange(outsideNode, "outside");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.control("bold").dispatchEvent(fakeEvent("click"));
  assert.deepEqual(harness.documentRef.selection.restored, ["owned", "owned"]);
  assert.equal(harness.documentRef.selection.range.surroundedBy[0].tagName, "STRONG");
  assert.equal(harness.documentRef.activeElement, harness.editable);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("inline toolbar commands emit the sanitizer allowlist tags instead of browser-specific aliases", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const textNode = harness.documentRef.createTextNode("selected");
  harness.editable.appendChild(textNode);
  const cases = [
    ["bold", "STRONG"],
    ["italic", "EM"],
    ["underline", "U"],
    ["strike", "S"],
  ];

  for (const [action, expectedTag] of cases) {
    harness.documentRef.selection.range = new FakeRange(textNode, `${action}-range`);
    harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
    harness.control(action).dispatchEvent(fakeEvent("click"));
    assert.equal(harness.documentRef.selection.range.surroundedBy[0]?.tagName, expectedTag, action);
    assert.equal(harness.documentRef.selection.range.selectedNode?.tagName, expectedTag, `${action} selection`);
    assert.equal(harness.documentRef.selection.range.collapsed, false, `${action} remains selected`);
  }
  assert.equal(harness.documentRef.commands.some(([command]) => ["bold", "italic", "underline", "strikeThrough"].includes(command)), false);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("inline formatting removes only the selected slice and preserves wrapper text on both sides", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const strong = harness.documentRef.createElement("strong");
  const boldText = harness.documentRef.createTextNode("before selected after");
  strong.appendChild(boldText);
  harness.editable.appendChild(strong);
  const range = new FakeRange(boldText, "toggle-bold-slice");
  range.setOffsets(7, 15);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.control("bold").dispatchEvent(fakeEvent("click"));

  assert.deepEqual(harness.editable.children.map((node) => node.tagName || "#text"), ["STRONG", "#text", "STRONG"]);
  assert.deepEqual(harness.editable.children.map(fakeTextContent), ["before ", "selected", " after"]);
  assert.equal(harness.documentRef.selection.range.startBoundary, harness.editable.children[1]);
  assert.equal(harness.documentRef.selection.range.endBoundary, harness.editable.children[1]);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("a collapsed inline toggle preserves existing formatted text and only moves future typing outside it", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const strong = harness.documentRef.createElement("strong");
  const boldText = harness.documentRef.createTextNode("beforeafter");
  strong.appendChild(boldText);
  harness.editable.appendChild(strong);
  const caretRange = new FakeRange(boldText, "toggle-bold-caret");
  caretRange.setOffsets(6, 6);
  harness.documentRef.selection.range = caretRange;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.control("bold").dispatchEvent(fakeEvent("click"));

  const formatted = harness.editable.children.filter((node) => node.tagName === "STRONG");
  assert.deepEqual(formatted.map(fakeTextContent), ["before", "after"]);
  assert.equal(fakeTextContent(harness.editable), "beforeafter");
  assert.equal(harness.documentRef.selection.range.collapsed, true);
  assert.equal(harness.documentRef.selection.range.selectedNode?.nodeType, 3);

  const caretNode = harness.documentRef.createTextNode("");
  harness.editable.appendChild(caretNode);
  const enableRange = new FakeRange(caretNode, "italic-caret");
  enableRange.collapsed = true;
  harness.documentRef.selection.range = enableRange;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.control("italic").dispatchEvent(fakeEvent("click"));
  assert.equal(harness.documentRef.selection.range.selectedNode?.tagName, "EM");
  assert.equal(harness.documentRef.selection.range.collapsed, true);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("clearing highlight removes background color from every intersecting span", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const paragraph = harness.documentRef.createElement("p");
  const highlighted = harness.documentRef.createElement("span");
  highlighted.style.setProperty("background-color", "#fff3bf");
  highlighted.appendChild(harness.documentRef.createTextNode("highlighted"));
  paragraph.appendChild(highlighted);
  paragraph.appendChild(harness.documentRef.createTextNode(" adjacent"));
  harness.editable.appendChild(paragraph);
  const range = new FakeRange(paragraph, "cross-node-highlight");
  range.intersectingNodes.add(highlighted);
  harness.documentRef.selection.range = range;
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

  const clearHighlight = harness.toolbar
    .querySelectorAll('[data-bug-rich-text-color-option="highlight"]')
    .find((option) => option.value === "");
  harness.control("highlight").dispatchEvent(fakeEvent("click"));
  clearHighlight.dispatchEvent(fakeEvent("click"));

  assert.equal(highlighted.style.getPropertyValue("background-color"), "");
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("paste inserts plain text and never preserves script or event-handler HTML", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  editor.focus();
  const paste = fakeEvent("paste", {
    clipboardData: {
      getData(type) {
        return type === "text/plain" ? "safe text" : '<img src=x onerror="evil()"><script>bad()</script>';
      },
    },
  });
  harness.editable.dispatchEvent(paste);
  assert.equal(paste.defaultPrevented, true);
  assert.deepEqual(harness.documentRef.commands.at(-1), ["insertText", "safe text"]);
  assert.doesNotMatch(harness.editable.innerHTML, /onerror|script/i);
  assert.match(editor.getValue(), /safe text/);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("paste falls back to Range text insertion when execCommand is unavailable", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const textNode = harness.documentRef.createTextNode("inside");
  harness.editable.appendChild(textNode);
  harness.documentRef.selection.range = new FakeRange(textNode, "paste-range");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  harness.documentRef.execCommand = undefined;

  harness.editable.dispatchEvent(fakeEvent("paste", {
    clipboardData: { getData: () => "plain fallback" },
  }));

  assert.equal(harness.documentRef.selection.range.inserted.length, 1);
  assert.equal(harness.documentRef.selection.range.inserted[0].textContent, "plain fallback");
  assert.equal(harness.documentRef.selection.range.deleted, true);
  assert.equal(harness.documentRef.selection.range.collapsedAtEnd, true);
  assert.equal(harness.documentRef.selection.range.collapsed, true);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("drop inserts only plain text and blocks live dragged HTML", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  editor.focus();
  const drop = fakeEvent("drop", {
    dataTransfer: {
      getData(type) {
        return type === "text/plain" ? "dropped text" : '<img src=x onerror="evil()"><script>bad()</script>';
      },
    },
  });
  harness.editable.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(harness.documentRef.commands.at(-1), ["insertText", "dropped text"]);
  assert.doesNotMatch(harness.editable.innerHTML, /onerror|script/i);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test("two editor instances keep selection and destruction isolated", () => {
  const registry = new Set();
  const documentRef = new FakeDocument(registry);
  const makeInstance = (label) => createEditorHarness(label, { registry, documentRef });
  const first = makeInstance("first");
  const second = makeInstance("second");
  const firstEditor = createBugRichTextEditor(first);
  const secondEditor = createBugRichTextEditor(second);
  const firstText = documentRef.createTextNode("first");
  const secondText = documentRef.createTextNode("second");
  first.editable.appendChild(firstText);
  second.editable.appendChild(secondText);
  documentRef.selection.range = new FakeRange(firstText, "first-range");
  documentRef.dispatchEvent(fakeEvent("selectionchange"));
  documentRef.selection.range = new FakeRange(secondText, "second-range");
  documentRef.dispatchEvent(fakeEvent("selectionchange"));

  first.control("bold").dispatchEvent(fakeEvent("click"));
  assert.equal(documentRef.selection.range.id, "first-range");

  const listenersBeforeDestroy = registry.size;
  firstEditor.destroy();
  assert.ok(registry.size < listenersBeforeDestroy);
  second.control("bold").dispatchEvent(fakeEvent("click"));
  assert.equal(documentRef.selection.range.id, "second-range");
  secondEditor.destroy();
  assert.equal(registry.size, 0);
});

test("destroy leaves unrelated focus untouched", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const inside = harness.documentRef.createTextNode("inside");
  const outside = harness.documentRef.createElement("button");
  harness.editable.appendChild(inside);
  harness.host.appendChild(outside);
  harness.documentRef.selection.range = new FakeRange(inside, "owned");
  harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));
  outside.focus();
  const outsideFocusCount = outside.focusCount;
  editor.destroy();
  assert.equal(harness.documentRef.activeElement, outside);
  assert.equal(outside.focusCount, outsideFocusCount);
  assert.equal(harness.listenerCount(), 0);
});
