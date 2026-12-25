// Reads the one file with every Community guide, in the shape of the catalogue
// file, so the same screens can show it. The database builds it. The Worker,
// the local Vite preview and the map script use this code.
import { CatalogueError, readJson } from "./catalogue-file.ts";

type Guide = {
  slug: string;
  title: string;
  summary: string;
  author: string | null;
  tags: { slug: string; name: string }[];
};

export async function assembleCommunity(service: { url: string; key: string }) {
  // The key only names the project. The file is the same for every reader.
  const file = await readJson(
    "community",
    `${service.url}/rest/v1/rpc/community_file`,
    { apikey: service.key, "Accept-Profile": "app_api" },
  );

  if (!Array.isArray(file?.guides) || !Array.isArray(file.subjects))
    throw new CatalogueError("community: unexpected answer");

  return { file: file as { guides: Guide[]; requests: null }, reads: 1 };
}
