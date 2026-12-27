import { editionImages } from "../data/images.js";
import { fillArticle, showImages, unread } from "./community-article.js";

export async function renderReviewArticle(node, detail, signal) {
  // A credit label may be a former author's byline, not a profile name.
  const { title, summary, subjects, author, body, images, edition_id } = detail;
  fillArticle(
    node,
    { title, summary, subjects, byline: author, body, images: unread(images), warnings: [] },
    {},
  );
  const loaded = await editionImages(edition_id, images, signal);
  signal.throwIfAborted();
  showImages(node.querySelector(".prose"), loaded);
  return images.every((name) => Object.hasOwn(loaded, name));
}
