import type { Database } from "../database.types";

type CaseType = Database["public"]["Enums"]["case_type"];

// The RPC draws up to this many eligible verifiers. A split pair can gain a
// third reviewer on the next sweep.
export const PANEL_POLICY_DEFAULTS: Record<CaseType, number> = {
  guide_publish: 3,
  guide_edit: 3,

  // Official panels seat every eligible admin, so the RPC ignores these.
  official_publish: 3,
  official_edit: 3,
};
