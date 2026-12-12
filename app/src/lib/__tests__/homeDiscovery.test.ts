import { describe, expect, it } from "vitest";
import { featuredPaths, recommendations } from "../homeDiscovery";
import type { GuideListItem, ObjectiveListItem } from "@bluelearn/schemas";

function guide(
  slug: string,
  minutes: number,
  ...subjects: Array<string>
): GuideListItem {
  return {
    id: slug,
    title: slug,
    slug,
    duration_minutes: minutes,
    tags: subjects.map((name) => ({ slug: name, name })),
    knowledge_type: "practical",
    summary: null,
    status: "published",
    author: null,
    created_at: "2026-12-12T00:00:00Z",
    is_official: false,
  };
}

function path(slug: string): ObjectiveListItem {
  return {
    id: slug,
    title: slug,
    slug,
    duration_minutes: 12,
    guides_total: 3,
    created_at: "2026-12-12T00:00:00Z",
    curator: null,
    summary: null,
    featured_sub_objective: [
      { slug: "setup", title: "Setup", position: 1 },
      { slug: null, title: "Pending", position: 2 },
      { slug: "finish", title: "Finish", position: 3 },
    ],
  };
}

describe("daily paths", () => {
  it("rotates across the page boundary and does not jump over a missing prerequisite", () => {
    const catalog = ["a", "b", "c", "d", "e"].map(path);
    const today = featuredPaths(catalog, 4);

    expect(today.map((item) => item.slug)).toEqual(["e", "a", "b", "c"]);
    expect(today[0].steps.map((step) => step.slug)).toEqual(["setup"]);
    expect(featuredPaths(catalog, 5)[0].slug).toBe("a");
  });

  it("keeps a single usable path without padding the carousel", () => {
    const catalog = [
      { ...path("missing"), slug: null },
      { ...path("empty"), guides_total: 0 },
      path("only"),
    ];

    expect(featuredPaths(catalog, 12).map((item) => item.slug)).toEqual([
      "only",
    ]);
    expect(featuredPaths([], 12)).toEqual([]);
  });
});

describe("guide recommendations", () => {
  it("keeps the latest readable guide and prefers new subjects, including secondary tags", () => {
    const catalog = [
      { ...guide("broken", 1), title: null },
      guide("latest", 7, "math"),
      guide("repeat", 2, "math"),
      guide("long", 6, "art"),
      guide("short", 5, "math", "music"),
      guide("another", 3, "music"),
    ];

    expect(recommendations(catalog, 0)).toMatchObject([
      { slug: "latest", subject: "math" },
      { slug: "short", subject: "music" },
      { slug: "long", subject: "art" },
    ]);
    expect(recommendations(catalog, 4)[1].slug).toBe("another");
  });

  it("never pads a small shelf with duplicate links or calls a long read short", () => {
    const catalog = [guide("one", 7), guide("one", 4), guide("two", 8)];

    expect(recommendations(catalog, 3)).toMatchObject([
      { slug: "one" },
      { slug: "two", label: "Something different" },
    ]);
    expect(recommendations([], 3)).toEqual([]);
  });
});
