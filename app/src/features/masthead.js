import { esc, href, icon } from "../../shared.js";
import { accountRequest, signOut, watchAccount } from "../data/account.js";
import { watchNotices } from "../data/device-notices.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { mountAccountDialog, openSignIn } from "./account-dialog.js";

const mapLabel = "Map";
const pathsLink = href("explore", "", { type: "maps" });
const pathsLabel = "Paths";

export function mountMasthead({ quick, labels, writeLocal }) {
  const $ = (selector) => document.querySelector(selector);
  const theme = $("#theme");
  const summary = $(".island .personal");
  const status = $("[data-account-status]");
  const action = $("[data-account-action]");
  const problem = $("[data-sign-out-error]");
  const narrow = window.matchMedia("(max-width: 460px)");
  const expandedMenus = [
    matchMedia("(min-width: 900px)"),
    matchMedia("(min-width: 1380px)"),
  ];
  const openGroup = () => $(".island details[open]");

  let current;
  // Explore and the map show the same source when a reader moves between them.
  let shared;
  const mapLink = () => href("map", "world", { source: shared });
  const exploreLink = () => href("explore", "", { source: shared });
  let openRequests = 0;
  let deviceUnread = 0;
  let accountUnread = 0;
  let userId;
  let counting;
  let username = "";
  let canSignOut = false;
  let signingOut = false;

  function labelPersonal() {
    const title = username ? `Personal, ${username}` : "Personal";
    const unread = deviceUnread + accountUnread;
    const label = unread
      ? `${title}, ${unread} unread ${unread === 1 ? "notification" : "notifications"}`
      : title;

    summary.title = label;
    summary.setAttribute("aria-label", label);
    summary.toggleAttribute("data-signed-in", Boolean(username));
  }

  function showAccountAction() {
    action.hidden = false;
    action.setAttribute("aria-disabled", String(signingOut));
    action.querySelector("span").textContent = signingOut
      ? "Signing out…"
      : canSignOut
        ? "Sign out"
        : "Sign in";

    if (canSignOut || signingOut) action.removeAttribute("aria-haspopup");
    else action.setAttribute("aria-haspopup", "dialog");
  }

  function showAccount(user, error) {
    const suspended = error?.status === 403;
    userId = user?.id;
    accountUnread = 0;
    username = user ? `@${user.username}` : "";
    canSignOut = Boolean(user) || suspended;
    status.textContent = suspended
      ? "Account suspended"
      : error
        ? "Couldn’t check your account."
        : username;
    status.hidden = !status.textContent;
    setNotice(problem, "");
    showUnread();
    refreshUnread();
    showAccountAction();
  }

  action.onclick = async () => {
    if (signingOut) return;

    if (!canSignOut) {
      summary.focus();
      const user = await openSignIn();

      if (user) passNotice("Signed in.", "success");

      return;
    }

    const leave = new Event("bluelearn:before-sign-out", { cancelable: true });

    if (!document.dispatchEvent(leave)) return;

    signingOut = true;
    showAccountAction();
    setNotice(problem, "");

    try {
      await signOut();
      passNotice("Signed out.", "success");
    } catch {
      setNotice(
        problem,
        "Couldn’t sign out. Check your connection and try again.",
      );
    } finally {
      signingOut = false;
      showAccountAction();
    }
  };

  async function refreshUnread() {
    counting?.abort();

    if (!userId) return;

    counting = new AbortController();
    const { signal } = counting;

    try {
      const { count } = await accountRequest("/notices/unread-count", {
        userId,
        signal,
      });

      if (signal.aborted || count === accountUnread) return;

      accountUnread = count;
    } catch {
      if (signal.aborted) return;

      accountUnread = 0;
    }

    showUnread();
  }

  function showUnread() {
    const link = $(`.island a[href="${href("notifications")}"]`);
    const unread = deviceUnread + accountUnread;

    labelPersonal();

    if (!unread) {
      link.querySelector("small")?.remove();
      return;
    }

    const count =
      link.querySelector("small") || document.createElement("small");
    count.textContent = `${unread} new`;
    link.append(count);
  }

  function renderMenus() {
    const beta = '<small class="beta">Beta</small>';
    const nav = (pageId, name, note = "") => {
      const link =
        pageId === "paths"
          ? pathsLink
          : pageId === "world"
            ? mapLink()
            : pageId === "explore"
              ? exploreLink()
              : href(pageId);
      const title =
        pageId === "paths"
          ? pathsLabel
          : pageId === "world"
            ? mapLabel
            : labels[pageId];

      return `<a href="${esc(link)}" ${current === link ? 'aria-current="page"' : ""}>${icon(name)}<span>${title}</span>${note}</a>`;
    };

    const groups = [
      [
        labels.explore,
        nav("explore", "compass", beta) +
          nav("world", "map") +
          nav("subjects", "book-open") +
          nav("paths", "route"),
        "compass",
      ],
      [
        "Community",
        nav("community", "book-open") +
          nav("teachers", "user", beta) +
          nav("teams", "users", beta) +
          nav(
            "requests",
            "messages-square",
            openRequests ? `<small>${openRequests}</small>` : "",
          ),
        "users",
      ],
    ];
    const menu = ([title, links, symbol]) => `<details name="navigation">
        <summary>${icon(symbol)}${title}${icon("chevron-down")}</summary>
        <div class="dock-links">${links}</div>
      </details>`;

    $("[data-personal-links]").innerHTML =
      nav("library", "bookmark") +
      nav("maps", "grid-2x2") +
      nav("drafts", "notebook-pen") +
      nav("history", "clock") +
      "<hr>" +
      nav("notifications", "bell") +
      nav("settings", "settings");
    const main = $('.island[aria-label="Main"]');
    main.innerHTML = groups
      .map((group, index) =>
        expandedMenus[index].matches
          ? `<div class="dock-links">${group[1]}</div>`
          : menu(group),
      )
      .join("");
    positionTheme();
    showUnread();
  }

  function renderNavigation({
    page,
    params,
    subjects,
    requests,
    requestsUnavailable,
    id,
    source,
  }) {
    if (source !== shared) {
      shared = source;
      renderMenus();
    }
    const world = page === "map" && (!id || id === "world");
    const paths =
      (page === "map" && !world) ||
      (page === "explore" && params.get("type") === "maps");
    const group =
      { guide: "explore", map: "explore", teacher: "teachers" }[page] || page;
    const selected = params.get("subject");
    const link = world
      ? mapLink()
      : paths
        ? pathsLink
        : group === "explore"
          ? exploreLink()
          : href(group);

    if (link !== current) {
      current = link;
      for (const anchor of document.querySelectorAll(".island a")) {
        if (anchor.getAttribute("href") === link)
          anchor.setAttribute("aria-current", "page");
        else anchor.removeAttribute("aria-current");
      }
    }

    if (requests && !requestsUnavailable) {
      openRequests = requests.filter((item) => item.status === "open").length;
      const anchor = $(`.island a[href="${href("requests")}"]`);
      const count =
        anchor.querySelector("small") || document.createElement("small");

      if (openRequests) {
        count.textContent = openRequests;
        anchor.append(count);
      } else count.remove();
    }

    const name =
      subjects?.find((s) => s.slug === selected)?.name ||
      (page === "teacher" ? id : "");
    const label = world ? mapLabel : paths ? pathsLabel : labels[group];
    document.title = `${name || label} · Bluelearn`;
  }

  function positionTheme() {
    const personal = $(".personal + .dock-links");

    if (narrow.matches && personal) personal.append(theme);
    else quick.after(theme);
  }

  function themeIndicator() {
    const night = document.documentElement.dataset.theme === "night";
    theme.title = night ? "Use light paper" : "Use dark paper";
    theme.setAttribute("aria-label", theme.title);
  }

  function setTheme(value) {
    document.documentElement.dataset.theme = value;
    writeLocal("theme", value);
    themeIndicator();
    document.dispatchEvent(new Event("themechange"));
  }

  function dismiss(event) {
    const group = openGroup();

    if (
      group &&
      (!group.contains(event.target) ||
        (event.type === "click" && event.target.closest("a")))
    )
      group.open = false;
  }

  renderMenus();
  mountAccountDialog($("#sign-in"));
  watchAccount(showAccount);
  watchNotices((entries) => {
    const count = entries?.filter((entry) => !entry.seen).length ?? 0;

    if (count === deviceUnread) return;

    deviceUnread = count;
    showUnread();
  });

  const inbox = new BroadcastChannel("bluelearn:notices");
  inbox.onmessage = ({ data }) => {
    if (data === "read" || data === "refresh") refreshUnread();
  };
  window.addEventListener("focus", refreshUnread);
  summary.parentElement.addEventListener("toggle", () => {
    if (summary.parentElement.open) refreshUnread();
  });

  for (const query of expandedMenus)
    query.addEventListener("change", renderMenus);
  narrow.addEventListener("change", positionTheme);
  document.addEventListener("click", dismiss);
  document.addEventListener("focusin", dismiss);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const group = openGroup();

    if (!group) return;

    group.open = false;
    group.querySelector("summary").focus();
  });
  $(".skip").onclick = (event) => {
    event.preventDefault();
    $("#content").focus();
  };
  themeIndicator();
  theme.onclick = () =>
    setTheme(
      document.documentElement.dataset.theme === "night" ? "day" : "night",
    );

  return { renderNavigation, setTheme };
}
