import { href } from "../../shared.js";
import {
  accountRequest,
  publicRequest,
  watchAccount,
} from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";

export function score({ up, down }) {
  if (up == null || down == null) return "";

  return `${up} up · ${down} down`;
}

function mount(reader, template) {
  const panel = document
    .getElementById(template)
    .content.firstElementChild.cloneNode(true);
  reader.querySelector(".rd-account").replaceChildren(panel);

  return panel;
}

function prompt(reader, message, label, action, tone = "info") {
  const panel = mount(reader, "guide-access-template");
  setNotice(panel.querySelector(".notice"), message, tone);

  if (!action) return;

  const link = typeof action === "string";
  const control = panel.querySelector(link ? "a" : "button");
  control.hidden = false;
  control.textContent = label;

  if (link) control.href = action;
  else control.onclick = action;
}

// A public slug alone does not identify the teacher, or even the catalogue.
// A live item only gets account controls when it names the same local work.
async function localTarget(ctx, { local, info, gated }) {
  if (local) return info;

  const id = info.variant_id || (info.current && info.id);
  const variant = info.variant_slug || (info.current && info.slug);
  const shown = info.edition_id || info.current?.id;

  if (!id || !variant) return null;

  const query = new URLSearchParams({ slug: ctx.id, variant, guide_id: id });

  // The approved text can be older than the text behind the teacher's link.
  if (shown) query.set("edition", shown);

  const match = await publicRequest(`/reader?${query}`, {
    signal: ctx.signal,
  });

  if (!match) return null;

  const { guide } = match;
  const edition = info.current || info;

  if (guide.title !== edition.title || guide.mature !== gated) return null;
  // A kept name without an account is no author in the public answer. The
  // edition already names the same work there.
  if (shown ? guide.revision_id !== shown : guide.author !== info.author)
    return null;
  if (
    !gated &&
    (guide.body !== edition.body || guide.summary !== edition.summary)
  )
    return null;

  return guide;
}

function unavailable(reader, gated) {
  if (!gated) return reader.querySelector(".rd-account").remove();

  prompt(
    reader,
    "This mature explanation isn’t available in the local catalogue.",
    "Browse local guides",
    href("explore", "", { local: "1" }),
    "warning",
  );
}

function loadError(reader, error) {
  const stale = error.status === 409;
  prompt(
    reader,
    stale
      ? "This explanation or your vote has changed. Reopen it to continue."
      : error.message,
    stale ? "Reopen guide" : "Try again",
    () => location.reload(),
    "error",
  );
}

export async function bindReaderActions(ctx, data, draw) {
  const { signal } = ctx;
  let reader = draw();
  let target;

  try {
    target = await localTarget(ctx, data);
  } catch (error) {
    if (signal.aborted) return;

    return loadError(reader, error);
  }

  if (signal.aborted) return;
  if (!target) return unavailable(reader, data.gated);

  const path = `/reader/${target.guide_id}/${target.revision_id}`;
  const current = data.variants.find((item) => item.slug === target.variant);
  let account;
  let opened = false;

  // Clear the manuscript and the previous reader's private feedback even if
  // the browser keeps this page for Back or a replacement is still loading.
  signal.addEventListener(
    "abort",
    () => {
      if (opened) reader.remove();
      else reader.querySelector(".rd-account").replaceChildren();
    },
    { once: true },
  );

  watchAccount((user, error) => {
    account?.abort();
    account = new AbortController();
    const lifetime = AbortSignal.any([account.signal, signal]);

    if (opened) {
      opened = false;
      reader = draw();
    }

    if (error) return loadError(reader, error);
    if (!user) {
      const tally = current && score(current.votes || current);
      const message = data.gated
        ? "Sign in to confirm your age before reading this explanation."
        : [tally, "Sign in to vote on this explanation."]
            .filter(Boolean)
            .join(" · ");

      return prompt(reader, message, "Sign in", openSignIn);
    }

    const options = { userId: user.id, signal: lifetime };
    async function load(confirm = false) {
      prompt(
        reader,
        confirm ? "Opening explanation…" : "Checking reader access…",
      );
      let status;

      try {
        status = await accountRequest(
          path,
          confirm
            ? { ...options, method: "POST", body: { confirmed: true } }
            : options,
        );
      } catch (error) {
        if (!lifetime.aborted) loadError(reader, error);
        return;
      }

      if (lifetime.aborted) return;

      switch (status.access) {
        case "date_of_birth_required":
          return prompt(
            reader,
            "Add your date of birth to confirm your age.",
            "Account settings",
            href("settings", "", { section: "age" }),
          );
        case "underage":
          return prompt(
            reader,
            "You must be at least 18 to read this explanation.",
            "Browse guides",
            href(
              "explore",
              "",
              data.local ? { local: "1" } : { type: "guides" },
            ),
            "warning",
          );
        case "confirmation_required":
          return prompt(
            reader,
            "This explanation contains mature content for readers aged 18 and over.",
            "Show mature content",
            () => load(true),
            "warning",
          );
        case "allowed":
          if (data.gated && !confirm) return loadError(reader, { status: 409 });
          if (confirm) {
            opened = true;
            reader = draw(status);
          }
          return bindVoting(reader, path, options, status, confirm, (error) => {
            if (opened) {
              opened = false;
              reader = draw();
            }

            loadError(reader, error);
          });
        default:
          return prompt(
            reader,
            "An active account is required.",
            "Account settings",
            href("settings"),
            "warning",
          );
      }
    }

    load();
  }, signal);
}

