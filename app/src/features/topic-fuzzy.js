export function normalizeTopic(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim();
}

const common = new Set(
  "the and or with about to how on this that of in an for as are what from your is by it you can into we be use why step guide learn learning will them was has have more also out its they their which there here than these those when where then not new one first some like our could would should been any get make using".split(
    " ",
  ),
);

export function words(text) {
  return new Set(
    normalizeTopic(text)
      .split(" ")
      .filter(
        (word) => (word.length >= 2 || word === "c") && !common.has(word),
      ),
  );
}

// A suffix is part of the language name: C, C# and C++ are distinct words.
export function literal(word, term) {
  if (word === term) return true;
  if (/[+#]/.test(word) || /[+#]/.test(term)) return false;

  return word.startsWith(term) || (term.length >= 4 && word.includes(term));
}

const editable = /^\p{L}{5,}$/u;
const supplementary = /[\u{10000}-\u{10ffff}]/u;

export function nearWord(a, b) {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;

  // Only split words whose letters span more than one UTF-16 code unit.
  const left = supplementary.test(a) ? [...a] : a;
  const right = supplementary.test(b) ? [...b] : b;
  let end = left.length;
  let otherEnd = right.length;

  if (Math.abs(end - otherEnd) > 1 || !editable.test(a) || !editable.test(b))
    return false;

  let start = 0;
  while (left[start] === right[start]) start++;
  while (
    end > start &&
    otherEnd > start &&
    left[end - 1] === right[otherEnd - 1]
  ) {
    end--;
    otherEnd--;
  }

  // In short words a substitution too easily changes the subject (reach → React).
  if (end <= start + 1 && otherEnd <= start + 1)
    return left.length !== right.length || left.length >= 6;

  return (
    end === otherEnd &&
    end === start + 2 &&
    left[start] === right[start + 1] &&
    left[start + 1] === right[start]
  );
}

export function matchesPhrase(text, phrase) {
  if (!phrase || !text) return false;

  const words = text.split(" ");
  const terms = phrase.split(" ");

  for (let start = 0; start <= words.length - terms.length; start++) {
    let typo = false;
    let i = 0;

    for (; i < terms.length; i++) {
      const word = words[start + i];

      if (word === terms[i]) continue;
      if (typo || !nearWord(word, terms[i])) break;

      typo = true;
    }

    if (i === terms.length) return true;
  }

  return false;
}
