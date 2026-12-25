import { passNotice, setNotice } from "./src/primitives/notice.js";
import { navigate } from "astro:transitions/client";
import { href } from "./shared.js";
import { mountAccountDrafts } from "./src/features/account-drafts.js";
import { guardEdits } from "./src/features/guard-edits.js";
import { publicRequest } from "./src/data/account.js";
import { draftName, fillDraftLinks } from "./src/features/draft-links.js";
import {
  accountAutosave,
  accountLink,
  mountAccountWriter,
  offerAccountCopy,
} from "./src/features/writer-account.js";
import { relatedGuides } from "./src/features/draft-terms.js";
import { referencedImages } from "./src/features/draftImages.js";
import { bindSearch, candidate } from "./src/features/search.js";
import { writerInsert } from "./src/features/writerInsert.js";
import {
  blankDraft,
  draftId,
  draftKey,
  openDraft,
  readDrafts,
} from "./src/features/drafts.js";

const citable = (guide) => candidate("guide", guide, { action: "Cite" });

async function startingPoint({ params, requests, guides, get, signal }) {
  if (params.has("request")) {
    const id = params.get("request");
    const request = requests.find((item) => item.id === id);

    return {
      kind: "request",
      id,
      title: request?.title,
      summary: request?.summary,
    };
  }

  if (params.has("source")) {
    const slug = params.get("source");
    const variant = params.get("variant");

    if (params.get("local") === "1") {
      const query = new URLSearchParams({ slug, variant: variant || "" });
      const { guide } = await publicRequest(`/reader?${query}`, { signal });
      return {
        kind: "guide",
        local: "1",
        slug: guide.slug,
        variant: guide.variant,
        title: guide.title,
        author: guide.author,
      };
    }

    if (variant) {
      const { variant: edition } = await get(
        `/guides/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}`,
      );

      return {
        kind: "guide",
        slug,
        variant,
        title: edition.current.title,
        author: edition.author,
      };
    }

    const guide = guides.find((item) => item.slug === slug);

    return { kind: "guide", slug, title: guide?.title, author: guide?.author };
  }

  return null;
}

function renderSource(context, source) {
  if (!source) return;

  const note = source.kind === "note";
  const template = context.querySelector(
    note ? ".bpw-note-template" : ".bpw-source-template",
  );
  const origin = template.content.cloneNode(true);

  if (note) {
    origin.querySelector("p").textContent = source.text;

    if (source.mapId && source.nodeId) {
      const link = origin.querySelector("a");
      link.href = href("maps", source.mapId, { card: source.nodeId });
      link.hidden = false;
    }
  } else {
    const request = source.kind === "request";
    origin.querySelector("h3").textContent = request
      ? "Answering a request"
      : "Another explanation of";

    const link = origin.querySelector("a");
    link.href = request
      ? href("requests", "", { request: source.id })
      : href("guide", source.slug, {
          variant: source.variant,
          local: source.local,
        });
    link.querySelector("span").textContent =
      source.title || (request ? "View requests" : source.slug);

    const summary = origin.querySelector("p");
    const author = origin.querySelector("[data-source-author]");
    const variant = origin.querySelector("[data-source-variant]");

    if (source.summary) {
      summary.textContent = source.summary;
      summary.hidden = false;
    }
    if (source.author) {
      author.textContent = `By ${source.author}`;
      author.hidden = false;
    }
    if (source.variant) {
      variant.textContent = `Edition · ${source.variant}`;
      variant.hidden = false;
    }
  }

  context.querySelector(".bpw-source").append(origin);
}

function format(field, action) {
  const { value, selectionStart: start, selectionEnd: end } = field;
  const selected = value.slice(start, end);
  const prefix = { heading: "## ", list: "- ", quote: "> " }[action];
  field.focus({ preventScroll: true });

  if (prefix) {
    const from = start ? value.lastIndexOf("\n", start - 1) + 1 : 0;
    const lines = value.slice(from, end).split("\n");
    const remove = lines.every((line) => line.startsWith(prefix));
    field.setRangeText(
      lines
        .map((line) => (remove ? line.slice(prefix.length) : prefix + line))
        .join("\n"),
      from,
      end,
      "end",
    );

    if (selected)
      field.selectionStart = Math.max(
        from,
        start + (remove ? -prefix.length : prefix.length),
      );

    return;
  }

  const marker = { bold: "**", italic: "_", code: "`", math: "$" }[action];
  const n = marker.length;

  if (
    value.slice(start - n, start) === marker &&
    value.startsWith(marker, end)
  ) {
    field.setRangeText(selected, start - n, end + n, "select");
  } else {
    field.setRangeText(marker + selected + marker, start, end, "end");
    field.setSelectionRange(start + n, end + n);
  }
}