function bindVoting(reader, path, options, status, confirmed, onStale) {
  const panel = mount(reader, "guide-vote-template");
  const up = panel.querySelector("[data-up]");
  const down = panel.querySelector("[data-down]");
  const remove = panel.querySelector("[data-remove]");
  const form = panel.querySelector("form");
  const { reason, note } = form.elements;
  const notice = panel.querySelector(".notice");
  const feedback = panel.querySelector("details");
  const controls = panel.querySelectorAll("button, select, textarea");
  const tally = reader.querySelector(".rd-choices [aria-current] [data-score]");
  let vote;

  function display(result) {
    vote = result.vote;
    up.setAttribute("aria-pressed", String(vote?.direction === "up"));
    down.setAttribute("aria-pressed", String(vote?.direction === "down"));
    up.querySelector("span").textContent = result.up;
    down.querySelector("span").textContent = result.down;
    remove.hidden = !vote;

    if (tally) tally.textContent = score(result);

    const list = feedback.querySelector("ul");
    list.replaceChildren();
    feedback.hidden = !result.feedback?.length;
    for (const entry of result.feedback || []) {
      const item = document.createElement("li");
      const label = [...reason.options].find(
        (option) => option.value === entry.reason,
      );
      item.textContent = [label?.textContent || entry.reason, entry.note]
        .filter(Boolean)
        .join(" · ");
      list.append(item);
    }
  }

  function edit(show) {
    form.hidden = !show;
    down.setAttribute("aria-expanded", String(show));
    form.reset();

    if (!show) return;

    setNotice(notice, "");
    reason.value = vote?.reason || "";
    note.value = vote?.note || "";
    form.querySelector('[type="submit"]').textContent =
      vote?.direction === "down" ? "Update downvote" : "Submit downvote";
    reason.focus();
  }

  async function save(change) {
    if (up.disabled || options.signal.aborted) return;

    for (const control of controls) control.disabled = true;
    setNotice(notice, "Saving vote…", "info");

    try {
      const result = await accountRequest(`${path}/vote`, {
        ...options,
        method: change ? "PUT" : "DELETE",
        body: {
          confirmed,
          expected_updated_at: vote?.updated_at ?? null,
          ...change,
        },
      });

      if (options.signal.aborted) return;

      display(result);
      edit(false);
      setNotice(notice, change ? "Vote saved." : "Vote removed.", "success");
    } catch (error) {
      if (options.signal.aborted) return;
      if ([401, 403, 409].includes(error.status)) return onStale(error);

      setNotice(
        notice,
        error.status === 422
          ? "Check the reason and feedback, then try again."
          : error.message,
        "error",
      );
    } finally {
      for (const control of controls) control.disabled = false;
    }
  }

  display(status);
  up.onclick = () =>
    save(vote?.direction === "up" ? null : { direction: "up" });
  down.onclick = () => edit(form.hidden);
  remove.onclick = () => save(null);
  form.querySelector("[data-cancel]").onclick = () => {
    edit(false);
    down.focus();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    save({
      direction: "down",
      reason: reason.value,
      note: note.value.trim() || null,
    });
  };
}
