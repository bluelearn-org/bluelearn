// A scale is screen pixels per world pixel. At scale 1 a guide card has its
// natural size. Each edge is the lowest scale of the band above it.
export const TITLE_SCALE = 0.3;
export const CARD_SCALE = 0.75;

export function formsAt(scale) {
  if (scale >= CARD_SCALE) return { guide: "card", subject: "none" };
  if (scale >= TITLE_SCALE) return { guide: "title", subject: "outline" };

  return { guide: "dot", subject: "name" };
}
