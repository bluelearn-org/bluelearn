import { prepareImage } from "./draftImages.js";
import { setNotice } from "../primitives/notice.js";

const escapeLabel = (text) => text.replace(/[\\\[\]*_`&<>~$|]/g, "\\$&");

function linkDestination(address) {
  if (!/^https?:\/\/[^/\\\s]/i.test(address)) return;

  let url;
  try {
    url = new URL(address);
  } catch {
    return;
  }

  // Angle delimiters keep parentheses literal; protect backslashes and entities.
  return `<${url.href.replace(/[\\&]/g, (char) => (char === "&" ? "&amp;" : "\\\\"))}>`;
}

export function writerInsert(dialog, body, insert, signal) {
  const form = dialog.querySelector("form");
  const [linkFields, imageFields] = form.querySelectorAll(
    "[data-insert-fields]",
  );
  const title = form.querySelector("h2");
  const text = form.elements.namedItem("text");
  const url = form.elements.namedItem("url");
  const file = form.elements.namedItem("file");
  const alt = form.elements.namedItem("alt");
  const error = form.querySelector('[role="alert"]');
  const cancel = form.querySelector('[type="button"]');
  const submit = form.querySelector('[type="submit"]');
  const options = { signal };
  let active;

  function clearError() {
    setNotice(error, "");
    url.removeAttribute("aria-invalid");
    file.removeAttribute("aria-invalid");
  }

  function showError(field, message) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
    setNotice(error, message);
  }

  function close(restore = false) {
    if (!active) return;

    const { start, end, direction } = active;
    active = null;
    if (dialog.open) dialog.close();
    file.value = "";

    if (restore) {
      body.focus({ preventScroll: true });
      body.setSelectionRange(start, end, direction);
    }
  }

  function setPreparing(preparing) {
    file.disabled = submit.disabled = preparing;
    submit.textContent = preparing ? "Preparing…" : title.textContent;
  }

  cancel.addEventListener("click", () => close(true), options);
  dialog.addEventListener(
    "cancel",
    (event) => {
      event.preventDefault();
      close(true);
    },
    options,
  );
  dialog.addEventListener(
    "close",
    () => {
      if (!dialog.open) close(true);
    },
    options,
  );
  dialog.addEventListener(
    "keydown",
    (event) => event.stopPropagation(),
    options,
  );
  form.addEventListener(
    "input",
    (event) => {
      event.stopPropagation();

      if (event.target === url || event.target === file) clearError();
    },
    options,
  );
  signal.addEventListener("abort", () => close(), { once: true });

  form.addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();

      if (!active || !dialog.open || submit.disabled) return;

      const session = active;
      const { kind, start, end } = session;
      clearError();
      let markdown;
      let image;

      if (kind === "link") {
        const address = url.value.trim();
        const destination = linkDestination(address);

        if (!destination)
          return showError(
            url,
            "Enter an absolute http:// or https:// address.",
          );

        markdown = `[${escapeLabel(text.value.trim() || address)}](${destination})`;
      } else {
        const chosen = file.files[0];

        if (!chosen)
          return showError(file, "Choose a PNG, JPEG, or WebP image.");

        setPreparing(true);

        try {
          image = await prepareImage(chosen);
        } catch (failure) {
          if (active !== session || !dialog.open) return;

          setPreparing(false);
          showError(file, failure.message);

          return;
        }

        if (active !== session || !dialog.open) return;

        markdown = `![${escapeLabel(alt.value.trim())}][${image.id}]`;
      }

      // The editor can receive focus again only after the modal closes.
      close();
      insert(markdown, start, end, image);
    },
    options,
  );

  return function open(kind) {
    if (signal.aborted || dialog.open) return;

    const {
      selectionStart: start,
      selectionEnd: end,
      selectionDirection: direction,
    } = body;
    active = { kind, start, end, direction };
    const link = kind === "link";
    form.reset();
    clearError();
    linkFields.hidden = !link;
    imageFields.hidden = link;
    url.autofocus = link;
    file.autofocus = !link;
    title.textContent = link ? "Insert link" : "Insert image";
    setPreparing(false);

    if (link) text.value = body.value.slice(start, end).replace(/\n/g, " ");

    dialog.showModal();
  };
}
