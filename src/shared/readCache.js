// Bounded, in-memory cache. Never persist authenticated records in browser storage.
export function createReadCache({ ttlMs = 30_000, maxEntries = 64, now = Date.now } = {}) {
  const entries = new Map();
  let generation = 0;
  const listeners = new Set();

  function invalidate(reason = "data") {
    generation += 1;
    entries.clear();
    for (const listener of listeners) listener(reason);
  }

  function trim() {
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries) break;
      if (!entry.pending) entries.delete(key);
    }
  }

  function read(key, loader, { force = false } = {}) {
    const previous = entries.get(key);
    if (previous?.pending) return previous.pending;
    if (!force && previous && previous.expiresAt > now()) return Promise.resolve(previous.value);
    const version = generation;
    const entry = {};
    const pending = Promise.resolve().then(loader).then((value) => {
      if (version !== generation || entries.get(key) !== entry) return value;
      if (value?.ok === false) entries.delete(key);
      else {
        entry.pending = null;
        entry.value = value;
        entry.expiresAt = now() + ttlMs;
        trim();
      }
      return value;
    }, (error) => {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    entry.pending = pending;
    entries.delete(key);
    entries.set(key, entry);
    // Never evict an in-flight request just to meet the settled-entry bound.
    trim();
    return pending;
  }

  return {
    read,
    invalidate,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// Cache only within the current authorization context. Token refreshes and
// account switches invalidate old requests; a stale in-flight result must not
// be handed to a different session.
export function createSessionReadCache(auth, options) {
  const cache = createReadCache(options);
  let currentToken;
  let epoch = 0;
  const syncToken = (session) => {
    const token = session?.access_token ?? null;
    if (currentToken === token) return;
    const initialized = currentToken !== undefined;
    currentToken = token;
    epoch += 1;
    if (initialized) cache.invalidate("auth");
  };
  auth.onAuthStateChange?.((_event, session) => syncToken(session));

  return {
    invalidate: cache.invalidate,
    subscribe: cache.subscribe,
    async read(key, loader, options) {
      const beforeSessionRead = epoch;
      const { data, error } = await auth.getSession();
      if (error) return { ok: false, error, message: error.message };
      if (beforeSessionRead !== epoch && currentToken !== (data?.session?.access_token ?? null)) {
        return { ok: false, message: "Session changed. Please refresh." };
      }
      syncToken(data?.session);
      const version = epoch;
      const result = await cache.read(key, loader, options);
      if (version !== epoch) return { ok: false, message: "Session changed. Please refresh." };
      return result;
    },
  };
}
