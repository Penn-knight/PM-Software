// Each account/project keeps its own first-paint snapshot and unsent clicks.
export function createTaskDisclosures({accountID, projectID, storage, request, isCurrent}) {
  const cacheKey = `task-disclosures:v1:${accountID}:${projectID}`;
  const path = `/api/v1/projects/${projectID}/task-disclosures`;
  const keyFor = (kind, listID, itemID) => `${kind}:${Number(listID)}:${Number(itemID)}`;
  const validKey = key => typeof key === 'string' && /^(parent:0:[1-9]\d*|group:[1-9]\d*:(0|[1-9]\d*))$/.test(key);
  let expanded = new Set();
  const pending = new Map();
  let loaded = false, reading = null, writing = false;

  try {
    const cached = JSON.parse(storage().getItem(cacheKey) || 'null');
    if (Array.isArray(cached?.expanded)) expanded = new Set(cached.expanded.filter(validKey));
    for (const [key, value] of Object.entries(cached?.pending || {})) {
      if (validKey(key) && typeof value === 'boolean') pending.set(key, value);
    }
  } catch { /* An unavailable cache still allows account preferences to load. */ }

  function persist() {
    try {
      if (!expanded.size && !pending.size) storage().removeItem(cacheKey);
      else storage().setItem(cacheKey, JSON.stringify({expanded:[...expanded], pending:Object.fromEntries(pending)}));
    } catch { /* Server synchronization also works without browser storage. */ }
  }

  async function read() {
    try {
      const result = await request(path, {cache:'no-store'});
      if (!isCurrent() || !Array.isArray(result?.expanded)) return;
      const remote = new Set(result.expanded.map(item => keyFor(item.kind, item.list_id, item.item_id)).filter(validKey));
      // An old response must never cover a click made while it was in flight.
      for (const [key, value] of pending) {
        if (value) remote.add(key);
        else remote.delete(key);
      }
      expanded = remote;
      loaded = true;
      persist();
    } catch { /* Keep the last snapshot and retry on the next load or click. */ }
  }

  async function flush() {
    if (writing) return;
    writing = true;
    try {
      while (isCurrent() && pending.size) {
        const [key, value] = pending.entries().next().value;
        const [kind, listID, itemID] = key.split(':');
        await request(path, {method:'PUT', keepalive:true, userActivity:true, body:{
          kind, list_id:Number(listID), item_id:Number(itemID), expanded:value,
        }});
        if (!isCurrent()) return;
        if (pending.get(key) === value) pending.delete(key);
        persist();
      }
    } catch { /* An interrupted write stays queued, including across logins. */ }
    finally { writing = false; }
  }

  async function load() {
    if (!isCurrent()) return;
    if (!loaded) {
      reading ??= read().finally(() => { reading = null; });
      await reading;
    }
    if (loaded) void flush();
  }

  return {
    load,
    expanded:(kind, listID, itemID) => expanded.has(keyFor(kind, listID, itemID)),
    set(kind, listID, itemID, value) {
      const key = keyFor(kind, listID, itemID);
      if (!isCurrent() || !validKey(key)) return;
      if (value) expanded.add(key);
      else expanded.delete(key);
      pending.set(key, value);
      persist();
      void load();
    },
  };
}
