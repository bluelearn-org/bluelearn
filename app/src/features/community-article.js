import DOMPurify from "dompurify";
import katex from "katex";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { esc } from "../../shared.js";
import { publicRequest } from "../data/account.js";
import { editionImages } from "../data/images.js";
import { authorLink, authorName, showDate } from "./editions.js";

// Math stays text here, so a comparison can read it before renderMath.
const math = markedKatex().extensions.map((extension) => ({
  ...extension,
  renderer: ({ text, displayMode }) =>
    `<span class="math math-${displayMode ? "display" : "inline"}">${esc(text)}</span>`,
}));
const parser = new Marked(
  { gfm: true, renderer: { html: ({ text }) => esc(text) } },
  { extensions: math },
);

export function readText(id, signal, confirmed = false) {
  const query = confirmed ? "?confirmed=1" : "";

  return publicRequest(`/community/${id}${query}`, { signal });
}

export async function readEdition(id, signal, confirmed) {
  const result = await readText(id, signal, confirmed);
  const { access, article } = result;

  if (access === "allowed")
    article.images = await editionImages(id, article.images, signal, confirmed);

  return result;
}

// Lets a text show before its images arrive.
export const unread = (names) =>
  Object.fromEntries((names ?? []).map((name) => [name, ""]));

export function showImages(prose, images) {
  for (const image of prose.querySelectorAll("img[data-missing]")) {
    const address = images[image.dataset.missing];

    if (address) image.src = address;
  }
}

// Older editions hold HTML. The names of the images become their addresses.
function toHTML({ format, body, images }) {
  if (format === "html") return body;

  const labels = Object.keys(images).map((name) => `[${name}]: ${name}`);

  return parser.parse(`${labels.join("\n")}\n\n${body}`);
}

// Finds text that a reader of the source gets but the page does not show: a
// link definition without a link.
export function hasHiddenText({ body }) {
  const defined = [];
  const used = new Set();

  parser.walkTokens(parser.lexer(body), ({ type, href }) => {
    if (type === "def") defined.push(href);
    else if (href) used.add(href);
  });

  return defined.some((href) => !used.has(href));
}

// A guide of the first site names an image by its public address. This site
// serves the same file, so the page never asks another host.
const oldImages = import.meta.env.BLUEPRINT_OLD_IMAGES;

function oldImage(address) {
  if (oldImages && address?.startsWith(oldImages))
    return `/api/media/${address.slice(oldImages.length)}`;
}

// Preview, reader and comparison consume the same public projection. Resolve
// only images carried in that projection, without ever mounting a remote URL.
export function publicContent(article) {
  const content = DOMPurify.sanitize(toHTML(article), {
    ALLOWED_TAGS: [
      "a",
      "blockquote",
      "br",
      "code",
      "del",
      "em",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "img",
      "li",
      "ol",
      "p",
      "pre",
      "span",
      "strong",
      "table",
      "tbody",
      "td",
      "th",
      "thead",
      "tr",
      "ul",
    ],
    ALLOWED_ATTR: ["href", "title", "src", "alt", "class", "start", "align"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });

  for (const image of content.querySelectorAll("img")) {
    const key = image.getAttribute("src");
    image.removeAttribute("src");

    if (Object.hasOwn(article.images, key) && article.images[key])
      image.src = article.images[key];
    else if (oldImage(key)) image.src = oldImage(key);
    else image.dataset.missing = key;
  }

  for (const link of content.querySelectorAll("a"))
    link.rel = "noreferrer noopener ugc";

  return content;
}

export function renderMath(node) {
  for (const math of node.querySelectorAll("span.math"))
    katex.render(math.textContent, math, {
      throwOnError: false,
      displayMode: math.classList.contains("math-display"),
      trust: false,
      maxSize: 20,
    });
}

export function fillArticle(node, article, edition) {
  const { author, byline: name, subjects, summary, warnings } = article;
  node.querySelector("h1").textContent = article.title;
  const byline = node.querySelector(".community-author");
  byline.firstElementChild.textContent =
    (author ?? name)?.slice(0, 2).toUpperCase() || "–";
  byline.lastElementChild.textContent = authorName(author, name);
  byline.lastElementChild.classList.toggle("bp-forward", !!author);

  if (author) byline.href = authorLink(author);
  else byline.removeAttribute("href");

  const number = node.querySelector("[data-edition]");
  number.hidden = !edition.published_at;
  number.textContent = `Edition ${edition.number}`;
  node.querySelector("[data-mark]").hidden = !edition.verified_at;
  const date = node.querySelector("time");

  if (edition.published_at) {
    showDate(date, edition.published_at);
    date.hidden = false;
  }

  const topics = node.querySelector("[data-subjects]");
  topics.hidden = !subjects.length;
  topics.textContent = subjects.join(" · ");
  const notes = warnings.map((type) =>
    ["medical", "financial", "legal"].includes(type)
      ? `For learning only. This guide is not ${type} advice.`
      : `This guide contains ${type} content.`,
  );
  const notice = node.querySelector("[data-warnings]");
  notice.hidden = !notes.length;
  notice.textContent = notes.join(" ");
  const deck = node.querySelector("[data-summary]");
  deck.hidden = !summary;
  deck.textContent = summary;

  const content = publicContent(article);
  renderMath(content);
  node.querySelector(":scope > .prose").replaceChildren(content);
}
