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
    const link = template.content.firstElementChild.cloneNode(true);
    link.href = account
      ? href("write", "", { account: item.id })
      : href("write", item.id);
    link.querySelector("[data-draft-title]").textContent = draftName(item);
    link.querySelector("small").textContent = date.format(
      account ? Date.parse(item.updated_at) : item.updated,
    );

    if (item.id === current) link.setAttribute("aria-current", "page");
    else link.querySelector("svg").remove();

    links.append(link);
  }

  list.querySelector("[data-draft-empty]").hidden = items.length !== 0;
  list.append(links);
}
