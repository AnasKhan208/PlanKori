export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = 'host' | 'company' | 'vendor' | 'admin';
export type PlanTier = 'free' | 'basic' | 'premium';
export type BillingCycle = 'monthly' | 'annual';
export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'expired'
  | 'cancelled';

export type VerificationStatus =
  | 'unsubmitted'
  | 'pending'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 'suspended';

export type DocumentType =
  | 'nid_front'
  | 'nid_back'
  | 'trade_license'
  | 'tin_certificate'
  | 'portfolio_proof'
  | 'other';

/**
 * Hand-maintained Supabase Database type covering Slices S1 + S2 objects (Decision D10).
 * Can be regenerated via `supabase gen types typescript --project-id <ref>` against hosted DB.
 */
export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          role: UserRole;
          full_name: string;
          email: string;
          phone: string | null;
          avatar_url: string | null;
          preferred_locale: string;
          division: string | null;
          district: string | null;
          is_active: boolean;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          role?: UserRole;
          full_name: string;
          email: string;
          phone?: string | null;
          avatar_url?: string | null;
          preferred_locale?: string;
          division?: string | null;
          district?: string | null;
          is_active?: boolean;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          role?: UserRole;
          full_name?: string;
          email?: string;
          phone?: string | null;
          avatar_url?: string | null;
          preferred_locale?: string;
          division?: string | null;
          district?: string | null;
          is_active?: boolean;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      vendor_categories: {
        Row: {
          id: string;
          slug: string;
          name_en: string;
          name_bn: string;
          description_en: string | null;
          icon_name: string | null;
          display_order: number;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name_en: string;
          name_bn: string;
          description_en?: string | null;
          icon_name?: string | null;
          display_order?: number;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          slug?: string;
          name_en?: string;
          name_bn?: string;
          description_en?: string | null;
          icon_name?: string | null;
          display_order?: number;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      companies: {
        Row: {
          id: string;
          owner_id: string;
          company_name: string;
          slug: string;
          tagline: string | null;
          description: string | null;
          logo_url: string | null;
          cover_url: string | null;
          established_year: number | null;
          team_size: number | null;
          division: string | null;
          district: string | null;
          address: string | null;
          service_areas: string[];
          portfolio_images: string[];
          trade_license_no: string | null;
          tin_no: string | null;
          verification_status: VerificationStatus;
          verified_at: string | null;
          verified_by: string | null;
          rejection_reason: string | null;
          is_featured: boolean;
          avg_rating: number;
          review_count: number;
          completed_events_count: number;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          company_name: string;
          slug: string;
          tagline?: string | null;
          description?: string | null;
          logo_url?: string | null;
          cover_url?: string | null;
          established_year?: number | null;
          team_size?: number | null;
          division?: string | null;
          district?: string | null;
          address?: string | null;
          service_areas?: string[];
          portfolio_images?: string[];
          trade_license_no?: string | null;
          tin_no?: string | null;
          verification_status?: VerificationStatus;
          verified_at?: string | null;
          verified_by?: string | null;
          rejection_reason?: string | null;
          is_featured?: boolean;
          avg_rating?: number;
          review_count?: number;
          completed_events_count?: number;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          company_name?: string;
          slug?: string;
          tagline?: string | null;
          description?: string | null;
          logo_url?: string | null;
          cover_url?: string | null;
          established_year?: number | null;
          team_size?: number | null;
          division?: string | null;
          district?: string | null;
          address?: string | null;
          service_areas?: string[];
          portfolio_images?: string[];
          trade_license_no?: string | null;
          tin_no?: string | null;
          verification_status?: VerificationStatus;
          verified_at?: string | null;
          verified_by?: string | null;
          rejection_reason?: string | null;
          is_featured?: boolean;
          avg_rating?: number;
          review_count?: number;
          completed_events_count?: number;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'companies_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'companies_verified_by_fkey';
            columns: ['verified_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      vendors: {
        Row: {
          id: string;
          owner_id: string;
          business_name: string;
          slug: string;
          primary_category_id: string | null;
          tagline: string | null;
          description: string | null;
          logo_url: string | null;
          cover_url: string | null;
          division: string | null;
          district: string | null;
          address: string | null;
          service_areas: string[];
          nid_or_trade_license_no: string | null;
          tin_no: string | null;
          verification_status: VerificationStatus;
          verified_at: string | null;
          verified_by: string | null;
          rejection_reason: string | null;
          is_featured: boolean;
          avg_rating: number;
          review_count: number;
          completed_bookings_count: number;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          business_name: string;
          slug: string;
          primary_category_id?: string | null;
          tagline?: string | null;
          description?: string | null;
          logo_url?: string | null;
          cover_url?: string | null;
          division?: string | null;
          district?: string | null;
          address?: string | null;
          service_areas?: string[];
          nid_or_trade_license_no?: string | null;
          tin_no?: string | null;
          verification_status?: VerificationStatus;
          verified_at?: string | null;
          verified_by?: string | null;
          rejection_reason?: string | null;
          is_featured?: boolean;
          avg_rating?: number;
          review_count?: number;
          completed_bookings_count?: number;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          business_name?: string;
          slug?: string;
          primary_category_id?: string | null;
          tagline?: string | null;
          description?: string | null;
          logo_url?: string | null;
          cover_url?: string | null;
          division?: string | null;
          district?: string | null;
          address?: string | null;
          service_areas?: string[];
          nid_or_trade_license_no?: string | null;
          tin_no?: string | null;
          verification_status?: VerificationStatus;
          verified_at?: string | null;
          verified_by?: string | null;
          rejection_reason?: string | null;
          is_featured?: boolean;
          avg_rating?: number;
          review_count?: number;
          completed_bookings_count?: number;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vendors_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vendors_primary_category_id_fkey';
            columns: ['primary_category_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vendors_verified_by_fkey';
            columns: ['verified_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      verification_documents: {
        Row: {
          id: string;
          owner_id: string;
          company_id: string | null;
          vendor_id: string | null;
          doc_type: DocumentType;
          file_path: string;
          file_name: string;
          mime_type: string;
          file_size_bytes: number;
          status: VerificationStatus;
          reviewed_by: string | null;
          reviewed_at: string | null;
          rejection_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          company_id?: string | null;
          vendor_id?: string | null;
          doc_type: DocumentType;
          file_path: string;
          file_name: string;
          mime_type: string;
          file_size_bytes: number;
          status?: VerificationStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          company_id?: string | null;
          vendor_id?: string | null;
          doc_type?: DocumentType;
          file_path?: string;
          file_name?: string;
          mime_type?: string;
          file_size_bytes?: number;
          status?: VerificationStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'verification_documents_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'verification_documents_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'verification_documents_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_id: string | null;
          actor_role: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          old_values: Json | null;
          new_values: Json | null;
          ip_address: string | null;
          user_agent: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          actor_role?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          old_values?: Json | null;
          new_values?: Json | null;
          ip_address?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_id?: string | null;
          actor_role?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string | null;
          old_values?: Json | null;
          new_values?: Json | null;
          ip_address?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      subscription_plans: {
        Row: {
          id: string;
          code: string;
          target_role: UserRole;
          tier: PlanTier;
          name_en: string;
          name_bn: string;
          price_monthly_bdt: number;
          price_annual_bdt: number;
          max_events_per_month: number | null;
          max_bids_per_month: number | null;
          max_rfqs_per_month: number | null;
          max_quotations_per_month: number | null;
          max_active_services: number | null;
          max_portfolio_images: number;
          commission_rate_pct: number;
          is_featured_eligible: boolean;
          has_analytics_access: boolean;
          has_priority_badge: boolean;
          features_json: Json;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          target_role: UserRole;
          tier: PlanTier;
          name_en: string;
          name_bn: string;
          price_monthly_bdt: number;
          price_annual_bdt: number;
          max_events_per_month?: number | null;
          max_bids_per_month?: number | null;
          max_rfqs_per_month?: number | null;
          max_quotations_per_month?: number | null;
          max_active_services?: number | null;
          max_portfolio_images?: number;
          commission_rate_pct?: number;
          is_featured_eligible?: boolean;
          has_analytics_access?: boolean;
          has_priority_badge?: boolean;
          features_json?: Json;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          code?: string;
          target_role?: UserRole;
          tier?: PlanTier;
          name_en?: string;
          name_bn?: string;
          price_monthly_bdt?: number;
          price_annual_bdt?: number;
          max_events_per_month?: number | null;
          max_bids_per_month?: number | null;
          max_rfqs_per_month?: number | null;
          max_quotations_per_month?: number | null;
          max_active_services?: number | null;
          max_portfolio_images?: number;
          commission_rate_pct?: number;
          is_featured_eligible?: boolean;
          has_analytics_access?: boolean;
          has_priority_badge?: boolean;
          features_json?: Json;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          id: string;
          subscriber_id: string;
          plan_id: string;
          billing_cycle: BillingCycle;
          status: SubscriptionStatus;
          current_period_start: string;
          current_period_end: string;
          grace_period_end: string | null;
          cancel_at_period_end: boolean;
          scheduled_downgrade_plan_id: string | null;
          cancelled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          subscriber_id: string;
          plan_id: string;
          billing_cycle?: BillingCycle;
          status?: SubscriptionStatus;
          current_period_start?: string;
          current_period_end?: string;
          grace_period_end?: string | null;
          cancel_at_period_end?: boolean;
          scheduled_downgrade_plan_id?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          subscriber_id?: string;
          plan_id?: string;
          billing_cycle?: BillingCycle;
          status?: SubscriptionStatus;
          current_period_start?: string;
          current_period_end?: string;
          grace_period_end?: string | null;
          cancel_at_period_end?: boolean;
          scheduled_downgrade_plan_id?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'subscriptions_plan_id_fkey';
            columns: ['plan_id'];
            isOneToOne: false;
            referencedRelation: 'subscription_plans';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'subscriptions_subscriber_id_fkey';
            columns: ['subscriber_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      rate_limit_buckets: {
        Row: {
          key: string;
          tokens: number;
          window_started_at: string;
          updated_at: string;
        };
        Insert: {
          key: string;
          tokens: number;
          window_started_at?: string;
          updated_at?: string;
        };
        Update: {
          key?: string;
          tokens?: number;
          window_started_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      public_companies: {
        Row: {
          id: string;
          company_name: string;
          slug: string;
          tagline: string | null;
          description: string | null;
          logo_url: string | null;
          cover_url: string | null;
          established_year: number | null;
          team_size: number | null;
          division: string | null;
          district: string | null;
          service_areas: string[];
          portfolio_images: string[];
          avg_rating: number;
          review_count: number;
          completed_events_count: number;
          is_featured: boolean;
          verified_at: string | null;
        };
        Relationships: [];
      };
      public_vendors: {
        Row: {
          id: string;
          business_name: string;
          slug: string;
          primary_category_id: string | null;
          tagline: string | null;
          description: string | null;
          logo_url: string | null;
          cover_url: string | null;
          division: string | null;
          district: string | null;
          service_areas: string[];
          avg_rating: number;
          review_count: number;
          completed_bookings_count: number;
          is_featured: boolean;
          verified_at: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'vendors_primary_category_id_fkey';
            columns: ['primary_category_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_categories';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Functions: {
      check_rate_limit: {
        Args: {
          p_key: string;
          p_max_requests: number;
          p_window_seconds: number;
        };
        Returns: boolean;
      };
      current_user_role: {
        Args: Record<PropertyKey, never>;
        Returns: UserRole;
      };
      current_company_id: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      current_vendor_id: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      submit_verification_for_review: {
        Args: Record<PropertyKey, never>;
        Returns: VerificationStatus;
      };
      admin_review_verification: {
        Args: {
          p_target_type: string;
          p_target_id: string;
          p_decision: string;
          p_reason?: string | null;
        };
        Returns: VerificationStatus;
      };
    };
    Enums: {
      user_role: UserRole;
      plan_tier: PlanTier;
      billing_cycle: BillingCycle;
      subscription_status: SubscriptionStatus;
      verification_status: VerificationStatus;
      document_type: DocumentType;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
