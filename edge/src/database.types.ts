export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  app_api: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      board_sharing: { Args: { p_id: string }; Returns: Json }
      catalogue_file: { Args: { p_digest?: string }; Returns: Json }
      change_board_link: {
        Args: { p_action: string; p_id: string }
        Returns: Json
      }
      choose_answer: {
        Args: { p_edition_id: string; p_request_id: string }
        Returns: undefined
      }
      choose_username: { Args: { p_username: string }; Returns: undefined }
      claim_review: { Args: { p_id: string }; Returns: undefined }
      clear_history: {
        Args: { p_id?: number; p_version: number }
        Returns: {
          enabled: boolean
          epoch: number
          version: number
        }[]
      }
      community: { Args: { p_author?: string; p_page?: number }; Returns: Json }
      community_edition: {
        Args: { p_confirmed?: boolean; p_id: string }
        Returns: Json
      }
      community_file: { Args: never; Returns: Json }
      create_request: {
        Args: { p_summary: string; p_title: string }
        Returns: string
      }
      decide_review: {
        Args: {
          p_decision: string
          p_id: string
          p_next: string[]
          p_note: string
          p_prerequisites: string[]
        }
        Returns: undefined
      }
      delete_account: { Args: never; Returns: undefined }
      delete_board: {
        Args: { p_id: string; p_version: number }
        Returns: undefined
      }
      delete_drafts: { Args: { p_drafts: Json }; Returns: string[] }
      edition_draft: { Args: { p_id: string }; Returns: string }
      find_edition: {
        Args: { p_revision: string; p_slug: string; p_variant: string }
        Returns: string
      }
      follow_subject: { Args: { p_slug: string }; Returns: undefined }
      guide: { Args: { p_slug: string }; Returns: Json }
      guide_image: {
        Args: { p_confirmed?: boolean; p_name: string; p_parent_id: string }
        Returns: string
      }
      guide_variant: {
        Args: { p_slug: string; p_variant: string }
        Returns: Json
      }
      guide_variants: {
        Args: { p_limit: number; p_page: number; p_slug: string }
        Returns: Json
      }
      guide_walkthrough: { Args: { p_slug: string }; Returns: Json }
      invite_board: {
        Args: { p_account_id?: string; p_email?: string; p_id: string }
        Returns: undefined
      }
      map_edges: { Args: never; Returns: Json }
      member_status: { Args: { p_account_id: string }; Returns: string }
      my_account: {
        Args: never
        Returns: {
          date_of_birth: string
          display_name: string
          id: string
          roles: string[]
          status: string
          updated_at: string
          username: string
        }[]
      }
      my_activity: {
        Args: { p_before?: string; p_id?: string; p_kind?: string }
        Returns: {
          at: string
          base_slug: string
          id: string
          kind: string
          status: string
          title: string
          variant: string
        }[]
      }
      my_board: {
        Args: { p_id: string }
        Returns: {
          board: Json
          id: string
          name: string
          updated_at: string
          version: number
        }[]
      }
      my_boards: {
        Args: never
        Returns: {
          id: string
          name: string
          node_count: number
          updated_at: string
          version: number
        }[]
      }
      my_draft: {
        Args: { p_id: string }
        Returns: {
          body: string
          created_at: string
          details: Json
          guide_base_id: string
          guide_id: string
          id: string
          summary: string
          title: string
          updated_at: string
          version: number
          warnings: string[]
        }[]
      }
      my_drafts: {
        Args: never
        Returns: {
          id: string
          title: string
          updated_at: string
          version: number
        }[]
      }
      my_follows: {
        Args: never
        Returns: {
          following: boolean
          name: string
          slug: string
        }[]
      }
      my_notice_preferences: {
        Args: never
        Returns: {
          enabled: boolean
          type: string
        }[]
      }
      my_notices: {
        Args: {
          p_before?: string
          p_before_id?: string
          p_category?: string
          p_unread?: boolean
        }
        Returns: Json
      }
      my_profile: {
        Args: never
        Returns: {
          bio: string
          community_guides: number
          contributions: number
          created_at: string
          display_name: string
          downvotes: number
          roles: string[]
          updated_at: string
          upvotes: number
          username: string
          verifications: number
        }[]
      }
      my_shelf: {
        Args: { p_confirmed?: boolean }
        Returns: {
          enabled: boolean
          epoch: number
          history: Json
          saved: Json
          version: number
        }[]
      }
      my_unread_count: { Args: never; Returns: number }
      path: { Args: { p_slug: string }; Returns: Json }
      path_contributors: { Args: { p_slug: string }; Returns: Json }
      path_revisions: {
        Args: { p_limit: number; p_page: number; p_slug: string }
        Returns: Json
      }
      prepare_deletion: { Args: never; Returns: string[] }
      my_submissions: { Args: never; Returns: Json }
      preview_draft: {
        Args: { p_id: string; p_version: number }
        Returns: Json
      }
      profile: {
        Args: { p_username: string }
        Returns: {
          bio: string
          created_at: string
          display_name: string
          id: string
          username: string
        }[]
      }
      profile_page: { Args: { p_username: string }; Returns: Json }
      public_image: { Args: { p_key: string }; Returns: boolean }
      publish_draft: {
        Args: {
          p_confirmation: string
          p_id: string
          p_public_for_all: boolean
          p_version: number
        }
        Returns: string
      }
      read_notice: {
        Args: { p_id: string; p_occurred_at: string }
        Returns: undefined
      }
      read_notices: {
        Args: { p_category?: string; p_through: string }
        Returns: undefined
      }
      reader_guide: {
        Args: {
          p_edition_id?: string
          p_slug: string
          p_variant?: string
          p_variation_id?: string
        }
        Returns: Json
      }
      reader_guides: { Args: never; Returns: Json }
      review_detail: { Args: { p_id: string }; Returns: Json }
      review_queue: { Args: never; Returns: Json }
      reader_status: {
        Args: {
          p_confirmed?: boolean
          p_edition_id: string
          p_variation_id: string
        }
        Returns: Json
      }
      record_visit: { Args: { p_epoch: number; p_item: Json }; Returns: number }
      remove_board_invite: {
        Args: { p_id: string; p_invite: string }
        Returns: undefined
      }
      remove_place: { Args: { p_id: number }; Returns: undefined }
      request_board: { Args: never; Returns: Json }
      save_birth_date: {
        Args: { p_date: string; p_expected: string }
        Returns: string
      }
      save_board: {
        Args: {
          p_board?: Json
          p_id: string
          p_name?: string
          p_version: number
        }
        Returns: {
          id: string
          name: string
          node_count: number
          updated_at: string
          version: number
        }[]
      }
      save_draft: {
        Args: { p_draft: Json; p_id: string; p_version: number }
        Returns: {
          id: string
          updated_at: string
          version: number
        }[]
      }
      save_place: { Args: { p_item: Json }; Returns: number }
      save_profile: {
        Args: { p_changes: Json; p_expected: string }
        Returns: {
          bio: string
          created_at: string
          display_name: string
          updated_at: string
          username: string
        }[]
      }
      search_people: { Args: { p_q: string }; Returns: Json }
      set_history_consent: {
        Args: { p_enabled: boolean; p_epoch: number }
        Returns: {
          enabled: boolean
          epoch: number
          version: number
        }[]
      }
      set_notice_preference: {
        Args: { p_enabled: boolean; p_type: string }
        Returns: undefined
      }
      shared_board: {
        Args: { p_id?: string; p_token?: string }
        Returns: Json
      }
      shared_boards: { Args: never; Returns: Json }
      submit_draft: {
        Args: {
          p_confirmation: string
          p_id: string
          p_next: string[]
          p_prerequisites: string[]
          p_public_for_all: boolean
          p_standards_checked: boolean
          p_version: number
        }
        Returns: string
      }
      unfollow_subject: { Args: { p_slug: string }; Returns: undefined }
      username_taken: { Args: { p_username: string }; Returns: boolean }
      verify_edition: {
        Args: { p_id: string; p_standards_checked: boolean }
        Returns: undefined
      }
      vote: {
        Args: {
          p_confirmed: boolean
          p_direction: string
          p_edition_id: string
          p_expected: string
          p_note: string
          p_reason: string
          p_variation_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  app_api: {
    Enums: {},
  },
} as const

