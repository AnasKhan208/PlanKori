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
  | 'refunded'
  | 'cancelled';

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

export type RfqStatus =
  | 'draft'
  | 'sent'
  | 'quoted'
  | 'negotiating'
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'expired';

export type QuotationStatus =
  | 'submitted'
  | 'countered_by_company'
  | 'revised_by_vendor'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'expired';

export type BookingStatus =
  | 'pending_advance'
  | 'confirmed'
  | 'in_delivery'
  | 'delivered'
  | 'completed'
  | 'cancelled'
  | 'disputed';

export type TaskStatus =
  | 'todo'
  | 'in_progress'
  | 'blocked'
  | 'done'
  | 'cancelled';

export type ConversationType =
  | 'host_company'
  | 'company_vendor'
  | 'dispute_mediation';

export type NotificationType =
  | 'event_invited'
  | 'invitation_declined'
  | 'bid_received'
  | 'bid_withdrawn'
  | 'bid_shortlisted'
  | 'bid_accepted'
  | 'bid_rejected'
  | 'event_cancelled'
  | 'event_completed'
  | 'rfq_received'
  | 'rfq_updated'
  | 'quotation_received'
  | 'quotation_updated'
  | 'booking_created'
  | 'booking_confirmed'
  | 'booking_delivered'
  | 'booking_completed'
  | 'booking_cancelled'
  | 'milestone_funded'
  | 'milestone_release_requested'
  | 'milestone_release_approved'
  | 'milestone_released'
  | 'chat_message'
  | 'subscription_expiring'
  | 'verification_updated'
  | 'dispute_opened'
  | 'dispute_resolved'
  | 'review_received'
  | 'payment_refund_pending'
  | 'contract_cancelled'
  | 'refund_settled'
  | 'strike_threshold';

export type PaymentGateway = 'sslcommerz' | 'bkash' | 'manual_bank';

export type PaymentPurpose =
  | 'subscription'
  | 'host_escrow'
  | 'vendor_escrow'
  | 'refund'
  | 'payout';

export type PaymentStatus =
  | 'initiated'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'refunded';

