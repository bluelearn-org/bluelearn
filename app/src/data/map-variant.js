import { get } from "./api.js";

// Map snapshots describe base guides. An alternate link needs its own credit
// and title, without changing the cached catalogue or the guide's placement.
export async function mapVariant(slug, variant, signal) {
  const result = await get(
    `/guides/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}`,
    signal,
  );
  const { current, author, duration_minutes } = result.variant;

  if (!current) throw new Error("This version of the guide is unavailable.");

  return {
    slug,
    variant,
    title: current.title,
    summary: current.summary,
    author,
    duration_minutes,
  };
}
