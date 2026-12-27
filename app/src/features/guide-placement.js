export function mountGuidePlacement(root, guides, initial) {
  const panel = root.querySelector(".guide-placement");
  const chip = panel.querySelector("template").content.firstElementChild;
  const selects = panel.querySelectorAll("select");
  const options = new Map();
  const choices = document.createDocumentFragment();

  for (const { slug, title } of guides) {
    choices.append(new Option(`${title} · ${slug}`, slug));
    options.set(slug, []);
  }

  for (const select of selects) {
    select.options.length = 1;
    select.append(choices.cloneNode(true));
    for (const option of select.options) options.get(option.value)?.push(option);
  }

  const selected = {};
  for (const select of selects) {
    const group = select.parentElement.nextElementSibling;
    group.replaceChildren();
    const values = new Set();
    selected[select.name] = values;

    function add(slug) {
      const pair = options.get(slug);
      if (pair?.[0].disabled) return;

      values.add(slug);
      for (const option of pair ?? []) option.disabled = true;
      const remove = chip.cloneNode(true);
      const title = pair?.[0].text ?? `${slug} (unavailable)`;
      remove.querySelector("span").textContent = title;
      remove.setAttribute("aria-label", `Remove ${title}`);
      remove.onclick = () => {
        values.delete(slug);
        for (const option of pair ?? []) option.disabled = false;
        remove.remove();
        select.focus();
      };
      group.append(remove);
    }

    for (const slug of initial[select.name]) add(slug);
    select.onchange = () => {
      if (select.value) add(select.value);
      select.value = "";
    };
  }

  return () => ({
    prerequisites: [...selected.prerequisites],
    next: [...selected.next],
  });
}
