export function render(ctx) {
  const { page, root, signal } = ctx;

  const template = document.getElementById(`${page}-template`);
  root.append(template.content.cloneNode(true));

  const paper = root.querySelector('[name="paper"]').closest("fieldset");
  const remember = root.querySelector('[name="rememberHistory"]');

  function syncPaper() {
    for (const choice of paper.elements) {
      choice.checked = choice.value === document.documentElement.dataset.theme;
    }
  }

  syncPaper();
  document.addEventListener("themechange", syncPaper, { signal });
  paper.addEventListener(
    "change",
    (event) => ctx.setTheme(event.target.value),
    {
      signal,
    },
  );

  const paths = root.querySelector("#path-direction");
  const option = document.getElementById("path-direction-option");
  for (const [value, label] of Object.entries(ctx.directions)) {
    const choice = option.content.firstElementChild.cloneNode(true);
    choice.querySelector("input").value = value;
    choice.append(label);
    paths.append(choice);
  }

  function syncDirection() {
    const value = ctx.pathDirection;
    for (const choice of paths.elements)
      choice.checked = choice.value === value;
  }

  syncDirection();
  paths.addEventListener(
    "change",
    (event) => {
      if (!ctx.setPathDirection(event.target.value)) syncDirection();
    },
    { signal },
  );

  const hint = root.querySelector("#history-hint");

  if (ctx.shelfUnavailable) {
    remember.disabled = true;
    hint.textContent = "Reading history is unavailable. Reload to try again.";
    return;
  }

  root.querySelector("[data-history-label]").textContent = ctx.shelfDevice
    ? "Remember reading history in this browser"
    : `Remember reading history for ${ctx.shelfLabel}`;
  hint.textContent = ctx.shelfDevice
    ? "Anyone using this browser profile can see these reads. Turning this off keeps existing entries."
    : "Keeps the last 100 guides you open while signed in, on any device. Turning this off keeps existing entries. Browser history stays separate.";
  remember.checked = ctx.rememberHistory;
  remember.addEventListener(
    "change",
    async () => {
      remember.disabled = true;
      await ctx.setRememberHistory(remember.checked);

      if (signal.aborted) return;

      remember.checked = ctx.rememberHistory;
      remember.disabled = false;
    },
    { signal },
  );
}
