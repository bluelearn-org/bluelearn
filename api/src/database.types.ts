export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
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
  public: {
    Tables: {
      disclaimers: {
        Row: {
          description: string | null
          id: string
          label: string
          slug: string
        }
        Insert: {
          description?: string | null
          id?: string
          label: string
          slug: string
        }
        Update: {
          description?: string | null
          id?: string
          label?: string
          slug?: string
        }
        Relationships: []
      }
      guide_bases: {
        Row: {
          canonical_guide_id: string | null
          created_at: string
          forked_from_guide_base_id: string | null
          id: string
          is_official: boolean
          knowledge_type: Database["public"]["Enums"]["knowledge_type"]
          slug: string | null
          status: Database["public"]["Enums"]["node_status"]
          updated_at: string
        }
        Insert: {
          canonical_guide_id?: string | null
          created_at?: string
          forked_from_guide_base_id?: string | null
          id?: string
          is_official?: boolean
          knowledge_type: Database["public"]["Enums"]["knowledge_type"]
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Update: {
          canonical_guide_id?: string | null
          created_at?: string
          forked_from_guide_base_id?: string | null
          id?: string
          is_official?: boolean
          knowledge_type?: Database["public"]["Enums"]["knowledge_type"]
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_bases_canonical_guide_id_fkey"
            columns: ["canonical_guide_id", "id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id", "guide_base_id"]
          },
          {
            foreignKeyName: "guide_bases_forked_from_guide_base_id_fkey"
            columns: ["forked_from_guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_bases_forked_from_guide_base_id_fkey"
            columns: ["forked_from_guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
        ]
      }
      guide_disclaimers: {
        Row: {
          disclaimer_id: string
          guide_id: string
        }
        Insert: {
          disclaimer_id: string
          guide_id: string
        }
        Update: {
          disclaimer_id?: string
          guide_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_disclaimers_disclaimer_id_fkey"
            columns: ["disclaimer_id"]
            isOneToOne: false
            referencedRelation: "disclaimers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_disclaimers_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_disclaimers_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["guide_id"]
          },
        ]
      }
      guide_edges: {
        Row: {
          created_at: string
          edge_type: Database["public"]["Enums"]["edge_type"]
          from_guide_base_id: string
          id: string
          is_suspended: boolean
          to_guide_base_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          edge_type: Database["public"]["Enums"]["edge_type"]
          from_guide_base_id: string
          id?: string
          is_suspended?: boolean
          to_guide_base_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          edge_type?: Database["public"]["Enums"]["edge_type"]
          from_guide_base_id?: string
          id?: string
          is_suspended?: boolean
          to_guide_base_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_edges_from_guide_base_id_fkey"
            columns: ["from_guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_edges_from_guide_base_id_fkey"
            columns: ["from_guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_edges_to_guide_base_id_fkey"
            columns: ["to_guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_edges_to_guide_base_id_fkey"
            columns: ["to_guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
        ]
      }
      guide_review_cases: {
        Row: {
          case_id: string
          guide_revision_id: string
        }
        Insert: {
          case_id: string
          guide_revision_id: string
        }
        Update: {
          case_id?: string
          guide_revision_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_review_cases_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: true
            referencedRelation: "review_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_review_cases_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_review_cases_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      guide_revision_disclaimers: {
        Row: {
          disclaimer_id: string
          guide_revision_id: string
        }
        Insert: {
          disclaimer_id: string
          guide_revision_id: string
        }
        Update: {
          disclaimer_id?: string
          guide_revision_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_revision_disclaimers_disclaimer_id_fkey"
            columns: ["disclaimer_id"]
            isOneToOne: false
            referencedRelation: "disclaimers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revision_disclaimers_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revision_disclaimers_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      guide_revision_subjects: {
        Row: {
          guide_revision_id: string
          subject_id: string
        }
        Insert: {
          guide_revision_id: string
          subject_id: string
        }
        Update: {
          guide_revision_id?: string
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guide_revision_subjects_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revision_subjects_guide_revision_id_fkey"
            columns: ["guide_revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
          {
            foreignKeyName: "guide_revision_subjects_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      guide_revisions: {
        Row: {
          approved_at: string | null
          author_id: string | null
          body: string | null
          change_summary: string | null
          created_at: string
          guide_id: string
          id: string
          is_purged: boolean
          revised_from_revision_id: string | null
          status: Database["public"]["Enums"]["revision_status"]
          summary: string | null
          title: string | null
          updated_at: string
          word_count: number
        }
        Insert: {
          approved_at?: string | null
          author_id?: string | null
          body?: string | null
          change_summary?: string | null
          created_at?: string
          guide_id: string
          id?: string
          is_purged?: boolean
          revised_from_revision_id?: string | null
          status?: Database["public"]["Enums"]["revision_status"]
          summary?: string | null
          title?: string | null
          updated_at?: string
          word_count?: number
        }
        Update: {
          approved_at?: string | null
          author_id?: string | null
          body?: string | null
          change_summary?: string | null
          created_at?: string
          guide_id?: string
          id?: string
          is_purged?: boolean
          revised_from_revision_id?: string | null
          status?: Database["public"]["Enums"]["revision_status"]
          summary?: string | null
          title?: string | null
          updated_at?: string
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "guide_revisions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revisions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revisions_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revisions_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["guide_id"]
          },
          {
            foreignKeyName: "guide_revisions_revised_from_revision_id_fkey"
            columns: ["revised_from_revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guide_revisions_revised_from_revision_id_fkey"
            columns: ["revised_from_revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      guides: {
        Row: {
          author_id: string | null
          created_at: string
          current_revision_id: string | null
          guide_base_id: string
          id: string
          slug: string | null
          status: Database["public"]["Enums"]["node_status"]
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          created_at?: string
          current_revision_id?: string | null
          guide_base_id: string
          id?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          created_at?: string
          current_revision_id?: string | null
          guide_base_id?: string
          id?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guides_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guides_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guides_current_revision_id_fkey"
            columns: ["current_revision_id", "id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id", "guide_id"]
          },
          {
            foreignKeyName: "guides_guide_base_id_fkey"
            columns: ["guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guides_guide_base_id_fkey"
            columns: ["guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
        ]
      }
      media_assets: {
        Row: {
          created_at: string
          id: string
          storage_key: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          storage_key: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          storage_key?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "media_assets_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_assets_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          channel: Database["public"]["Enums"]["notification_channel"]
          enabled: boolean
          type: string
          user_id: string
        }
        Insert: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          enabled: boolean
          type: string
          user_id: string
        }
        Update: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          enabled?: boolean
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_type_fkey"
            columns: ["type"]
            isOneToOne: false
            referencedRelation: "notification_types"
            referencedColumns: ["type"]
          },
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_types: {
        Row: {
          category: Database["public"]["Enums"]["notification_category"]
          default_enabled: boolean
          type: string
        }
        Insert: {
          category: Database["public"]["Enums"]["notification_category"]
          default_enabled: boolean
          type: string
        }
        Update: {
          category?: Database["public"]["Enums"]["notification_category"]
          default_enabled?: boolean
          type?: string
        }
        Relationships: []
      }
      notification_vote_tallies: {
        Row: {
          author_id: string
          feedback: Json
          guide_id: string
          notified_total: number
          started_at: string
          total: number
          type: string
        }
        Insert: {
          author_id: string
          feedback?: Json
          guide_id: string
          notified_total?: number
          started_at?: string
          total?: number
          type: string
        }
        Update: {
          author_id?: string
          feedback?: Json
          guide_id?: string
          notified_total?: number
          started_at?: string
          total?: number
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_vote_tallies_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_vote_tallies_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_vote_tallies_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_vote_tallies_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["guide_id"]
          },
          {
            foreignKeyName: "notification_vote_tallies_type_fkey"
            columns: ["type"]
            isOneToOne: false
            referencedRelation: "notification_types"
            referencedColumns: ["type"]
          },
        ]
      }
      notification_voters: {
        Row: {
          author_id: string
          guide_id: string
          type: string
          voter_id: string
        }
        Insert: {
          author_id: string
          guide_id: string
          type: string
          voter_id: string
        }
        Update: {
          author_id?: string
          guide_id?: string
          type?: string
          voter_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_voters_author_id_guide_id_type_fkey"
            columns: ["author_id", "guide_id", "type"]
            isOneToOne: false
            referencedRelation: "notification_vote_tallies"
            referencedColumns: ["author_id", "guide_id", "type"]
          },
          {
            foreignKeyName: "notification_voters_voter_id_fkey"
            columns: ["voter_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_voters_voter_id_fkey"
            columns: ["voter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor_id: string | null
          data: Json
          group_count: number
          group_key: string | null
          id: string
          occurred_at: string
          read_at: string | null
          recipient_id: string
          type: string
        }
        Insert: {
          actor_id?: string | null
          data?: Json
          group_count?: number
          group_key?: string | null
          id?: string
          occurred_at?: string
          read_at?: string | null
          recipient_id: string
          type: string
        }
        Update: {
          actor_id?: string | null
          data?: Json
          group_count?: number
          group_key?: string | null
          id?: string
          occurred_at?: string
          read_at?: string | null
          recipient_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_type_fkey"
            columns: ["type"]
            isOneToOne: false
            referencedRelation: "notification_types"
            referencedColumns: ["type"]
          },
        ]
      }
      objective_revision_edges: {
        Row: {
          from_node_id: string
          revision_id: string
          to_node_id: string
        }
        Insert: {
          from_node_id: string
          revision_id: string
          to_node_id: string
        }
        Update: {
          from_node_id?: string
          revision_id?: string
          to_node_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "objective_revision_edges_from_is_node"
            columns: ["from_node_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revision_nodes"
            referencedColumns: ["id", "revision_id"]
          },
          {
            foreignKeyName: "objective_revision_edges_to_is_node"
            columns: ["to_node_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revision_nodes"
            referencedColumns: ["id", "revision_id"]
          },
        ]
      }
      objective_revision_node_orders: {
        Row: {
          node_id: string
          position: number
          revision_id: string
          target_node_id: string
        }
        Insert: {
          node_id: string
          position: number
          revision_id: string
          target_node_id: string
        }
        Update: {
          node_id?: string
          position?: number
          revision_id?: string
          target_node_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "objective_revision_node_orders_node_is_node"
            columns: ["node_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revision_nodes"
            referencedColumns: ["id", "revision_id"]
          },
          {
            foreignKeyName: "objective_revision_node_orders_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objective_revision_node_orders_target_is_node"
            columns: ["target_node_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revision_nodes"
            referencedColumns: ["id", "revision_id"]
          },
        ]
      }
      objective_revision_nodes: {
        Row: {
          guide_base_id: string | null
          guide_id: string | null
          id: string
          is_featured: boolean
          is_included: boolean
          is_target: boolean
          note: string | null
          request_id: string | null
          revision_id: string
          summary: string | null
          target_position: number | null
          title: string | null
        }
        Insert: {
          guide_base_id?: string | null
          guide_id?: string | null
          id?: string
          is_featured?: boolean
          is_included?: boolean
          is_target?: boolean
          note?: string | null
          request_id?: string | null
          revision_id: string
          summary?: string | null
          target_position?: number | null
          title?: string | null
        }
        Update: {
          guide_base_id?: string | null
          guide_id?: string | null
          id?: string
          is_featured?: boolean
          is_included?: boolean
          is_target?: boolean
          note?: string | null
          request_id?: string | null
          revision_id?: string
          summary?: string | null
          target_position?: number | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_path_revision_nodes_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_path_revision_nodes_variant_of_base"
            columns: ["guide_id", "guide_base_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id", "guide_base_id"]
          },
          {
            foreignKeyName: "objective_revision_nodes_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "requests"
            referencedColumns: ["id"]
          },
        ]
      }
      objective_revision_subjects: {
        Row: {
          objective_revision_id: string
          subject_id: string
        }
        Insert: {
          objective_revision_id: string
          subject_id: string
        }
        Update: {
          objective_revision_id?: string
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "objective_revision_subjects_objective_revision_id_fkey"
            columns: ["objective_revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objective_revision_subjects_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      objective_revisions: {
        Row: {
          author_id: string | null
          based_on_revision_id: string | null
          change_summary: string | null
          created_at: string
          id: string
          objective_id: string
          published_at: string | null
          status: Database["public"]["Enums"]["objective_revision_status"]
          summary: string | null
          title: string | null
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          based_on_revision_id?: string | null
          change_summary?: string | null
          created_at?: string
          id?: string
          objective_id: string
          published_at?: string | null
          status?: Database["public"]["Enums"]["objective_revision_status"]
          summary?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          based_on_revision_id?: string | null
          change_summary?: string | null
          created_at?: string
          id?: string
          objective_id?: string
          published_at?: string | null
          status?: Database["public"]["Enums"]["objective_revision_status"]
          summary?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_path_revisions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_path_revisions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objective_revisions_based_on_revision_id_fkey"
            columns: ["based_on_revision_id"]
            isOneToOne: false
            referencedRelation: "objective_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objective_revisions_objective_id_fkey"
            columns: ["objective_id"]
            isOneToOne: false
            referencedRelation: "objectives"
            referencedColumns: ["id"]
          },
        ]
      }
      objectives: {
        Row: {
          created_at: string
          created_by: string | null
          current_revision_id: string | null
          id: string
          slug: string | null
          status: Database["public"]["Enums"]["node_status"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          current_revision_id?: string | null
          id?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          current_revision_id?: string | null
          id?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["node_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "objectives_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objectives_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objectives_current_revision_id_fkey"
            columns: ["current_revision_id", "id"]
            isOneToOne: false
            referencedRelation: "objective_revisions"
            referencedColumns: ["id", "objective_id"]
          },
        ]
      }
      panel_members: {
        Row: {
          assigned_at: string
          expires_at: string | null
          id: string
          member_id: string | null
          panel_id: string
          status: Database["public"]["Enums"]["seat_status"]
        }
        Insert: {
          assigned_at?: string
          expires_at?: string | null
          id?: string
          member_id?: string | null
          panel_id: string
          status?: Database["public"]["Enums"]["seat_status"]
        }
        Update: {
          assigned_at?: string
          expires_at?: string | null
          id?: string
          member_id?: string | null
          panel_id?: string
          status?: Database["public"]["Enums"]["seat_status"]
        }
        Relationships: [
          {
            foreignKeyName: "panel_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "panel_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "panel_members_panel_id_fkey"
            columns: ["panel_id"]
            isOneToOne: false
            referencedRelation: "review_panels"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          bio: string | null
          created_at: string
          display_name: string | null
          id: string
          is_suspended: boolean
          updated_at: string
          username: string
        }
        Insert: {
          bio?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          is_suspended?: boolean
          updated_at?: string
          username: string
        }
        Update: {
          bio?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          is_suspended?: boolean
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      request_claims: {
        Row: {
          created_at: string
          guide_base_id: string
          todo_id: string
        }
        Insert: {
          created_at?: string
          guide_base_id: string
          todo_id: string
        }
        Update: {
          created_at?: string
          guide_base_id?: string
          todo_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "request_claims_guide_base_id_fkey"
            columns: ["guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "request_claims_guide_base_id_fkey"
            columns: ["guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "request_claims_todo_id_fkey"
            columns: ["todo_id"]
            isOneToOne: false
            referencedRelation: "requests"
            referencedColumns: ["id"]
          },
        ]
      }
      requests: {
        Row: {
          created_at: string
          dependent_guide_base_id: string | null
          id: string
          objective_id: string | null
          resolved_guide_base_id: string | null
          status: Database["public"]["Enums"]["todo_status"]
          summary: string
          title: string
        }
        Insert: {
          created_at?: string
          dependent_guide_base_id?: string | null
          id?: string
          objective_id?: string | null
          resolved_guide_base_id?: string | null
          status?: Database["public"]["Enums"]["todo_status"]
          summary: string
          title: string
        }
        Update: {
          created_at?: string
          dependent_guide_base_id?: string | null
          id?: string
          objective_id?: string | null
          resolved_guide_base_id?: string | null
          status?: Database["public"]["Enums"]["todo_status"]
          summary?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "requests_dependent_guide_base_id_fkey"
            columns: ["dependent_guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "requests_dependent_guide_base_id_fkey"
            columns: ["dependent_guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "requests_objective_id_fkey"
            columns: ["objective_id"]
            isOneToOne: false
            referencedRelation: "objectives"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "requests_resolved_guide_base_id_fkey"
            columns: ["resolved_guide_base_id"]
            isOneToOne: false
            referencedRelation: "guide_bases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "requests_resolved_guide_base_id_fkey"
            columns: ["resolved_guide_base_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["id"]
          },
        ]
      }
      review_cases: {
        Row: {
          case_type: Database["public"]["Enums"]["case_type"]
          created_at: string
          created_by: string | null
          id: string
          status: Database["public"]["Enums"]["case_status"]
          time_limit: string | null
          updated_at: string
        }
        Insert: {
          case_type: Database["public"]["Enums"]["case_type"]
          created_at?: string
          created_by?: string | null
          id?: string
          status?: Database["public"]["Enums"]["case_status"]
          time_limit?: string | null
          updated_at?: string
        }
        Update: {
          case_type?: Database["public"]["Enums"]["case_type"]
          created_at?: string
          created_by?: string | null
          id?: string
          status?: Database["public"]["Enums"]["case_status"]
          time_limit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_cases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_cases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      review_deadline_notifications: {
        Row: {
          expires_at: string
          member_id: string
          seat_id: string
        }
        Insert: {
          expires_at: string
          member_id: string
          seat_id: string
        }
        Update: {
          expires_at?: string
          member_id?: string
          seat_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_deadline_notifications_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_deadline_notifications_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_deadline_notifications_seat_id_fkey"
            columns: ["seat_id"]
            isOneToOne: false
            referencedRelation: "panel_members"
            referencedColumns: ["id"]
          },
        ]
      }
      review_decision_reasons: {
        Row: {
          decision_id: string
          reason: Database["public"]["Enums"]["decision_reason"]
        }
        Insert: {
          decision_id: string
          reason: Database["public"]["Enums"]["decision_reason"]
        }
        Update: {
          decision_id?: string
          reason?: Database["public"]["Enums"]["decision_reason"]
        }
        Relationships: [
          {
            foreignKeyName: "review_decision_reasons_decision_id_fkey"
            columns: ["decision_id"]
            isOneToOne: false
            referencedRelation: "review_decisions"
            referencedColumns: ["id"]
          },
        ]
      }
      review_decisions: {
        Row: {
          created_at: string
          decision: Database["public"]["Enums"]["review_outcome"]
          id: string
          notes: string | null
          panel_member_id: string
        }
        Insert: {
          created_at?: string
          decision: Database["public"]["Enums"]["review_outcome"]
          id?: string
          notes?: string | null
          panel_member_id: string
        }
        Update: {
          created_at?: string
          decision?: Database["public"]["Enums"]["review_outcome"]
          id?: string
          notes?: string | null
          panel_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_decisions_panel_member_id_fkey"
            columns: ["panel_member_id"]
            isOneToOne: true
            referencedRelation: "panel_members"
            referencedColumns: ["id"]
          },
        ]
      }
      review_panels: {
        Row: {
          case_id: string
          closed_at: string | null
          id: string
          opened_at: string
          outcome: Database["public"]["Enums"]["review_outcome"] | null
          target_seat_count: number
        }
        Insert: {
          case_id: string
          closed_at?: string | null
          id?: string
          opened_at?: string
          outcome?: Database["public"]["Enums"]["review_outcome"] | null
          target_seat_count: number
        }
        Update: {
          case_id?: string
          closed_at?: string | null
          id?: string
          opened_at?: string
          outcome?: Database["public"]["Enums"]["review_outcome"] | null
          target_seat_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "review_panels_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "review_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      review_suggestions: {
        Row: {
          applied_revision_id: string | null
          author_id: string | null
          block_index: number
          block_length: number
          case_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          id: string
          note: string | null
          proposed: string
          quote: string
          revision_id: string
          source_end: number
          source_start: number
          source_text: string
          status: Database["public"]["Enums"]["review_suggestion_status"]
        }
        Insert: {
          applied_revision_id?: string | null
          author_id?: string | null
          block_index: number
          block_length: number
          case_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          note?: string | null
          proposed: string
          quote: string
          revision_id: string
          source_end: number
          source_start: number
          source_text: string
          status?: Database["public"]["Enums"]["review_suggestion_status"]
        }
        Update: {
          applied_revision_id?: string | null
          author_id?: string | null
          block_index?: number
          block_length?: number
          case_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          note?: string | null
          proposed?: string
          quote?: string
          revision_id?: string
          source_end?: number
          source_start?: number
          source_text?: string
          status?: Database["public"]["Enums"]["review_suggestion_status"]
        }
        Relationships: [
          {
            foreignKeyName: "review_suggestions_applied_revision_id_fkey"
            columns: ["applied_revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_applied_revision_id_fkey"
            columns: ["applied_revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
          {
            foreignKeyName: "review_suggestions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "review_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestions_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      review_thread_replies: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          deleted_at: string | null
          edited_at: string | null
          id: string
          thread_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          thread_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_thread_replies_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_thread_replies_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_thread_replies_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "review_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      review_threads: {
        Row: {
          anchor_kind: Database["public"]["Enums"]["review_anchor_kind"]
          author_id: string | null
          body: string
          case_id: string
          created_at: string
          deleted_at: string | null
          edited_at: string | null
          end_block: number
          end_offset: number
          id: string
          quote: string
          revision_id: string
          source_end: number | null
          source_start: number | null
          source_text: string | null
          start_block: number
          start_offset: number
        }
        Insert: {
          anchor_kind: Database["public"]["Enums"]["review_anchor_kind"]
          author_id?: string | null
          body: string
          case_id: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          end_block: number
          end_offset: number
          id?: string
          quote: string
          revision_id: string
          source_end?: number | null
          source_start?: number | null
          source_text?: string | null
          start_block: number
          start_offset: number
        }
        Update: {
          anchor_kind?: Database["public"]["Enums"]["review_anchor_kind"]
          author_id?: string | null
          body?: string
          case_id?: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          end_block?: number
          end_offset?: number
          id?: string
          quote?: string
          revision_id?: string
          source_end?: number | null
          source_start?: number | null
          source_text?: string | null
          start_block?: number
          start_offset?: number
        }
        Relationships: [
          {
            foreignKeyName: "review_threads_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_threads_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_threads_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "review_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_threads_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_threads_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      revision_assets: {
        Row: {
          asset_id: string
          revision_id: string
        }
        Insert: {
          asset_id: string
          revision_id: string
        }
        Update: {
          asset_id?: string
          revision_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "revision_assets_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "media_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revision_assets_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "guide_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revision_assets_revision_id_fkey"
            columns: ["revision_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["revision_id"]
          },
        ]
      }
      subject_follows: {
        Row: {
          subject_id: string
          user_id: string
        }
        Insert: {
          subject_id: string
          user_id: string
        }
        Update: {
          subject_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subject_follows_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subject_follows_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subject_follows_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subjects: {
        Row: {
          created_at: string
          creator_id: string | null
          id: string
          name: string
          slug: string | null
          status: Database["public"]["Enums"]["subject_status"]
          summary: string | null
        }
        Insert: {
          created_at?: string
          creator_id?: string | null
          id?: string
          name: string
          slug?: string | null
          status?: Database["public"]["Enums"]["subject_status"]
          summary?: string | null
        }
        Update: {
          created_at?: string
          creator_id?: string | null
          id?: string
          name?: string
          slug?: string | null
          status?: Database["public"]["Enums"]["subject_status"]
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subjects_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subjects_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          granted_at: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          granted_at?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          granted_at?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_statuses: {
        Row: {
          status: Database["public"]["Enums"]["user_status"]
          updated_at: string | null
          user_id: string
        }
        Insert: {
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string | null
          user_id: string
        }
        Update: {
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      votes: {
        Row: {
          created_at: string
          direction: Database["public"]["Enums"]["vote_direction"]
          guide_id: string
          note: string | null
          reason: Database["public"]["Enums"]["downvote_reason"] | null
          updated_at: string
          voter_id: string
        }
        Insert: {
          created_at?: string
          direction: Database["public"]["Enums"]["vote_direction"]
          guide_id: string
          note?: string | null
          reason?: Database["public"]["Enums"]["downvote_reason"] | null
          updated_at?: string
          voter_id: string
        }
        Update: {
          created_at?: string
          direction?: Database["public"]["Enums"]["vote_direction"]
          guide_id?: string
          note?: string | null
          reason?: Database["public"]["Enums"]["downvote_reason"] | null
          updated_at?: string
          voter_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "votes_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["guide_id"]
          },
          {
            foreignKeyName: "votes_voter_id_fkey"
            columns: ["voter_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_voter_id_fkey"
            columns: ["voter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      dashboard_assignments: {
        Row: {
          case_type: Database["public"]["Enums"]["case_type"] | null
          change_summary: string | null
          created_at: string | null
          expires_at: string | null
          member_id: string | null
          member_status: Database["public"]["Enums"]["user_status"] | null
          panel_id: string | null
          status: Database["public"]["Enums"]["seat_status"] | null
          title: string | null
          updated_at: string | null
          username: string | null
        }
        Relationships: [
          {
            foreignKeyName: "panel_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "panel_members_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "panel_members_panel_id_fkey"
            columns: ["panel_id"]
            isOneToOne: false
            referencedRelation: "review_panels"
            referencedColumns: ["id"]
          },
        ]
      }
      dashboard_members: {
        Row: {
          bio: string | null
          created_at: string | null
          display_name: string | null
          id: string | null
          roles: string[] | null
          status: Database["public"]["Enums"]["user_status"] | null
          updated_at: string | null
          username: string | null
        }
        Relationships: []
      }
      guide_vote_tallies: {
        Row: {
          downvotes: number | null
          guide_id: string | null
          upvotes: number | null
        }
        Relationships: [
          {
            foreignKeyName: "votes_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "guides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_guide_id_fkey"
            columns: ["guide_id"]
            isOneToOne: false
            referencedRelation: "published_guides"
            referencedColumns: ["guide_id"]
          },
        ]
      }
      published_guides: {
        Row: {
          author_id: string | null
          base_slug: string | null
          created_at: string | null
          guide_id: string | null
          guide_slug: string | null
          id: string | null
          is_official: boolean | null
          knowledge_type: Database["public"]["Enums"]["knowledge_type"] | null
          revision_id: string | null
          status: Database["public"]["Enums"]["node_status"] | null
          subject_ids: string[] | null
          summary: string | null
          title: string | null
          word_count: number | null
        }
        Relationships: [
          {
            foreignKeyName: "guides_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "dashboard_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guides_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      assemble_review_panel: {
        Args: { p_case_id: string; p_policy_default: number }
        Returns: string
      }
      cast_review_decision: {
        Args: {
          p_case_id: string
          p_decision: Database["public"]["Enums"]["review_outcome"]
          p_notes?: string
          p_reasons?: Database["public"]["Enums"]["decision_reason"][]
        }
        Returns: Json
      }
      close_review_panel: { Args: { p_case_id: string }; Returns: undefined }
      compute_walkthrough: {
        Args: { p_follow_up_depth?: number; p_guide_base_id: string }
        Returns: Json
      }
      create_guide: {
        Args: {
          p_body?: string
          p_knowledge_type?: Database["public"]["Enums"]["knowledge_type"]
          p_summary?: string
          p_title?: string
        }
        Returns: string
      }
      create_objective: {
        Args: { p_summary?: string; p_targets: string[]; p_title?: string }
        Returns: string
      }
      create_review_suggestion: {
        Args: {
          p_block_index: number
          p_block_length: number
          p_case_id: string
          p_note?: string
          p_proposed: string
          p_quote: string
          p_revision_id: string
          p_source_end: number
          p_source_start: number
        }
        Returns: string
      }
      create_review_thread: {
        Args: {
          p_anchor_kind: Database["public"]["Enums"]["review_anchor_kind"]
          p_body: string
          p_case_id: string
          p_end_block: number
          p_end_offset: number
          p_quote: string
          p_revision_id: string
          p_source_end?: number
          p_source_start?: number
          p_start_block: number
          p_start_offset: number
        }
        Returns: string
      }
      create_variant: {
        Args: {
          p_body?: string
          p_guide_base_id: string
          p_summary?: string
          p_title?: string
        }
        Returns: string
      }
      decide_review_suggestion: {
        Args: {
          p_case_id: string
          p_decision: Database["public"]["Enums"]["review_suggestion_status"]
          p_suggestion_id: string
        }
        Returns: Database["public"]["Enums"]["case_status"]
      }
      delete_own_drafts: {
        Args: {
          p_guide_revision_ids: string[]
          p_objective_revision_ids: string[]
        }
        Returns: undefined
      }
      delete_review_reply: {
        Args: { p_case_id: string; p_reply_id: string; p_thread_id: string }
        Returns: undefined
      }
      delete_review_thread: {
        Args: { p_case_id: string; p_thread_id: string }
        Returns: undefined
      }
      edit_review_reply: {
        Args: {
          p_body: string
          p_case_id: string
          p_reply_id: string
          p_thread_id: string
        }
        Returns: undefined
      }
      edit_review_thread: {
        Args: { p_body: string; p_case_id: string; p_thread_id: string }
        Returns: undefined
      }
      eligible_panel_admins: {
        Args: { p_created_by: string; p_panel_id?: string }
        Returns: {
          id: string
        }[]
      }
      eligible_panel_verifiers: {
        Args: { p_created_by: string; p_panel_id?: string }
        Returns: {
          id: string
        }[]
      }
      has_live_review_seat: {
        Args: { p_panel_id: string; p_user_id: string }
        Returns: boolean
      }
      has_role: {
        Args: { check_role: Database["public"]["Enums"]["app_role"] }
        Returns: boolean
      }
      inspect_guide_downvotes: {
        Args: {
          p_case_id?: string
          p_guide_id?: string
          p_limit?: number
          p_page?: number
        }
        Returns: Json
      }
      is_active_guide_author: { Args: never; Returns: boolean }
      list_guide_variants_by_score: {
        Args: { p_guide_base_id: string; p_z?: number }
        Returns: {
          id: string
          slug: string
          summary: string
          title: string
        }[]
      }
      lock_open_review_case: {
        Args: { p_case_id: string }
        Returns: {
          body: string
          panel_id: string
          revision_author_id: string
          revision_id: string
        }[]
      }
      manage_subjects: {
        Args: {
          p_name: string
          p_subject_ids: string[]
          p_summary: string
          p_target_id: string
        }
        Returns: undefined
      }
      notify: {
        Args: {
          p_actor_id?: string
          p_data?: Json
          p_group_key?: string
          p_recipient_id: string
          p_type: string
        }
        Returns: string
      }
      notify_review_deadlines: { Args: never; Returns: undefined }
      objective_closure: {
        Args: { p_targets: string[] }
        Returns: {
          guide_base_id: string
        }[]
      }
      project_objective_edges: {
        Args: { p_revision_id: string }
        Returns: {
          from_guide_base_id: string
          to_guide_base_id: string
        }[]
      }
      promote_canonical_guide: {
        Args: {
          p_guide_base_id: string
          p_margin?: number
          p_min_votes?: number
          p_z?: number
        }
        Returns: string
      }
      promote_canonical_guide_with_thresholds: {
        Args: {
          p_guide_base_id: string
          p_margin?: number
          p_min_votes?: number
          p_z?: number
        }
        Returns: string
      }
      publish_objective_revision: {
        Args: { p_revision_id: string }
        Returns: string
      }
      reassign_panel_member: {
        Args: { p_member_id: string; p_panel_id: string }
        Returns: string
      }
      reply_review_thread: {
        Args: { p_body: string; p_case_id: string; p_thread_id: string }
        Returns: string
      }
      review_anchor_source: {
        Args: { p_body: string; p_end: number; p_start: number }
        Returns: string
      }
      revise_guide_revision: {
        Args: { p_revision_id: string }
        Returns: string
      }
      rollback_objective_revision: {
        Args: { p_revision_id: string; p_source_revision_id: string }
        Returns: string
      }
      submit_guide_revision: {
        Args: { p_revision_id: string }
        Returns: string
      }
      sweep_expired_review_seats: { Args: never; Returns: Json }
      todo_has_open_claim: {
        Args: { p_exclude_base_id?: string; p_todo_ids: string[] }
        Returns: boolean
      }
      utf16_char_offset: {
        Args: { p_text: string; p_units: number }
        Returns: number
      }
      wilson_lower_bound: {
        Args: { downvotes: number; upvotes: number; z?: number }
        Returns: number
      }
    }
    Enums: {
      app_role:
        | "verifier"
        | "moderator"
        | "curator"
        | "admin"
        | "official"
        | "lead-verifier"
      case_status: "pending" | "in_review" | "approved" | "rejected"
      case_type:
        | "guide_publish"
        | "guide_edit"
        | "official_publish"
        | "official_edit"
      decision_reason:
        | "hierarchy_issue"
        | "factual_error"
        | "duplicate_content"
        | "scope_violation"
        | "clarity_issue"
        | "missing_required_information"
      downvote_reason:
        | "unclear"
        | "factually_wrong"
        | "missing_step"
        | "outdated"
        | "broken_link"
        | "prereq_gap"
        | "wrong_level"
        | "scope_creep"
      edge_type: "prerequisite" | "related"
      knowledge_type: "theoretical" | "practical"
      node_status: "draft" | "published" | "archived"
      notification_category:
        | "guide_statuses"
        | "variant_statuses"
        | "community_engagement"
        | "review_workflows"
      notification_channel: "in_app"
      objective_revision_status: "draft" | "published"
      review_anchor_kind: "passage" | "block"
      review_outcome: "approved" | "rejected"
      review_suggestion_status: "pending" | "accepted" | "rejected"
      revision_status: "draft" | "submitted"
      seat_status: "assigned" | "recused" | "replaced" | "completed"
      subject_status: "draft" | "published"
      todo_status: "open" | "resolved"
      user_status: "active" | "inactive" | "suspended"
      vote_direction: "up" | "down"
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: [
        "verifier",
        "moderator",
        "curator",
        "admin",
        "official",
        "lead-verifier",
      ],
      case_status: ["pending", "in_review", "approved", "rejected"],
      case_type: [
        "guide_publish",
        "guide_edit",
        "official_publish",
        "official_edit",
      ],
      decision_reason: [
        "hierarchy_issue",
        "factual_error",
        "duplicate_content",
        "scope_violation",
        "clarity_issue",
        "missing_required_information",
      ],
      downvote_reason: [
        "unclear",
        "factually_wrong",
        "missing_step",
        "outdated",
        "broken_link",
        "prereq_gap",
        "wrong_level",
        "scope_creep",
      ],
      edge_type: ["prerequisite", "related"],
      knowledge_type: ["theoretical", "practical"],
      node_status: ["draft", "published", "archived"],
      notification_category: [
        "guide_statuses",
        "variant_statuses",
        "community_engagement",
        "review_workflows",
      ],
      notification_channel: ["in_app"],
      objective_revision_status: ["draft", "published"],
      review_anchor_kind: ["passage", "block"],
      review_outcome: ["approved", "rejected"],
      review_suggestion_status: ["pending", "accepted", "rejected"],
      revision_status: ["draft", "submitted"],
      seat_status: ["assigned", "recused", "replaced", "completed"],
      subject_status: ["draft", "published"],
      todo_status: ["open", "resolved"],
      user_status: ["active", "inactive", "suspended"],
      vote_direction: ["up", "down"],
    },
  },
} as const

