const storageKey = "bp:notices";
// Keep only the 20 most recent unresolved subjects, not a history of events.
const limit = 20;

// A callback belongs to its page. Only a local link can outlive that page.
function localAction(action) {
  if (typeof action?.label !== "string" || typeof action.href !== "string")
    return;

  const url = URL.parse(action.href, location.origin);

  if (url?.origin === location.origin && action.href.startsWith("/"))
    return { label: action.label, href: action.href };
}

function read() {
  try {
    const raw = localStorage.getItem(storageKey);

    if (raw === null) return [];

    const entries = JSON.parse(raw);

    if (!Array.isArray(entries)) return null;

    for (const entry of entries) {
      if (
        typeof entry?.key !== "string" ||
        typeof entry.message !== "string" ||
        !["info", "warning", "error", "success"].includes(entry.tone) ||
        !Number.isFinite(Date.parse(entry.when))
      )
        return null;

      entry.action = localAction(entry.action);
    }

    return entries;
  } catch (error) {
    if (!(error instanceof DOMException || error instanceof SyntaxError))
      throw error;

    return null;
  }
}

function write(entries) {
  try {
    if (entries.length)
      localStorage.setItem(storageKey, JSON.stringify(entries));
    else localStorage.removeItem(storageKey);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;

    return false;
  }

  // A native storage event only reaches other documents.
  document.dispatchEvent(new Event(storageKey));

  return true;
}

export function keepNotice(key, message, tone, action) {
  const entries = read();

  if (!entries) return false;

  const next = entries.filter((entry) => entry.key !== key);
  next.unshift({
    key,
    message,
    tone,
    action: localAction(action),
    when: new Date().toISOString(),
  });
  if (next.length > limit) next.length = limit;

  return write(next);
}

export function removeNotice(key) {
  const entries = read();

  if (!entries) return false;

  const index = entries.findIndex((entry) => entry.key === key);

  if (index < 0) return true;

  entries.splice(index, 1);

  return write(entries);
}

export function markSeen(entries) {
  if (!entries.some((entry) => !entry.seen)) return true;

  for (const entry of entries) entry.seen = true;

  return write(entries);
}

export function watchNotices(render, signal) {
  const sync = () => render(read());

  document.addEventListener(storageKey, sync, { signal });
  window.addEventListener(
    "storage",
    (event) => {
      if (event.key === storageKey || event.key === null) sync();
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) sync();
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) sync();
    },
    { signal },
  );
  sync();
}
