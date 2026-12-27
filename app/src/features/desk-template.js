// Each Desk component owns its markup as templates named `desk-<part>`.
export const template = (part) =>
  document.getElementById(`desk-${part}`).content;
export const copy = (part) => template(part).cloneNode(true);
