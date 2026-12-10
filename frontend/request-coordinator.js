// Share only concurrent reads, never completed responses or reads across writes.
export function createRequestCoordinator() {
  const pending = new Map();
  let revision = 0;
  return {
    get revision() { return revision; },
    invalidate() { revision += 1; pending.clear(); },
    read(key, request) {
      if (pending.has(key)) return pending.get(key);
      const promise = Promise.resolve().then(request);
      pending.set(key, promise);
      const release = () => { if (pending.get(key) === promise) pending.delete(key); };
      promise.then(release, release);
      return promise;
    },
  };
}
