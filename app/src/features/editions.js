import { href } from "../../shared.js";

export const editionLink = (edition) => href("community", "", { edition });
export const authorLink = (author) => href("community", "", { author });
// A byline outlives its account. It is a name, not a link to a person.
export const authorName = (author, byline) =>
  author ? `@${author}` : byline || "Deleted account";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
export const publishedOn = (value) => day.format(new Date(value));

export function showDate(time, value) {
  time.dateTime = value;
  time.textContent = publishedOn(value);
}

export function editionLabel({ number, verified_at }) {
  return `Edition ${number}${verified_at ? " · Verified" : ""}`;
}
