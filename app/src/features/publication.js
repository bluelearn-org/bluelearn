import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { accountRequest } from "../data/account.js";
import { expectEdition } from "../data/api.js";
import { editionImages } from "../data/images.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { mountGuidePlacement } from "./guide-placement.js";
import { fillArticle, hasHiddenText } from "./community-article.js";
import { mountComparison } from "./edition-history.js";
import { editionLink } from "./editions.js";

const missing =
  "A reference is unavailable. Remove the link or replace it with a public reference before publishing.";
const unseen =
  "This text holds an image or a link address that the page does not show. Remove it before publishing.";
const privatePages = new Set([
  "account",
  "drafts",
  "check",
  "write",
  "maps",
  "settings",
  "library",
  "history",
  "notifications",
]);
const stale =
  "The draft or preview changed. Reopen the saved draft and check the public preview again.";
const moved =
  "The public guide changed after your preview. Nothing was published, and your draft is unchanged. Check the new preview before you publish.";

function message(error) {
  if (error.status === 404)
    return "This account draft is no longer available. Open Drafts to choose another.";
  if (error.status === 409) return stale;
  if (error.status === 422)
    return "Check for private or missing references. Use public guide links or web addresses, upload images in Write, and put HTML examples in code blocks. Restricted drafts cannot be published.";

  return error.message;
}

// The database checks that a cited edition is public.
function isPublic(address) {
  if (
    /^\/community\/\?edition=[\da-f-]{36}$/i.test(address) ||
    /^\/guide\/\?id=[\w-]+(?:&variant=[\w-]+)?$/.test(address)
  )
    return true;

  if (!/^https?:\/\/[^\\]+$/i.test(address) || !URL.canParse(address))
    return false;

  const { username, password, pathname } = new URL(address);

  return (
    !username &&
    !password &&
    !pathname.split("/").some((part) => privatePages.has(part))
  );
}

// Never send a draft's arbitrary link or variant name to the public catalogue.
async function checkGuide({ guides, get }, link) {
  const query = new URLSearchParams(link.search);
  const slug = query.get("id");
  const variant = query.get("variant");

  if (!guides.some((guide) => guide.slug === slug)) throw new Error(missing);
  if (!variant) return;

  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ limit: 100, page });
    const { variants, total } = await get(
      `/guides/${encodeURIComponent(slug)}/variants?${params}`,
    );

    if (variants.some((guide) => guide.slug === variant)) return;
    if (!variants.length || page * 100 >= total) throw new Error(missing);
  }
}

function showEditionContext(panel, preview) {
  const { number, previous_edition, previous_number } = preview;
  panel.querySelector("[data-preview-title]").textContent =
    `Preview · Edition ${number}`;
  panel.querySelector("[data-revision-warning]").hidden = !previous_edition;
  const previous = panel.querySelector("[data-previous-edition]");
  previous.hidden = !previous_edition;
  if (!previous_edition) return;

  previous.href = editionLink(previous_edition);
  previous.textContent = `View edition ${previous_number}`;
  previous.setAttribute("aria-label", `${previous.textContent} in a new tab`);
}

function clearComparison(panel) {
  const comparison = panel.querySelector(".community-comparison");
  comparison.hidden = true;
  comparison.querySelector("ol").replaceChildren();
}

