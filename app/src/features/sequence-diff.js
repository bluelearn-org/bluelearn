// Positions of keys that occur once. A repeated key maps to -1.
function positions(keys) {
  const found = new Map();
  keys.forEach((key, index) => found.set(key, found.has(key) ? -1 : index));

  return found;
}

function insertionIndex(tails, position) {
  let low = 0;
  let high = tails.length;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (tails[middle].b < position) low = middle + 1;
    else high = middle;
  }

  return low;
}

// Pair the keys that occur once on each side, then keep the longest run that
// has the same order on both sides.
function anchors(before, after) {
  const right = positions(after);
  const tails = [];

  for (const [key, a] of positions(before)) {
    const b = right.get(key) ?? -1;

    if (a < 0 || b < 0) continue;

    const index = insertionIndex(tails, b);
    tails[index] = { a, b, previous: tails[index - 1] };
  }

  const run = [];

  for (let pair = tails.at(-1); pair; pair = pair.previous) run.push(pair);

  return run.reverse();
}

// List the [start, end] ranges that differ. This takes O(n log n) time on any
// input. A moved or repeated key can therefore appear as removed and added.
export function changes(before, after) {
  const ranges = [];
  let a = 0;
  let b = 0;

  function closeGap(aEnd, bEnd) {
    let aStop = aEnd;
    let bStop = bEnd;

    while (a < aStop && b < bStop && before[a] === after[b]) {
      a++;
      b++;
    }

    while (a < aStop && b < bStop && before[aStop - 1] === after[bStop - 1]) {
      aStop--;
      bStop--;
    }

    if (a < aStop || b < bStop)
      ranges.push([
        [a, aStop],
        [b, bStop],
      ]);

    a = aEnd;
    b = bEnd;
  }

  for (const pair of anchors(before, after)) closeGap(pair.a, pair.b);

  closeGap(before.length, after.length);

  return ranges;
}
