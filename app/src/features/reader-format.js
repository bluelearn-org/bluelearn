const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Reader components keep their markup in templates of their own.
export function clone(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

export function setDate(time, value) {
  time.dateTime = value ?? "";
  time.textContent = dateFormat.format(new Date(value));
}

export function score({ up, down }) {
  if (up == null || down == null) return "";

  return `${up} up · ${down} down`;
}
