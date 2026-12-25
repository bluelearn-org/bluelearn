const choices = {
  textSize: ["auto", "14", "16", "18"],
  typeface: ["mona", "system", "serif", "mono"],
};

let save;

export function initTypography({ readLocal, writeLocal }) {
  const root = document.documentElement;
  save = writeLocal;

  for (const [key, values] of Object.entries(choices)) {
    const value = readLocal(key);
    root.dataset[key] = values.includes(value) ? value : values[0];
  }

  document.addEventListener("astro:before-swap", ({ newDocument }) => {
    for (const key of Object.keys(choices))
      newDocument.documentElement.dataset[key] =
        document.documentElement.dataset[key];
  });
}

export function mountTypography(root, signal) {
  const dataset = document.documentElement.dataset;

  for (const key of Object.keys(choices)) {
    for (const choice of root.querySelectorAll(`input[name="${key}"]`)) {
      choice.checked = choice.value === dataset[key];
      choice.addEventListener(
        "change",
        () => {
          dataset[key] = choice.value;
          save(key, choice.value);
        },
        { signal },
      );
    }
  }
}
