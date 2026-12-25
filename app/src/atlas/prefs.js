export const PREFS_KEY = "bp:atlas:prefs";

export const DEFAULT_PREFS = {
  dir: "pyramid-up",
  calculation: "total",
  requests: true,
  belt: true,
  standalone: "rim",
  near: "selected",
  density: "airy",
  motion: "smooth",
};

export const PREF_OPTIONS = {
  dir: {
    label: "Orientation",
    options: [
      { value: "pyramid-up", label: "↑ Pyramid" },
      { value: "flow-right", label: "→ Flow" },
      { value: "tree-down", label: "↓ Tree" },
    ],
  },
  calculation: {
    label: "Level calculation",
    description: "Level 1 has no prerequisites. Add one to the distinct prerequisite count or the longest chain of steps.",
    options: [
      { value: "total", label: "Total prerequisites" },
      { value: "depth", label: "Chain depth" },
    ],
  },
  requests: {
    label: "Open requests",
    description: "Include missing prerequisites in the map and level calculation.",
    options: [
      { value: true, label: "On" },
      { value: false, label: "Off" },
    ],
  },
  belt: {
    label: "Gravity & Astral Belt",
    description: "Move small topics and unconnected guides into the outer belt.",
    options: [
      { value: true, label: "On" },
      { value: false, label: "Off" },
    ],
  },
  standalone: {
    label: "Independent guides",
    description: "Show standalone and belt guides beside related levels, at the base, or not on the surface.",
    options: [
      { value: "rim", label: "Nearby" },
      { value: "base", label: "Base" },
      { value: "hide", label: "Hide" },
    ],
  },
  near: {
    label: "Near links",
    description: "Show related guides for a selection, for every guide, or not at all.",
    options: [
      { value: "selected", label: "Selected" },
      { value: "always", label: "Always" },
      { value: "off", label: "Off" },
    ],
  },
  density: {
    label: "Spacing density",
    options: [
      { value: "airy", label: "Airy" },
      { value: "compact", label: "Compact" },
    ],
  },
  motion: {
    label: "Motion",
    options: [
      { value: "smooth", label: "Smooth" },
      { value: "instant", label: "Instant" },
    ],
  },
};

function merge(prefs, patch) {
  for (const key of Object.keys(PREF_OPTIONS)) {
    const value = patch?.[key];

    if (PREF_OPTIONS[key].options.some((option) => option.value === value))
      prefs[key] = value;
  }

  return prefs;
}

export function readPrefs() {
  const prefs = { ...DEFAULT_PREFS };

  try {
    const stored = globalThis.localStorage?.getItem(PREFS_KEY);

    if (stored) merge(prefs, JSON.parse(stored));
  } catch {
    // Storage may be blocked or contain an unreadable preference record.
  }

  return prefs;
}

export function savePrefs(patch) {
  const prefs = merge(readPrefs(), patch);

  try {
    globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // A blocked write must not prevent the current view from updating.
  }

  return prefs;
}
