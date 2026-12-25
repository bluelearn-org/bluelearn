import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";

export function mountRequestForm(board, signal) {
  const trigger = board.querySelector("[data-new-request]");
  const dialog = board.querySelector(".rq-new");
  const form = dialog.querySelector("form");
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  const notice = form.querySelector(".notice");
  const { topic, summary } = form.elements;
  let owner;
  let posting;

  function busy(value) {
    topic.readOnly =
      summary.readOnly =
      submit.disabled =
      cancel.disabled =
        value;
    submit.textContent = value ? "Posting…" : "Post request";
  }

  function close() {
    posting?.abort();
    posting = owner = null;
    dialog.close();
    form.reset();
    form.querySelector("strong").textContent = "";
    busy(false);
    setNotice(notice, "");
  }

  watchAccount((user) => {
    if (!owner || owner.id === user?.id) return;

    const message = posting
      ? "Account changed. Check My requests before posting again."
      : "Account changed. The unsent request was cleared.";
    close();
    setNotice(board.querySelector("[data-board-notice]"), message, "warning");
  }, signal);

  trigger.onclick = async () => {
    trigger.disabled = true;
    try {
      const user = await getAccount();

      if (signal.aborted) return;

      owner = user ?? (await openSignIn());

      if (!owner || signal.aborted) return;

      form.querySelector("strong").textContent = `@${owner.username}`;
      dialog.showModal();
      topic.focus();
    } catch (error) {
      if (!signal.aborted)
        setNotice(
          board.querySelector("[data-board-notice]"),
          error.message,
          "error",
        );
    } finally {
      trigger.disabled = false;
    }
  };

  const dirty = () => dialog.open && (topic.value || summary.value);
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (dirty()) event.preventDefault();
    },
    { signal },
  );
  window.addEventListener("pagehide", close, { signal });
  signal.addEventListener("abort", close, { once: true });
  cancel.onclick = () => dialog.requestClose();
  dialog.oncancel = (event) => {
    event.preventDefault();

    if (!posting && (!dirty() || window.confirm("Discard this request?")))
      close();
  };

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (!owner || posting) return;

    const title = topic.value.trim();

    if (!title) {
      setNotice(notice, "Enter a title for your request.");
      topic.focus();
      return;
    }

    posting = new AbortController();
    const pending = posting.signal;
    setNotice(notice, "");
    busy(true);
    let created;
    try {
      created = await accountRequest("/requests", {
        method: "POST",
        userId: owner.id,
        body: { title, summary: summary.value.trim() },
        signal: pending,
      });
    } catch (error) {
      if (pending.aborted) return;

      posting = null;
      busy(false);
      setNotice(
        notice,
        error.status === 0 || error.status >= 500
          ? "Couldn’t confirm the post. Check My requests before posting again."
          : error.message,
      );
      return;
    }

    if (pending.aborted) return;

    close();
    navigate(href("requests", "", { request: `local-${created.id}` }));
  };
}

export async function communityRequests(userId, signal) {
  const rows = await accountRequest("/requests", { userId, signal });

  return rows.map((row) => ({
    ...row,
    id: `local-${row.id}`,
    localId: row.id,
    status: row.resolved_edition_id ? "resolved" : "open",
    subjects: row.subjects.map((name) => ({ name })),
    answers: row.answers.map((answer) => ({
      ...answer,
      credit: answer.username ? `@${answer.username}` : "Deleted account",
    })),
    objectives: [],
  }));
}

export async function chooseAnswer(
  request,
  answer,
  userId,
  signal,
  notice,
  section,
) {
  const choice = `“${answer.title}” by ${answer.credit}, edition ${answer.number}`;

  if (
    !window.confirm(
      `Resolve “${request.title}” with ${choice}? This closes the community request to new answers.`,
    )
  )
    return;

  const buttons = section.querySelectorAll("button");

  for (const button of buttons) button.disabled = true;

  setNotice(notice, "");

  try {
    await accountRequest(`/requests/${request.localId}/resolve`, {
      method: "POST",
      userId,
      body: { edition_id: answer.edition_id },
      signal,
    });
  } catch (error) {
    if (signal.aborted) return;

    for (const button of buttons) button.disabled = false;
    setNotice(
      notice,
      [404, 409].includes(error.status)
        ? "This answer or request changed. Refresh the community board."
        : error.message,
    );
    return;
  }

  return true;
}
