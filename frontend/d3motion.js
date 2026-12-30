// Shared D3Motion interaction primitives for Q-FORGE (Vanilla ES Module, zero dependencies).
// All animations respect prefers-reduced-motion and leave final DOM text/attributes clean.

export const D3M_EASE_SETTLE = (t) => {
  const u = Math.max(0, Math.min(1, t));
  // Smooth critically-damped ease-out approximating cubic-bezier(0.22, 0.8, 0.2, 1.0)
  return 1 - Math.pow(1 - u, 3.2);
};

export function prefersReducedMotion(win = typeof window !== "undefined" ? window : null) {
  try {
    return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

/**
 * Vertically rolls text inside a fixed-height inline element (old text slides up out,
 * new text slides up in), then restores plain textContent so accessibility & tests stay exact.
 */
export function rollElementText(el, prevText, nextText, { duration = 240 } = {}) {
  if (!el) return;
  const from = String(prevText ?? "").trim();
  const to = String(nextText ?? "").trim();
  if (el.dataset) el.dataset.d3mTargetText = to;
  if (from === to) {
    if (el.textContent !== to) el.textContent = to;
    return;
  }
  const doc = el.ownerDocument || (typeof document !== "undefined" ? document : null);
  const win = doc?.defaultView || (typeof window !== "undefined" ? window : null);
  if (!doc || prefersReducedMotion(win) || typeof el.animate !== "function") {
    el.textContent = to;
    return;
  }
  if (el._d3mRollCleanup) {
    el._d3mRollCleanup();
  }
  const rect = el.getBoundingClientRect?.();
  const h = Math.max(14, Math.round(rect?.height || 18));
  const minW = Math.ceil(rect?.width || 0);

  const track = doc.createElement("span");
  track.className = "d3m-roll-clip";
  track.style.height = `${h}px`;
  if (minW > 0) track.style.minWidth = `${minW}px`;

  const oldSpan = doc.createElement("span");
  oldSpan.className = "d3m-roll-item is-old";
  oldSpan.setAttribute("aria-hidden", "true");
  oldSpan.textContent = from;

  const newSpan = doc.createElement("span");
  newSpan.className = "d3m-roll-item is-new";
  newSpan.textContent = to;

  track.append(oldSpan, newSpan);
  el.textContent = "";
  el.append(track);

  const easing = "cubic-bezier(0.4, 0, 0.2, 1)";
  const a1 = oldSpan.animate(
    [
      { transform: "translateY(0%)", opacity: 1 },
      { transform: "translateY(-105%)", opacity: 0.15 },
    ],
    { duration, easing, fill: "forwards" },
  );
  const a2 = newSpan.animate(
    [
      { transform: "translateY(105%)", opacity: 0.2 },
      { transform: "translateY(0%)", opacity: 1 },
    ],
    { duration, easing, fill: "forwards" },
  );

  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    try { a1.cancel(); } catch {}
    try { a2.cancel(); } catch {}
    if (el.isConnected) el.textContent = to;
    if (el._d3mRollCleanup === cleanup) delete el._d3mRollCleanup;
  };
  el._d3mRollCleanup = cleanup;
  const timer = win?.setTimeout ? win.setTimeout(cleanup, duration + 40) : setTimeout(cleanup, duration + 40);
  a2.onfinish = () => {
    if (win?.clearTimeout) win.clearTimeout(timer); else clearTimeout(timer);
    cleanup();
  };
}

/**
 * Snapshot board column counts keyed by status before replacing DOM markup.
 * Uses canonical data-d3m-target-text when a roll animation is already in flight.
 */
export function captureBoardColumnCounts(board) {
  const counts = new Map();
  if (!board?.querySelectorAll) return counts;
  for (const col of board.querySelectorAll(":scope > .board-column")) {
    const key = col.dataset?.macBoardCol || col.dataset?.boardStatus || "";
    const countEl = col.querySelector(".board-col-count, .board-column-head > span");
    if (key && countEl) {
      const canonical = countEl.dataset?.d3mTargetText ?? countEl.textContent ?? "";
      counts.set(key, String(canonical).trim());
    }
  }
  return counts;
}

/**
 * Apply local rolling animation only to board columns whose count changed.
 */
export function animateChangedBoardColumnCounts(board, prevCounts) {
  if (!board?.querySelectorAll || !prevCounts?.size) return;
  for (const col of board.querySelectorAll(":scope > .board-column")) {
    const key = col.dataset?.macBoardCol || col.dataset?.boardStatus || "";
    if (!key || !prevCounts.has(key)) continue;
    const countEl = col.querySelector(".board-col-count, .board-column-head > span");
    if (!countEl) continue;
    const prev = prevCounts.get(key);
    const next = String(countEl.textContent || "").trim();
    if (prev !== next) {
      rollElementText(countEl, prev, next, { duration: 260 });
      col.classList.add("is-d3m-count-changed");
      setTimeout(() => col.classList.remove("is-d3m-count-changed"), 520);
    }
  }
}

/**
 * Temporarily rolls a fixed-width submit/action button into a green confirmed state
 * (e.g., "回复" -> "已发送 ✓") without shifting horizontal layout, then smoothly rolls back.
 */
export function flashButtonConfirmation(button, {
  doneLabel = "已发送 ✓",
  defaultLabel = "",
  holdMs = 1550,
} = {}) {
  if (!button) return;
  const labelEl = (typeof button.querySelector === "function" ? button.querySelector(".detail-comment-submit-label") : null) || button;
  const originalText = defaultLabel || String(labelEl.dataset?.d3mDefaultLabel || labelEl.textContent || "回复").trim();
  if (labelEl.dataset) labelEl.dataset.d3mDefaultLabel = originalText;

  const doc = button.ownerDocument || (typeof document !== "undefined" ? document : null);
  const win = doc?.defaultView || (typeof window !== "undefined" ? window : null);
  const width = Math.ceil(button.getBoundingClientRect?.().width || 0);
  if (width > 0 && button.style) button.style.minWidth = `${Math.max(width, 72)}px`;

  if (button._d3mConfirmTimer) {
    (win?.clearTimeout || clearTimeout)(button._d3mConfirmTimer);
    button._d3mConfirmTimer = null;
  }

  button.classList?.add("is-d3m-confirmed");
  if (button.dataset) button.dataset.d3mConfirmed = "true";
  rollElementText(labelEl, originalText, doneLabel, { duration: 220 });

  button._d3mConfirmTimer = (win?.setTimeout || setTimeout)(() => {
    button._d3mConfirmTimer = null;
    if (!button.isConnected) return;
    button.classList?.remove("is-d3m-confirmed");
    if (button.dataset) delete button.dataset.d3mConfirmed;
    rollElementText(labelEl, doneLabel, originalText, { duration: 220 });
  }, holdMs);
  button._d3mConfirmTimer?.unref?.();
}

/**
 * Parse an SVG polyline/polygon points string into [[x, y], ...].
 */
export function parseSvgPoints(pointsStr) {
  if (!pointsStr) return [];
  return String(pointsStr)
    .trim()
    .split(/\s+/)
    .map((pair) => {
      const [x, y] = pair.split(",").map(Number);
      return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
    })
    .filter(Boolean);
}

/**
 * Resample a polyline to a target vertex count using linear arc-parameter interpolation
 * so any 7-day <-> 30-day SVG curve morphs smoothly without jumping or tearing.
 */
export function resamplePolyline(points, targetCount) {
  if (!points?.length || targetCount <= 0) return [];
  if (points.length === targetCount) return points.map(([x, y]) => [x, y]);
  if (points.length === 1) return Array.from({ length: targetCount }, () => [points[0][0], points[0][1]]);
  const out = [];
  const maxIdx = points.length - 1;
  for (let i = 0; i < targetCount; i++) {
    const u = targetCount === 1 ? 0 : (i / (targetCount - 1)) * maxIdx;
    const lo = Math.floor(u);
    const hi = Math.min(maxIdx, lo + 1);
    const frac = u - lo;
    out.push([
      points[lo][0] + (points[hi][0] - points[lo][0]) * frac,
      points[lo][1] + (points[hi][1] - points[lo][1]) * frac,
    ]);
  }
  return out;
}

/**
 * Capture existing trend SVG series polylines & baseY before DOM swap.
 */
export function captureTrendSvgSnapshot(svg) {
  if (!svg?.querySelectorAll) return null;
  const polylines = [...svg.querySelectorAll("polyline[data-trend-series]")];
  if (!polylines.length) return null;
  const series = new Map();
  for (const line of polylines) {
    const key = line.dataset.trendSeries;
    const pts = parseSvgPoints(line.getAttribute("points"));
    if (key && pts.length) series.set(key, pts);
  }
  return series.size ? { series } : null;
}

/**
 * Morph newly rendered trend SVG polylines & gradient polygons from previous snapshot.
 */
export function animateTrendSvgMorph(svg, prevSnapshot, { duration = 340 } = {}) {
  if (!svg || !prevSnapshot?.series?.size) return;
  const win = svg.ownerDocument?.defaultView || (typeof window !== "undefined" ? window : null);
  if (prefersReducedMotion(win) || typeof win?.requestAnimationFrame !== "function") return;

  const baseY = Number(svg.dataset.trendBaseY || 168);
  const items = [];
  for (const line of svg.querySelectorAll("polyline[data-trend-series]")) {
    const key = line.dataset.trendSeries;
    const prevPts = prevSnapshot.series.get(key);
    const nextPts = parseSvgPoints(line.getAttribute("points"));
    if (!prevPts?.length || !nextPts.length) continue;
    const count = Math.max(prevPts.length, nextPts.length);
    const from = resamplePolyline(prevPts, count);
    const to = resamplePolyline(nextPts, count);
    const poly = svg.querySelector(`polygon[data-trend-area="${key}"]`);
    items.push({ line, poly, from, to, finalPoints: line.getAttribute("points"), finalPolyPoints: poly?.getAttribute("points") || "" });
  }
  if (!items.length) return;

  const markers = [...svg.querySelectorAll("circle[data-trend-marker]")];
  for (const m of markers) m.style.opacity = "0";

  const start = performance.now();
  const step = (now) => {
    if (!svg.isConnected) return;
    const raw = Math.min(1, (now - start) / duration);
    const p = D3M_EASE_SETTLE(raw);
    for (const item of items) {
      if (raw >= 1) {
        item.line.setAttribute("points", item.finalPoints);
        if (item.poly && item.finalPolyPoints) item.poly.setAttribute("points", item.finalPolyPoints);
        continue;
      }
      const pts = item.from.map((pt, idx) => {
        const x = pt[0] + (item.to[idx][0] - pt[0]) * p;
        const y = pt[1] + (item.to[idx][1] - pt[1]) * p;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      const str = pts.join(" ");
      item.line.setAttribute("points", str);
      if (item.poly) {
        const firstX = (item.from[0][0] + (item.to[0][0] - item.from[0][0]) * p).toFixed(1);
        const lastIdx = item.from.length - 1;
        const lastX = (item.from[lastIdx][0] + (item.to[lastIdx][0] - item.from[lastIdx][0]) * p).toFixed(1);
        item.poly.setAttribute("points", `${firstX},${baseY} ${str} ${lastX},${baseY}`);
      }
    }
    if (raw < 1) {
      win.requestAnimationFrame(step);
    } else {
      for (const m of markers) {
        m.style.transition = "opacity 160ms ease";
        m.style.opacity = "1";
      }
    }
  };
  win.requestAnimationFrame(step);
}

/**
 * Compute inclusive day count between two YYYY-MM-DD strings.
 */
export function inclusiveDaySpan(startISO, endISO) {
  const s = Date.parse(`${String(startISO || "").slice(0, 10)}T00:00:00Z`);
  const e = Date.parse(`${String(endISO || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 1;
  return Math.max(1, Math.round((e - s) / 86400000) + 1);
}
