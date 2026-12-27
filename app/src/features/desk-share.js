import { href } from "../../shared.js";
import { accountRequest, getAccount } from "../data/account.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { bindSearch, candidate } from "./search.js";

const fullEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// A leading @ starts a username. An @ anywhere else is part of an email address,
// which must never reach the people search.
const emailLike = (q) => q.includes("@", 1);
const errors = {
  400: "Check the name or email and try again.",
  404: "This map or person is unavailable. Close this window and try again.",
  409: "Sharing changed elsewhere. Close this window and try again.",
  422: "Check the name or email and try again.",
};
const message = (error) => errors[error.status] || error.message;

export function mountShare({ root, account, id, signal }) {
  const editor = root.querySelector(".dp-root");
  const button = editor.querySelector('[data-act="share"]');
  let opening = false;

  function show(name) {
    const content = document.getElementById(name).content.cloneNode(true);
    const dialog = content.querySelector("dialog");
    const session = new AbortController();

    // The map has document shortcuts that would consume Escape.
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    dialog.addEventListener("close", () => {
      session.abort();
      dialog.remove();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target.closest('[data-act="close"]')) dialog.close();
    });
    signal.addEventListener("abort", () => dialog.close(), {
      once: true,
      signal: session.signal,
    });
    editor.append(content);
    dialog.showModal();

    return { dialog, signal: AbortSignal.any([signal, session.signal]) };
  }

  button.hidden = false;
  button.addEventListener(
    "click",
    async () => {
      if (opening) return;

      opening = true;
      let user;

      try {
        user = await getAccount();
      } catch (error) {
        if (!signal.aborted) passNotice(error.message, "error");
        return;
      } finally {
        opening = false;
      }

      if (signal.aborted) return;
      if (!account) offerAccount(user);
      else if (user) shareMap({ ...show("desk-share"), user, id });
      else openSignIn();
    },
    { signal },
  );

  function offerAccount(user) {
    const { dialog } = show("desk-share-device");
    const action = dialog.querySelector("[data-continue]");

    if (user) {
      dialog.querySelector("h2").textContent = "Save this map to share it";
      action.textContent = "Save to my account";
    }

    action.onclick = async () => {
      dialog.close();

      if (!user && !(await openSignIn())) return;
      if (!signal.aborted) editor.querySelector("[data-account-map]").click();
    };
  }
}

