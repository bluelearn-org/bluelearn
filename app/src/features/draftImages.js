const maxInputSize = 20 * 1024 * 1024;
const maxDataSize = 700 * 1024;
const maxEdge = 1920;
const minEdge = 640;
const unreadable =
  "Could not read this image. Try exporting a fresh PNG, JPEG, or WebP.";
const tooLarge =
  "This image is too large. Try cropping it or importing a smaller copy.";

async function rasterType(file) {
  let header;

  try {
    header = String.fromCharCode(
      ...new Uint8Array(await file.slice(0, 12).arrayBuffer()),
    );
  } catch {
    throw new Error(unreadable);
  }

  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (header.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (header.startsWith("RIFF") && header.startsWith("WEBP", 8))
    return "image/webp";

  throw new Error("Choose a PNG, JPEG, or WebP image.");
}

async function encode(canvas, type, quality) {
  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, type, quality),
  );

  if (!blob) throw new Error(unreadable);

  return blob;
}

function fits(blob) {
  return (
    `data:${blob.type};base64,`.length + 4 * Math.ceil(blob.size / 3) <=
    maxDataSize
  );
}

async function compactImage(bitmap, sourceType) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  if (!ctx) throw new Error(unreadable);

  const longest = Math.max(bitmap.width, bitmap.height);
  const firstEdge = Math.min(longest, maxEdge);
  let edge = firstEdge;
  let type = "image/webp";

  try {
    for (;;) {
      canvas.width = Math.max(1, Math.round((bitmap.width * edge) / longest));
      canvas.height = Math.max(1, Math.round((bitmap.height * edge) / longest));
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      // Try lossless PNG before compressing a screenshot at the largest size.
      if (sourceType === "image/png" && edge === firstEdge) {
        const png = await encode(canvas, sourceType);

        if (fits(png)) return png;
      }

      const blob = await encode(canvas, type, 0.92);

      if (fits(blob)) return blob;

      // If WebP encoding is unavailable, the canvas returns PNG instead.
      type = blob.type;

      if (type === "image/webp") {
        const smaller = await encode(canvas, type, 0.82);

        if (fits(smaller)) return smaller;
      }

      if (edge <= minEdge) throw new Error(tooLarge);

      edge = Math.max(minEdge, Math.floor(edge * 0.75));
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function prepareImage(file) {
  if (file.size > maxInputSize)
    throw new Error("Choose an image no larger than 20 MiB.");

  const type = await rasterType(file);
  let bitmap;

  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(unreadable);
  }

  let blob;

  try {
    blob = await compactImage(bitmap, type);
  } finally {
    bitmap.close();
  }

  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(unreadable));
    reader.readAsDataURL(blob);
  });
  const id = `image-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;

  return { id, data };
}

export function referencedImages(body, images) {
  if (!body.includes("[")) return;

  // A half-edited Markdown reference must survive an autosave.
  const used = {};
  let found = false;

  for (const match of body.matchAll(/\[(image-\d+-\d+)\]/gi)) {
    const id = match[1].toLowerCase();

    if (!Object.hasOwn(images, id)) continue;

    used[id] = images[id];
    found = true;
  }

  return found ? used : undefined;
}
