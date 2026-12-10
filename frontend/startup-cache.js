// Snapshots are server data, scoped by account/project. Large inline images
// must not exhaust synchronous browser storage or block navigation.
export function readStoredValue(storage, key) {
  try {
    // Defer access to the browser property: its getter can throw before getItem.
    const source = typeof storage === 'function' ? storage() : storage;
    return source.getItem(key);
  } catch {
    return null;
  }
}

export function readStoredUser(storage) {
  try {
    const user = JSON.parse(readStoredValue(storage, 'user') || 'null');
    return user && typeof user === 'object' && !Array.isArray(user) ? user : null;
  } catch {
    return null;
  }
}

export function compactSnapshotValue(key, value) {
  if (typeof value === 'string' && value.length > 16384 && value.startsWith('data:image/')) {
    // An omitted photo can be filled from the member directory. An empty one was cleared.
    return key === 'avatar_url' ? undefined : '';
  }
  return value;
}
function readStartupSnapshotEnvelope(storage, key, maxAge, now) {
  try {
    if (!Number.isFinite(maxAge) || maxAge <= 0) return null;
    const entry = JSON.parse(storage.getItem(key) || 'null');
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
        || !Object.hasOwn(entry, 'data') || !Number.isSafeInteger(entry.savedAt)
        || entry.savedAt < 0 || entry.savedAt > now || now - entry.savedAt >= maxAge) return null;
    return entry;
  } catch { return null; }
}
export function readStartupSnapshot(storage, key, maxAge = 15 * 60 * 1000) {
  const entry = readStartupSnapshotEnvelope(storage, key, maxAge, Date.now());
  return entry ? entry.data : null;
}
export function readNewestStartupSnapshot(storages, key, maxAge = 15 * 60 * 1000) {
  const now = Date.now();
  let newest = null;
  for (const storage of storages) {
    const entry = readStartupSnapshotEnvelope(storage, key, maxAge, now);
    // Equal timestamps retain the caller's preferred storage order.
    if (entry && (!newest || entry.savedAt > newest.savedAt)) newest = entry;
  }
  return newest ? newest.data : null;
}
export function writeStartupSnapshot(storage, key, data) {
  try { storage.setItem(key, JSON.stringify({savedAt: Date.now(), data}, compactSnapshotValue)); }
  catch { /* Authoritative reads still run when storage is unavailable. */ }
}
const imageSources = new Map();
export function renderedImageSource(value) {
  const source = String(value || '');
  if (!source.startsWith('data:image/') || source.length < 4096) return source;
  if (imageSources.has(source)) return imageSources.get(source);
  const match = /^data:(image\/[\w.+-]+);base64,/.exec(source);
  if (!match) return source;
  try {
    const binary = atob(source.slice(match[0].length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], {type: match[1]}));
    imageSources.set(source, url);
    return url;
  } catch { return source; }
}
export function clearRenderedImageSources() {
  for (const url of imageSources.values()) URL.revokeObjectURL(url);
  imageSources.clear();
}