function shareMap({ dialog, signal, user, id }) {
  const find = (name) => dialog.querySelector(`[data-share-${name}]`);
  const form = dialog.querySelector("form");
  const status = find("status");
  const retry = find("retry");
  const linkNotice = find("link-notice");
  const peopleNotice = find("people-notice");
  const create = find("create");
  const { address, person } = form.elements;
  const list = find("invites");
  const row = find("invite").content;
  const emailButton = find("email");
  const hint = find("hint");
  const options = { userId: user.id, signal };
  const path = `/boards/${id}`;
  let invites = [];
  let busy = false;
  let people = [];
  let lookup;
  let timer;
  let looking = false;
  let lookupError = "";

  function paintLink(token) {
    find("off").hidden = Boolean(token);
    find("on").hidden = !token;
    address.value = token
      ? new URL(href("maps", "", { share: token }), location.origin).href
      : "";
  }

  function paintInvites() {
    find("empty").hidden = invites.length > 0;
    list.replaceChildren(
      ...invites.map((invite) => {
        const item = row.cloneNode(true);
        const name = invite.display_name || invite.username || invite.email;
        const remove = item.querySelector("button");
        item.querySelector("strong").textContent = name;
        item.querySelector("span").textContent = invite.username
          ? `@${invite.username}`
          : "Email invitation";
        remove.setAttribute("aria-label", `Remove ${name}`);
        remove.onclick = () => removeInvite(invite, name);

        return item;
      }),
    );
  }

  // Returns false after showing its own error, so a completed change is never
  // reported as failed because only the refresh failed.
  async function load() {
    retry.hidden = true;

    try {
      const state = await accountRequest(`${path}/share`, options);

      if (signal.aborted) return false;

      invites = state.invites;
      paintLink(state.token);
      paintInvites();
      search.refresh();
      find("body").hidden = false;
      setNotice(status, "");

      return true;
    } catch (error) {
      if (!signal.aborted) {
        setNotice(status, message(error), "error");
        retry.hidden = false;
      }

      return false;
    }
  }

  // Changes run one at a time, so an older answer cannot replace a newer one.
  async function change(notice, progress, run) {
    if (busy) return;

    busy = true;
    form.setAttribute("aria-busy", "true");
    setNotice(notice, progress, "info");

    try {
      await run();
    } catch (error) {
      if (!signal.aborted) setNotice(notice, message(error), "error");
    } finally {
      busy = false;
      form.removeAttribute("aria-busy");
    }
  }

  function changeLink(action, progress, done) {
    return change(linkNotice, progress, async () => {
      const { token } = await accountRequest(`${path}/share`, {
        ...options,
        method: "POST",
        body: { action },
      });

      if (signal.aborted) return;

      paintLink(token);
      setNotice(linkNotice, done, "success");
      (token ? find("copy") : create).focus();
    });
  }

  function invite(body, name) {
    return change(peopleNotice, `Inviting ${name}…`, async () => {
      await accountRequest(`${path}/invites`, {
        ...options,
        method: "POST",
        body,
      });

      if (signal.aborted) return;

      person.value = "";
      lookUp("");
      search.refresh();
      setNotice(peopleNotice, `${name} is invited.`, "success");
      person.focus();
      await load();
    });
  }

  function removeInvite(entry, name) {
    return change(peopleNotice, `Removing ${name}…`, async () => {
      const index = invites.indexOf(entry);
      await accountRequest(`${path}/invites/${entry.id}`, {
        ...options,
        method: "DELETE",
      });

      if (signal.aborted) return;

      setNotice(peopleNotice, `${name} was removed.`, "success");

      if (await load())
        (list.querySelectorAll("button")[Math.min(index, invites.length - 1)] ??
          person
        ).focus();
    });
  }

  function lookUp(q) {
    clearTimeout(timer);
    lookup?.abort();
    lookupError = "";
    looking = q.replace(/^@/, "").length >= 2 && !emailLike(q);

    if (!looking) {
      people = [];
      return;
    }

    const current = new AbortController();
    lookup = current;
    timer = setTimeout(async () => {
      try {
        const found = await accountRequest(
          `/people?q=${encodeURIComponent(q.replace(/^@/, ""))}`,
          { userId: user.id, signal: AbortSignal.any([signal, current.signal]) },
        );

        if (current.signal.aborted || signal.aborted) return;

        people = found.filter((entry) => entry.id !== user.id);
      } catch (error) {
        if (current.signal.aborted || signal.aborted) return;

        people = [];
        lookupError = message(error);
      }

      looking = false;
      search.refresh();
    }, 200);
  }

  function describe(hits, q) {
    const email = fullEmail.test(q) && !q.startsWith("@");
    const invited =
      email &&
      invites.some((entry) => entry.email?.toLowerCase() === q.toLowerCase());
    let text = "";

    emailButton.hidden = !email || invited;
    emailButton.textContent = `Invite ${q}`;

    if (invited) text = "This email is already invited.";
    else if (email)
      text =
        "Bluelearn won’t send an email. The map appears in their My maps when they sign in with this address.";
    else if (emailLike(q)) text = "Enter the full email address.";
    else if (lookupError) text = lookupError;
    else if (hits.length) text = "";
    else if (looking) text = "Searching…";
    else if (q.replace(/^@/, "").length >= 2)
      text = "No one found. Try their @username or full email.";

    if (hint.textContent !== text) hint.textContent = text;
  }

  const search = bindSearch({
    input: person,
    signal,
    empty: "",
    semantic: false,
    onInput: lookUp,
    onResults: describe,
    source: () =>
      people.map((entry) => {
        const invited = invites.some((other) => other.account_id === entry.id);

        // Account matches already have public names. They need not be teachers.
        return candidate("person", entry, {
          url: null,
          portrait: null,
          meta: `@${entry.username}`,
          action: invited ? "Invited" : "Invite",
          disabled: invited,
        });
      }),
    onSelect: ({ item, title }) => invite({ account_id: item.id }, title),
  });

  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

  create.onclick = () =>
    changeLink("enable", "Creating a link…", "Link created. Copy it to share.");
  find("rotate").onclick = () =>
    changeLink("rotate", "Replacing the link…", "New link ready. The old link no longer works.");
  find("revoke").onclick = () =>
    changeLink("revoke", "Turning off the link…", "Link turned off. It no longer opens this map.");
  find("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(address.value);
      setNotice(linkNotice, "Link copied.", "success");
    } catch {
      address.focus();
      address.select();
      setNotice(linkNotice, "Couldn’t copy. The link is selected, so you can copy it yourself.", "info");
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const email = person.value.trim();

    if (!emailButton.hidden) invite({ email }, email);
  };

  const start = () => change(status, "Loading sharing settings…", load);
  retry.onclick = async () => {
    await start();

    // Loading hides this button, which would drop the keyboard focus.
    if (!signal.aborted) (retry.hidden ? person : retry).focus();
  };
  start();
}
