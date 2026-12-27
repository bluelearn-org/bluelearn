import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { accountRequest, canReview, watchAccount } from "../data/account.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { showDate } from "./editions.js";
import { mountGuidePlacement } from "./guide-placement.js";
import { renderReviewArticle } from "./review-article.js";

const clone = (name) =>
  document.getElementById(`review-${name}`).content.firstElementChild.cloneNode(true);

export function render({ root, id, guides, signal }) {
  let session;
  let reviewer;

  watchAccount(async (user, error) => {
    const userId = canReview(user) ? user.id : null;
    if (userId && userId === reviewer) return;
    reviewer = userId;
    session?.abort();
    const page = clone("queue");
    root.replaceChildren(page);
    const message = page.querySelector("[data-message-board]");
    if (!userId) {
      setNotice(message, error?.message || "Sign in as a verifier or administrator to review guides.");
      return;
    }

    session = new AbortController();
    const current = AbortSignal.any([signal, session.signal]);
    if (id && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
      setNotice(message, "Invalid review link.", "error");
      return;
    }
    const path = id ? `/review/${id}` : "/review";
    const request = (action = "", body) =>
      accountRequest(path + action, {
        userId,
        signal: current,
        method: body ? "POST" : "GET",
        body,
      });
    setNotice(message, id ? "Opening guide…" : "Loading reviews…");
    try {
      const result = await request();
      if (current.aborted) return;
      if (id) await openCase(root, result, guides, request, current);
      else showQueue(page, result);
    } catch (error) {
      if (current.aborted) return;
      root.replaceChildren(page);
      setNotice(message, error.message, "error");
      const back = document.createElement("a");
      back.className = "text-link";
      back.href = href("review");
      back.textContent = id ? "Back to review queue" : "Try again";
      page.append(back);
    }
  }, signal);
}

function showQueue(page, cases) {
  setNotice(page.querySelector("[data-message-board]"), "");
  const assigned = page.querySelector("[data-assigned]");
  const pending = page.querySelector("[data-pending]");
  const taken = page.querySelector("[data-taken]");
  for (const item of cases) {
    const entry = clone("entry");
    const link = entry.querySelector("a");
    link.href = href("review", item.id);
    link.textContent = item.title;
    entry.querySelector("span").textContent = item.author;
    showDate(entry.querySelector("time"), item.created_at);
    const group = item.mine ? assigned : item.status === "pending" ? pending : taken;
    group.append(entry);
  }
  if (!assigned.childElementCount) assigned.textContent = "No reviews assigned to you.";
  if (!pending.childElementCount) pending.textContent = "No guides waiting for review.";
  page.querySelector("[data-other]").hidden = !taken.childElementCount;
  page.querySelector("[data-queue]").hidden = false;
}

async function openCase(root, detail, guides, request, signal) {
  const page = clone("case");
  root.replaceChildren(page);
  const claim = page.querySelector("[data-claim]");
  const placement = page.querySelector("[data-placement]");
  const controls = placement.querySelector("fieldset");
  const decisionPanel = page.querySelector(".community-decision");
  const form = decisionPanel.querySelector("form");
  const note = form.elements.note;
  const errorBox = form.querySelector(".notice");
  const readPlacement = mountGuidePlacement(placement, guides, detail);
  const status = page.querySelector("[data-status]");
  const instructions = placement.querySelector("[data-instructions]");
  status.textContent = {
    pending: "Pending",
    in_review: "In review",
    approved: "Approved",
    changes: "Changes requested",
    rejected: "Rejected",
  }[detail.status];
  instructions.textContent = "The author’s proposed guide connections.";
  claim.hidden = !detail.available;

  function assigned() {
    claim.hidden = true;
    status.textContent = "Assigned to me";
    controls.disabled = false;
    decisionPanel.hidden = false;
    instructions.textContent = "Keep the author’s suggestions to accept them. Remove any you decline or choose another guide. Approval saves these connections.";
  }

  const complete = await renderReviewArticle(
    page.querySelector(".community-article"),
    detail,
    signal,
  );
  if (!complete)
    setNotice(
      page.querySelector("[data-media]"),
      "Some images could not load. Reload before approving this guide.",
    );
  const approve = form.querySelector('[value="approve"]');
  approve.disabled = !complete;
  claim.disabled = false;
  if (detail.mine && detail.status === "in_review") assigned();
  claim.onclick = async () => {
    claim.disabled = true;
    const problem = page.querySelector("[data-claim-error]");
    setNotice(problem, "");
    try {
      await request("/claim", {});
      if (signal.aborted) return;
      assigned();
      status.tabIndex = -1;
      status.focus();
    } catch (error) {
      if (signal.aborted) return;
      setNotice(problem, error.message);
      claim.disabled = false;
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!event.submitter || note.disabled) return;
    const decision = event.submitter.value;
    if (decision !== "approve" && !note.value.trim()) {
      setNotice(errorBox, "Tell the author why you’re requesting changes or rejecting the guide.");
      note.focus();
      return;
    }
    setNotice(errorBox, "");
    const body = { decision, note: note.value.trim(), ...readPlacement() };
    controls.disabled = note.disabled = true;
    for (const button of form.querySelectorAll("button")) button.disabled = true;
    try {
      await request("/decision", body);
    } catch (error) {
      if (signal.aborted) return;
      setNotice(errorBox, error.message);
      controls.disabled = note.disabled = false;
      for (const button of form.querySelectorAll("button")) button.disabled = false;
      approve.disabled = !complete;
      return;
    }
    if (signal.aborted) return;
    passNotice("Review sent.", "success");
    await navigate(href("review"));
  };
}