/**
 * Hand-maintained Supabase Database type covering Slices S1–S10 objects.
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
          max_events_lifetime: number | null;
          can_transact: boolean;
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
          max_events_lifetime?: number | null;
          can_transact?: boolean;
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
          max_events_lifetime?: number | null;
          can_transact?: boolean;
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
          published_at: string | null;
          ready_for_completion_at: string | null;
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
          published_at?: string | null;
          ready_for_completion_at?: string | null;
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
          published_at?: string | null;
          ready_for_completion_at?: string | null;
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
          funded_payment_id: string | null;
          release_requested_at: string | null;
          release_requested_by: string | null;
          release_note: string | null;
          auto_approve_after: string | null;
          approved_at: string | null;
          approved_by: string | null;
          auto_approved: boolean;
          released_at: string | null;
          payout_payment_id: string | null;
          refunded_amount: number;
          retained_amount: number;
          retained_commission_amount: number;
          retained_net_payout_amount: number;
          cancelled_at: string | null;
          cancellation_ref: string | null;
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
          funded_payment_id?: string | null;
          release_requested_at?: string | null;
          release_requested_by?: string | null;
          release_note?: string | null;
          auto_approve_after?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          auto_approved?: boolean;
          released_at?: string | null;
          payout_payment_id?: string | null;
          refunded_amount?: number;
          retained_amount?: number;
          retained_commission_amount?: number;
          retained_net_payout_amount?: number;
          cancelled_at?: string | null;
          cancellation_ref?: string | null;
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
          funded_payment_id?: string | null;
          release_requested_at?: string | null;
          release_requested_by?: string | null;
          release_note?: string | null;
          auto_approve_after?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          auto_approved?: boolean;
          released_at?: string | null;
          payout_payment_id?: string | null;
          refunded_amount?: number;
          retained_amount?: number;
          retained_commission_amount?: number;
          retained_net_payout_amount?: number;
          cancelled_at?: string | null;
          cancellation_ref?: string | null;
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
      payments: {
        Row: {
          id: string;
          payment_reference: string;
          payer_id: string;
          payee_id: string | null;
          purpose: PaymentPurpose;
          gateway: PaymentGateway;
          subscription_id: string | null;
          milestone_id: string | null;
          amount: number;
          currency: string;
          status: PaymentStatus;
          gateway_session_key: string | null;
          gateway_trx_id: string | null;
          gateway_val_id: string | null;
          gateway_raw_payload: Json;
          metadata: Json;
          paid_at: string | null;
          failure_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          payment_reference: string;
          payer_id: string;
          payee_id?: string | null;
          purpose: PaymentPurpose;
          gateway: PaymentGateway;
          subscription_id?: string | null;
          milestone_id?: string | null;
          amount: number;
          currency?: string;
          status?: PaymentStatus;
          gateway_session_key?: string | null;
          gateway_trx_id?: string | null;
          gateway_val_id?: string | null;
          gateway_raw_payload?: Json;
          metadata?: Json;
          paid_at?: string | null;
          failure_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          payment_reference?: string;
          payer_id?: string;
          payee_id?: string | null;
          purpose?: PaymentPurpose;
          gateway?: PaymentGateway;
          subscription_id?: string | null;
          milestone_id?: string | null;
          amount?: number;
          currency?: string;
          status?: PaymentStatus;
          gateway_session_key?: string | null;
          gateway_trx_id?: string | null;
          gateway_val_id?: string | null;
          gateway_raw_payload?: Json;
          metadata?: Json;
          paid_at?: string | null;
          failure_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'payments_payer_id_fkey';
            columns: ['payer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payments_payee_id_fkey';
            columns: ['payee_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payments_subscription_id_fkey';
            columns: ['subscription_id'];
            isOneToOne: false;
            referencedRelation: 'subscriptions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payments_milestone_id_fkey';
            columns: ['milestone_id'];
            isOneToOne: false;
            referencedRelation: 'escrow_milestones';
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
          {
            foreignKeyName: 'fk_vendor_avail_booking';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
        ];
      };
      rfqs: {
        Row: {
          id: string;
          event_id: string;
          company_id: string;
          vendor_id: string;
          vendor_service_id: string | null;
          category_id: string;
          title: string;
          requirements_description: string;
          service_date: string;
          guest_or_unit_count: number;
          target_budget: number | null;
          delivery_location: string;
          response_deadline: string;
          status: RfqStatus;
          decline_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          company_id: string;
          vendor_id: string;
          vendor_service_id?: string | null;
          category_id: string;
          title: string;
          requirements_description: string;
          service_date: string;
          guest_or_unit_count: number;
          target_budget?: number | null;
          delivery_location: string;
          response_deadline: string;
          status?: RfqStatus;
          decline_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          company_id?: string;
          vendor_id?: string;
          vendor_service_id?: string | null;
          category_id?: string;
          title?: string;
          requirements_description?: string;
          service_date?: string;
          guest_or_unit_count?: number;
          target_budget?: number | null;
          delivery_location?: string;
          response_deadline?: string;
          status?: RfqStatus;
          decline_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'rfqs_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rfqs_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rfqs_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rfqs_vendor_service_id_fkey';
            columns: ['vendor_service_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_services';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rfqs_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_categories';
            referencedColumns: ['id'];
          },
        ];
      };
      quotations: {
        Row: {
          id: string;
          rfq_id: string;
          vendor_id: string;
          quoted_amount: number;
          line_items: Json;
          inclusions: string | null;
          exclusions: string | null;
          terms_and_conditions: string | null;
          revision_number: number;
          negotiation_history: Json;
          valid_until: string;
          status: QuotationStatus;
          accepted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          rfq_id: string;
          vendor_id: string;
          quoted_amount: number;
          line_items?: Json;
          inclusions?: string | null;
          exclusions?: string | null;
          terms_and_conditions?: string | null;
          revision_number?: number;
          negotiation_history?: Json;
          valid_until: string;
          status?: QuotationStatus;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          rfq_id?: string;
          vendor_id?: string;
          quoted_amount?: number;
          line_items?: Json;
          inclusions?: string | null;
          exclusions?: string | null;
          terms_and_conditions?: string | null;
          revision_number?: number;
          negotiation_history?: Json;
          valid_until?: string;
          status?: QuotationStatus;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'quotations_rfq_id_fkey';
            columns: ['rfq_id'];
            isOneToOne: true;
            referencedRelation: 'rfqs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'quotations_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
        ];
      };
      bookings: {
        Row: {
          id: string;
          booking_reference: string;
          event_id: string;
          company_id: string;
          vendor_id: string;
          rfq_id: string;
          quotation_id: string;
          vendor_service_id: string | null;
          service_date: string;
          service_end_date: string | null;
          agreed_amount: number;
          commission_rate_pct: number;
          delivery_address: string;
          special_instructions: string | null;
          delivery_note: string | null;
          status: BookingStatus;
          confirmed_at: string | null;
          delivered_at: string | null;
          completed_at: string | null;
          cancellation_reason: string | null;
          cancelled_by: string | null;
          cancelled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          booking_reference: string;
          event_id: string;
          company_id: string;
          vendor_id: string;
          rfq_id: string;
          quotation_id: string;
          vendor_service_id?: string | null;
          service_date: string;
          service_end_date?: string | null;
          agreed_amount: number;
          commission_rate_pct: number;
          delivery_address: string;
          special_instructions?: string | null;
          delivery_note?: string | null;
          status?: BookingStatus;
          confirmed_at?: string | null;
          delivered_at?: string | null;
          completed_at?: string | null;
          cancellation_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          booking_reference?: string;
          event_id?: string;
          company_id?: string;
          vendor_id?: string;
          rfq_id?: string;
          quotation_id?: string;
          vendor_service_id?: string | null;
          service_date?: string;
          service_end_date?: string | null;
          agreed_amount?: number;
          commission_rate_pct?: number;
          delivery_address?: string;
          special_instructions?: string | null;
          delivery_note?: string | null;
          status?: BookingStatus;
          confirmed_at?: string | null;
          delivered_at?: string | null;
          completed_at?: string | null;
          cancellation_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bookings_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_rfq_id_fkey';
            columns: ['rfq_id'];
            isOneToOne: true;
            referencedRelation: 'rfqs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_quotation_id_fkey';
            columns: ['quotation_id'];
            isOneToOne: true;
            referencedRelation: 'quotations';
            referencedColumns: ['id'];
          },
        ];
      };
      event_tasks: {
        Row: {
          id: string;
          event_id: string;
          company_id: string;
          booking_id: string | null;
          assigned_to_profile_id: string | null;
          title: string;
          description: string | null;
          due_at: string | null;
          status: TaskStatus;
          is_visible_to_host: boolean;
          display_order: number;
          completed_at: string | null;
          completed_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          company_id: string;
          booking_id?: string | null;
          assigned_to_profile_id?: string | null;
          title: string;
          description?: string | null;
          due_at?: string | null;
          status?: TaskStatus;
          is_visible_to_host?: boolean;
          display_order?: number;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          company_id?: string;
          booking_id?: string | null;
          assigned_to_profile_id?: string | null;
          title?: string;
          description?: string | null;
          due_at?: string | null;
          status?: TaskStatus;
          is_visible_to_host?: boolean;
          display_order?: number;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_tasks_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_tasks_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_tasks_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_tasks_assigned_to_profile_id_fkey';
            columns: ['assigned_to_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_tasks_completed_by_fkey';
            columns: ['completed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      conversations: {
        Row: {
          id: string;
          type: ConversationType;
          event_id: string | null;
          company_id: string | null;
          rfq_id: string | null;
          booking_id: string | null;
          dispute_id: string | null;
          title: string | null;
          last_message_at: string | null;
          is_locked: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          type: ConversationType;
          event_id?: string | null;
          company_id?: string | null;
          rfq_id?: string | null;
          booking_id?: string | null;
          dispute_id?: string | null;
          title?: string | null;
          last_message_at?: string | null;
          is_locked?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          type?: ConversationType;
          event_id?: string | null;
          company_id?: string | null;
          rfq_id?: string | null;
          booking_id?: string | null;
          dispute_id?: string | null;
          title?: string | null;
          last_message_at?: string | null;
          is_locked?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'conversations_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_rfq_id_fkey';
            columns: ['rfq_id'];
            isOneToOne: false;
            referencedRelation: 'rfqs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
        ];
      };
      conversation_participants: {
        Row: {
          conversation_id: string;
          profile_id: string;
          last_read_at: string | null;
          joined_at: string;
        };
        Insert: {
          conversation_id: string;
          profile_id: string;
          last_read_at?: string | null;
          joined_at?: string;
        };
        Update: {
          conversation_id?: string;
          profile_id?: string;
          last_read_at?: string | null;
          joined_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'conversation_participants_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversation_participants_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          sender_id: string | null;
          body: string;
          attachment_path: string | null;
          attachment_name: string | null;
          is_system_message: boolean;
          is_redacted: boolean;
          system_key: string | null;
          system_params: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          sender_id?: string | null;
          body: string;
          attachment_path?: string | null;
          attachment_name?: string | null;
          is_system_message?: boolean;
          is_redacted?: boolean;
          system_key?: string | null;
          system_params?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          sender_id?: string | null;
          body?: string;
          attachment_path?: string | null;
          attachment_name?: string | null;
          is_system_message?: boolean;
          is_redacted?: boolean;
          system_key?: string | null;
          system_params?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'messages_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'messages_sender_id_fkey';
            columns: ['sender_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      platform_settings: {
        Row: {
          key: string;
          value_numeric: number | null;
          value_text: string | null;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          key: string;
          value_numeric?: number | null;
          value_text?: string | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Update: {
          key?: string;
          value_numeric?: number | null;
          value_text?: string | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          recipient_id: string;
          type: NotificationType;
          title: string;
          body: string;
          params: Json;
          action_url: string | null;
          entity_type: string | null;
          entity_id: string | null;
          is_read: boolean;
          read_at: string | null;
          email_required: boolean;
          email_sent: boolean;
          email_attempts: number;
          email_last_error: string | null;
          emailed_at: string | null;
          email_claimed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id: string;
          type: NotificationType;
          title: string;
          body: string;
          params?: Json;
          action_url?: string | null;
          entity_type?: string | null;
          entity_id?: string | null;
          is_read?: boolean;
          read_at?: string | null;
          email_required?: boolean;
          email_sent?: boolean;
          email_attempts?: number;
          email_last_error?: string | null;
          emailed_at?: string | null;
          email_claimed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          recipient_id?: string;
          type?: NotificationType;
          title?: string;
          body?: string;
          params?: Json;
          action_url?: string | null;
          entity_type?: string | null;
          entity_id?: string | null;
          is_read?: boolean;
          read_at?: string | null;
          email_required?: boolean;
          email_sent?: boolean;
          email_attempts?: number;
          email_last_error?: string | null;
          emailed_at?: string | null;
          email_claimed_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_recipient_id_fkey';
            columns: ['recipient_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      provider_strikes: {
        Row: {
          id: string;
          provider_type: 'company' | 'vendor';
          provider_id: string;
          owner_profile_id: string;
          source: 'event_withdrawal' | 'booking_cancellation';
          booking_id: string | null;
          event_id: string | null;
          reason: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          provider_type: 'company' | 'vendor';
          provider_id: string;
          owner_profile_id: string;
          source: 'event_withdrawal' | 'booking_cancellation';
          booking_id?: string | null;
          event_id?: string | null;
          reason: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          provider_type?: 'company' | 'vendor';
          provider_id?: string;
          owner_profile_id?: string;
          source?: 'event_withdrawal' | 'booking_cancellation';
          booking_id?: string | null;
          event_id?: string | null;
          reason?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'provider_strikes_owner_profile_id_fkey';
            columns: ['owner_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'provider_strikes_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'provider_strikes_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      admin_strike_review: {
        Row: {
          provider_type: 'company' | 'vendor';
          provider_id: string;
          provider_name: string;
          owner_profile_id: string;
          strikes_last_90d: number;
          total_strikes: number;
          last_strike_at: string | null;
          needs_review: boolean;
          contract_refs: Json;
        };
        Relationships: [];
      };
      company_awarded_events: {
        Row: {
          id: string;
          title: string;
          description: string;
          category_id: string;
          event_date: string;
          event_end_date: string | null;
          start_time: string | null;
          division: string;
          district: string;
          venue_name: string | null;
          address_line: string | null;
          guest_count: number;
          agreed_total_amount: number | null;
          status: EventStatus;
          created_at: string;
          ready_for_completion_at: string | null;
          completed_at: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          cancellation_reason: string | null;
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
          accepts_rfqs: boolean;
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
          accepts_rfqs: boolean;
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
      host_event_tasks: {
        Row: {
          id: string;
          event_id: string;
          title: string;
          description: string | null;
          due_at: string | null;
          status: TaskStatus;
          display_order: number;
          completed_at: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'event_tasks_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      host_event_booking_status: {
        Row: {
          event_id: string;
          vendor_category_id: string;
          status: BookingStatus;
          service_date: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bookings_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rfqs_category_id_fkey';
            columns: ['vendor_category_id'];
            isOneToOne: false;
            referencedRelation: 'vendor_categories';
            referencedColumns: ['id'];
          },
        ];
      };
      my_conversations: {
        Row: {
          id: string;
          type: ConversationType;
          title: string | null;
          counterpart_label: string;
          counterpart_logo_url: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          unread_count: number;
          is_locked: boolean;
          contacts_unlocked: boolean;
          event_id: string | null;
          rfq_id: string | null;
          booking_id: string | null;
        };
        Relationships: [];
      };
      my_payment_ledger: {
        Row: {
          id: string;
          payment_reference: string;
          purpose: PaymentPurpose;
          direction: string;
          gateway: PaymentGateway;
          amount: number;
          currency: string;
          status: PaymentStatus;
          masked_trx_id: string | null;
          milestone_id: string | null;
          subscription_id: string | null;
          event_id: string | null;
          booking_id: string | null;
          event_title: string | null;
          booking_reference: string | null;
          milestone_title: string | null;
          milestone_sequence: number | null;
          track: EscrowTrack | null;
          viewer_side: string;
          counterpart_label: string;
          gross_amount: number | null;
          commission_amount: number | null;
          net_payout_amount: number | null;
          payout_mode: string | null;
          paid_at: string | null;
          created_at: string;
          refunded_total: number;
          payment_kind: string | null;
          refund_mode: string | null;
          original_payment_reference: string | null;
        };
        Relationships: [];
      };
      my_escrow_milestones_ledger: {
        Row: {
          id: string;
          track: EscrowTrack;
          event_id: string;
          bid_id: string | null;
          booking_id: string | null;
          viewer_side: string;
          milestone_type: MilestoneType;
          title: string;
          sequence_order: number;
          percentage: number;
          gross_amount: number;
          commission_rate_pct: number | null;
          commission_amount: number | null;
          net_payout_amount: number | null;
          refunded_amount: number;
          due_date: string;
          status: MilestoneStatus;
          funded_at: string | null;
          funded_payment_id: string | null;
          release_requested_at: string | null;
          auto_approve_after: string | null;
          approved_at: string | null;
          auto_approved: boolean;
          released_at: string | null;
          payout_payment_id: string | null;
          event_title: string;
          booking_reference: string | null;
          counterpart_label: string;
          created_at: string;
          retained_amount: number;
          retained_commission_amount: number;
          retained_net_payout_amount: number;
          cancelled_at: string | null;
        };
        Relationships: [];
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
          p_expected_hash?: string | null;
        };
        Returns: EventStatus;
      };
      company_withdraw_from_event: {
        Args: {
          p_event_id: string;
          p_reason: string;
          p_expected_hash: string;
        };
        Returns: Json;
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
          accepts_rfqs: boolean;
          verified_at: string | null;
          min_base_price: number | null;
          active_services_count: number;
          tentative_on_date: boolean;
          total_count: number;
        }>;
      };
      calculate_line_items_total: {
        Args: {
          p_line_items: Json;
        };
        Returns: number;
      };
      send_rfq: {
        Args: {
          p_event_id: string;
          p_vendor_id: string;
          p_vendor_service_id: string | null;
          p_category_id: string;
          p_title: string;
          p_requirements: string;
          p_service_date: string;
          p_guest_or_unit_count: number;
          p_target_budget: number | null;
          p_delivery_location: string;
          p_response_deadline: string;
        };
        Returns: string;
      };
      cancel_rfq: {
        Args: {
          p_rfq_id: string;
          p_note?: string | null;
        };
        Returns: RfqStatus;
      };
      decline_rfq: {
        Args: {
          p_rfq_id: string;
          p_reason?: string | null;
        };
        Returns: RfqStatus;
      };
      submit_quotation: {
        Args: {
          p_rfq_id: string;
          p_quoted_amount: number;
          p_line_items: Json;
          p_inclusions?: string | null;
          p_exclusions?: string | null;
          p_terms?: string | null;
          p_valid_until?: string | null;
        };
        Returns: string;
      };
      counter_quotation: {
        Args: {
          p_quotation_id: string;
          p_counter_amount: number;
          p_note?: string | null;
        };
        Returns: QuotationStatus;
      };
      revise_quotation: {
        Args: {
          p_quotation_id: string;
          p_revised_amount: number;
          p_line_items: Json;
          p_note?: string | null;
          p_valid_until?: string | null;
        };
        Returns: number;
      };
      withdraw_quotation: {
        Args: {
          p_quotation_id: string;
          p_note?: string | null;
        };
        Returns: QuotationStatus;
      };
      get_quotation_commission_rate: {
        Args: {
          p_quotation_id: string;
        };
        Returns: number;
      };
      accept_quotation: {
        Args: {
          p_quotation_id: string;
        };
        Returns: Json;
      };
      confirm_booking: {
        Args: {
          p_booking_id: string;
        };
        Returns: BookingStatus;
      };
      release_booking_dates: {
        Args: {
          p_booking_id: string;
        };
        Returns: number;
      };
      start_delivery: {
        Args: {
          p_booking_id: string;
        };
        Returns: BookingStatus;
      };
      mark_delivered: {
        Args: {
          p_booking_id: string;
          p_note?: string | null;
        };
        Returns: BookingStatus;
      };
      confirm_booking_completed: {
        Args: {
          p_booking_id: string;
        };
        Returns: BookingStatus;
      };
      cancel_booking: {
        Args: {
          p_booking_id: string;
          p_reason: string;
          p_expected_hash?: string | null;
        };
        Returns: BookingStatus;
      };
      mark_event_ready: {
        Args: {
          p_event_id: string;
        };
        Returns: string;
      };
      confirm_event_completed: {
        Args: {
          p_event_id: string;
        };
        Returns: EventStatus;
      };
      upsert_event_task: {
        Args: {
          p_event_id: string;
          p_task_id?: string | null;
          p_title?: string | null;
          p_description?: string | null;
          p_due_at?: string | null;
          p_booking_id?: string | null;
          p_assigned_to_profile_id?: string | null;
          p_is_visible_to_host?: boolean;
          p_status?: TaskStatus;
        };
        Returns: string;
      };
      set_task_status: {
        Args: {
          p_task_id: string;
          p_status: TaskStatus;
          p_note?: string | null;
        };
        Returns: TaskStatus;
      };
      reorder_event_tasks: {
        Args: {
          p_event_id: string;
          p_task_ids: string[];
        };
        Returns: number;
      };
      is_conversation_participant: {
        Args: {
          p_conversation_id: string;
        };
        Returns: boolean;
      };
      conversation_contacts_unlocked: {
        Args: {
          p_conversation_id: string;
        };
        Returns: boolean;
      };
      notification_requires_email: {
        Args: {
          p_type: NotificationType;
        };
        Returns: boolean;
      };
      send_chat_message: {
        Args: {
          p_conversation_id: string;
          p_body: string;
          p_attachment_path?: string | null;
          p_attachment_name?: string | null;
        };
        Returns: Array<{
          id: string;
          conversation_id: string;
          sender_id: string | null;
          body: string;
          attachment_path: string | null;
          attachment_name: string | null;
          is_system_message: boolean;
          is_redacted: boolean;
          created_at: string;
        }>;
      };
      mark_conversation_read: {
        Args: {
          p_conversation_id: string;
        };
        Returns: string;
      };
      mark_notifications_read: {
        Args: {
          p_ids?: string[] | null;
        };
        Returns: number;
      };
      claim_pending_email_notifications: {
        Args: {
          p_limit?: number;
          p_daily_cap?: number;
        };
        Returns: Array<{
          id: string;
          recipient_id: string;
          recipient_email: string;
          preferred_locale: string;
          type: NotificationType;
          title: string;
          body: string;
          params: Json;
          action_url: string | null;
          email_attempts: number;
          created_at: string;
        }>;
      };
      mark_notification_emailed: {
        Args: {
          p_id: string;
          p_ok: boolean;
          p_error?: string | null;
        };
        Returns: undefined;
      };
      effective_plan: {
        Args: {
          p_user_id: string;
        };
        Returns: Array<{
          plan_id: string;
          plan_code: string;
          target_role: UserRole;
          tier: PlanTier;
          name_en: string;
          name_bn: string;
          can_transact: boolean;
          max_events_lifetime: number | null;
          max_events_per_month: number | null;
          max_invites_per_event: number | null;
          max_bids_per_month: number | null;
          max_rfqs_per_month: number | null;
          max_quotations_per_month: number | null;
          max_active_services: number | null;
          max_portfolio_images: number;
          is_paid: boolean;
          is_in_grace: boolean;
          subscription_id: string | null;
          subscription_status: SubscriptionStatus | null;
          billing_cycle: BillingCycle | null;
          current_period_start: string | null;
          current_period_end: string | null;
          grace_period_end: string | null;
          cancel_at_period_end: boolean;
        }>;
      };
      get_my_subscription_summary: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      get_commission_rate: {
        Args: {
          p_party: string;
        };
        Returns: number;
      };
      admin_set_commission_rate: {
        Args: {
          p_party: string;
          p_pct: number;
        };
        Returns: number;
      };
      get_public_pricing: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      schedule_cancel_at_period_end: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      resume_subscription: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      activate_subscription: {
        Args: {
          p_user_id: string;
          p_plan_code: string;
          p_billing_cycle?: BillingCycle;
          p_period_start?: string;
        };
        Returns: string;
      };
      admin_grant_subscription: {
        Args: {
          p_user_id: string;
          p_plan_code: string;
          p_days: number;
          p_status: SubscriptionStatus;
          p_reason: string;
        };
        Returns: string;
      };
      admin_revoke_subscription: {
        Args: {
          p_user_id: string;
          p_reason: string;
        };
        Returns: string;
      };
      admin_search_user_subscriptions: {
        Args: {
          p_query?: string | null;
          p_limit?: number;
        };
        Returns: Json;
      };
      process_subscription_expiries: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      create_payment_session: {
        Args: {
          p_milestone_id: string;
          p_gateway: PaymentGateway;
        };
        Returns: Json;
      };
      create_subscription_payment_session: {
        Args: {
          p_plan_code: string;
          p_billing_cycle: BillingCycle;
          p_gateway: PaymentGateway;
        };
        Returns: Json;
      };
      record_payment_session: {
        Args: {
          p_payment_id: string;
          p_session_key: string;
        };
        Returns: boolean;
      };
      complete_payment: {
        Args: {
          p_payment_reference: string;
          p_gateway: PaymentGateway;
          p_verified: Json;
        };
        Returns: Json;
      };
      fail_payment: {
        Args: {
          p_payment_reference: string;
          p_gateway: PaymentGateway;
          p_status: PaymentStatus;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      get_payment_for_gateway: {
        Args: {
          p_payment_reference?: string | null;
          p_session_key?: string | null;
        };
        Returns: Json;
      };
      whitelist_gateway_payload: {
        Args: {
          p_gateway: PaymentGateway;
          p_raw: Json;
        };
        Returns: Json;
      };
      get_payout_mode: {
        Args: Record<string, never>;
        Returns: string;
      };
      request_milestone_release: {
        Args: {
          p_milestone_id: string;
          p_note?: string | null;
        };
        Returns: Json;
      };
      approve_milestone_release: {
        Args: {
          p_milestone_id: string;
        };
        Returns: Json;
      };
      admin_log_payout: {
        Args: {
          p_milestone_id: string;
          p_reference: string;
          p_note?: string | null;
        };
        Returns: Json;
      };
      process_auto_approvals: {
        Args: Record<string, never>;
        Returns: number;
      };
      get_receipt: {
        Args: {
          p_payment_id: string;
        };
        Returns: Json;
      };
      get_refund_mode: {
        Args: Record<string, never>;
        Returns: string;
      };
      cancellation_refund_pct: {
        Args: {
          p_days: number;
          p_is_advance: boolean;
          p_payer_cancel: boolean;
        };
        Returns: number;
      };
      preview_cancellation: {
        Args: {
          p_target_type: string;
          p_target_id: string;
        };
        Returns: Json;
      };
      settle_pending_refunds: {
        Args: {
          p_limit?: number;
        };
        Returns: number;
      };
      admin_log_refund: {
        Args: {
          p_payment_id: string;
          p_reference: string;
          p_note?: string | null;
        };
        Returns: Json;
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
      rfq_status: RfqStatus;
      quotation_status: QuotationStatus;
      booking_status: BookingStatus;
      task_status: TaskStatus;
      conversation_type: ConversationType;
      notification_type: NotificationType;
      payment_gateway: PaymentGateway;
      payment_purpose: PaymentPurpose;
      payment_status: PaymentStatus;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
