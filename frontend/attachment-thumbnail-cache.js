const storageKey = 'attachment-thumbnail-cache:v1';
const day = 24 * 60 * 60 * 1000;
const positiveID = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
const entryKey = (accountID, projectID, attachmentID) => `${accountID}:${projectID}:${attachmentID}`;
const fingerprintValue = value => value === undefined ? '' : typeof value === 'string' && value.length <= 1024 ? value : null;

async function canvasThumbnail(objectURL) {
  if (typeof objectURL !== 'string' || !objectURL.startsWith('blob:')) return '';
  const image = new Image();
  image.src = objectURL;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) return '';
  const scale = Math.min(1, 160 / image.naturalWidth, 96 / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.75);
}

function rasterSource(source, maxCharacters) {
  if (typeof source !== 'string' || source.length > maxCharacters) return false;
  const match = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(source);
  if (!match) return false;
  try {
    const bytes = atob(match[2]);
    if (match[1] === 'png') return bytes.startsWith('\x89PNG\r\n\x1a\n');
    if (match[1] === 'jpeg') return bytes.startsWith('\xff\xd8\xff');
    return bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
  } catch { return false; }
}

// One bounded record covers every account and project. This is a disposable
// display cache: callers keep ownership of their original download/object URL.
export function createAttachmentThumbnailCache({
  storage,
  now = Date.now,
  maxEntries = 100,
  maxCharacters = 1024 * 1024,
  maxEntryCharacters = 24 * 1024,
  ttlMs = day,
  createThumbnail = canvasThumbnail,
} = {}) {
  const capacity = Number.isSafeInteger(maxEntries) && maxEntries > 0 ? maxEntries : 100;
  const budget = Number.isSafeInteger(maxCharacters) && maxCharacters > 0 ? maxCharacters : 1024 * 1024;
  const entryBudget = Math.min(budget, Number.isSafeInteger(maxEntryCharacters) && maxEntryCharacters > 0 ? maxEntryCharacters : 24 * 1024);
  const lifetime = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : day;
  const pending = new Map();
  let cachedRaw = null;
  let cachedEntries = [];
  const getStorage = () => storage === undefined ? globalThis.localStorage : storage;
  const current = check => {
    try { return check() === true; } catch { return false; }
  };
  const scope = (account, project, attachment) => {
    const ids = [account, project, attachment].map(positiveID);
    return ids.every(Boolean) ? ids : null;
  };
  function readEntries() {
    try {
      const raw = getStorage()?.getItem(storageKey);
      if (!raw || raw.length > budget) return [];
      const time = now();
      const fresh = entry => Number.isFinite(time) && entry.savedAt <= time && time - entry.savedAt < lifetime;
      if (raw === cachedRaw) return cachedEntries.filter(fresh);
      cachedRaw = raw;
      cachedEntries = [];
      const record = JSON.parse(raw);
      if (record?.version !== 1 || !Array.isArray(record.entries)) return [];
      const seen = new Set();
      cachedEntries = record.entries.filter(entry => {
        const ids = scope(entry?.accountID, entry?.projectID, entry?.attachmentID);
        if (!ids || !Number.isFinite(entry.savedAt) || !Number.isFinite(time)
            || entry.savedAt > time || time - entry.savedAt >= lifetime
            || fingerprintValue(entry.fingerprint) === null || !rasterSource(entry.source, entryBudget)) return false;
        const key = entryKey(...ids);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(entry => ({ accountID: Number(entry.accountID), projectID: Number(entry.projectID),
        attachmentID: Number(entry.attachmentID), fingerprint: fingerprintValue(entry.fingerprint), source: entry.source, savedAt: entry.savedAt }))
        .sort((a, b) => a.savedAt - b.savedAt).slice(-capacity);
      return cachedEntries;
    } catch { return []; }
  }
  function writeEntries(entries) {
    try {
      const target = getStorage();
      if (!target) return false;
      const retained = entries.slice(-capacity);
      let serialized = JSON.stringify({ version: 1, entries: retained });
      while (retained.length && serialized.length > budget) {
        retained.shift();
        serialized = JSON.stringify({ version: 1, entries: retained });
      }
      if (!retained.length) target.removeItem(storageKey);
      else target.setItem(storageKey, serialized);
      cachedRaw = retained.length ? serialized : null;
      cachedEntries = retained;
      return retained;
    } catch { return false; }
  }
  function get(account, project, attachment, { fingerprint } = {}) {
    const ids = scope(account, project, attachment);
    const expectedFingerprint = fingerprintValue(fingerprint);
    if (!ids || expectedFingerprint === null) return '';
    const key = entryKey(...ids);
    if (pending.has(key) && pending.get(key).fingerprint !== expectedFingerprint) pending.delete(key);
    const entry = readEntries().find(entry => entryKey(entry.accountID, entry.projectID, entry.attachmentID) === key);
    if (entry && entry.fingerprint !== expectedFingerprint) {
      remove(...ids, { fingerprint: entry.fingerprint });
      return '';
    }
    return entry?.source || '';
  }
  async function rememberFromObjectURL(account, project, attachment, objectURL, { isCurrent = () => true, fingerprint } = {}) {
    const ids = scope(account, project, attachment);
    const expectedFingerprint = fingerprintValue(fingerprint);
    if (!ids || expectedFingerprint === null || typeof objectURL !== 'string' || !objectURL.startsWith('blob:') || !current(isCurrent)) return false;
    const key = entryKey(...ids);
    if (get(...ids, { fingerprint: expectedFingerprint })) return true;
    const operation = { accountID: ids[0], fingerprint: expectedFingerprint };
    pending.set(key, operation);
    try {
      const source = await createThumbnail(objectURL);
      if (pending.get(key) !== operation || !current(isCurrent) || !rasterSource(source, entryBudget)) return false;
      const savedAt = now();
      if (!Number.isFinite(savedAt)) return false;
      const entries = readEntries().filter(entry => entryKey(entry.accountID, entry.projectID, entry.attachmentID) !== key);
      entries.push({ accountID: ids[0], projectID: ids[1], attachmentID: ids[2], fingerprint: expectedFingerprint, source, savedAt });
      const retained = writeEntries(entries);
      return Boolean(retained && retained.some(entry => entryKey(entry.accountID, entry.projectID, entry.attachmentID) === key));
    } catch { return false; }
    finally { if (pending.get(key) === operation) pending.delete(key); }
  }
  function remove(account, project, attachment, { fingerprint } = {}) {
    const ids = scope(account, project, attachment);
    const expectedFingerprint = fingerprintValue(fingerprint);
    if (!ids || expectedFingerprint === null) return false;
    const key = entryKey(...ids);
    if (fingerprint === undefined || pending.get(key)?.fingerprint === expectedFingerprint) pending.delete(key);
    return writeEntries(readEntries().filter(entry => entryKey(entry.accountID, entry.projectID, entry.attachmentID) !== key
      || (fingerprint !== undefined && entry.fingerprint !== expectedFingerprint))) !== false;
  }
  function clearAccount(account) {
    const accountID = positiveID(account);
    if (!accountID) return false;
    for (const [key, operation] of pending) if (operation.accountID === accountID) pending.delete(key);
    return writeEntries(readEntries().filter(entry => entry.accountID !== accountID)) !== false;
  }
  return { get, rememberFromObjectURL, remove, clearAccount };
}
