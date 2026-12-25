import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { draftName, fillDraftLinks } from "./draft-links.js";

export function mountAccountDrafts({ root, signal }) {
  const section = root.querySelector("[data-account-drafts]");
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
