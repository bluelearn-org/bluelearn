import { Marked } from "marked";
import katex from "marked-katex-extension";
import DOMPurify from "dompurify";
import { esc } from "../../shared.js";

const parser = new Marked(
  { gfm: true, renderer: { html: ({ text }) => esc(text) } },
  katex({
    throwOnError: false,
    trust: false,
    output: "htmlAndMathml",
    maxSize: 20,
  }),
);

export function withImages(text, images) {
  if (!images) return text;

  // Resolve short labels before expanding data URLs. Code samples are not images.
  const labels = Object.keys(images)
    .map((id) => `[${id}]: ${id}`)
    .join("\n");
  const tokens = parser.lexer(`${labels}\n\n${text}`);
  const used = new Set();

  parser.walkTokens(tokens, (token) => {
    if (token.type === "image" && Object.hasOwn(images, token.href))
      used.add(token.href);
  });

  const definitions = [];

  for (const id of used) {
    const data = images[id];

    if (/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(data))
      definitions.push(`[${id}]: ${data}`);
  }

  // An unfinished code fence at the end of a draft must not swallow the definitions.
  return definitions.length ? `${definitions.join("\n")}\n\n${text}` : text;
}

export function markdown(text) {
  // Do not let a guide supply application controls or arbitrary styles. KaTeX supplies its own inline metrics.
  const html = parser.parse(text);

  return DOMPurify.sanitize(html, {
    FORBID_TAGS: [
      "style",
      "form",
      "button",
      "input",
      "textarea",
      "select",
      "dialog",
      "iframe",
      "object",
      "embed",
    ],
    FORBID_ATTR: ["id", "name", "autofocus", "popover", "tabindex"],
    ALLOW_DATA_ATTR: false,
  });
}
