import { accountRequest, publicRequest } from "./account.js";

// An image gets a random name once and never changes. Each function here moves
// the bytes of a name at most once, so a save or an edition only names them.
function toBlob(data) {
  const [head, text] = data.split(",", 2);
  const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

  return new Blob([bytes], {
    type: head.slice("data:".length, head.indexOf(";")),
  });
}

function toData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// `stored` holds the names that the account already has.
export async function uploadImages(images, stored, options) {
  for (const [name, data] of Object.entries(images ?? {})) {
    if (!data || stored.has(name)) continue;

    await accountRequest(`/drafts/images/${name}`, {
      ...options,
      method: "PUT",
      body: toBlob(data),
    });
    stored.add(name);
  }
}

// A lost image keeps its name without data. The draft still opens, and the
// next save does not remove the reference.
export async function draftImages(draft, names = [], options) {
  const found = names.map(async (name) => {
    try {
      const path = `/drafts/${draft}/images/${name}`;

      return [name, await toData(await accountRequest(path, options))];
    } catch (error) {
      if (error.status !== 404) throw error;

      return [name, null];
    }
  });

  return Object.fromEntries(await Promise.all(found));
}

// One address for each name, so a comparison sees that two editions share it.
const shown = new Map();

// Leaves out an image that cannot be read. Its description takes its place.
export async function editionImages(edition, names, signal, confirmed) {
  const query = confirmed ? "?confirmed=1" : "";

  await Promise.all(
    names
      .filter((name) => !shown.has(name))
      .map(async (name) => {
        try {
          const path = `/community/${edition}/images/${name}${query}`;
          const blob = await publicRequest(path, { signal });

          shown.set(name, URL.createObjectURL(blob));
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }),
  );

  return Object.fromEntries(
    names
      .filter((name) => shown.has(name))
      .map((name) => [name, shown.get(name)]),
  );
}
