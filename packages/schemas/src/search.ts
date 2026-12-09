import { z } from "zod";

// GET /search query params. Which collection names are valid is decided by
// the API's collection registry (search.service.ts), not here.
export const searchQuerySchema = z.strictObject({
  q: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .refine((q) => !q.includes("\0")),
  // Comma-separated collection names, e.g. "guides" or "guides,objectives".
  collections: z
    .string()
    .trim()
    .max(32)
    .default("guides,objectives")
    .transform((s) => s.split(",").map((c) => c.trim())),
  filter_by: z
    .string()
    .trim()
    .regex(
      /^knowledge_type:=(theoretical|practical)$/,
      "Unsupported filter_by expression"
    )
    .transform((filter) => filter.slice("knowledge_type:=".length))
    .optional(),
  page: z.coerce.number().int().min(1).max(2147483647).default(1),
  per_page: z.coerce.number().int().min(1).max(50).default(10),
});

export const searchHitSchema = z.object({
  document: z.record(z.string(), z.unknown()),
  highlights: z.array(z.record(z.string(), z.unknown())).optional(),
});

export const searchCollectionResultSchema = z.object({
  found: z.number().int(),
  page: z.number().int(),
  hits: z.array(searchHitSchema),
});

export const searchResponseSchema = z.strictObject({
  results: z.record(z.string(), searchCollectionResultSchema),
});

export type SearchQueryInput = z.infer<typeof searchQuerySchema>;
export type SearchHit = z.infer<typeof searchHitSchema>;
export type SearchCollectionResult = z.infer<
  typeof searchCollectionResultSchema
>;
