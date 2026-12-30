-- ============================================================================
-- PlanKori — Slice S11c Enum Additions (Run BEFORE 0013_s11c_cancellation_refunds.sql)
-- File: supabase/migrations/0013a_s11c_enum_additions.sql
-- Purpose: Safely add enum values outside a multi-statement transaction block
--          so PostgreSQL 15+ commits them before 0013 references them.
-- Prerequisite: 0001..0012 migrations applied.
-- ============================================================================

ALTER TYPE public.milestone_status ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'contract_cancelled';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'refund_settled';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'strike_threshold';
