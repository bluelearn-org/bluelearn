import { href } from "../../shared.js";

const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const draftName = (draft) => draft.title?.trim() || "Untitled guide";

export function fillDraftLinks(list, items, current, account = false) {
  const template = list.querySelector(".bpw-draft-entry");
  const links = document.createDocumentFragment();

  for (const item of items) {
    const entry = template.content.cloneNode(true);
    const link = entry.querySelector("a");
    const remove = entry.querySelector("[data-delete-draft]");
    const saved = date.format(
      account ? Date.parse(item.updated_at) : item.updated,
    );
    link.href = account
      ? href("write", "", { account: item.id })
      : href("write", item.id);
    link.querySelector("[data-draft-title]").textContent = draftName(item);
    link.querySelector("small").textContent = saved;

    if (item.id === current) link.setAttribute("aria-current", "page");
    else link.querySelector("svg").remove();

    if (remove) {
      remove.value = item.id;
      remove.dataset.updated = item.updated;
      remove.setAttribute(
        "aria-label",
        `Delete draft: ${draftName(item)}, ${saved}`,
      );
    }

    links.append(...entry.children);
  }

  list.querySelector("[data-draft-empty]").hidden = items.length !== 0;
  list.append(links);
}
