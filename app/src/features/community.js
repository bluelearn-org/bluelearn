import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import {
  accountRequest,
  publicRequest,
  watchAccount,
} from "../data/account.js";
import { editionImages } from "../data/images.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import {
  fillArticle,
  readText,
  showImages,
  unread,
} from "./community-article.js";
import {
  authorLink,
  authorName,
  editionLabel,
  editionLink,
  showDate,
} from "./editions.js";
import {
  markVerified,
  mountComparison,
  showHistory,
} from "./edition-history.js";

const clone = (name) =>
  document
    .getElementById(`community-${name}`)
    .content.firstElementChild.cloneNode(true);

export async function render(ctx) {
  const { root, params } = ctx;

  if (!params.has("edition")) return browse(ctx);

  const id = params.get("edition");

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    root.replaceChildren(clone("unavailable"));
    return;
  }

  return openEdition(ctx, id);
}

// Mature text needs a reader of 18 or over who asks for it on this visit.
function showClosed(ctx, id, { access, article }) {
  const age = () => navigate(href("settings", "", { section: "age" }));
  const [text, label, run] = {
    sign_in_required: [
      "Sign in to confirm your age before reading this guide.",
      "Sign in",
      async () => {
        if ((await openSignIn()) && !ctx.signal.aborted) openEdition(ctx, id);
      },
    ],
    date_of_birth_required: [
      "Add your date of birth to confirm your age.",
      "Account settings",
      age,
    ],
    underage: [
      "You must be at least 18 to read this guide.",
      "Browse Community",
      () => navigate(href("community")),
    ],
    confirmation_required: [
      "This guide contains mature content for readers aged 18 and over.",
      "Show mature content",
      () => openEdition(ctx, id, true),
    ],
    inactive: ["An active account is required.", "Account settings", age],
  }[access];
  const page = clone("closed");
  const button = page.querySelector("button");
  page.querySelector("h1").textContent = article.title;
  button.textContent = label;
  button.onclick = run;
  setNotice(page.querySelector(".notice"), text, "warning");
  ctx.root.replaceChildren(page);
}

async function openEdition(ctx, id, confirmed) {
  const { root, params, signal } = ctx;
  let result;

  try {
    result = await readText(id, signal, confirmed);
  } catch (error) {
    if (signal.aborted) return;
    if (error.status !== 404) throw error;

    root.replaceChildren(clone("unavailable"));
    return;
  }

  if (signal.aborted) return;
  if (result.access !== "allowed") return showClosed(ctx, id, result);

  const { article, history } = result;
  const edition = history.find((item) => item.id === id.toLowerCase());
  const requested = params.get("compare")?.toLowerCase();
  const compared = history.find(
    (item) => item.id === requested && item !== edition,
  );
  const page = clone("reader");
  const names = article.images;
  article.images = unread(names);
  fillArticle(page.querySelector("article"), article, edition);
  showHistory(
    page.querySelector(".community-history"),
    history,
    edition,
    compared,
  );
  share(page, edition);
  root.replaceChildren(page);
  document.title = `${article.title} · Edition ${edition.number} · Bluelearn`;
  bindShelf(ctx, article, edition);

  // The draft continues the latest edition. The server refuses a new edition of
  // a guide with warnings.
  if (edition === history[0] && !article.warnings.length)
    offerEdit(ctx, article, edition);

  if (!edition.verified_at) offerVerification(ctx, article, edition);

  // The page is ready without its images. A comparison needs them.
  editionImages(id, names, signal, confirmed)
    .then((images) => {
      if (signal.aborted) return;

      article.images = images;
      showImages(root.querySelector(".community-article > .prose"), images);

      if (requested)
        mountComparison(ctx, article, edition, compared, confirmed);
    })
    .catch((error) => {
      if (!signal.aborted) console.error(error);
    });
}

function pageNumber(value) {
  const index = Number(value);
  return Number.isInteger(index) && index > 0 && index < 2 ** 32 ? index : 1;
}

async function browse({ root, params, signal }) {
  const author = params.get("author");
  const page = pageNumber(params.get("page"));
  const query = new URLSearchParams({ page });

  if (author) query.set("author", author);

  const { guides, more } = await publicRequest(`/community?${query}`, {
    signal,
  });

  if (signal.aborted) return;

  const screen = clone("list");

  if (author) {
    screen.querySelector("h1").textContent = `Community · @${author}`;
    screen.querySelector("header .text-link").hidden = false;
  }

  const list = screen.querySelector("[data-guides]");

  for (const guide of guides) {
    const row = clone("guide");
    const [title, byline] = row.querySelectorAll("a");
    title.textContent = guide.title;
    title.href = editionLink(guide.id);
    byline.textContent = authorName(guide.author, guide.byline);

    if (guide.author) byline.href = authorLink(guide.author);
    else byline.className = "muted";

    row.querySelector("span").textContent =
      editionLabel(guide) + (guide.mature ? " · 18+" : "");
    showDate(row.querySelector("time"), guide.published_at);
    const [summary, subjects] = row.querySelectorAll("p");
    summary.textContent = guide.summary;
    subjects.textContent = guide.subjects.join(" · ");
    list.append(row);
  }

  if (!guides.length)
    setNotice(
      screen.querySelector("[data-empty]"),
      page > 1
        ? "No more guides on this page."
        : "No Community guides published yet.",
    );

  const [newer, older] = screen.querySelectorAll("nav a");
  newer.hidden = page === 1;
  newer.href = href("community", "", { author, page: page - 1 });
  older.hidden = !more;
  older.href = href("community", "", { author, page: page + 1 });
  root.replaceChildren(screen);
}