// The link keeps the cited edition and its own credit.
function cite(field, { item, url }) {
  const { selectionStart: start, selectionEnd: end } = field;
  const label = `${item.title} — ${item.author}`.replace(/[\\[\]]/g, "\\$&");

  field.focus({ preventScroll: true });
  field.setRangeText(`[${label}](${url})`, start, end, "end");
}

function exportMarkdown({ title, summary }, body) {
  const blob = new Blob(
    [title ? `# ${title}\n\n` : "", summary ? `${summary}\n\n` : "", body],
    {
      type: "text/markdown;charset=utf-8",
    },
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${
    title
      .trim()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .slice(0, 80) || "guide"
  }.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

function bindPreview($, draft, renderBody, save, checking, onToggle) {
  const preview = $("preview");
  const toggle = $("toggle");
  const [previewIcon, editIcon, label] = toggle.children;
  // Check also offers a Community preview.
  const previewLabel = checking ? "Preview draft" : "Preview";
  let editingScroll = 0;

  label.textContent = previewLabel;
  editIcon.toggleAttribute("hidden", true);

  toggle.onclick = () => {
    const show = preview.hidden;

    if (show) editingScroll = window.scrollY;

    save();
    onToggle(show);
    preview.hidden = !show;
    previewIcon.toggleAttribute("hidden", show);
    editIcon.toggleAttribute("hidden", !show);
    label.textContent = show ? (checking ? "Check" : "Edit") : previewLabel;
    toggle.title = label.textContent;

    if (show) {
      const content = $("preview-content").content.cloneNode(true);
      content.querySelector("h1").textContent = draftName(draft);

      if (draft.summary.trim()) {
        const deck = content.querySelector(".bpw-deck");
        deck.textContent = draft.summary;
        deck.hidden = false;
      }

      if (draft.body.trim())
        content.querySelector(".prose").innerHTML = renderBody();

      preview.append(content);
    } else preview.replaceChildren();

    window.scrollTo(0, show ? 0 : editingScroll);
  };
}

function draftIndex(ctx) {
  ctx.root.replaceChildren(
    document.getElementById("drafts-template").content.cloneNode(true),
  );
  const list = ctx.root.querySelector("[data-device-drafts]");
  const error = ctx.root.querySelector("[data-new-draft-error]");

  try {
    fillDraftLinks(list, readDrafts());
  } catch (failure) {
    if (!(failure instanceof DOMException)) throw failure;

    list.hidden = true;
    setNotice(error, "Could not open drafts on this device.");
  }

  ctx.root.querySelector("[data-new-draft]").onclick = () =>
    openDraft((text) => setNotice(error, text));
  mountAccountDrafts(ctx);
}

export async function render(ctx) {
  if (ctx.page === "drafts") return draftIndex(ctx);

  const privateDraft = ctx.params.has("account");
  const checking = ctx.page === "check";
  const [source, markup, review, publication] = await Promise.all([
    privateDraft || ctx.id || checking ? null : startingPoint(ctx),
    import("./src/components/markdown.js"),
    checking ? import("./src/features/guide-check.js") : null,
    checking && privateDraft ? import("./src/features/publication.js") : null,
  ]);

  if (ctx.signal.aborted) return;

  if (privateDraft)
    return mountAccountWriter(ctx, (account) =>
      editor(ctx, markup, review, null, account, publication),
    );

  editor(ctx, markup, review, source);
}

function editor(
  ctx,
  { markdown, withImages },
  review,
  source,
  account,
  publication,
) {
  const { root, guides, requests } = ctx;
  const signal = account?.signal ?? ctx.signal;
  const checking = ctx.page === "check";
  let routeURL = location.pathname + location.search;
  let previous = null;
  let draft = account?.draft;
  let notice = "";

  if (!account) {
    try {
      const id = ctx.id || (!checking && !source && readDrafts()[0]?.id);

      if (id) previous = localStorage.getItem(draftKey(id));
      if (previous) draft = JSON.parse(previous);
      else if (ctx.id)
        notice = "Draft not found on this device. Choose another from Drafts.";
    } catch (error) {
      if (!(error instanceof DOMException || error instanceof SyntaxError))
        throw error;

      previous = null;
      notice = "Could not open local drafts. Export your work before leaving.";
    }
  }

  if (checking && !draft) {
    root.replaceChildren(
      document.getElementById("check-missing").content.cloneNode(true),
    );
    return;
  }

  draft ||= blankDraft(source);
  draft.summary ??= "";
  // Keep removed images available for undo, but out of the saved draft.
  const images = draft.images || {};

  function canonical() {
    // Back/Forward can change the URL before Astro aborts this render.
    if (signal.aborted || routeURL !== location.pathname + location.search)
      return;

    const url = href(ctx.page, draft.id);

    if (routeURL === url) return;

    history.replaceState(history.state, "", url);
    routeURL = url;
  }

  if (source || previous) canonical();

  root.replaceChildren(
    document.getElementById(`${ctx.page}-template`).content.cloneNode(true),
  );

  const $ = (name) => root.querySelector(`.bpw-${name}`);
  const status = $("status");
  const warning = root.querySelector("[data-unsaved]");
  const message = root.querySelector("[data-draft-message]");
  const conflictTemplate = $("conflict");

  const draftError = (text) => setNotice(message, text, "error");

  if (notice) draftError(notice);

  let dirty = Boolean(source);
  let timer;
  let refreshMap;

  function manuscript() {
    return withImages(draft.body, referencedImages(draft.body, images));
  }

  const renderBody = () => markdown(manuscript());
  $("export").onclick = () => exportMarkdown(draft, manuscript());
  const remote = account && accountAutosave(root, account, images);

  if (account) {
    for (const field of root.querySelectorAll("textarea, input, form"))
      field.autocomplete = "off";

    $("preview-content").content.querySelector(".eyebrow").textContent =
      "Draft preview · Private account draft";
    guardEdits(signal, () => !remote.dirty());
  } else {
    warning.querySelector("button").onclick = save;
    status.textContent = previous
      ? "Saved on this device"
      : "On this device only";
    offerAccountCopy(ctx, draft, images, save);
    guardEdits(signal, save);
    window.addEventListener("pagehide", save, { signal });
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) save();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);

      if (!account) save();
    },
    { once: true },
  );

  function commit() {
    if (remote) return remote.change();

    dirty = true;

    return save();
  }

  function schedule(refresh) {
    if (remote) {
      remote.change();

      if (!refresh) return;
    } else {
      dirty = true;
      status.textContent = "Saving locally…";
    }

    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!remote) save();

      refresh?.();
    }, 300);
  }

  async function move(page) {
    if (!(await save()) || signal.aborted) return;

    navigate(account ? accountLink(page, draft.id) : href(page, draft.id));
  }

  root.addEventListener(
    "keydown",
    (event) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.isComposing ||
        event.key.toLowerCase() !== "s"
      )
        return;

      event.preventDefault();

      if (remote) return remote.retry();

      dirty ||= !previous;

      if (save()) passNotice("Saved on this device", "success");
    },
    { signal },
  );

  if (checking) {
    bindPreview($, draft, renderBody, save, true, (show) => {
      $("check").hidden = show;
    });

    const related = relatedGuides(guides, draft, true);
    refreshMap = review.checkGuide(
      { root, guides, subjects: ctx.subjects, signal, account: !!account },
      draft,
      related.guides,
      renderBody,
      { commit, move, schedule },
    );

    if (account) publication.mountPublication(ctx, account, remote);

    return remote;
  }

  const work = $("work");
  const title = $("title");
  const summary = $("summary");
  const body = $("body");
  const drawer = $("drawer");
  const picker = $("picker");
  const context = $("context");
  const preview = $("preview");
  const query = $("find").querySelector("input");
  const matchLabel = $("match-label");

  title.value = draft.title;
  summary.value = draft.summary;
  body.value = draft.body;
  $("open").querySelector("span").textContent = sourceLabel(draft.source);
  renderSource(context, draft.source);

  const fit = CSS.supports("field-sizing: content")
    ? null
    : (field) => {
        field.style.height = "auto";
        field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
      };

  if (fit) {
    let width;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width || width === entry.contentRect.width) return;

      width = entry.contentRect.width;
      fit(title);
      fit(summary);
      fit(body);
    });
    observer.observe($("edit"));
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  function save() {
    if (remote) return remote.flush();
    if (!dirty) return true;

    try {
      // A stale tab must never replace a newer edition, even on pagehide.
      const current = localStorage.getItem(draftKey(draft.id));

      if (current !== previous) {
        const otherId = draft.id;
        draft.id = draftId();
        previous = null;

        if (current) {
          const conflict = conflictTemplate.content.cloneNode(true);

          conflict.querySelector("a").href = href("write", otherId);
          setNotice(message, conflict, "warning");
        } else {
          setNotice(
            message,
            "Removed in another tab. Keeping a separate copy here.",
            "warning",
          );
        }
      }

      draft.updated = Date.now();
      draft.images = referencedImages(draft.body, images);
      const record = JSON.stringify(draft);
      localStorage.setItem(draftKey(draft.id), record);

      if (!previous) {
        canonical();
        refreshMap?.();
      }

      previous = record;
      dirty = false;
      warning.hidden = true;
      status.textContent = "Saved on this device";

      return true;
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;

      warning.hidden = false;
      status.textContent = "Not saved";

      return false;
    }
  }

  let newest = false;
  let searchable;

  function contextCandidates() {
    if (!query.value.trim()) {
      const related = relatedGuides(guides, draft, false);
      newest = related.newest;

      return related.guides.map(citable);
    }

    searchable ??= [
      ...guides.map(citable),
      ...requests
        .filter((request) => request.status === "open")
        .map((request) => candidate("request", request)),
    ];

    return searchable;
  }

  function countWords() {
    const count = draft.body.match(/\S+/g)?.length || 0;
    $("count").textContent = `${count} ${count === 1 ? "word" : "words"}`;
  }

  function refresh() {
    countWords();

    if (preview.hidden) contextSearch.refresh();
  }

  function updateExport() {
    const empty =
      !draft.body.trim() && !draft.title.trim() && !draft.summary.trim();
    $("export").disabled = empty;
    $("next").disabled = empty;
  }

  function changed(event) {
    const field = event?.target || body;
    fit?.(field);
    draft.title = title.value;
    draft.summary = summary.value;
    draft.body = body.value;

    if (field === summary) draft.summarySuggested = false;

    updateExport();
    schedule(refresh);

    if (!account && !previous) save();
  }

  updateExport();
  save();
  countWords();
  $("edit").addEventListener("input", changed);
  title.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;

    event.preventDefault();
    summary.focus();
  });

  if (account)
    root.querySelector("#bpw-insert-local").textContent =
      "Images are saved with this account draft.";

  const openInsert = writerInsert(
    $("insert"),
    body,
    (text, start, end, image) => {
      if (image) images[image.id] = image.data;

      body.focus();
      body.setRangeText(text, start, end, "end");
      changed();
    },
    signal,
  );

  function useTool(action) {
    if (action === "link" || action === "image") {
      openInsert(action);
      return;
    }

    format(body, action);
    changed();
  }

  $("tools").addEventListener("mousedown", (event) => event.preventDefault());
  $("tools").addEventListener("click", (event) => {
    const tool = event.target.closest("[data-tool]");

    if (!tool) return;

    useTool(tool.dataset.tool);
  });
  root.addEventListener(
    "keydown",
    (event) => {
      if (
        (!event.ctrlKey && !event.metaKey) ||
        event.altKey ||
        event.isComposing
      )
        return;

      const key = event.key.toLowerCase();
      const action = { b: "bold", i: "italic", k: "link" }[key];

      if (action && event.target === body) {
        event.preventDefault();
        useTool(action);
      }
    },
    { signal },
  );
  $("next").onclick = () => move("check");

  const contextSearch = bindSearch({
    input: query,
    signal,
    source: contextCandidates,
    onResults(hits, q) {
      matchLabel.textContent = q.trim()
        ? "Search results"
        : newest
          ? "Latest guides"
          : "Related guides";
    },
    onSelect(hit) {
      if (drawer.open) drawer.close();

      cite(body, hit);
      changed();
    },
    list: $("results"),
    inline: true,
    browse: true,
    limit: 8,
    empty: "No matches. Try a different search.",
  });

  $("open").onclick = () => {
    work.classList.remove("bpw-folded");

    if ($("side").offsetWidth) context.querySelector("button").focus();
    else {
      drawer.append(context);
      drawer.showModal();
    }
  };
  context.querySelector("button").onclick = () => {
    if (drawer.open) drawer.close();
    else {
      work.classList.add("bpw-folded");
      $("open").focus();
    }
  };
  drawer.addEventListener("close", () => $("side").prepend(context), {
    signal,
  });

  bindPreview($, draft, renderBody, save, false, (show) => {
    work.classList.toggle("bpw-reading", show);
    $("edit").hidden = context.hidden = show;

    if (!show) contextSearch.refresh();
  });

  if (account) {
    $("new").remove();
    $("drafts").remove();
    root.querySelector("[data-all-drafts]").hidden = false;
    return remote;
  }

  function createDraft() {
    if (!save()) return;

    openDraft(draftError);
  }

  $("new").onclick = createDraft;
  const drafts = $("drafts");
  const trigger = drafts.querySelector("summary");

  trigger.onclick = (event) => {
    if (drafts.open) return;

    if (!save()) {
      event.preventDefault();
      return;
    }

    let items;

    try {
      items = readDrafts();
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;

      event.preventDefault();
      draftError("Could not open local drafts.");

      return;
    }

    picker.replaceChildren($("picker-content").content.cloneNode(true));
    fillDraftLinks(picker, items, draft.id);
  };

  function dismissDrafts(event) {
    if (!drafts.open) return;

    if (
      !drafts.contains(event.target) ||
      (event.type === "click" && event.target.closest("a"))
    )
      drafts.open = false;
  }

  document.addEventListener("click", dismissDrafts, { signal });
  document.addEventListener("focusin", dismissDrafts, { signal });
  drafts.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    drafts.open = false;
    trigger.focus();
  });
}

function sourceLabel(source) {
  return (
    { request: "Request", guide: "Source", note: "Private note" }[
      source?.kind
    ] || "Context"
  );
}
