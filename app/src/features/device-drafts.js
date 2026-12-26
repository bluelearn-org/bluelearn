import { setNotice } from "../primitives/notice.js";
import { fillDraftLinks } from "./draft-links.js";
import { deleteDraft, readDrafts } from "./drafts.js";

export function mountDeviceDrafts({ root, signal }) {
  const list = root.querySelector("[data-device-drafts]");
  const notice = root.querySelector("[data-device-notice]");
  const removers = list.getElementsByTagName("button");

  try {
    fillDraftLinks(list, readDrafts());
  } catch (failure) {
    if (!(failure instanceof DOMException)) throw failure;

    list.hidden = true;
    setNotice(notice, "Could not open drafts on this device.");
    return;
  }

  function repaint(index) {
    for (const node of list.querySelectorAll("a, button")) node.remove();

    fillDraftLinks(list, readDrafts());
    const next = removers[Math.min(index, removers.length - 1)];
    (next ?? root.querySelector("[data-new-draft]")).focus();
  }

  list.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest("[data-delete-draft]");

      if (!button) return;

      const link = button.previousElementSibling;
      const name = link.querySelector("[data-draft-title]").textContent;
      const saved = link.querySelector("small").textContent;
      const question = `Permanently delete “${name}” (${saved}) and its images from this device? Account drafts, published editions and maps will stay.`;

      if (!window.confirm(question)) return;

      try {
        const deleted = deleteDraft(
          button.value,
          Number(button.dataset.updated),
        );
        repaint(Array.prototype.indexOf.call(removers, button));

        if (deleted)
          setNotice(notice, `Deleted “${name}” from this device.`, "success");
        else
          setNotice(
            notice,
            "This draft changed in another tab, so it was not deleted. Check the latest version first.",
            "warning",
          );
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;

        setNotice(notice, "Could not delete this draft. Try again.", "error");
      }
    },
    { signal },
  );
}
