import {
  accountRequest,
  refreshAccount,
  watchAccount,
} from "../data/account.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { identityProblem, passwordProblem } from "./identity.js";

const receipts = {
  password: "Password changed. Sign in with your new password.",
  "confirm-email": "Email changed. Sign in with your new address.",
  delete: "Account deleted. Your device copies are unchanged.",
};

export function mountAccountSecurity(root, signal) {
  const section = root.querySelector("[data-account-security]");
  const options = section.querySelector("[data-options]");
  const status = section.querySelector(".notice");
  const retry = section.querySelector("[data-retry]");
  const email = section.querySelector("[data-current-email]");
  const confirmation = section.querySelector('[data-action="confirm-email"]');
  const forms = options.querySelectorAll("form");
  let owner;
  let saving = false;

  function busy(value) {
    saving = value;
    for (const input of options.querySelectorAll("input, button"))
      input.disabled = value;
  }

  function clear(form) {
    form.reset();
    setNotice(form.querySelector("[data-feedback]"), "");
  }

  async function load() {
    const account = owner;
    retry.hidden = true;
    setNotice(status, "Checking your email…", "info");

    try {
      const data = await accountRequest("/identity/security", {
        userId: account.id,
        signal,
      });

      if (signal.aborted || owner !== account) return;

      email.textContent = data.email;
      setNotice(status, "");
      options.hidden = false;
    } catch (error) {
      if (signal.aborted || owner !== account) return;

      const message =
        error.status >= 500
          ? "Couldn’t load account security settings."
          : identityProblem(error.status, "security");
      setNotice(status, message, "error");
      retry.hidden = false;
    }
  }

  retry.onclick = load;
  watchAccount((user) => {
    if (user && owner?.id === user.id) return;

    owner = user;
    section.hidden = !user;
    email.textContent = "";
    options.hidden = retry.hidden = true;
    busy(false);
    for (const form of forms) clear(form);
    for (const details of options.querySelectorAll("details"))
      details.open = false;

    if (user) load();
  }, signal);

  for (const details of options.querySelectorAll("details")) {
    details.ontoggle = () => {
      if (!details.open)
        for (const form of details.querySelectorAll("form")) clear(form);
    };
  }

  options.onsubmit = async (event) => {
    event.preventDefault();

    if (!owner || saving || signal.aborted) return;

    const account = owner;
    const form = event.target;
    const action = form.dataset.action;
    const notice = form.querySelector("[data-feedback]");
    const body = Object.fromEntries(new FormData(form));

    if (action === "password") {
      const problem = passwordProblem(body.password, body.confirm);

      if (problem) {
        setNotice(notice, problem, "error");
        form.elements.confirm.focus();
        return;
      }

      delete body.confirm;
    }
    if (action === "email") body.email = body.email.trim();

    busy(true);
    setNotice(notice, "Please wait…", "info");

    try {
      const result = await accountRequest(`/identity/${action}`, {
        userId: account.id,
        method: "POST",
        body,
      });

      if (action === "email" || result?.confirmed === false) {
        if (signal.aborted || owner !== account) return;

        clear(form);
        busy(false);
        if (action === "email") clear(confirmation);

        setNotice(
          confirmation.querySelector(".notice"),
          action === "email"
            ? "Check both inboxes for the new links. If none arrive, wait a minute and try again."
            : "First link accepted. Now open the link in the other inbox.",
          "success",
        );
        confirmation.elements.link.focus();
        return;
      }

      passNotice(receipts[action], "success");
      await refreshAccount();
    } catch (error) {
      if (signal.aborted || owner !== account) return;

      clear(form);
      setNotice(notice, identityProblem(error.status, action), "error");
    } finally {
      if (!signal.aborted && owner === account) busy(false);
    }
  };
}