function share(page, edition) {
  const target = new URL(editionLink(edition.id), location.origin).href;
  const notice = page.querySelector("[data-share]");
  page.querySelector("[data-copy]").onclick = async () => {
    try {
      await navigator.clipboard.writeText(target);
      setNotice(notice, "Link copied for this edition.", "success");
    } catch {
      setNotice(notice, `Share this edition: ${target}`, "info");
    }
  };
}

async function bindShelf(ctx, article, { id }) {
  const item = {
    kind: "guide",
    slug: id,
    local: "1",
    edition: id,
    title: article.title,
    author: article.author || article.byline || "Deleted account",
  };
  const button = ctx.root.querySelector("[data-save]");
  button.disabled = true;

  // The library only marks this button, so the text did not wait for it.
  if (!(await ctx.shelf)) return;

  function show(saved) {
    const action = saved ? "Remove from library" : "Save to library";
    button.title = `${action} · ${ctx.shelfLabel}`;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(saved));
    button.querySelector("span").textContent = saved ? "Saved" : "Save";
  }

  if (ctx.shelfUnavailable) {
    button.title =
      "Save unavailable. Reconnect to your account and reload this page.";
    button.setAttribute("aria-label", button.title);
    return;
  }

  show(
    ctx.saved.some(
      (entry) =>
        entry.kind === "guide" && entry.edition === id && entry.local === "1",
    ),
  );
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const saved = await ctx.toggleSave(item);

      if (!ctx.signal.aborted && saved !== undefined) show(saved);
    } finally {
      if (!ctx.signal.aborted) button.disabled = false;
    }
  };
  ctx.visit(item);
}

// Only the original account draft continues this edition. A source link
// would start a separate guide instead.
function offerEdit({ root, signal }, article, edition) {
  const link = root.querySelector("[data-edit]");
  let search;

  watchAccount(async (user) => {
    search?.abort();
    link.hidden = true;
    link.removeAttribute("href");

    if (!user || user.username !== article.author) return;

    search = new AbortController();
    const current = AbortSignal.any([signal, search.signal]);

    try {
      const { draft: account } = await accountRequest(
        `/community/${edition.id}/draft`,
        { userId: user.id, signal: current },
      );

      if (!account || current.aborted) return;

      link.href = href("write", "", { account });
      link.hidden = false;
    } catch (error) {
      if (!current.aborted) console.error(error);
    }
  }, signal);
}

function offerVerification({ root, signal }, article, edition) {
  const panel = root.querySelector(".community-decision");
  const notice = root.querySelector("[data-verification]");
  const form = panel.querySelector("form");
  const check = form.querySelector("input");
  const submit = form.querySelector("button");
  form.querySelector("strong").textContent =
    `${article.title} · Edition ${edition.number}`;
  submit.textContent = `Verify edition ${edition.number}`;
  check.onchange = () => {
    submit.disabled = !check.checked;
  };
  let active;
  let verified = false;

  watchAccount((user) => {
    active = user;
    panel.hidden =
      verified ||
      !user?.roles.includes("verifier") ||
      user.username === article.author;
    check.checked = false;
    submit.disabled = true;
    check.disabled = false;
  }, signal);

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (panel.hidden || !check.checked || submit.disabled) return;

    const verifier = active;
    check.disabled = submit.disabled = true;
    setNotice(notice, "");

    try {
      await accountRequest(`/community/${edition.id}/verify`, {
        method: "POST",
        userId: verifier.id,
        signal,
        body: { standards_checked: true },
      });

      if (signal.aborted) return;

      verified = true;
      panel.hidden = true;
      root.querySelector("[data-mark]").hidden = false;
      markVerified(root, { ...edition, verified_at: true });
      setNotice(notice, `Edition ${edition.number} verified.`, "success");
      notice.tabIndex = -1;
      notice.focus();
    } catch (error) {
      if (signal.aborted || (active && active !== verifier)) return;

      check.disabled = check.checked = false;
      const messages = {
        403: "Only another account with the verifier role can verify this edition.",
        404: "This edition is not public. Return to Community to choose another.",
        409: "This edition was already verified. Reload the page for its current status.",
      };
      setNotice(notice, messages[error.status] || error.message, "error");
    }
  };
}
