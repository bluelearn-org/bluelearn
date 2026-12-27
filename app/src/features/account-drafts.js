import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { draftName, fillDraftLinks } from "./draft-links.js";

const outcomes = {
  pending: "Pending",
  in_review: "In review",
  approved: "Approved",
  rejected: "Rejected",
  changes: "Changes requested",
};

async function showSubmissions(section, options) {
  const notice = section.querySelector(".notice");
  const list = section.querySelector("[data-submission-list]");
  const template = section.querySelector("[data-submission]");
  const { signal } = options;
  setNotice(notice, "");
  let items;
  try {
    items = await accountRequest("/submissions", options);
  } catch (error) {
    if (signal.aborted) return;
    section.hidden = false;
    setNotice(notice, error.message, "error");
    return;
  }
  if (signal.aborted || !items.length) return;
  section.hidden = false;
  for (const item of items) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.querySelector("strong").textContent = item.title;
    row.querySelector("summary span").textContent = outcomes[item.status];
    if (item.note) {
      const note = row.querySelector("[data-feedback]");
      note.hidden = false;
      note.textContent = item.note;
    }
    if (item.draft_id) {
      const edit = row.querySelector("a");
      edit.href = href("write", "", { account: item.draft_id });
      edit.hidden = false;
    }
    row.ontoggle = async () => {
      if (!row.open) return;
      row.ontoggle = null;
      const status = row.querySelector(".notice");
      setNotice(status, "Opening submission…", "info");
      try {
        const [detail, { renderReviewArticle }] = await Promise.all([
          accountRequest(`/review/${item.id}`, options),
          import("./review-article.js"),
        ]);
        if (signal.aborted) return;
        const loaded = await renderReviewArticle(row.querySelector("article"), detail, signal);
        setNotice(status, loaded ? "" : "Some images could not load.", "error");
      } catch (error) {
        if (!signal.aborted) setNotice(status, error.message, "error");
      }
    };
    list.append(row);
  }
}
export function mountAccountDrafts({ root, signal }) {
  const section = root.querySelector("[data-account-drafts]");
  const submissions = root.querySelector("[data-submissions]");
  const heading = section.querySelector("h2 span");
  const list = section.querySelector("nav");
  const notice = section.querySelector(".notice");
  const status = section.querySelector("p[role=status]");
  const action = section.querySelector("button");
  const manage = section.querySelector("[data-manage]");
  const form = section.querySelector("[data-delete-drafts]");
  const choices = form.querySelector("[data-choices]");
  const fieldset = form.querySelector("fieldset");
  const submit = form.querySelector("[type=submit]");
  let pending;

  function retry(error, run) {
    status.hidden = true;
    setNotice(notice, error.message, "error");
    action.textContent = "Try again";
    action.onclick = run;
    action.hidden = false;
  }

  async function show(user, error, receipt) {
    pending?.abort();
    submissions.hidden = true;
    submissions.querySelector("[data-submission-list]").replaceChildren();
    list.hidden = true;
    manage.hidden = true;
    manage.onclick = null;
    form.hidden = true;
    form.onsubmit = null;
    choices.replaceChildren();

    for (const link of list.querySelectorAll("a")) link.remove();

    heading.textContent = user ? `@${user.username}` : "My account";
    setNotice(notice, receipt || "", receipt ? "success" : "error");
    action.hidden = true;
    action.onclick = null;
    status.hidden = false;

    if (error) {
      retry(error, async () => {
        action.disabled = true;

        try {
          await getAccount();
        } catch (error) {
          setNotice(notice, error.message, "error");
        } finally {
          action.disabled = false;
        }
      });
      return;
    }
    if (!user) {
      status.textContent = "Sign in to open drafts saved to your account.";
      action.textContent = "Sign in";
      action.onclick = () => openSignIn();
      action.hidden = false;
      return;
    }

    status.textContent = "Loading drafts…";
    pending = new AbortController();
    const request = AbortSignal.any([signal, pending.signal]);
    showSubmissions(submissions, { userId: user.id, signal: request });

    try {
      const drafts = await accountRequest("/drafts", {
        userId: user.id,
        signal: request,
      });

      if (request.aborted) return;
      if (!drafts.length) {
        status.textContent = "No drafts saved to this account yet.";

        if (receipt) root.querySelector("[data-new-draft]").focus();

        return;
      }

      fillDraftLinks(list, drafts, undefined, true);
      status.hidden = true;
      list.hidden = false;
      manage.hidden = false;
      manage.onclick = () => selectDrafts(user, drafts, request);

      if (receipt) manage.focus();
    } catch (error) {
      if (!request.aborted) retry(error, () => show(user));
    }
  }

  function selectDrafts(user, drafts, request) {
    setNotice(notice, "", "error");
    list.hidden = true;
    manage.hidden = true;
    fieldset.disabled = false;
    form.hidden = false;
    const selected = new Set();
    const dates = list.querySelectorAll("a small");

    for (const [i, draft] of drafts.entries()) {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.onchange = () => {
        if (box.checked) selected.add(draft);
        else selected.delete(draft);

        submit.disabled = !selected.size || selected.size > 100;
        submit.textContent = `Delete selected (${selected.size})`;
      };

      label.append(box, `${draftName(draft)} · ${dates[i].textContent}`);
      choices.append(label);
    }

    submit.disabled = true;
    submit.textContent = "Delete selected";
    choices.querySelector("input").focus();
    form.querySelector("[data-cancel]").onclick = () => {
      form.hidden = true;
      form.onsubmit = null;
      choices.replaceChildren();
      manage.hidden = false;
      list.hidden = false;
      manage.focus();
    };

    form.onsubmit = async (event) => {
      event.preventDefault();

      if (!selected.size || fieldset.disabled) return;

      const what = selected.size === 1 ? "1 draft" : `${selected.size} drafts`;
      const confirm = `Permanently delete ${what} from @${user.username}? Device copies and published editions will stay.`;

      if (!window.confirm(confirm)) return;

      fieldset.disabled = true;

      try {
        await accountRequest("/drafts", {
          method: "DELETE",
          userId: user.id,
          signal: request,
          body: Array.from(selected, ({ id, version }) => ({ id, version })),
        });

        if (!request.aborted)
          await show(user, null, `Deleted ${what} from @${user.username}.`);
      } catch (error) {
        if (request.aborted) return;

        form.hidden = true;
        retry(error, () => show(user));
      }
    };
  }

  watchAccount(show, signal);
}