async function disclose(ctx, panel, preview, stored, signal) {
  const { article, request } = preview;
  const shown = Object.fromEntries(
    article.images.map((name) => [name, stored[name]]),
  );
  clearComparison(panel);
  showEditionContext(panel, preview);
  fillArticle(
    panel.querySelector("article"),
    { ...article, images: shown },
    preview,
  );
  const list = panel.querySelector("[data-references]");
  const links = [...panel.querySelectorAll(".prose a")];
  const images = [...panel.querySelectorAll(".prose img")];
  const sources = new Set(images.map((image) => image.src));
  list.replaceChildren();

  if (images.some((image) => !image.src)) throw new Error(missing);

  // A code example can name an image without showing it.
  if (
    Object.values(shown).some((data) => !sources.has(data)) ||
    hasHiddenText(article)
  )
    throw new Error(unseen);

  for (const link of links) {
    if (!isPublic(link.getAttribute("href") ?? "")) throw new Error(missing);

    if (link.getAttribute("href").startsWith("/guide/")) {
      await checkGuide(ctx, link);
      signal.throwIfAborted();
    }

    const item = document.createElement("li");
    item.textContent = [link.textContent, link.title, link.href]
      .filter(Boolean)
      .join(" · ");
    list.append(item);
  }

  for (const image of images) {
    const item = document.createElement("li");
    item.textContent = ["Image", image.alt || "No description", image.title]
      .filter(Boolean)
      .join(" · ");
    list.append(item);
  }

  panel.querySelector("[data-reference-list]").hidden = !list.childElementCount;
  panel.querySelector("[data-reference-count]").textContent =
    `Links and images (${list.childElementCount})`;
  const answer = panel.querySelector("[data-answer]");
  answer.hidden = !request;

  if (request) {
    const link = answer.querySelector("a");
    link.href = href("requests", "", { request: `local-${request[0]}` });
    link.textContent = request[1];
  }

  for (const link of panel.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noreferrer noopener";
  }

  return shown;
}

