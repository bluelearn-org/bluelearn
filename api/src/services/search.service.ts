import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  SearchCollectionResult,
  SearchHit,
  SearchQueryInput,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import { ServiceError } from "../lib/service-error";
import { buildGuideListItems, PUBLISHED_GUIDE_SELECT } from "./guide.service";
import {
  buildObjectiveListItems,
  PUBLISHED_OBJECTIVE_SELECT,
} from "./objective.service";

type DB = SupabaseClient<Database>;
type Collection = "guides" | "objectives";

export async function searchCollections(supabase: DB, input: SearchQueryInput) {
  const collections = new Set<Collection>();
  for (const collection of input.collections) {
    if (collection !== "guides" && collection !== "objectives")
      throw new ServiceError("Unknown search collection", 400);
    collections.add(collection);
  }

  if (collections.has("objectives") && input.filter_by)
    throw new ServiceError("Filters require the guides collection", 400);

  return Object.fromEntries(
    await Promise.all(
      Array.from(collections, async (collection) => [
        collection,
        await searchCollection(supabase, collection, input),
      ])
    )
  );
}

async function searchCollection(
  supabase: DB,
  collection: Collection,
  input: SearchQueryInput
): Promise<SearchCollectionResult> {
  const { data, error, status } = await supabase
    .rpc("search_published_content", {
      p_collection: collection,
      p_query: input.q,
      p_page: input.page,
      p_per_page: input.per_page,
      p_knowledge_type: input.filter_by,
    })
    .single();

  if (error) {
    console.error("Search query failed", collection, error.code);
    if (!status) throw new ServiceError("Search is unavailable", 503);
    throw new ServiceError("Search failed", 500);
  }

  const { found, ids } = data;
  const hits: SearchHit[] = [];
  if (ids.length > 0) {
    const cards = await loadSearchCards(supabase, collection, ids);
    const cardsById = new Map(cards.map((card) => [card.id, card]));
    // The card read may drop an item archived after the search query.
    for (const id of ids) {
      const document = cardsById.get(id);
      if (document) hits.push({ document });
    }
  }

  return {
    found,
    page: input.page,
    hits,
  };
}

async function loadSearchCards(
  supabase: DB,
  collection: Collection,
  ids: string[]
) {
  if (collection === "guides") {
    const { data, error } = await supabase
      .from("published_guides")
      .select(PUBLISHED_GUIDE_SELECT)
      .in("id", ids)
      .not("base_slug", "is", null)
      .not("title", "is", null);

    if (error) {
      console.error("Search card read failed", collection, error.code);
      throw new ServiceError("Failed to load search results", 500);
    }
    return buildGuideListItems(supabase, data);
  }

  const { data, error } = await supabase
    .from("objectives")
    .select(PUBLISHED_OBJECTIVE_SELECT)
    .in("id", ids)
    .eq("status", "published")
    .eq("current.status", "published")
    .not("slug", "is", null);

  if (error) {
    console.error("Search card read failed", collection, error.code);
    throw new ServiceError("Failed to load search results", 500);
  }
  return buildObjectiveListItems(
    supabase,
    data.filter((row) => row.current?.title != null)
  );
}
