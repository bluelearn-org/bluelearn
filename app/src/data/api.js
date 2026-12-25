const minute = 60_000;

const catalogueStore = {
  read(path) {
    try {
      const raw = sessionStorage?.getItem(`bp:${path}`);

      return raw ? JSON.parse(raw) : undefined;
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  },

  // enough: sessionStorage holds about 5 MB for each site, and a catalogue of
  // several thousand guides does not fit. Such a file stays in memory and a
  // full page load reads it again. Move the file to IndexedDB when a full
  // page load must not wait for a large catalogue.
  write(path, entry) {
    try {
      sessionStorage?.setItem(`bp:${path}`, JSON.stringify(entry));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  },
};

const details = {
  values: new Map(),
  pending: new Map(),
  limit: 64,
  fresh: minute,
  usable: minute,
};

// One file holds every list of a source. A file older than `fresh` but younger
// than `usable` is shown at once and read again in the background for the next
// page.
const cataloguePath = "/catalogue";
const communityPath = "/community";
const catalogue = {
  values: new Map(),
  pending: new Map(),
  limit: 2,
  fresh: 5 * minute,
  usable: 60 * minute,
  store: catalogueStore,
};

function remember({ values, limit }, key, entry) {
  values.delete(key);

  if (values.size === limit) values.delete(values.keys().next().value);

  values.set(key, entry);
}

function lookup(cache, key) {
  const kept = cache.values.get(key);

  if (kept || !cache.store) return kept;

  const stored = cache.store.read(key);

  if (stored) remember(cache, key, stored);

  return stored;
}

// A kept flight has no page that owns it, so no reader can abort it.
function startFlight(cache, key, read, kept) {
  const { pending, store } = cache;

  const flight = {
    controller: new AbortController(),
    subscribers: new Set(),
    kept,
  };
  pending.set(key, flight);

  function finish(ok, value) {
    // An abandoned flight must not clear or populate a replacement.
    if (pending.get(key) !== flight) return;

    pending.delete(key);

    const entry = ok && { value, read: Date.now() };

    if (entry) remember(cache, key, entry);

    for (const complete of flight.subscribers) complete(ok, value);

    flight.subscribers.clear();

    if (entry) store?.write(key, entry);
  }

  read(key, flight.controller.signal).then(
    (value) => finish(true, value),
    (error) => finish(false, error),
  );

  return flight;
}

function join(cache, key, signal, read) {
  const { pending } = cache;
  const flight = pending.get(key) ?? startFlight(cache, key, read, false);
  const { controller, subscribers } = flight;

  return new Promise((resolve, reject) => {
    function complete(ok, value) {
      signal?.removeEventListener("abort", abort);

      if (ok) resolve(value);
      else reject(value);
    }

    function abort() {
      subscribers.delete(complete);
      reject(signal.reason);

      if (!subscribers.size && !flight.kept) {
        pending.delete(key);
        controller.abort();
      }
    }

    subscribers.add(complete);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function readCached(cache, key, signal, read) {
  signal?.throwIfAborted();

  const hit = lookup(cache, key);
  const age = hit ? Date.now() - hit.read : Infinity;

  if (age < cache.fresh) return hit.value;

  if (age < cache.usable) {
    if (!cache.pending.has(key)) startFlight(cache, key, read, true);

    return hit.value;
  }

  cache.values.delete(key);

  return join(cache, key, signal, read);
}

async function fetchJSON(path, signal) {
  signal.throwIfAborted();

  const response = await fetch("/api" + path, {
    signal,
    credentials: "omit",
    cache: "no-store",
  });

  if (!response.ok)
    throw Object.assign(
      new Error(
        `The classroom returned ${response.status} for ${path.split("?")[0]}.`,
      ),
      { status: response.status },
    );

  return response.json();
}

export async function get(path, signal) {
  return readCached(details, path, signal, fetchJSON);
}

// Drops the Community file and any older read of it. The next read asks for a
// file that holds this edition. The note is in the store, so it survives a
// full page load.
export function expectEdition(after) {
  const { pending, store } = catalogue;
  const entry = { read: 0, after };

  pending.delete(communityPath);
  remember(catalogue, communityPath, entry);
  store.write(communityPath, entry);
}

export async function load(names, signal, source) {
  signal?.throwIfAborted();

  if (!names.length) return {};

  // The file has no request board when that part of the API failed. A page
  // that needs the board asks again. The other pages keep the file.
  const needsRequests = names.includes("requests");
  const path = source === "community" ? communityPath : cataloguePath;
  const kept = lookup(catalogue, path);
  const read =
    needsRequests && kept?.value.requests === null ? join : readCached;
  const file = await read(catalogue, path, signal, (_, flight) =>
    fetchJSON(kept?.after ? `${path}?after=${kept.after}` : path, flight),
  );

  signal?.throwIfAborted();

  if (needsRequests && !file.requests)
    throw new Error("The classroom could not read the request board.");

  return Object.fromEntries(names.map((name) => [name, file[name]]));
}