export function mountPublication(ctx, { user, signal, draft }, remote) {
  const { root } = ctx;
  const offer = root.querySelector("[data-publication]");
  const verify = offer.querySelector("[data-verification-preview]");
  const community = offer.querySelector("[data-public-preview]");
  const warning = offer.querySelector("[data-preview-error]");
  const published = offer.querySelector("[data-published]");
  const panel = root.querySelector("[data-disclosure]");
  const form = panel.querySelector("form");
  const confirm = form.querySelector("[data-permission]");
  const verification = form.querySelector("[data-verification]");
  const standards = form.querySelector("[data-standards]");
  const guidelines = verification.querySelector("details");
  const publish = form.querySelector('[type="submit"]');
  const error = panel.querySelector("[data-publish-error]");
  const change = panel.querySelector("[data-moved]");
  const back = panel.querySelectorAll("[data-close-public]");
  const controls = root.querySelectorAll(
    ".bpw-check, .bpw-storage, .bpw-actions",
  );
  const post = (action, body) =>
    accountRequest(`/community/drafts/${draft.id}/${action}`, {
      method: "POST",
      body,
      userId: user.id,
      signal,
    });
  let consent;
  let opener;
  let placement;
  let suggestedPath;
  offer.hidden = false;
  // A comparison is part of this preview and has no page of its own to close.
  panel.querySelector("[data-close]").hidden = true;

  function show(visible) {
    for (const node of controls) node.hidden = visible;

    panel.hidden = !visible;
    confirm.checked = standards.checked = guidelines.open = false;
    verification.disabled = verification.hidden = opener !== verify;
    form.querySelector("[data-community-only]").hidden = opener === verify;
    publish.textContent = opener.textContent.trim();
    publish.disabled = true;
    setNotice(error, "");
    setNotice(change, "");

    if (visible) {
      back[0].focus();
      window.scrollTo(0, 0);
    } else {
      consent = null;
      clearComparison(panel);
      panel.querySelector(".prose").replaceChildren();
      opener.focus();
    }
  }

  for (const button of back) button.onclick = () => show(false);
  function agreed() {
    return confirm.checked && (opener !== verify || standards.checked);
  }

  confirm.onchange = standards.onchange = () => {
    publish.disabled = !agreed();
  };

  async function preparePreview() {
    if (!(await remote.flush())) {
      if (!signal.aborted)
        setNotice(
          warning,
          "Save your changes before previewing this edition.",
          "error",
        );
      return;
    }

    signal.throwIfAborted();
    const version = remote.revision();
    const preview = await post("preview", { version });
    signal.throwIfAborted();
    if (remote.revision() !== version) throw new Error(stale);

    if (preview.published) {
      // The answer to an earlier publication can be lost on its way here.
      expectEdition(preview.published);
      published.href = editionLink(preview.published);
      published.hidden = false;
      setNotice(
        warning,
        opener === verify
          ? "This version is public. Edit the draft before submitting a new version for verification."
          : "This saved version is already public.",
        "info",
      );
      published.focus();
      return;
    }

    if (opener === verify) {
      if (!preview.article.subjects.length)
        throw new Error(
          "Choose at least one subject before submitting for verification.",
        );

      const path = draft.placement;
      if (!placement || path !== suggestedPath) {
        const between = path?.mode === "between";
        placement = mountGuidePlacement(panel, ctx.guides, {
          prerequisites: between ? [path.first] : [],
          next: between ? [path.second] : [],
        });
        suggestedPath = path;
      }
    }

    const images = await disclose(ctx, panel, preview, draft.images, signal);
    signal.throwIfAborted();
    if (remote.revision() !== version) throw new Error(stale);

    consent = { version, confirmation: preview.confirmation };
    show(true);

    return { ...preview, article: { ...preview.article, images } };
  }

  // The writer agreed to replace another public text. Show what replaces the
  // new one, and ask again.
  async function showMoved() {
    const preview = await preparePreview();

    if (!preview) return;

    setNotice(change, moved);
    const { article, number, previous_edition, previous_number } = preview;

    if (!previous_edition) return;

    // Both texts need the same address for an image that they share, or the
    // comparison marks it as changed.
    const names = Object.keys(article.images);
    const shared = await editionImages(previous_edition, names, signal);

    if (signal.aborted) return;

    mountComparison(
      ctx,
      { ...article, images: { ...article.images, ...shared } },
      { number },
      { id: previous_edition, number: previous_number },
    );
  }

  verify.onclick = community.onclick = async (event) => {
    opener = event.currentTarget;
    published.hidden = true;
    if (!draft.title.trim() || !draft.body.trim()) {
      setNotice(
        warning,
        "Return to writing and add a title and guide text before publishing.",
        "error",
      );
      return;
    }
    verify.disabled = community.disabled = true;
    const toggle = root.querySelector(".bpw-toggle");
    toggle.disabled = true;
    setNotice(warning, "Preparing preview…", "info");

    try {
      if (await preparePreview()) setNotice(warning, "");
    } catch (failure) {
      if (!signal.aborted) setNotice(warning, message(failure), "error");
    } finally {
      verify.disabled = community.disabled = toggle.disabled = false;
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (!consent || !agreed() || publish.disabled) return;
    if (consent.version !== remote.revision()) {
      setNotice(error, stale);
      return;
    }

    for (const button of back) button.disabled = true;
    publish.disabled = confirm.disabled = true;
    const submitting = opener === verify;
    verification.disabled = true;
    publish.textContent = submitting ? "Submitting…" : "Publishing…";
    setNotice(error, "");

    try {
      if (submitting) {
        await post("submit", {
          ...consent,
          public_for_all: true,
          standards_checked: true,
          ...placement(),
        });
        signal.throwIfAborted();
        passNotice("Submitted for verification.", "success");
        navigate(href("drafts"));
        return;
      }

      const result = await post("publish", {
        ...consent,
        public_for_all: true,
      });

      expectEdition(result.id);
      signal.throwIfAborted();
      navigate(editionLink(result.id));
    } catch (failure) {
      if (signal.aborted) return;

      for (const button of back) button.disabled = false;
      confirm.checked = confirm.disabled = false;
      verification.disabled = !submitting;
      publish.textContent = opener.textContent.trim();

      if (submitting && failure.status === 409) {
        setNotice(
          error,
          "Check Drafts for an open submission or a newer version before trying again.",
        );
        return;
      }

      if (submitting && failure.status === 422) {
        setNotice(
          error,
          "Check the subjects, Verified guide choices and public references before submitting.",
        );
        return;
      }

      if (failure.status === 412) {
        try {
          return await showMoved();
        } catch (problem) {
          failure = problem;
        }

        if (signal.aborted) return;
      }

      setNotice(
        error,
        failure.status
          ? message(failure)
          : submitting
            ? "Couldn’t confirm submission. Check Drafts before trying again."
            : "Couldn’t confirm publication. Check Community or reopen the preview before trying again. Your draft is still saved.",
      );
    }
  };
}
