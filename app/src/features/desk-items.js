import { href } from "../../shared.js";

export const names = {
  note: "Note",
  question: "Question",
  draft: "Draft",
  guide: "Guide",
  map: "Path",
  link: "Link",
  video: "Video",
  document: "Document",
};
export const isMedia = ({ kind }) =>
  kind === "link" || kind === "video" || kind === "document";
export const cardCount = (count) =>
  `${count} ${count === 1 ? "card" : "cards"}`;
const kindLabel = (item) =>
  item.kind === "map" && item.slug === "world" ? "Map" : names[item.kind];
export const kindName = (item) => kindLabel(item).toLowerCase();
export const kindText = (item, alternate = " · Alternate") =>
  kindLabel(item) +
  (item.kind === "guide" && item.variant && !item.local ? alternate : "");

// A pasted URL uses the first note line as its title.
export function mediaNote(item) {
  const text = item.text ?? "";

  if (!item.title) return text;
  if (text === item.title) return "";

  const end = item.title.length;

  return text.startsWith(item.title) && /[\r\n]/.test(text[end])
    ? text.slice(end).trimStart()
    : text;
}

export function address(item) {
  if (item.kind === "draft")
    return item.accountDraftId
      ? href("write", "", { account: item.accountDraftId })
      : href("write", item.draftId);
  if (item.edition) return href("community", "", { edition: item.edition });

  const params = {};
  for (const key of [
    "path",
    "node",
    "focus",
    "view",
    "variant",
    "route",
    "planet",
    "island",
    "local",
  ]) {
    if (item[key]) params[key] = item[key];
  }
  return href(item.kind === "map" ? "map" : "guide", item.slug, params);
}

export function reference(kind, record) {
  const {
    slug,
    title,
    author,
    curator,
    variant,
    path,
    node,
    focus,
    view,
    route,
    planet,
    island,
    local,
    edition,
  } = record;
  return {
    kind,
    slug,
    title,
    author: author || curator,
    variant,
    path,
    node,
    focus,
    view,
    route,
    planet,
    island,
    local,
    edition,
  };
}

export function starters(ctx) {
  const map = ctx.objectives.find(
    (item) => item.guides_total > 1 && item.guides_total <= 5,
  );
  const picks = ctx.guides.slice(0, 2).map((item) => reference("guide", item));
  if (map) picks.splice(1, 0, reference("map", map));
  return picks;
}
