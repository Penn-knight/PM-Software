// Keep small display thumbnails separate from workspace snapshots, which omit
// large inline photos. Original project images remain untouched for editing.
const accounts = new Map();
const keyFor = accountID => `project-image-previews:${accountID}:v1`;
const maxSources = 100;
const maxSourceCharacters = 32 * 1024 * 1024;
function accountCache(accountID) {
  if (!accounts.has(accountID)) {
    let entries = {};
    try { entries = JSON.parse(localStorage.getItem(keyFor(accountID)) || '{}'); } catch {}
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) entries = {};
    accounts.set(accountID, { entries, entryOrder: new Set(Object.keys(entries)), sources: new Map(), revision: 0, dirty: false });
  }
  return accounts.get(accountID);
}
export function projectImageSource(project, accountID) {
  if (!project) return '';
  return (accountID && accountCache(accountID).entries[project.id]) || project.image_data || '';
}
async function thumbnail(source) {
  if (!source.startsWith('data:image/')) return source;
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 64 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.85);
}
function scheduleThumbnail(cache, project) {
  const id = String(project.id);
  const source = project.image_data || '';
  const existing = cache.sources.get(id);
  if (existing?.source === source) return existing;
  const current = { source, pending: null, complete: false, run() {
    if (current.complete) return false;
    return current.pending ||= Promise.resolve().then(async () => {
      if (cache.sources.get(id) !== current) return false;
      let preview = '';
      try { if (source) preview = await thumbnail(source); } catch {}
      if (cache.sources.get(id) !== current) return false;
      if (preview.length > 16384) preview = '';
      if ((cache.entries[id] || '') === preview) return false;
      cache.entryOrder.delete(String(id));
      if (preview) {
        cache.entries[id] = preview;
        cache.entryOrder.add(String(id));
      } else delete cache.entries[id];
      cache.revision += 1;
      cache.dirty = true;
      return true;
    }).finally(() => { current.complete = true; });
  } };
  cache.sources.set(id, current);
  return current;
}
function trimSources(cache) {
  let characters = 0;
  for (const current of cache.sources.values()) characters += current.source.length;
  // Source equality avoids decoding unchanged originals, but originals can be
  // megabytes each. Evict only completed work; pending records are also the
  // ownership tokens that prevent obsolete batches from overwriting new images.
  for (const [id, current] of cache.sources) {
    if (cache.sources.size <= maxSources && characters <= maxSourceCharacters) break;
    if (!current.complete) continue;
    cache.sources.delete(id);
    characters -= current.source.length;
  }
}
export async function cacheProjectImages(projects, accountID) {
  if (!accountID) return false;
  const cache = accountCache(accountID);
  const revision = cache.revision;
  // Reserve every project before decoding: a newer response can supersede one
  // image without cancelling unrelated projects in an older directory response.
  const work = projects.map(project => scheduleThumbnail(cache, project));
  for (const current of work) {
    if (!current.complete) await current.run();
  }
  trimSources(cache);
  if (cache.dirty) {
    // Integer object keys enumerate by ID, not insertion time. Keep the newest
    // previews so revisiting an older project can repopulate an evicted image.
    while (cache.entryOrder.size > 100) {
      const id = cache.entryOrder.values().next().value;
      cache.entryOrder.delete(id);
      delete cache.entries[id];
      // Without a preview, a completed source must be decoded on the next
      // visit. A pending replacement still owns its result and must survive.
      if (cache.sources.get(id)?.complete) cache.sources.delete(id);
    }
    try {
      localStorage.setItem(keyFor(accountID), JSON.stringify(cache.entries));
      cache.dirty = false;
    } catch {}
  }
  return cache.revision !== revision;
}
