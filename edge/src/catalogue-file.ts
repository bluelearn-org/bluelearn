// Builds the one file that holds every public list of the app. The Worker and
// the local Vite preview both use this code, so it has no Worker imports.
type Item = { slug: string };
type Subject = Item & { objectives_total: number };
type Source = { label: string; path: string; key: string; sort?: string };
type Page = { items: Item[]; total: number };

const PAGE_SIZE = 100;
// A free Worker can make 50 subrequests in one run. The store uses two.
// enough: every subject with paths costs one read, so about 40 of them fit.
// Read the subjects of a path from one list when the API can send them.
const MOST_READS = 48;
// A Worker can hold six connections. The request board uses the sixth.
const READS_AT_ONCE = 5;

// The message names a list and a fault, never an address or a slug, so a log
// line can hold it.
export class CatalogueError extends Error {}

export async function readJson(
  label: string,
  address: string,
  headers: Record<string, string> = {},
): Promise<any> {
  let response: Response;

  try {
    response = await fetch(address, {
      headers: { Accept: "application/json", ...headers },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });

    if (response.ok) return await response.json();
  } catch (error) {
    throw new CatalogueError(`${label}: ${(error as Error).name}`);
  }

  await response.body?.cancel();
  throw new CatalogueError(`${label}: HTTP ${response.status}`);
}

function checkList(label: string, items: Item[], total: number) {
  if (items.length !== total)
    throw new CatalogueError(`${label}: ${items.length} of ${total} items`);
  if (new Set(items.map((item) => item.slug)).size !== total)
    throw new CatalogueError(`${label}: duplicate item`);
}

export async function assembleCatalogue(origin: string) {
  let reads = 0;

  // Refuses before the first read that would pass the limit.
  function reserve(count: number) {
    if (reads + count > MOST_READS)
      throw new CatalogueError(
        `needs ${reads + count} reads, more than the limit of ${MOST_READS}`,
      );

    reads += count;
  }

  async function readPage(source: Source, page: number): Promise<Page> {
    const { label, path, key, sort = "" } = source;
    const data = await readJson(
      `${label} page ${page}`,
      `${origin}${path}?page=${page}&limit=${PAGE_SIZE}${sort}`,
    );
    const items = data?.[key];
    const total = data?.total;

    if (
      !Array.isArray(items) ||
      !Number.isSafeInteger(total) ||
      items.some((item) => typeof item?.slug !== "string")
    )
      throw new CatalogueError(`${label} page ${page}: unexpected answer`);

    return { items, total };
  }

  async function readPages(wanted: [Source, number][]) {
    reserve(wanted.length);
    const pages: Page[] = [];

    for (let i = 0; i < wanted.length; i += READS_AT_ONCE)
      pages.push(
        ...(await Promise.all(
          wanted
            .slice(i, i + READS_AT_ONCE)
            .map(([source, page]) => readPage(source, page)),
        )),
      );

    return pages;
  }

  async function readLists(sources: Source[]) {
    const lists = await readPages(sources.map((source) => [source, 1]));
    const wanted: [Source, number][] = [];
    const targets: Page[] = [];

    for (const [i, list] of lists.entries()) {
      // The first page shows the size of a page, which can be less than the
      // limit. An empty first page has no second page.
      const count = list.items.length
        ? Math.ceil(list.total / list.items.length)
        : 1;

      // Checked here because a wrong total could ask for a huge list.
      if (count > MOST_READS) reserve(count);

      for (let page = 2; page <= count; page++) {
        wanted.push([sources[i]!, page]);
        targets.push(list);
      }
    }

    for (const [i, { items, total }] of (await readPages(wanted)).entries()) {
      const list = targets[i]!;

      if (total !== list.total)
        throw new CatalogueError(
          `${wanted[i]![0].label}: changed while reading`,
        );

      list.items.push(...items);
    }

    for (const [i, { items, total }] of lists.entries())
      checkList(sources[i]!.label, items, total);

    return lists.map((list) => list.items);
  }

  // The request board is supplementary. Its failure leaves the lists usable.
  async function readRequests() {
    try {
      const requests = (await readJson("requests", `${origin}/todos`))?.todos;

      if (!Array.isArray(requests))
        throw new CatalogueError("requests: unexpected answer");

      return { requests };
    } catch (error) {
      if (!(error instanceof CatalogueError)) throw error;

      return { requests: null, requestsFault: error.message };
    }
  }

  reserve(1);
  const [lists, { requests, requestsFault }] = await Promise.all([
    readLists([
      { label: "guides", path: "/guides", key: "guides", sort: "&sort=newest" },
      { label: "objectives", path: "/objectives", key: "objectives" },
      { label: "subjects", path: "/subjects", key: "subjects" },
    ]),
    readRequests(),
  ]);
  const [guides, objectives, subjects] = lists as [Item[], Item[], Subject[]];

  const withPaths = subjects.filter((subject) => subject.objectives_total);
  const subjectPaths = await readLists(
    withPaths.map(({ slug }) => ({
      label: "paths of a subject",
      path: `/subjects/${encodeURIComponent(slug)}/objectives`,
      key: "objectives",
    })),
  );
  const known = new Set(objectives.map((path) => path.slug));
  const paths = Object.fromEntries(
    withPaths.map((subject, i) => {
      const slugs = subjectPaths[i]!.map((path) => path.slug);

      if (
        slugs.length !== subject.objectives_total ||
        !slugs.every((slug) => known.has(slug))
      )
        throw new CatalogueError("paths of a subject: changed while reading");

      return [subject.slug, slugs];
    }),
  );

  return {
    file: { guides, objectives, subjects, paths, requests },
    reads,
    requestsFault,
  };
}
