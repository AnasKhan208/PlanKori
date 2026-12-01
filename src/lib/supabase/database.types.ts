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

/**
 * Minimal hand-written Supabase Database type covering Slice S1 objects only.
 * Replace with `supabase gen types typescript --project-id <ref>` once desired.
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
          current_period_end: string;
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
      [_ in never]: never;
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
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
    };
    Enums: {
      user_role: UserRole;
      plan_tier: PlanTier;
      billing_cycle: BillingCycle;
      subscription_status: SubscriptionStatus;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
