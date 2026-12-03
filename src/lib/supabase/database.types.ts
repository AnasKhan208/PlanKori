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

export type EventStatus =
  | 'draft'
  | 'published'
  | 'bidding_closed'
  | 'awarded'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'disputed';

export type BidStatus =
  | 'submitted'
  | 'shortlisted'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'expired';

export type InvitationStatus =
  | 'pending'
  | 'viewed'
  | 'responded'
  | 'declined'
  | 'expired';

export type EscrowTrack = 'host_to_company' | 'company_to_vendor';

export type MilestoneType = 'advance' | 'milestone' | 'final';

export type MilestoneStatus =
  | 'pending'
  | 'funded'
  | 'release_requested'
  | 'approved_for_release'
  | 'released'
  | 'disputed'
  | 'refunded';

export type PricingUnit =
  | 'per_event'
  | 'per_day'
  | 'per_plate'
  | 'per_hour'
  | 'custom';

export type AvailabilityStatus =
  | 'available'
  | 'tentative'
  | 'booked'
  | 'blocked';

/**
 * Hand-maintained Supabase Database type covering Slices S1–S6 objects.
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
          max_invites_per_event: number | null;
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
          max_invites_per_event?: number | null;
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
          max_invites_per_event?: number | null;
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
      event_categories: {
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
      events: {
        Row: {
          id: string;
          host_id: string;
          category_id: string;
          title: string;
          description: string;
          event_date: string;
          event_end_date: string | null;
          start_time: string | null;
          division: string;
          district: string;
          venue_name: string | null;
          address_line: string | null;
          guest_count: number;
          budget_min: number;
          budget_max: number;
          bidding_deadline: string;
          is_invite_only: boolean;
          status: EventStatus;
          winning_bid_id: string | null;
          awarded_company_id: string | null;
          agreed_total_amount: number | null;
          cancellation_reason: string | null;
          cancelled_by: string | null;
          cancelled_at: string | null;
          completed_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          host_id: string;
          category_id: string;
          title: string;
          description: string;
          event_date: string;
          event_end_date?: string | null;
          start_time?: string | null;
          division: string;
          district: string;
          venue_name?: string | null;
          address_line?: string | null;
          guest_count: number;
          budget_min: number;
          budget_max: number;
          bidding_deadline: string;
          is_invite_only?: boolean;
          status?: EventStatus;
          winning_bid_id?: string | null;
          awarded_company_id?: string | null;
          agreed_total_amount?: number | null;
          cancellation_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
          completed_at?: string | null;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          host_id?: string;
          category_id?: string;
          title?: string;
          description?: string;
          event_date?: string;
          event_end_date?: string | null;
          start_time?: string | null;
          division?: string;
          district?: string;
          venue_name?: string | null;
          address_line?: string | null;
          guest_count?: number;
          budget_min?: number;
          budget_max?: number;
          bidding_deadline?: string;
          is_invite_only?: boolean;
          status?: EventStatus;
          winning_bid_id?: string | null;
          awarded_company_id?: string | null;
          agreed_total_amount?: number | null;
          cancellation_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
          completed_at?: string | null;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_host_id_fkey';
            columns: ['host_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'event_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_awarded_company_id_fkey';
            columns: ['awarded_company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
        ];
      };
      event_attachments: {
        Row: {
          id: string;
          event_id: string;
          uploaded_by: string;
          file_path: string;
          file_name: string;
          mime_type: string;
          file_size_bytes: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          uploaded_by: string;
          file_path: string;
          file_name: string;
          mime_type: string;
          file_size_bytes: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          uploaded_by?: string;
          file_path?: string;
          file_name?: string;
          mime_type?: string;
          file_size_bytes?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_attachments_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attachments_uploaded_by_fkey';
            columns: ['uploaded_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      subscription_usage: {
        Row: {
          id: string;
          subscriber_id: string;
          period_month: string;
          events_posted_count: number;
          bids_submitted_count: number;
          rfqs_sent_count: number;
          quotations_submitted_count: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          subscriber_id: string;
          period_month: string;
          events_posted_count?: number;
          bids_submitted_count?: number;
          rfqs_sent_count?: number;
          quotations_submitted_count?: number;
          updated_at?: string;
        };
        Update: {
          id?: string;
          subscriber_id?: string;
          period_month?: string;
          events_posted_count?: number;
          bids_submitted_count?: number;
          rfqs_sent_count?: number;
          quotations_submitted_count?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'subscription_usage_subscriber_id_fkey';
            columns: ['subscriber_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      bids: {
        Row: {
          id: string;
          event_id: string;
          company_id: string;
          proposed_amount: number;
          cover_letter: string;
          package_details: Json;
          proposed_timeline: Json;
          valid_until: string;
          status: BidStatus;
          host_notes: string | null;
          withdrawn_at: string | null;
          accepted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          company_id: string;
          proposed_amount: number;
          cover_letter: string;
          package_details?: Json;
          proposed_timeline?: Json;
          valid_until: string;
          status?: BidStatus;
          host_notes?: string | null;
          withdrawn_at?: string | null;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          company_id?: string;
          proposed_amount?: number;
          cover_letter?: string;
          package_details?: Json;
          proposed_timeline?: Json;
          valid_until?: string;
          status?: BidStatus;
          host_notes?: string | null;
          withdrawn_at?: string | null;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bids_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bids_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
        ];
      };
      event_invitations: {
        Row: {
          id: string;
          event_id: string;
          company_id: string;
          invited_by: string;
          message: string | null;
          status: InvitationStatus;
          decline_reason: string | null;
          responded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          company_id: string;
          invited_by: string;
          message?: string | null;
          status?: InvitationStatus;
          decline_reason?: string | null;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          company_id?: string;
          invited_by?: string;
          message?: string | null;
          status?: InvitationStatus;
          decline_reason?: string | null;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_invitations_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_invitations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_invitations_invited_by_fkey';
            columns: ['invited_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      escrow_milestones: {
        Row: {
          id: string;
          track: EscrowTrack;
          event_id: string;
          bid_id: string | null;
          booking_id: string | null;
          payer_id: string;
          payee_id: string;
          milestone_type: MilestoneType;
          title: string;
          sequence_order: number;
          percentage: number;
          gross_amount: number;
          commission_rate_pct: number;
          commission_amount: number;
          net_payout_amount: number;
          due_date: string;
          status: MilestoneStatus;
          funded_at: string | null;
          release_requested_at: string | null;
          release_note: string | null;
          released_at: string | null;
          refunded_amount: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          track: EscrowTrack;
          event_id: string;
          bid_id?: string | null;
          booking_id?: string | null;
          payer_id: string;
          payee_id: string;
          milestone_type: MilestoneType;
          title: string;
          sequence_order: number;
          percentage: number;
          gross_amount: number;
          commission_rate_pct: number;
          commission_amount: number;
          net_payout_amount: number;
          due_date: string;
          status?: MilestoneStatus;
          funded_at?: string | null;
          release_requested_at?: string | null;
          release_note?: string | null;
          released_at?: string | null;
          refunded_amount?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          track?: EscrowTrack;
          event_id?: string;
          bid_id?: string | null;
          booking_id?: string | null;
          payer_id?: string;
          payee_id?: string;
          milestone_type?: MilestoneType;
          title?: string;
          sequence_order?: number;
          percentage?: number;
          gross_amount?: number;
          commission_rate_pct?: number;
          commission_amount?: number;
          net_payout_amount?: number;
          due_date?: string;
          status?: MilestoneStatus;
          funded_at?: string | null;
          release_requested_at?: string | null;
          release_note?: string | null;
          released_at?: string | null;
          refunded_amount?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'escrow_milestones_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'escrow_milestones_bid_id_fkey';
            columns: ['bid_id'];
            isOneToOne: false;
            referencedRelation: 'bids';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'escrow_milestones_payer_id_fkey';
            columns: ['payer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'escrow_milestones_payee_id_fkey';
            columns: ['payee_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      vendor_services: {
        Row: {
          id: string;
          vendor_id: string;
          category_id: string;
          title: string;
          description: string;
          pricing_unit: PricingUnit;
          base_price: number;
          min_order_qty: number;
          max_capacity: number | null;
          inclusions: string[];
          portfolio_images: string[];
          is_active: boolean;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          vendor_id: string;
          category_id: string;
          title: string;
          description: string;
          pricing_unit?: PricingUnit;
          base_price: number;
          min_order_qty?: number;
          max_capacity?: number | null;
          inclusions?: string[];
          portfolio_images?: string[];
          is_active?: boolean;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          vendor_id?: string;
          category_id?: string;
          title?: string;
          description?: string;
          pricing_unit?: PricingUnit;
          base_price?: number;
          min_order_qty?: number;
          max_capacity?: number | null;
          inclusions?: string[];
          portfolio_images?: string[];
          is_active?: boolean;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vendor_services_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'vendor_services_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_categories';
            referencedColumns: ['id'];
          },
        ];
      };
      vendor_availability: {
        Row: {
          id: string;
          vendor_id: string;
          available_date: string;
          status: AvailabilityStatus;
          booking_id: string | null;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          vendor_id: string;
          available_date: string;
          status?: AvailabilityStatus;
          booking_id?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          vendor_id?: string;
          available_date?: string;
          status?: AvailabilityStatus;
          booking_id?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vendor_availability_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      company_open_events: {
        Row: {
          id: string;
          category_id: string;
          title: string;
          description: string;
          event_date: string;
          event_end_date: string | null;
          start_time: string | null;
          division: string;
          district: string;
          venue_name: string | null;
          guest_count: number;
          budget_min: number;
          budget_max: number;
          bidding_deadline: string;
          created_at: string;
          is_invite_only: boolean;
          is_invited: boolean;
          invitation_status: InvitationStatus | null;
          invitation_message: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'events_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'event_categories';
            referencedColumns: ['id'];
          },
        ];
      };
      company_bidded_events: {
        Row: {
          id: string;
          category_id: string;
          title: string;
          description: string;
          event_date: string;
          event_end_date: string | null;
          start_time: string | null;
          division: string;
          district: string;
          venue_name: string | null;
          guest_count: number;
          budget_min: number;
          budget_max: number;
          bidding_deadline: string;
          status: EventStatus;
          created_at: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'event_categories';
            referencedColumns: ['id'];
          },
        ];
      };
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
      public_vendor_availability: {
        Row: {
          vendor_id: string;
          available_date: string;
          status: AvailabilityStatus;
        };
        Relationships: [
          {
            foreignKeyName: 'vendor_availability_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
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
      consume_monthly_quota: {
        Args: {
          p_user_id: string;
          p_quota_type: string;
        };
        Returns: boolean;
      };
      publish_event: {
        Args: {
          p_event_id: string;
        };
        Returns: EventStatus;
      };
      close_event_bidding: {
        Args: {
          p_event_id: string;
        };
        Returns: EventStatus;
      };
      cancel_event: {
        Args: {
          p_event_id: string;
          p_reason: string;
        };
        Returns: EventStatus;
      };
      set_event_invite_only: {
        Args: {
          p_event_id: string;
          p_value: boolean;
        };
        Returns: boolean;
      };
      redact_contact_info: {
        Args: {
          p_input: string;
        };
        Returns: string;
      };
      redact_jsonb_strings: {
        Args: {
          p_input: Json;
        };
        Returns: Json;
      };
      submit_bid: {
        Args: {
          p_event_id: string;
          p_proposed_amount: number;
          p_cover_letter: string;
          p_package_details: Json;
          p_proposed_timeline: Json;
          p_valid_until: string;
        };
        Returns: string;
      };
      update_bid: {
        Args: {
          p_bid_id: string;
          p_proposed_amount: number;
          p_cover_letter: string;
          p_package_details: Json;
          p_proposed_timeline: Json;
          p_valid_until: string;
        };
        Returns: string;
      };
      withdraw_bid: {
        Args: {
          p_bid_id: string;
        };
        Returns: BidStatus;
      };
      is_company_invited_to_event: {
        Args: {
          p_event_id: string;
        };
        Returns: boolean;
      };
      calculate_milestone_schedule: {
        Args: {
          p_total: number;
          p_commission_rate_pct: number;
          p_event_date: string;
          p_event_end_date?: string | null;
          p_award_date?: string | null;
        };
        Returns: Array<{
          sequence_order: number;
          milestone_type: MilestoneType;
          title: string;
          percentage: number;
          gross_amount: number;
          commission_rate_pct: number;
          commission_amount: number;
          net_payout_amount: number;
          due_date: string;
        }>;
      };
      invite_company_to_event: {
        Args: {
          p_event_id: string;
          p_company_id: string;
          p_message?: string | null;
        };
        Returns: string;
      };
      mark_invitation_viewed: {
        Args: {
          p_event_id: string;
        };
        Returns: InvitationStatus;
      };
      decline_invitation: {
        Args: {
          p_event_id: string;
          p_reason?: string | null;
        };
        Returns: InvitationStatus;
      };
      save_bid_host_notes: {
        Args: {
          p_bid_id: string;
          p_notes: string;
        };
        Returns: string;
      };
      get_event_bid_notes: {
        Args: {
          p_event_id: string;
        };
        Returns: Array<{
          bid_id: string;
          host_notes: string | null;
        }>;
      };
      shortlist_or_reject_bid: {
        Args: {
          p_bid_id: string;
          p_decision: string;
        };
        Returns: BidStatus;
      };
      award_event_to_bid: {
        Args: {
          p_event_id: string;
          p_bid_id: string;
        };
        Returns: Json;
      };
      set_vendor_service_active: {
        Args: {
          p_service_id: string;
          p_active: boolean;
        };
        Returns: boolean;
      };
      archive_vendor_service: {
        Args: {
          p_service_id: string;
        };
        Returns: string;
      };
      set_vendor_availability: {
        Args: {
          p_dates: string[];
          p_status: AvailabilityStatus;
          p_note?: string | null;
        };
        Returns: number;
      };
      search_public_vendors: {
        Args: {
          p_category_slug?: string | null;
          p_division?: string | null;
          p_district?: string | null;
          p_price_min?: number | null;
          p_price_max?: number | null;
          p_pricing_unit?: PricingUnit | null;
          p_min_rating?: number | null;
          p_date?: string | null;
          p_q?: string | null;
          p_sort?: string | null;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: Array<{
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
          min_base_price: number | null;
          active_services_count: number;
          tentative_on_date: boolean;
          total_count: number;
        }>;
      };
    };
    Enums: {
      user_role: UserRole;
      plan_tier: PlanTier;
      billing_cycle: BillingCycle;
      subscription_status: SubscriptionStatus;
      verification_status: VerificationStatus;
      document_type: DocumentType;
      event_status: EventStatus;
      bid_status: BidStatus;
      invitation_status: InvitationStatus;
      escrow_track: EscrowTrack;
      milestone_type: MilestoneType;
      milestone_status: MilestoneStatus;
      pricing_unit: PricingUnit;
      availability_status: AvailabilityStatus;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
