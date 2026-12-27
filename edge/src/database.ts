import type { Database as Generated, Json } from "./database.types";

// PostgreSQL does not report argument or result nullability for table-returning RPCs.
type Api = Generated["app_api"];
type Commands = Api["Functions"];
type Nullable<T, K extends keyof T> = {
  [P in keyof T]: P extends K ? T[P] | null : T[P];
};

// These functions refuse the call or return exactly one row.
type OneRow<K extends keyof Commands> = Commands[K]["Returns"] extends (infer Row)[] ? { Returns: [Row] } : never;

type Named = { author: string | null; byline: string | null };
type Dated = { id: string; number: number; published_at: string; verified_at: string | null };

export type CommunityPage = {
  guides: (Dated & Named & { title: string; summary: string; subjects: string[]; mature: boolean })[];
  more: boolean;
};

// Without access, the summary, the format and the body are null.
export type Article = Named & {
  title: string;
  subjects: string[];
  warnings: string[];
  summary: string | null;
  format: "markdown" | "html" | null;
  body: string | null;
  images: string[];
};

export type Preview =
  | { published: string }
  | {
      article: Article;
      number: number;
      previous_edition: string | null;
      previous_number: number | null;
      request: [id: string, title: string] | null;
      confirmation: string;
    };

type Corrections = {
  community: { Returns: CommunityPage };
  community_edition: { Returns: { access: string; article: Article; history: Dated[] } | null };
  edition_draft: { Returns: string | null };
  find_edition: { Returns: string | null };
  guide_image: { Returns: string | null };
  preview_draft: { Returns: Preview };
  profile: { Returns: Nullable<Commands["profile"]["Returns"][number], "display_name" | "bio">[] };
  my_account: {
    Returns: Nullable<Commands["my_account"]["Returns"][number], "display_name" | "date_of_birth" | "updated_at">[];
  };
  my_drafts: { Returns: Nullable<Commands["my_drafts"]["Returns"][number], "title">[] };
  my_draft: { Returns: Nullable<Commands["my_draft"]["Returns"][number], "title" | "summary" | "body">[] };
  member_status: { Returns: Commands["member_status"]["Returns"] | null };
  save_birth_date: { Args: Nullable<Commands["save_birth_date"]["Args"], "p_date" | "p_expected"> };
  my_profile: { Returns: Nullable<Commands["my_profile"]["Returns"][number], "display_name" | "bio">[] };
  save_profile: { Returns: [Nullable<Commands["save_profile"]["Returns"][number], "display_name" | "bio">] };
  my_activity: {
    Returns: Nullable<Commands["my_activity"]["Returns"][number], "title" | "base_slug" | "variant">[];
  };
  save_board: OneRow<"save_board">;
  board_sharing: {
    Returns: {
      token: string | null;
      invites: {
        id: string;
        account_id: string | null;
        username: string | null;
        display_name: string | null;
        // Only an invitation that was sent to an address has one.
        email: string | null;
      }[];
    } | null;
  };
  change_board_link: { Returns: { token: string | null } };
  search_people: {
    Returns: {
      id: string;
      username: string;
      display_name: string | null;
      avatar: string | null;
    }[];
  };
  shared_boards: {
    Returns: { id: string; name: string; count: number; updated_at: string }[];
  };
  shared_board: { Returns: { name: string; board: Json } | null };
  my_shelf: OneRow<"my_shelf">;
  set_history_consent: OneRow<"set_history_consent">;
  clear_history: OneRow<"clear_history">;
  my_notices: { Args: Nullable<Commands["my_notices"]["Args"], "p_category" | "p_before" | "p_before_id"> };
  read_notices: { Args: Nullable<Commands["read_notices"]["Args"], "p_category"> };
  reader_guide: {
    Args: Nullable<Commands["reader_guide"]["Args"], "p_variant" | "p_variation_id" | "p_edition_id">;
  };
  vote: { Args: Nullable<Commands["vote"]["Args"], "p_direction" | "p_reason" | "p_note" | "p_expected"> };
};

type Functions = {
  [K in keyof Commands]: K extends keyof Corrections
    ? Omit<Commands[K], keyof Corrections[K]> & Corrections[K]
    : Commands[K];
};

export type Database = { app_api: Omit<Api, "Functions"> & { Functions: Functions } };
