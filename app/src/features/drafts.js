import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { passNotice, resolveNotice } from "../primitives/notice.js";

const prefix = "bp:writer:";
export const draftKey = (id) => prefix + id;
export const draftId = () =>
  crypto.getRandomValues(new Uint32Array(2)).join("-");

export function blankDraft(source = null) {
  const title = source?.kind === "request" ? source.title || "" : "";

  return {
    id: draftId(),
    title,
    summary: "",
    body: "",
    source,
    updated: Date.now(),
  };
}

// Keep the private source on this device. Only the draft ID belongs in a URL.
export function openDraft(onError, source) {
  const next = blankDraft(source);

  try {
    localStorage.setItem(draftKey(next.id), JSON.stringify(next));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;

    onError("Cannot save a new draft on this device.");
    return;
  }

  navigate(href("write", next.id));
}

// The record holds the text and its images, so removing it removes both.
// Returns false, and keeps the record, if another tab saved it after listing.
export function deleteDraft(id, updated) {
  const key = draftKey(id);
  const record = localStorage.getItem(key);

  if (!record) return false;
  try {
    if (JSON.parse(record).updated !== updated) return false;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return false;
  }

  localStorage.removeItem(key);

  return true;
}

export function readDrafts() {
  const items = [];
  let unreadable = false;

  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;

    try {
      const { id, title, updated } = JSON.parse(localStorage.getItem(key));
      items.push({ id, title, updated });
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;

      unreadable = true;
    }
  }

  const key = "drafts:read";

  if (unreadable)
    passNotice("An unreadable draft was left untouched.", "warning", { key });
  else resolveNotice(key);

  return items.sort((a, b) => b.updated - a.updated);
}
