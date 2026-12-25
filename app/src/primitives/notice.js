import {
  keepNotice,
  removeNotice,
  watchNotices,
} from "../data/device-notices.js";

export const marks = {
  info: "M12 5h.01M10 11h2v7m-2 0h5",
  success: "m5 13 4 4L19 7",
  warning: "M12 9v5m0 4h.01",
  error: "m7 7 10 10M7 17 17 7",
};

// Inline messages may contain a cloned fragment (e.g. a link to another draft).
export function setNotice(node, message, tone = node.dataset.tone) {
  if (tone !== node.dataset.tone) {
    node.dataset.tone = tone;
    node.role = tone === "error" ? "alert" : "status";
    node.querySelector("path").setAttribute("d", marks[tone]);
  }

  // A hidden notice can still be the target of aria-describedby.
  node.querySelector("strong").textContent = message ? tone : "";
  node.querySelector("[data-message]").replaceChildren(message);
  const slip = node.hasAttribute("data-passing")
    ? node.firstElementChild
    : node;
  slip.hidden = !message;
}

let current;
let returnTo;

function dismiss(node) {
  const focused = node.contains(document.activeElement);

  if (node.hasAttribute("data-passing")) current.close();
  else node.hidden = true;

  if (!focused) return;

  returnTo?.focus();

  if (document.activeElement === document.body)
    document.querySelector("main")?.focus();
}

export function bindNotices() {
  document.addEventListener("focusin", ({ target, relatedTarget }) => {
    const node = target.closest(".notice");

    if (
      current &&
      !node &&
      target.matches("input, textarea, [contenteditable]")
    ) {
      const rect = target.getBoundingClientRect();
      current.node.toggleAttribute(
        "data-above",
        rect.top + rect.height / 2 > innerHeight / 2,
      );
    }

    if (node && !node.contains(relatedTarget)) returnTo = relatedTarget;
    if (node?.hasAttribute("data-passing")) current.pause();
  });
  document.addEventListener("focusout", ({ target }) => {
    if (target.closest("[data-passing]")) current?.resume();
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-notice-dismiss]");

    if (button) dismiss(button.closest(".notice"));
  });
  document.addEventListener("astro:before-swap", () => {
    current?.close();
    returnTo = undefined;
  });
}

export function resolveNotice(key) {
  if (current?.key === key) current.close();

  return removeNotice(key);
}

// One live region, one current fact. A cancelled gesture can withdraw only its
// own message, never one that arrived later.
export function passNotice(message, tone = "info", { key, action } = {}) {
  const node = document.querySelector("[data-passing]");
  const button = node.querySelector("[data-notice-action]");
  let timer, lifetime;
  const pause = () => clearTimeout(timer);

  function resume() {
    pause();

    if (!node.matches(":hover, :focus-within"))
      timer = setTimeout(close, action ? 10000 : 4800);
  }

  function close() {
    if (current?.close !== close) return;

    current = undefined;
    lifetime?.abort();
    pause();
    node.onmouseenter = node.onmouseleave = null;
    button.onclick = null;
    setNotice(node, "", "info");
  }

  const source = document.activeElement.getBoundingClientRect();
  const subject = key ?? message;

  current?.close();

  // A confirmation replaces the problem it solved. An action, even on an
  // otherwise informational slip, is something the reader could miss.
  if (tone === "error" || tone === "warning" || action) {
    if (keepNotice(subject, message, tone, action)) {
      lifetime = new AbortController();
      watchNotices((entries) => {
        if (entries && !entries.some((entry) => entry.key === subject)) close();
      }, lifetime.signal);
    }
  } else if (tone === "success" && key) resolveNotice(key);

  current = { key: subject, close, pause, resume, node };
  node.toggleAttribute("data-above", source.top > window.innerHeight / 2);
  button.hidden = !action;

  if (action) {
    button.textContent = action.label;
    button.onclick = () => {
      dismiss(node);
      action.run();
    };
  }

  node.onmouseenter = pause;
  node.onmouseleave = resume;
  setNotice(node, message, tone);
  resume();

  return close;
}
