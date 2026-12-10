import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../../", import.meta.url);
const html = await readFile(new URL("frontend/index.html", projectRoot), "utf8");
const css = await readFile(
  new URL("frontend/styles-v2.css", projectRoot),
  "utf8",
);
const legacyCss = await readFile(
  new URL("frontend/styles.css", projectRoot),
  "utf8",
);
const js = await readFile(new URL("frontend/app.js", projectRoot), "utf8");

// Login theme and interaction coverage now lives in login-halo-browser.cjs.

test("primary and secondary navigation share the unified canvas background and cobalt selection tokens", async () => {
  const theme = await readFile(new URL("frontend/account-theme.css", projectRoot), "utf8");
  assert.match(theme, /--mac-rail-bg:\s*var\(--bg-canvas\);/);
  assert.match(theme, /--mac-context-bg:\s*var\(--bg-canvas\);/);
  assert.match(theme, /--ui-navigation-surface:\s*var\(--bg-canvas\);/);
  assert.match(theme, /--ui-context-surface:\s*var\(--bg-canvas\);/);
  assert.match(theme, /--ui-primary-navigation-selected:\s*var\(--accent-subtle\);/);
  assert.match(theme, /--ui-primary-navigation-selected-text:\s*var\(--accent-text\);/);
  assert.match(theme, /--ui-navigation-selected:\s*var\(--accent-subtle\);/);
  assert.match(theme, /--ui-navigation-selected-text:\s*var\(--accent-text\);/);
});

test("interface typography uses the system font stack with Chinese fallbacks", async () => {
  const desktopCss = await readFile(new URL("frontend/mac-interface.css", projectRoot), "utf8");
  assert.match(html, /href="\/mac-interface\.css\?v=/);
  assert.match(desktopCss, /--mac-font:\s*"SF Pro Text",\s*"SF Pro",\s*-apple-system,[^;]*"PingFang SC"/);
  assert.match(legacyCss, /--font:\s*var\(--mac-font, system-ui, sans-serif\);/);
  assert.match(
    css,
    /body\s*\{[\s\S]*?font-family:\s*var\(--font\);/,
  );
  assert.match(
    legacyCss,
    /body\s*\{[\s\S]*?font-family:\s*var\(--font\);/,
  );
});

test("navigation uses larger labels and the refined two-tone icon system", () => {
  const iconNames = [
    "dashboard", "projects", "ai", "review",
    "testcases", "bugs", "tasks", "settings",
  ];

  for (const iconName of iconNames) {
    assert.match(html, new RegExp(`class="nav-icon nav-icon-${iconName}"`));
  }

  assert.match(
    css,
    /\.rail-item\s*\{[^}]*height:\s*46px;[^}]*font-size:\s*15px;[^}]*font-weight:\s*600;/,
  );
  assert.match(
    css,
    /\.rail-symbol\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/,
  );
  assert.match(
    css,
    /\.rail-symbol svg\.nav-icon\s*\{[^}]*width:\s*22px;[^}]*height:\s*22px;[^}]*stroke-width:\s*1\.9;/,
  );
  assert.match(
    css,
    /\.rail-symbol \.nav-icon-accent\s*\{[^}]*stroke:\s*var\(--nav-icon-accent\);/,
  );
  assert.match(css, /\.rail-item\.active \.rail-symbol\s*\{[^}]*drop-shadow/);
});
