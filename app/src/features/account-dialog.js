import { navigate } from "astro:transitions/client";
import {
  publicRequest,
  refreshAccount,
  signIn,
  watchAccount,
} from "../data/account.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { identityProblem, passwordProblem } from "./identity.js";

// The screen for each kind of link in supabase/templates.
const linkScreens = {
  signup: "verify",
  recovery: "reset",
  email_change: "confirm-email",
};

// These screens check the account again after their own request.
const refreshing = ["signin", "reset", "confirm-email"];

let resolveSignIn;

export function openSignIn() {
  // One login can resume only the action that opened it.
  if (resolveSignIn) return Promise.resolve(null);

  return new Promise((resolve) => {
    resolveSignIn = resolve;
    document.getElementById("sign-in").showModal();
  });
}

export function mountAccountDialog(dialog) {
  const form = dialog.querySelector("form");
  const fields = form.querySelector("fieldset");
  const { email, username, password, confirm, accepted_policies, link } =
    form.elements;
  const title = form.querySelector("h2");
  const description = form.querySelector("#sign-in-description");
  const submit = form.querySelector('[type="submit"]');
  const notice = form.querySelector(".notice");
  // The last text replaces the description when an emailed link was opened.
  const screens = {
    signin: [title.textContent, description.textContent, "Sign in"],
    signup: ["Create account", "We’ll email you a link to finish.", "Create account"],
    verify: [
      "Verify email",
      "Open the link in your email, or paste it below. Your username is public.",
      "Verify email",
      "Choose a public username and your password. It can be the password you signed up with.",
    ],
    recover: [
      "Forgot password?",
      "Enter your account email to request a password reset link.",
      "Send reset link",
    ],
    reset: [
      "Reset password",
      "Open the reset link in your email, or paste it below. Resetting your password signs you out on all devices.",
      "Reset password",
      "Choose a new password. This signs you out on all devices.",
    ],
    "confirm-email": [
      "Confirm email change",
      "Open the link in each email, or paste them here one at a time.",
      "Confirm link",
      "You need the link from both inboxes. The second one signs you out on all devices.",
    ],
  };
  let screen = "signin";
  let pending;
  let welcome;
  let nameSaved = true;
  // The emailed link that opened this page.
  let opened;
  // The sign-up this page just sent. It saves typing the password twice.
  let sent;

  function show(next, message = "", url) {
    const saved = email.value;
    form.reset();
    email.value = saved;
    email.readOnly = Boolean(url);
    screen = next;
    opened = url;

    if (next !== "verify" || sent?.email !== saved.trim().toLowerCase())
      sent = undefined;

    const [heading, text, button, openedText] = screens[screen];
    title.textContent = heading;
    description.textContent = opened ? openedText : text;
    submit.textContent = button;

    for (const node of form.querySelectorAll("[data-screens]")) {
      const input = node.querySelector("input");
      const known =
        (opened && input === link) ||
        (sent && (input === password || input === confirm));

      node.hidden =
        known || !node.dataset.screens.split(" ").includes(screen);

      if (input) input.disabled = node.hidden;
    }
    email.autocomplete = next === "signin" ? "username" : "email";
    password.autocomplete =
      next === "signin" ? "current-password" : "new-password";
    form.querySelector("[data-link-label]").textContent = {
      reset: "Reset link",
      "confirm-email": "Confirmation link",
    }[next] ?? "Verification link";
    form.querySelector("[data-password-label]").textContent =
      next === "reset" ? "New password" : "Password";
    setNotice(notice, message, "success");
    dialog.scrollTop = 0;

    if (dialog.open) focusNext();
  }

  const focusNext = () =>
    (form.querySelector("input:enabled:invalid") ?? submit).focus();

  // Opening a link only fills in the form, because mail scanners open links
  // too. The button uses the link up.
  function openLink() {
    const parts = new URLSearchParams(location.hash.slice(1));
    const next = linkScreens[parts.get("type")];

    if (!next || !parts.has("token_hash")) return;

    const url = location.href;
    history.replaceState(history.state, "", location.pathname + location.search);

    if (pending) return;

    openSignIn();
    email.value = parts.get("email") ?? "";
    show(next, "", url);
  }

  function finish(user) {
    if (!resolveSignIn) return;

    dialog.close();
    email.value = "";
    welcome = undefined;
    show("signin");
    resolveSignIn(user);
    resolveSignIn = undefined;
  }

  const cancel = () => finish(null);
  for (const button of form.querySelectorAll("[data-close]"))
    button.onclick = cancel;
  for (const button of form.querySelectorAll("[data-switch]"))
    button.onclick = () => show(button.dataset.switch);

  dialog.oncancel = cancel;
  dialog.onclick = (event) => {
    if (event.target === dialog) cancel();
  };
  dialog.onkeydown = (event) => event.stopPropagation();
  document.addEventListener("astro:before-swap", cancel);
  window.addEventListener("pagehide", cancel);

  // Another tab signing in is not consent to resume this tab’s action.
  // Someone who opened a link can be signed in already.
  watchAccount((user) => {
    if (
      user &&
      !opened &&
      (pending !== resolveSignIn || !refreshing.includes(screen))
    )
      cancel();
  });

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (pending || !resolveSignIn || !email.reportValidity()) return;

    const action = event.submitter?.value || screen;
    const body =
      action === "confirm-email" ? {} : { email: email.value.trim() };

    if (action === "verify" && sent) body.password = sent.password;
    else if (["signup", "verify", "reset"].includes(action)) {
      const problem = passwordProblem(password.value, confirm.value);

      if (problem) {
        setNotice(notice, problem, "error");
        confirm.focus();
        return;
      }
      body.password = password.value;
    }
    if (action === "signup")
      body.accepted_policies = accepted_policies.checked;
    if (action === "verify") body.username = username.value;
    if (["verify", "reset", "confirm-email"].includes(action))
      body.link = opened ?? link.value.trim();

    pending = resolveSignIn;
    fields.disabled = true;
    submit.textContent = action === "signin" ? "Signing in…" : "Please wait…";
    setNotice(notice, "");

    try {
      if (action === "signin") {
        const user = await signIn(body.email, password.value);

        if (pending !== resolveSignIn) return;
        if (welcome === body.email) {
          finish(null);
          navigate(nameSaved ? "/settings/?welcome=1" : "/settings/");
        } else finish(user);
        return;
      }

      const result = await publicRequest(`/identity/${action}`, {
        method: "POST",
        body,
      });
      const user =
        action === "reset" || result?.confirmed ? await refreshAccount() : null;

      if (pending !== resolveSignIn) return;

      fields.disabled = false;
      if (action === "signup")
        sent = { email: body.email.toLowerCase(), password: body.password };
      if (action === "signup" || action === "resend")
        show(
          "verify",
          "Check your inbox. If you already verified this email, sign in instead.",
        );
      if (action === "recover")
        show(
          "reset",
          "If this email has an account, a reset link is on its way.",
        );
      if (action === "verify") {
        welcome = body.email;
        nameSaved = result?.username_saved !== false;
        show(
          "signin",
          nameSaved
            ? "Email verified. Sign in to finish your profile in Settings."
            : "Email verified, but we couldn’t save that username. Sign in to choose another in Settings.",
        );
        password.value = body.password;
      }
      if (action === "confirm-email") {
        const changed = "Email changed. Sign in with your new address.";

        if (!result.confirmed)
          show(
            "confirm-email",
            "First link accepted. Now open the link in the other inbox.",
          );
        else if (user) {
          // Another account is signed in here, and stays signed in.
          finish(null);
          passNotice(changed, "success");
        } else {
          email.value = "";
          show("signin", changed);
        }
      }
      if (action === "reset")
        show("signin", "Password changed. Sign in with your new password.");
    } catch (error) {
      if (pending !== resolveSignIn) return;

      setNotice(notice, identityProblem(error.status, action), "error");
      password.value = confirm.value = "";
    } finally {
      pending = undefined;
      fields.disabled = false;
      submit.textContent = screens[screen][2];
    }

    if (dialog.open && notice.dataset.tone === "error") {
      focusNext();
      notice.scrollIntoView({ block: "nearest" });
    }
  };

  openLink();
  window.addEventListener("hashchange", openLink);
}
