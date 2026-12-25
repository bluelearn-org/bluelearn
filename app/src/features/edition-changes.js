import { publicContent } from "./community-article.js";
import { changes } from "./sequence-diff.js";

const word = /[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]/gu;
const keysOf = (items) => items.map(({ key }) => key);

function emptyCopy(container) {
  const copy = container.cloneNode(false);

  if (container.matches("pre"))
    copy.append(container.firstElementChild.cloneNode(false));

  return copy;
}

// A change inside a long list, table or code block should show only its own
// items, rows or lines.
function pieces(node) {
  if (node.matches("ul, ol")) return [...node.children];
  if (node.matches("table")) return [...node.rows];
  if (!node.matches("pre")) return null;

  return Array.from(
    node.textContent.match(/[^\n]*\n|[^\n]+/g) ?? [],
    (text) => {
      const line = document.createElement("span");
      line.textContent = text;
      return line;
    },
  );
}

function blocksOf(article) {
  const content = publicContent(article);

  // In a comparison, <del> means removed. Keep the author's strikethrough apart.
  for (const struck of content.querySelectorAll("del")) {
    const s = document.createElement("s");
    s.append(...struck.childNodes);
    struck.replaceWith(s);
  }

  const blocks = [];
  let section = "";

  for (const node of content.children) {
    if (node.matches("h1, h2, h3, h4, h5, h6")) section = node.textContent;

    const parts = pieces(node);

    if (!parts) {
      blocks.push({ node, section, key: node.outerHTML });
      continue;
    }

    const kind = emptyCopy(node).outerHTML;
    parts.forEach((part, index) =>
      blocks.push({
        node: part,
        container: node,
        index,
        section,
        key: kind + part.outerHTML,
      }),
    );
  }

  return blocks;
}

function field(text) {
  if (!text) return [];

  const node = document.createElement("p");
  node.textContent = text;

  return [{ node }];
}

// Returns one entry per changed passage, with its blocks before and after.
export function articleChanges(older, newer) {
  const fields = [
    ["Title", older.title, newer.title],
    ["Summary", older.summary, newer.summary],
    ["Subjects", older.subjects.join(" · "), newer.subjects.join(" · ")],
  ];
  const found = fields
    .filter(([, before, after]) => before !== after)
    .map(([label, before, after]) => ({
      label,
      before: field(before),
      after: field(after),
    }));

  const left = blocksOf(older);
  const right = blocksOf(newer);
  const ranges = changes(keysOf(left), keysOf(right));

  for (const [from, to] of ranges) {
    const before = left.slice(...from);
    const after = right.slice(...to);
    const { section } = after[0] ?? before[0];
    found.push({
      label: section ? `Guide text · ${section}` : "Guide text",
      before,
      after,
    });
  }

  if (!ranges.length && older.body !== newer.body)
    found.push({ label: "Guide text", before: [], after: [] });

  return found;
}

function tokensOf(blocks) {
  const tokens = [];

  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.data.trim()) return;

      for (const [key] of node.data.matchAll(word)) tokens.push({ node, key });
    } else if (node.matches("img, .math"))
      tokens.push({ node, key: node.src ?? node.textContent });
    else node.childNodes.forEach(walk);
  }

  for (const { node } of blocks) walk(node);

  return tokens;
}

function wrapChanged(tokens, tag) {
  for (let i = 0; i < tokens.length;) {
    const { node } = tokens[i];
    const runs = [];

    for (; tokens[i]?.node === node; i++) {
      const { key, changed } = tokens[i];
      const run = runs.at(-1);

      if (run && run.changed === changed) run.text += key;
      else runs.push({ changed, text: key });
    }

    const parts = document.createDocumentFragment();
    const atomic = node.nodeType !== Node.TEXT_NODE;

    for (const { changed, text } of runs) {
      const content = atomic ? node.cloneNode(true) : text;

      if (changed) {
        const mark = document.createElement(tag);
        mark.append(content);
        parts.append(mark);
      } else parts.append(content);
    }

    node.replaceWith(parts);
  }
}

// Link addresses and image descriptions are invisible in rendered text. Print
// them when they differ, so the word comparison can point at them.
function revealAttributes(sides) {
  const readers = {
    a: (link) => ["Link", link.getAttribute("href"), link.title],
    img: (image) => ["Image", image.alt || "No description", image.title],
  };

  for (const [selector, read] of Object.entries(readers)) {
    const nodes = sides.map((blocks) =>
      blocks.flatMap(({ node }) => [...node.querySelectorAll(selector)]),
    );
    const [before, after] = nodes.map((list) =>
      list.map((node) => ` (${read(node).filter(Boolean).join(" · ")})`),
    );

    if (before.join("\n") === after.join("\n")) continue;

    nodes[0].forEach((node, i) => node.after(before[i]));
    nodes[1].forEach((node, i) => node.after(after[i]));
  }
}

// Marks changed words in place. Returns false when every word matches and only
// the formatting differs.
export function markWords(before, after) {
  revealAttributes([before, after]);

  const left = tokensOf(before);
  const right = tokensOf(after);
  const ranges = changes(keysOf(left), keysOf(right));

  if (!ranges.length) return false;

  for (const [from, to] of ranges) {
    for (let i = from[0]; i < from[1]; i++) left[i].changed = true;
    for (let i = to[0]; i < to[1]; i++) right[i].changed = true;
  }

  // In a rewritten passage, stray common words would leave unreadable marks.
  const words = (tokens) =>
    tokens.filter(({ key }) => /[\p{L}\p{N}]/u.test(key));
  const kept = words(left).filter(({ changed }) => !changed).length;

  if (kept * 2 >= Math.min(words(left).length, words(right).length)) {
    wrapChanged(left, "del");
    wrapChanged(right, "ins");
  }

  return true;
}

export function mountBlocks(prose, blocks) {
  let container;
  let shell;

  for (const block of blocks) {
    const node = block.node.cloneNode(true);

    if (!block.container) {
      prose.append(node);
      continue;
    }

    if (block.container !== container) {
      container = block.container;
      const copy = emptyCopy(container);
      shell = copy.firstElementChild ?? copy;

      if (container.matches("ol")) copy.start = container.start + block.index;
      if (container.tHead && !container.tHead.contains(block.node))
        copy.append(container.tHead.cloneNode(true));

      prose.append(copy);
    }

    shell.append(node);
  }
}
