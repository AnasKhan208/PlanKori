-- ============================================================================
-- PlanKori — Slice S9 Migration: Context-Scoped Realtime Chat, In-App
--            Notifications & Critical Transactional Email Pipeline
-- File: supabase/migrations/0009_s09_chat_notifications.sql
-- Prerequisite: 0001..0008 migrations applied
-- Target: Hosted Supabase PostgreSQL 15+ (Apply via Supabase SQL Editor)
-- Decisions Applied:
--   D1:  SELECT-only client privileges & policies on conversations,
--        conversation_participants, messages, notifications; zero direct
--        client INSERT/UPDATE/DELETE; all writes via SECURITY DEFINER RPCs
--        and triggers.
--   D2:  conversations.company_id, plain nullable dispute_id (FK in S12),
--        type reference CHECKs, and partial UNIQUE indexes preventing
--        duplicate host_company / company_vendor / dispute_mediation threads.a
--   D3:  AFTER INSERT/UPDATE triggers on event_invitations, bids, events,
--        rfqs, quotations, bookings, companies, vendors; idempotent backfill;
--        notification failure exception-isolation; full 27-value notification_type.
--   D4:  Live contact unlock check conversation_contacts_unlocked() requiring
--        events.status IN ('in_progress','completed') or bookings.status IN
--        ('confirmed','in_delivery','delivered','completed').
--   D5:  send_chat_message (DB rate limit 30/min, body/attachment rules,
--        redaction while locked) & mark_conversation_read (clears chat notifs).
--   D6:  Localized notification params & system_key/system_params, action_url
--        relative-path validation, hidden email tracking columns, chat collapse,
--        60s dedupe, mark_notifications_read.
--   D7:  notification_requires_email(), claim_pending_email_notifications()
--        (Asia/Dhaka daily cap), mark_notification_emailed() (service_role only).
--   D8:  Add public.messages to supabase_realtime publication.
--   D9:  Owner-rights security_barrier view public.my_conversations with safe
--        counterpart labels ("Host" pre-award, host first name post-award).
--   D10: Private chat-attachments bucket (3 MB, WebP/JPEG/PNG/PDF) + policies.
-- ============================================================================

-- 1. ENUMERATED TYPES (D1, D3)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'conversation_type') THEN
    CREATE TYPE public.conversation_type AS ENUM (
      'host_company',
      'company_vendor',
      'dispute_mediation'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_type') THEN
    CREATE TYPE public.notification_type AS ENUM (
      'event_invited',
      'invitation_declined',
      'bid_received',
      'bid_withdrawn',
      'bid_shortlisted',
      'bid_accepted',
      'bid_rejected',
      'event_cancelled',
      'event_completed',
      'rfq_received',
      'rfq_updated',
      'quotation_received',
      'quotation_updated',
      'booking_created',
      'booking_confirmed',
      'booking_delivered',
      'booking_completed',
      'booking_cancelled',
      'milestone_funded',
      'milestone_release_requested',
      'milestone_released',
      'chat_message',
      'subscription_expiring',
      'verification_updated',
      'dispute_opened',
      'dispute_resolved',
      'review_received'
    );
  END IF;
END;
$$;

-- Ensure all S9+ enum values exist if notification_type was pre-created earlier
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'invitation_declined';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'bid_withdrawn';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'event_cancelled';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'event_completed';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'rfq_updated';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'booking_created';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'booking_completed';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'booking_cancelled';

-- 2. TABLES, CONSTRAINTS & INDEXES (D1, D2, D6)
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.conversation_type NOT NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  rfq_id uuid REFERENCES public.rfqs(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  dispute_id uuid, -- Plain nullable uuid until S12 adds disputes FK (D2)
  title text,
  last_message_at timestamptz,
  is_locked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_conversations_type_refs') THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT chk_conversations_type_refs CHECK (
        (type = 'host_company' AND event_id IS NOT NULL AND company_id IS NOT NULL AND rfq_id IS NULL AND booking_id IS NULL AND dispute_id IS NULL)
        OR
        (type = 'company_vendor' AND rfq_id IS NOT NULL AND dispute_id IS NULL)
        OR
        (type = 'dispute_mediation' AND dispute_id IS NOT NULL)
      );
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_host_company_unique
  ON public.conversations (event_id, company_id)
  WHERE type = 'host_company';

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_company_vendor_unique
  ON public.conversations (rfq_id)
  WHERE type = 'company_vendor';

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_dispute_unique
  ON public.conversations (dispute_id)
  WHERE type = 'dispute_mediation';

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg
  ON public.conversations (last_message_at DESC NULLS LAST, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_booking
  ON public.conversations (booking_id)
  WHERE booking_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_participants_profile
  ON public.conversation_participants (profile_id, conversation_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body text NOT NULL,
  attachment_path text,
  attachment_name text,
  is_system_message boolean NOT NULL DEFAULT false,
  is_redacted boolean NOT NULL DEFAULT false,
  system_key text,
  system_params jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS system_key text,
  ADD COLUMN IF NOT EXISTS system_params jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_messages_body_or_attachment') THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT chk_messages_body_or_attachment CHECK (
        (is_system_message = true AND char_length(body) BETWEEN 1 AND 2000)
        OR
        (
          is_system_message = false
          AND (
            char_length(btrim(body)) BETWEEN 1 AND 2000
            OR (attachment_path IS NOT NULL AND char_length(body) <= 2000)
          )
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_messages_attachment_name_len') THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT chk_messages_attachment_name_len CHECK (
        attachment_name IS NULL OR char_length(attachment_name) <= 120
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_messages_system_sender') THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT chk_messages_system_sender CHECK (
        NOT is_system_message OR sender_id IS NULL
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_messages_convo_time
  ON public.messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.notification_type NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_url text,
  entity_type text,
  entity_id uuid,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  email_required boolean NOT NULL DEFAULT false,
  email_sent boolean NOT NULL DEFAULT false,
  email_attempts int NOT NULL DEFAULT 0,
  email_last_error text,
  emailed_at timestamptz,
  email_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS email_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_last_error text,
  ADD COLUMN IF NOT EXISTS emailed_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_claimed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_notifications_email_attempts') THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT chk_notifications_email_attempts CHECK (email_attempts >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_notifications_action_url') THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT chk_notifications_action_url CHECK (
        action_url IS NULL
        OR (
          action_url ~ '^/([^/]|$)'
          AND action_url !~ '[\r\n\\]'
          AND action_url !~* '://'
        )
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_notifications_unread
  ON public.notifications (recipient_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_email_pending
  ON public.notifications (created_at ASC)
  WHERE email_required = true AND email_sent = false AND email_attempts < 3;

CREATE INDEX IF NOT EXISTS idx_notifications_emailed_at
  ON public.notifications (emailed_at)
  WHERE email_sent = true AND emailed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_dedupe
  ON public.notifications (recipient_id, type, entity_id, created_at DESC);

-- 3. PARTICIPANT HELPER, RLS (SELECT-ONLY), PRIVILEGES & REALTIME (D1, D6, D8)
CREATE OR REPLACE FUNCTION public.is_conversation_participant(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.profile_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_conversation_participant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_conversation_participant(uuid) TO authenticated, service_role;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "conversations_select" ON public.conversations;
DROP POLICY IF EXISTS "conversations_insert_auth" ON public.conversations;
DROP POLICY IF EXISTS "conversations_update_admin" ON public.conversations;

CREATE POLICY "conversations_select" ON public.conversations
  FOR SELECT USING (
    public.is_admin()
    OR public.is_conversation_participant(id)
  );

DROP POLICY IF EXISTS "conversation_participants_select" ON public.conversation_participants;
DROP POLICY IF EXISTS "conversation_participants_insert" ON public.conversation_participants;
DROP POLICY IF EXISTS "conversation_participants_update_own" ON public.conversation_participants;

CREATE POLICY "conversation_participants_select" ON public.conversation_participants
  FOR SELECT USING (
    public.is_admin()
    OR public.is_conversation_participant(conversation_id)
  );

DROP POLICY IF EXISTS "messages_select" ON public.messages;
DROP POLICY IF EXISTS "messages_insert" ON public.messages;
DROP POLICY IF EXISTS "messages_update_admin" ON public.messages;

CREATE POLICY "messages_select" ON public.messages
  FOR SELECT USING (
    public.is_admin()
    OR public.is_conversation_participant(conversation_id)
  );

DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_auth" ON public.notifications;

CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT USING (
    recipient_id = auth.uid()
    OR public.is_admin()
  );

REVOKE ALL ON TABLE public.conversations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversations TO authenticated;

REVOKE ALL ON TABLE public.conversation_participants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversation_participants TO authenticated;

REVOKE ALL ON TABLE public.messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.messages TO authenticated;

-- D6: Column-level SELECT on notifications omits email_attempts, email_last_error, emailed_at
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  recipient_id,
  type,
  title,
  body,
  params,
  action_url,
  entity_type,
  entity_id,
  is_read,
  read_at,
  email_required,
  email_sent,
  created_at
) ON TABLE public.notifications TO authenticated;

-- D8: Add public.messages to supabase_realtime publication idempotently
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    END IF;
  END IF;
END;
$$;

-- 4. PRIVATE STORAGE BUCKET chat-attachments & POLICIES (D10)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-attachments',
  'chat-attachments',
  false,
  3145728,
  ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 3145728,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "storage_chat_attachments_read" ON storage.objects;
CREATE POLICY "storage_chat_attachments_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'chat-attachments'
    AND (
      public.is_admin()
      OR (
        (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_conversation_participant(((storage.foldername(name))[1])::uuid)
      )
    )
  );

DROP POLICY IF EXISTS "storage_chat_attachments_write" ON storage.objects;
CREATE POLICY "storage_chat_attachments_write" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'chat-attachments'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_conversation_participant(((storage.foldername(name))[1])::uuid)
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = ((storage.foldername(name))[1])::uuid
        AND c.is_locked = false
    )
  );

DROP POLICY IF EXISTS "storage_chat_attachments_delete_admin" ON storage.objects;
CREATE POLICY "storage_chat_attachments_delete_admin" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'chat-attachments'
    AND public.is_admin()
  );

-- 5. PURE & INTERNAL HELPER FUNCTIONS (D3, D4, D6, D7)
CREATE OR REPLACE FUNCTION public.notification_requires_email(p_type public.notification_type)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_type IN (
    'event_invited',
    'bid_accepted',
    'verification_updated',
    'booking_confirmed',
    'milestone_funded',
    'milestone_released',
    'dispute_opened',
    'dispute_resolved',
    'subscription_expiring'
  );
$$;

REVOKE ALL ON FUNCTION public.notification_requires_email(public.notification_type) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notification_requires_email(public.notification_type) TO authenticated, service_role;

-- D4: Contacts remain hidden until Advance Escrow is funded
-- (events.status IN ('in_progress', 'completed') or bookings.status IN ('confirmed','in_delivery','delivered','completed'))
CREATE OR REPLACE FUNCTION public.conversation_contacts_unlocked(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv public.conversations%ROWTYPE;
  v_event_status public.event_status;
  v_booking_status public.booking_status;
BEGIN
  SELECT *
  INTO v_conv
  FROM public.conversations
  WHERE id = p_conversation_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_conv.type = 'host_company' THEN
    SELECT e.status
    INTO v_event_status
    FROM public.events e
    WHERE e.id = v_conv.event_id;

    RETURN v_event_status IN ('in_progress', 'completed');
  ELSIF v_conv.type = 'company_vendor' THEN
    IF v_conv.booking_id IS NULL THEN
      RETURN false;
    END IF;

    SELECT bk.status
    INTO v_booking_status
    FROM public.bookings bk
    WHERE bk.id = v_conv.booking_id;

    RETURN v_booking_status IN ('confirmed', 'in_delivery', 'delivered', 'completed');
  ELSIF v_conv.type = 'dispute_mediation' THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.conversation_contacts_unlocked(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.conversation_contacts_unlocked(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._record_notification_trigger_failure()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.rate_limit_buckets (key, tokens, window_started_at)
  VALUES ('sys:notif_trigger_failures', 1, now())
  ON CONFLICT (key) DO UPDATE
  SET
    tokens = public.rate_limit_buckets.tokens + 1,
    updated_at = now();
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._record_notification_trigger_failure() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._record_notification_trigger_failure() TO service_role;

CREATE OR REPLACE FUNCTION public.ensure_host_company_conversation(
  p_event_id uuid,
  p_company_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host_id uuid;
  v_title text;
  v_comp_owner_id uuid;
  v_convo_id uuid;
BEGIN
  IF p_event_id IS NULL OR p_company_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: event_id and company_id are required' USING ERRCODE = '22023';
  END IF;

  SELECT e.host_id, e.title
  INTO v_host_id, v_title
  FROM public.events e
  WHERE e.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Event not found for conversation' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.owner_id
  INTO v_comp_owner_id
  FROM public.companies c
  WHERE c.id = p_company_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Company not found for conversation' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.conversations (type, event_id, company_id, title)
  VALUES ('host_company', p_event_id, p_company_id, v_title)
  ON CONFLICT (event_id, company_id) WHERE type = 'host_company'
  DO UPDATE SET title = EXCLUDED.title
  RETURNING id INTO v_convo_id;

  INSERT INTO public.conversation_participants (conversation_id, profile_id)
  VALUES (v_convo_id, v_host_id), (v_convo_id, v_comp_owner_id)
  ON CONFLICT (conversation_id, profile_id) DO NOTHING;

  RETURN v_convo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_host_company_conversation(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_host_company_conversation(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ensure_company_vendor_conversation(
  p_rfq_id uuid,
  p_booking_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_id uuid;
  v_title text;
  v_comp_owner_id uuid;
  v_vend_owner_id uuid;
  v_convo_id uuid;
BEGIN
  IF p_rfq_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rfq_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT r.event_id, r.title, c.owner_id, v.owner_id
  INTO v_event_id, v_title, v_comp_owner_id, v_vend_owner_id
  FROM public.rfqs r
  JOIN public.companies c ON c.id = r.company_id
  JOIN public.vendors v ON v.id = r.vendor_id
  WHERE r.id = p_rfq_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: RFQ not found for conversation' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.conversations (type, event_id, rfq_id, booking_id, title)
  VALUES ('company_vendor', v_event_id, p_rfq_id, p_booking_id, v_title)
  ON CONFLICT (rfq_id) WHERE type = 'company_vendor'
  DO UPDATE SET
    booking_id = COALESCE(public.conversations.booking_id, EXCLUDED.booking_id),
    title = EXCLUDED.title
  RETURNING id INTO v_convo_id;

  INSERT INTO public.conversation_participants (conversation_id, profile_id)
  VALUES (v_convo_id, v_comp_owner_id), (v_convo_id, v_vend_owner_id)
  ON CONFLICT (conversation_id, profile_id) DO NOTHING;

  RETURN v_convo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_company_vendor_conversation(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_company_vendor_conversation(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.append_system_message(
  p_conversation_id uuid,
  p_system_key text,
  p_system_params jsonb DEFAULT '{}'::jsonb,
  p_fallback_body text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_body text;
  v_msg_id uuid;
  v_created_at timestamptz;
BEGIN
  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_conversation_id is required' USING ERRCODE = '22023';
  END IF;

  IF NULLIF(btrim(COALESCE(p_system_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: p_system_key is required' USING ERRCODE = '22023';
  END IF;

  v_body := left(COALESCE(NULLIF(btrim(COALESCE(p_fallback_body, '')), ''), p_system_key), 2000);

  INSERT INTO public.messages (
    conversation_id,
    sender_id,
    body,
    is_system_message,
    is_redacted,
    system_key,
    system_params
  ) VALUES (
    p_conversation_id,
    NULL,
    v_body,
    true,
    false,
    p_system_key,
    COALESCE(p_system_params, '{}'::jsonb)
  )
  RETURNING id, created_at INTO v_msg_id, v_created_at;

  UPDATE public.conversations
  SET last_message_at = GREATEST(COALESCE(last_message_at, v_created_at), v_created_at)
  WHERE id = p_conversation_id;

  RETURN v_msg_id;
END;
$$;

REVOKE ALL ON FUNCTION public.append_system_message(uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_system_message(uuid, text, jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.create_notification(
  p_recipient_id uuid,
  p_type public.notification_type,
  p_title text,
  p_body text,
  p_action_url text DEFAULT NULL,
  p_entity_type text DEFAULT NULL,
  p_entity_id uuid DEFAULT NULL,
  p_params jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action_url text := NULLIF(btrim(COALESCE(p_action_url, '')), '');
  v_title text := left(btrim(COALESCE(p_title, '')), 200);
  v_body text := left(btrim(COALESCE(p_body, '')), 1000);
  v_existing_id uuid;
  v_notif_id uuid;
BEGIN
  IF p_recipient_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: recipient_id is required' USING ERRCODE = '22023';
  END IF;

  IF v_title = '' OR v_body = '' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: notification title and body are required' USING ERRCODE = '22023';
  END IF;

  IF v_action_url IS NOT NULL THEN
    IF v_action_url !~ '^/([^/]|$)'
       OR v_action_url ~ '[\r\n\\]'
       OR v_action_url ~* '://' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: action_url must be a safe internal relative path' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Collapse unread chat notifications per (recipient, conversation) (D6)
  IF p_type = 'chat_message' AND p_entity_id IS NOT NULL THEN
    SELECT n.id
    INTO v_existing_id
    FROM public.notifications n
    WHERE n.recipient_id = p_recipient_id
      AND n.type = 'chat_message'
      AND n.entity_id = p_entity_id
      AND n.is_read = false
    ORDER BY n.created_at DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  -- 60-second idempotency per (recipient, type, entity_id, params) (D6)
  -- Comparing params prevents distinct state transitions on the same entity within 60s
  -- (e.g. verification verified -> rejected/suspended, or quotation revised -> withdrawn)
  -- from being swallowed while still deduplicating identical retries.
  SELECT n.id
  INTO v_existing_id
  FROM public.notifications n
  WHERE n.recipient_id = p_recipient_id
    AND n.type = p_type
    AND n.entity_id IS NOT DISTINCT FROM p_entity_id
    AND n.params IS NOT DISTINCT FROM COALESCE(p_params, '{}'::jsonb)
    AND n.created_at >= now() - interval '60 seconds'
  ORDER BY n.created_at DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    body,
    params,
    action_url,
    entity_type,
    entity_id,
    email_required
  ) VALUES (
    p_recipient_id,
    p_type,
    v_title,
    v_body,
    COALESCE(p_params, '{}'::jsonb),
    v_action_url,
    NULLIF(btrim(COALESCE(p_entity_type, '')), ''),
    p_entity_id,
    public.notification_requires_email(p_type)
  )
  RETURNING id INTO v_notif_id;

  RETURN v_notif_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_notification(uuid, public.notification_type, text, text, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, public.notification_type, text, text, text, text, uuid, jsonb) TO service_role;

-- 6. CLIENT-CALLABLE CHAT & NOTIFICATION RPCs (D5, D6) + SERVICE-ROLE EMAIL RPCs (D7)
CREATE OR REPLACE FUNCTION public.send_chat_message(
  p_conversation_id uuid,
  p_body text,
  p_attachment_path text DEFAULT NULL,
  p_attachment_name text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  body text,
  attachment_path text,
  attachment_name text,
  is_system_message boolean,
  is_redacted boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_conv public.conversations%ROWTYPE;
  v_raw_body text;
  v_clean_body text;
  v_att_path text := NULLIF(btrim(COALESCE(p_attachment_path, '')), '');
  v_att_name text := NULLIF(btrim(COALESCE(p_attachment_name, '')), '');
  v_expected_prefix text;
  v_file_seg text;
  v_unlocked boolean;
  v_is_redacted boolean := false;
  v_rate_ok boolean;
  v_msg_id uuid;
  v_created_at timestamptz;
  v_other_id uuid;
  v_preview text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '28000';
  END IF;

  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Conversation ID is required' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.is_active = true AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Active profile required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_conv
  FROM public.conversations c
  WHERE c.id = p_conversation_id
  FOR UPDATE;

  IF NOT FOUND OR NOT public.is_conversation_participant(p_conversation_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: You are not a participant of this conversation' USING ERRCODE = '42501';
  END IF;

  IF v_conv.is_locked THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: This conversation is locked' USING ERRCODE = '22023';
  END IF;

  -- DB-level rate limit (D5: 30 messages per 60s per user)
  v_rate_ok := public.check_rate_limit('msg:' || lower(v_uid::text), 30, 60);
  IF NOT v_rate_ok THEN
    RAISE EXCEPTION 'RATE_LIMITED: Too many messages sent. Please wait a minute.' USING ERRCODE = 'P0001';
  END IF;

  -- Validate attachment path & name if provided
  IF v_att_path IS NOT NULL THEN
    v_expected_prefix := lower(p_conversation_id::text) || '/' || lower(v_uid::text) || '/';
    IF left(lower(v_att_path), char_length(v_expected_prefix)) <> v_expected_prefix THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Attachment path must belong to your folder in this conversation'
        USING ERRCODE = '22023';
    END IF;

    v_file_seg := substr(v_att_path, char_length(v_expected_prefix) + 1);
    IF v_file_seg = ''
       OR v_file_seg LIKE '%/%'
       OR v_file_seg LIKE '%..%'
       OR v_file_seg LIKE '%\\%'
       OR v_file_seg LIKE '%\%%' ESCAPE '\'
       OR v_file_seg !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,140}$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invalid attachment filename' USING ERRCODE = '22023';
    END IF;
    v_att_path := v_expected_prefix || v_file_seg;
  END IF;

  IF v_att_name IS NOT NULL AND char_length(v_att_name) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Attachment name must be at most 120 characters' USING ERRCODE = '22023';
  END IF;

  -- Validate body (1..2000 trimmed, or empty ONLY when attachment is present)
  v_raw_body := btrim(COALESCE(p_body, ''));
  IF v_att_path IS NULL THEN
    IF char_length(v_raw_body) < 1 OR char_length(v_raw_body) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Message body must be between 1 and 2000 characters' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF char_length(v_raw_body) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Message body must be at most 2000 characters' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Evaluate contact unlock live at send time (D4)
  v_unlocked := public.conversation_contacts_unlocked(p_conversation_id);

  IF NOT v_unlocked THEN
    v_clean_body := public.redact_contact_info(v_raw_body);
    IF v_clean_body <> v_raw_body THEN
      v_is_redacted := true;
    END IF;
    IF char_length(v_clean_body) > 2000 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Redacted message exceeds 2000 characters' USING ERRCODE = '22023';
    END IF;

    IF v_att_name IS NOT NULL THEN
      IF public.redact_contact_info(v_att_name) <> v_att_name THEN
        v_is_redacted := true;
      END IF;
      v_att_name := left(public.redact_contact_info(v_att_name), 120);
    END IF;
  ELSE
    v_clean_body := v_raw_body;
  END IF;

  INSERT INTO public.messages (
    conversation_id,
    sender_id,
    body,
    attachment_path,
    attachment_name,
    is_system_message,
    is_redacted
  ) VALUES (
    p_conversation_id,
    v_uid,
    v_clean_body,
    v_att_path,
    v_att_name,
    false,
    v_is_redacted
  )
  RETURNING
    public.messages.id,
    public.messages.created_at
  INTO v_msg_id, v_created_at;

  UPDATE public.conversations
  SET last_message_at = v_created_at
  WHERE public.conversations.id = p_conversation_id;

  UPDATE public.conversation_participants
  SET last_read_at = v_created_at
  WHERE public.conversation_participants.conversation_id = p_conversation_id
    AND public.conversation_participants.profile_id = v_uid;

  -- Collapsed in-app chat notification for recipient(s) (never email, never breaks send)
  v_preview := CASE
    WHEN char_length(v_clean_body) > 0 THEN left(v_clean_body, 120)
    ELSE COALESCE(v_att_name, 'Attachment')
  END;

  BEGIN
    FOR v_other_id IN
      SELECT cp.profile_id
      FROM public.conversation_participants cp
      WHERE cp.conversation_id = p_conversation_id
        AND cp.profile_id <> v_uid
    LOOP
      PERFORM public.create_notification(
        v_other_id,
        'chat_message'::public.notification_type,
        'New message',
        COALESCE(v_conv.title, 'Conversation') || ': ' || v_preview,
        '/messages/' || p_conversation_id::text,
        'conversation',
        p_conversation_id,
        jsonb_build_object(
          'conversationTitle', COALESCE(v_conv.title, 'Conversation')
        )
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public._record_notification_trigger_failure();
  END;

  RETURN QUERY
  SELECT
    m.id,
    m.conversation_id,
    m.sender_id,
    m.body,
    m.attachment_path,
    m.attachment_name,
    m.is_system_message,
    m.is_redacted,
    m.created_at
  FROM public.messages m
  WHERE m.id = v_msg_id;
END;
$$;

REVOKE ALL ON FUNCTION public.send_chat_message(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_chat_message(uuid, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mark_conversation_read(p_conversation_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '28000';
  END IF;

  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Conversation ID is required' USING ERRCODE = '22023';
  END IF;

  IF NOT public.is_conversation_participant(p_conversation_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: You are not a participant of this conversation' USING ERRCODE = '42501';
  END IF;

  UPDATE public.conversation_participants
  SET last_read_at = v_now
  WHERE conversation_id = p_conversation_id
    AND profile_id = v_uid;

  UPDATE public.notifications
  SET
    is_read = true,
    read_at = v_now
  WHERE recipient_id = v_uid
    AND type = 'chat_message'
    AND entity_type = 'conversation'
    AND entity_id = p_conversation_id
    AND is_read = false;

  RETURN v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_ids uuid[] DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication required' USING ERRCODE = '28000';
  END IF;

  IF p_ids IS NULL THEN
    UPDATE public.notifications
    SET is_read = true, read_at = v_now
    WHERE recipient_id = v_uid AND is_read = false;
  ELSE
    UPDATE public.notifications
    SET is_read = true, read_at = v_now
    WHERE recipient_id = v_uid
      AND is_read = false
      AND id = ANY(p_ids);
  END IF;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_notifications_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(uuid[]) TO authenticated, service_role;

-- D7: Service-role-only email dispatcher claim & mark RPCs
CREATE OR REPLACE FUNCTION public.claim_pending_email_notifications(
  p_limit int DEFAULT 10,
  p_daily_cap int DEFAULT 60
)
RETURNS TABLE (
  id uuid,
  recipient_id uuid,
  recipient_email text,
  preferred_locale text,
  type public.notification_type,
  title text,
  body text,
  params jsonb,
  action_url text,
  email_attempts int,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cap int := GREATEST(0, COALESCE(p_daily_cap, 60));
  v_req_limit int := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 10);
  v_day_start timestamptz;
  v_sent_today int := 0;
  v_take int := 0;
BEGIN
  -- Serialize daily cap checks across concurrent dispatcher runs
  PERFORM pg_advisory_xact_lock(hashtext('plankori_email_daily_cap'));

  v_day_start := date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka';

  SELECT count(*)::int
  INTO v_sent_today
  FROM public.notifications n
  WHERE (
      n.email_sent = true
      AND n.emailed_at IS NOT NULL
      AND n.emailed_at >= v_day_start
    )
    OR (
      n.email_sent = false
      AND n.email_claimed_at IS NOT NULL
      AND n.email_claimed_at >= now() - interval '5 minutes'
    );

  v_take := LEAST(v_req_limit, GREATEST(0, v_cap - v_sent_today));

  IF v_take <= 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH picked AS (
    SELECT n.id
    FROM public.notifications n
    JOIN public.profiles p ON p.id = n.recipient_id
    WHERE n.email_required = true
      AND n.email_sent = false
      AND n.email_attempts < 3
      AND (n.email_claimed_at IS NULL OR n.email_claimed_at < now() - interval '5 minutes')
      AND p.is_active = true
      AND p.deleted_at IS NULL
      AND p.email IS NOT NULL
      AND btrim(p.email) <> ''
    ORDER BY n.created_at ASC
    LIMIT v_take
    FOR UPDATE OF n SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.notifications n
    SET email_claimed_at = now()
    FROM picked
    WHERE n.id = picked.id
    RETURNING n.*
  )
  SELECT
    n.id,
    n.recipient_id,
    p.email,
    p.preferred_locale,
    n.type,
    n.title,
    n.body,
    n.params,
    n.action_url,
    n.email_attempts,
    n.created_at
  FROM claimed n
  JOIN public.profiles p ON p.id = n.recipient_id
  ORDER BY n.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_email_notifications(int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_email_notifications(int, int) TO service_role;

CREATE OR REPLACE FUNCTION public.mark_notification_emailed(
  p_id uuid,
  p_ok boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: notification id is required' USING ERRCODE = '22023';
  END IF;

  IF p_ok THEN
    UPDATE public.notifications
    SET
      email_sent = true,
      emailed_at = now(),
      email_claimed_at = NULL,
      email_last_error = CASE
        WHEN p_error IS NOT NULL AND btrim(p_error) <> '' THEN left(btrim(p_error), 500)
        ELSE NULL
      END
    WHERE id = p_id;
  ELSE
    UPDATE public.notifications
    SET
      email_attempts = email_attempts + 1,
      email_claimed_at = NULL,
      email_last_error = left(COALESCE(NULLIF(btrim(COALESCE(p_error, '')), ''), 'Email delivery failed'), 500)
    WHERE id = p_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_notification_emailed(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_notification_emailed(uuid, boolean, text) TO service_role;

-- 7. SAFE COUNTERPART VIEW my_conversations (D9)
-- Owner-rights security_barrier view: filters strictly by cp.profile_id = auth.uid()
-- and never exposes phone, email, address, or host_id.
CREATE OR REPLACE VIEW public.my_conversations
WITH (security_barrier = true)
AS
SELECT
  c.id,
  c.type,
  c.title,
  CASE
    WHEN c.type = 'host_company' THEN
      CASE
        WHEN e.host_id = auth.uid() THEN comp.company_name
        WHEN e.awarded_company_id = c.company_id
             AND e.status IN ('awarded', 'in_progress', 'completed', 'disputed') THEN
          COALESCE(NULLIF(split_part(btrim(host_p.full_name), ' ', 1), ''), 'Host')
        ELSE 'Host'
      END
    WHEN c.type = 'company_vendor' THEN
      CASE
        WHEN rfq_comp.owner_id = auth.uid() THEN rfq_vend.business_name
        ELSE rfq_comp.company_name
      END
    ELSE 'PlanKori Mediation'
  END AS counterpart_label,
  CASE
    WHEN c.type = 'host_company' THEN
      CASE
        WHEN e.host_id = auth.uid()
             AND comp.verification_status = 'verified'
             AND comp.deleted_at IS NULL THEN comp.logo_url
        ELSE NULL
      END
    WHEN c.type = 'company_vendor' THEN
      CASE
        WHEN rfq_comp.owner_id = auth.uid()
             AND rfq_vend.verification_status = 'verified'
             AND rfq_vend.deleted_at IS NULL THEN rfq_vend.logo_url
        WHEN rfq_comp.owner_id <> auth.uid()
             AND rfq_comp.verification_status = 'verified'
             AND rfq_comp.deleted_at IS NULL THEN rfq_comp.logo_url
        ELSE NULL
      END
    ELSE NULL
  END AS counterpart_logo_url,
  c.last_message_at,
  (
    SELECT left(
      CASE
        WHEN btrim(m.body) <> '' THEN m.body
        WHEN m.attachment_name IS NOT NULL AND btrim(m.attachment_name) <> '' THEN '[Attachment] ' || m.attachment_name
        ELSE '[Attachment]'
      END,
      80
    )
    FROM public.messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) AS last_message_preview,
  (
    SELECT count(*)::int
    FROM public.messages m
    WHERE m.conversation_id = c.id
      AND m.is_system_message = false
      AND m.sender_id IS DISTINCT FROM auth.uid()
      AND (cp.last_read_at IS NULL OR m.created_at > cp.last_read_at)
  ) AS unread_count,
  c.is_locked,
  CASE
    WHEN c.type = 'host_company' THEN COALESCE(e.status IN ('in_progress', 'completed'), false)
    WHEN c.type = 'company_vendor' THEN COALESCE(bk.status IN ('confirmed', 'in_delivery', 'delivered', 'completed'), false)
    WHEN c.type = 'dispute_mediation' THEN true
    ELSE false
  END AS contacts_unlocked,
  c.event_id,
  c.rfq_id,
  c.booking_id
FROM public.conversation_participants cp
JOIN public.conversations c ON c.id = cp.conversation_id
LEFT JOIN public.events e ON e.id = c.event_id
LEFT JOIN public.profiles host_p ON host_p.id = e.host_id
LEFT JOIN public.companies comp ON comp.id = c.company_id
LEFT JOIN public.rfqs r ON r.id = c.rfq_id
LEFT JOIN public.companies rfq_comp ON rfq_comp.id = r.company_id
LEFT JOIN public.vendors rfq_vend ON rfq_vend.id = r.vendor_id
LEFT JOIN public.bookings bk ON bk.id = c.booking_id
WHERE cp.profile_id = auth.uid();

REVOKE ALL ON public.my_conversations FROM PUBLIC, anon;
GRANT SELECT ON public.my_conversations TO authenticated, service_role;

-- 8. AFTER INSERT / AFTER UPDATE TRIGGERS ON EXISTING TABLES (D3)
-- Note: Notification blocks catch exceptions so notification failures never roll back parent writes.

-- 8.1 event_invitations
CREATE OR REPLACE FUNCTION public.trg_fn_s09_event_invitations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_title text;
  v_comp_owner_id uuid;
  v_comp_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    BEGIN
      SELECT e.title INTO v_event_title FROM public.events e WHERE e.id = NEW.event_id;
      SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;

      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'event_invited'::public.notification_type,
          'Direct event invitation received',
          'You have been invited to submit a bid for "' || COALESCE(v_event_title, 'an event') || '".',
          '/company/jobs/' || NEW.event_id::text,
          'event_invitation',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'declined' THEN
    BEGIN
      SELECT e.title INTO v_event_title FROM public.events e WHERE e.id = NEW.event_id;
      SELECT c.company_name INTO v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;

      PERFORM public.create_notification(
        NEW.invited_by,
        'invitation_declined'::public.notification_type,
        'Event invitation declined',
        COALESCE(v_comp_name, 'A company') || ' declined your invitation for "' || COALESCE(v_event_title, 'your event') || '".',
        '/host/events/' || NEW.event_id::text,
        'event_invitation',
        NEW.id,
        jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
      );
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_event_invitations() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_event_invitations_notify ON public.event_invitations;
CREATE TRIGGER trg_s09_event_invitations_notify
  AFTER INSERT OR UPDATE ON public.event_invitations
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_event_invitations();

-- 8.2 bids
CREATE OR REPLACE FUNCTION public.trg_fn_s09_bids()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host_id uuid;
  v_event_title text;
  v_comp_owner_id uuid;
  v_comp_name text;
  v_convo_id uuid;
  v_status_changed boolean;
BEGIN
  v_status_changed := (TG_OP = 'INSERT') OR (OLD.status IS DISTINCT FROM NEW.status);
  IF NOT v_status_changed THEN
    RETURN NEW;
  END IF;

  SELECT e.host_id, e.title INTO v_host_id, v_event_title FROM public.events e WHERE e.id = NEW.event_id;
  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;

  IF TG_OP = 'INSERT' AND NEW.status = 'submitted' THEN
    BEGIN
      IF v_host_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_host_id,
          'bid_received'::public.notification_type,
          'New bid received',
          COALESCE(v_comp_name, 'A company') || ' submitted a bid for "' || COALESCE(v_event_title, 'your event') || '".',
          '/host/events/' || NEW.event_id::text || '/bids',
          'bid',
          NEW.id,
          jsonb_build_object(
            'eventTitle', COALESCE(v_event_title, ''),
            'companyName', COALESCE(v_comp_name, ''),
            'amount', NEW.proposed_amount
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'shortlisted' THEN
    v_convo_id := public.ensure_host_company_conversation(NEW.event_id, NEW.company_id);
    PERFORM public.append_system_message(
      v_convo_id,
      'bid_shortlisted',
      jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, '')),
      'Bid shortlisted — pre-award Q&A chat is now open.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_shortlisted'::public.notification_type,
          'Bid shortlisted',
          'Your bid for "' || COALESCE(v_event_title, 'an event') || '" was shortlisted. Chat is now open.',
          '/messages/' || v_convo_id::text,
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'accepted' THEN
    v_convo_id := public.ensure_host_company_conversation(NEW.event_id, NEW.company_id);
    PERFORM public.append_system_message(
      v_convo_id,
      'bid_accepted',
      jsonb_build_object(
        'eventTitle', COALESCE(v_event_title, ''),
        'companyName', COALESCE(v_comp_name, ''),
        'amount', NEW.proposed_amount
      ),
      'Bid accepted — event awarded. Contact details unlock after the advance milestone is funded.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_accepted'::public.notification_type,
          'Bid accepted — event awarded',
          'Congratulations! Your bid for "' || COALESCE(v_event_title, 'an event') || '" was accepted.',
          '/company/events/' || NEW.event_id::text,
          'bid',
          NEW.id,
          jsonb_build_object(
            'eventTitle', COALESCE(v_event_title, ''),
            'companyName', COALESCE(v_comp_name, ''),
            'amount', NEW.proposed_amount
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected' THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.event_id
      AND c.company_id = NEW.company_id
    FOR UPDATE;

    IF v_convo_id IS NOT NULL THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'bid_rejected',
        jsonb_build_object('eventTitle', COALESCE(v_event_title, '')),
        'Bid was not selected — this conversation is now closed.'
      );
    END IF;

    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'bid_rejected'::public.notification_type,
          'Bid not selected',
          'Your bid for "' || COALESCE(v_event_title, 'an event') || '" was not selected.',
          '/company/bids',
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'withdrawn' THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.event_id
      AND c.company_id = NEW.company_id
    FOR UPDATE;

    IF v_convo_id IS NOT NULL THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'bid_withdrawn',
        jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, '')),
        'Bid withdrawn — this conversation is now closed.'
      );
    END IF;

    BEGIN
      IF v_host_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_host_id,
          'bid_withdrawn'::public.notification_type,
          'Bid withdrawn',
          COALESCE(v_comp_name, 'A company') || ' withdrew their bid for "' || COALESCE(v_event_title, 'your event') || '".',
          '/host/events/' || NEW.event_id::text || '/bids',
          'bid',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(v_event_title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'expired' THEN
    UPDATE public.conversations
    SET is_locked = true
    WHERE type = 'host_company'
      AND event_id = NEW.event_id
      AND company_id = NEW.company_id
      AND is_locked = false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_bids() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_bids_chat_notify ON public.bids;
CREATE TRIGGER trg_s09_bids_chat_notify
  AFTER INSERT OR UPDATE ON public.bids
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_bids();

-- 8.3 events
CREATE OR REPLACE FUNCTION public.trg_fn_s09_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_convo_id uuid;
  v_comp_owner_id uuid;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'cancelled' THEN
    -- Lock all host_company conversations for this event and append system notice
    FOR v_convo_id IN
      SELECT c.id
      FROM public.conversations c
      WHERE c.type = 'host_company'
        AND c.event_id = NEW.id
      FOR UPDATE
    LOOP
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'event_cancelled',
        jsonb_build_object('eventTitle', COALESCE(NEW.title, '')),
        'Event cancelled — this conversation is now closed.'
      );
    END LOOP;

    -- Notify companies whose active bids are being expired (cancel_event updates events before bids)
    BEGIN
      FOR v_comp_owner_id IN
        SELECT DISTINCT co.owner_id
        FROM public.bids b
        JOIN public.companies co ON co.id = b.company_id
        WHERE b.event_id = NEW.id
          AND b.status IN ('submitted', 'shortlisted')
      LOOP
        PERFORM public.create_notification(
          v_comp_owner_id,
          'event_cancelled'::public.notification_type,
          'Event cancelled',
          'The event "' || COALESCE(NEW.title, '') || '" was cancelled by the host.',
          '/company/bids',
          'event',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(NEW.title, ''))
        );
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'completed' AND NEW.awarded_company_id IS NOT NULL THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'host_company'
      AND c.event_id = NEW.id
      AND c.company_id = NEW.awarded_company_id;

    IF v_convo_id IS NOT NULL THEN
      PERFORM public.append_system_message(
        v_convo_id,
        'event_completed',
        jsonb_build_object('eventTitle', COALESCE(NEW.title, '')),
        'Event marked as completed.'
      );
    END IF;

    BEGIN
      SELECT co.owner_id INTO v_comp_owner_id
      FROM public.companies co
      WHERE co.id = NEW.awarded_company_id;

      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'event_completed'::public.notification_type,
          'Event completed',
          'The host confirmed completion for "' || COALESCE(NEW.title, '') || '".',
          '/company/events/' || NEW.id::text,
          'event',
          NEW.id,
          jsonb_build_object('eventTitle', COALESCE(NEW.title, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_events_chat_notify ON public.events;
CREATE TRIGGER trg_s09_events_chat_notify
  AFTER UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_events();

-- 8.4 rfqs
CREATE OR REPLACE FUNCTION public.trg_fn_s09_rfqs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp_owner_id uuid;
  v_comp_name text;
  v_vend_owner_id uuid;
  v_vend_name text;
  v_convo_id uuid;
BEGIN
  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;
  SELECT v.owner_id, v.business_name INTO v_vend_owner_id, v_vend_name FROM public.vendors v WHERE v.id = NEW.vendor_id;

  IF TG_OP = 'INSERT' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.id, NULL);
    PERFORM public.append_system_message(
      v_convo_id,
      'rfq_created',
      jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'companyName', COALESCE(v_comp_name, '')),
      'RFQ sent — vendor conversation is now open.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'rfq_received'::public.notification_type,
          'New RFQ received',
          COALESCE(v_comp_name, 'A company') || ' sent you an RFQ: "' || COALESCE(NEW.title, '') || '".',
          '/vendor/rfqs/' || NEW.id::text,
          'rfq',
          NEW.id,
          jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'company_vendor' AND c.rfq_id = NEW.id
    FOR UPDATE;

    IF NEW.status = 'declined' THEN
      IF v_convo_id IS NOT NULL THEN
        UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      END IF;
      -- Skip duplicate message/notification if triggered by withdraw_quotation()
      IF NOT EXISTS (
        SELECT 1 FROM public.quotations q WHERE q.rfq_id = NEW.id AND q.status = 'withdrawn'
      ) THEN
        IF v_convo_id IS NOT NULL THEN
          PERFORM public.append_system_message(
            v_convo_id,
            'rfq_declined',
            jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'vendorName', COALESCE(v_vend_name, '')),
            'RFQ declined by vendor — this conversation is now closed.'
          );
        END IF;
        BEGIN
          IF v_comp_owner_id IS NOT NULL THEN
            PERFORM public.create_notification(
              v_comp_owner_id,
              'rfq_updated'::public.notification_type,
              'RFQ declined',
              COALESCE(v_vend_name, 'The vendor') || ' declined your RFQ "' || COALESCE(NEW.title, '') || '".',
              '/company/rfqs/' || NEW.id::text,
              'rfq',
              NEW.id,
              jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'status', 'declined')
            );
          END IF;
        EXCEPTION WHEN OTHERS THEN
          PERFORM public._record_notification_trigger_failure();
        END;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF v_convo_id IS NOT NULL THEN
        UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
        PERFORM public.append_system_message(
          v_convo_id,
          'rfq_cancelled',
          jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'companyName', COALESCE(v_comp_name, '')),
          'RFQ cancelled by company — this conversation is now closed.'
        );
      END IF;
      BEGIN
        IF v_vend_owner_id IS NOT NULL THEN
          PERFORM public.create_notification(
            v_vend_owner_id,
            'rfq_updated'::public.notification_type,
            'RFQ cancelled',
            COALESCE(v_comp_name, 'The company') || ' cancelled the RFQ "' || COALESCE(NEW.title, '') || '".',
            '/vendor/rfqs/' || NEW.id::text,
            'rfq',
            NEW.id,
            jsonb_build_object('rfqTitle', COALESCE(NEW.title, ''), 'companyName', COALESCE(v_comp_name, ''), 'status', 'cancelled')
          );
        END IF;
      EXCEPTION WHEN OTHERS THEN
        PERFORM public._record_notification_trigger_failure();
      END;
    ELSIF NEW.status = 'expired' THEN
      IF v_convo_id IS NOT NULL THEN
        UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
        PERFORM public.append_system_message(
          v_convo_id,
          'rfq_expired',
          jsonb_build_object('rfqTitle', COALESCE(NEW.title, '')),
          'RFQ expired — this conversation is now closed.'
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_rfqs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_rfqs_chat_notify ON public.rfqs;
CREATE TRIGGER trg_s09_rfqs_chat_notify
  AFTER INSERT OR UPDATE ON public.rfqs
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_rfqs();

-- 8.5 quotations
CREATE OR REPLACE FUNCTION public.trg_fn_s09_quotations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rfq public.rfqs%ROWTYPE;
  v_comp_owner_id uuid;
  v_comp_name text;
  v_vend_owner_id uuid;
  v_vend_name text;
  v_convo_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_rfq FROM public.rfqs r WHERE r.id = NEW.rfq_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = v_rfq.company_id;
  SELECT v.owner_id, v.business_name INTO v_vend_owner_id, v_vend_name FROM public.vendors v WHERE v.id = v_rfq.vendor_id;

  IF TG_OP = 'INSERT' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NULL);
    PERFORM public.append_system_message(
      v_convo_id,
      'quotation_submitted',
      jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'amount', NEW.quoted_amount),
      'Quotation submitted.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'quotation_received'::public.notification_type,
          'Quotation received',
          COALESCE(v_vend_name, 'A vendor') || ' submitted a quotation for "' || COALESCE(v_rfq.title, '') || '".',
          '/company/rfqs/' || v_rfq.id::text,
          'quotation',
          NEW.id,
          jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'amount', NEW.quoted_amount)
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'countered_by_company' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NULL);
    PERFORM public.append_system_message(
      v_convo_id,
      'quotation_countered',
      jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'companyName', COALESCE(v_comp_name, '')),
      'Company proposed a counter-offer.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'quotation_updated'::public.notification_type,
          'Counter-offer received',
          COALESCE(v_comp_name, 'The company') || ' sent a counter-offer on "' || COALESCE(v_rfq.title, '') || '".',
          '/vendor/rfqs/' || v_rfq.id::text,
          'quotation',
          NEW.id,
          jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'companyName', COALESCE(v_comp_name, ''), 'action', 'countered')
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'revised_by_vendor' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NULL);
    PERFORM public.append_system_message(
      v_convo_id,
      'quotation_revised',
      jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'amount', NEW.quoted_amount),
      'Vendor submitted a revised quotation.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'quotation_updated'::public.notification_type,
          'Revised quotation received',
          COALESCE(v_vend_name, 'The vendor') || ' sent a revised quotation for "' || COALESCE(v_rfq.title, '') || '".',
          '/company/rfqs/' || v_rfq.id::text,
          'quotation',
          NEW.id,
          jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'amount', NEW.quoted_amount, 'action', 'revised')
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF NEW.status = 'withdrawn' THEN
    SELECT c.id INTO v_convo_id
    FROM public.conversations c
    WHERE c.type = 'company_vendor' AND c.rfq_id = NEW.rfq_id
    FOR UPDATE;

    IF v_convo_id IS NOT NULL THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
      PERFORM public.append_system_message(
        v_convo_id,
        'quotation_withdrawn',
        jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, '')),
        'Vendor withdrew the quotation — this conversation is now closed.'
      );
    END IF;

    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'quotation_updated'::public.notification_type,
          'Quotation withdrawn',
          COALESCE(v_vend_name, 'The vendor') || ' withdrew their quotation for "' || COALESCE(v_rfq.title, '') || '".',
          '/company/rfqs/' || v_rfq.id::text,
          'quotation',
          NEW.id,
          jsonb_build_object('rfqTitle', COALESCE(v_rfq.title, ''), 'vendorName', COALESCE(v_vend_name, ''), 'action', 'withdrawn')
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_quotations() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_quotations_chat_notify ON public.quotations;
CREATE TRIGGER trg_s09_quotations_chat_notify
  AFTER INSERT OR UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_quotations();

-- 8.6 bookings
CREATE OR REPLACE FUNCTION public.trg_fn_s09_bookings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp_owner_id uuid;
  v_comp_name text;
  v_vend_owner_id uuid;
  v_vend_name text;
  v_convo_id uuid;
BEGIN
  SELECT c.owner_id, c.company_name INTO v_comp_owner_id, v_comp_name FROM public.companies c WHERE c.id = NEW.company_id;
  SELECT v.owner_id, v.business_name INTO v_vend_owner_id, v_vend_name FROM public.vendors v WHERE v.id = NEW.vendor_id;

  IF TG_OP = 'INSERT' THEN
    v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NEW.id);
    IF NEW.status = 'cancelled' THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    END IF;
    PERFORM public.append_system_message(
      v_convo_id,
      'quotation_accepted',
      jsonb_build_object(
        'bookingReference', NEW.booking_reference,
        'amount', NEW.agreed_amount,
        'companyName', COALESCE(v_comp_name, '')
      ),
      'Quotation accepted — booking ' || NEW.booking_reference || ' created. Contact details unlock once the advance milestone is funded.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'booking_created'::public.notification_type,
          'New booking created',
          COALESCE(v_comp_name, 'A company') || ' accepted your quotation (' || NEW.booking_reference || ').',
          '/vendor/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, ''), 'amount', NEW.agreed_amount)
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
    RETURN NEW;
  END IF;

  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_convo_id := public.ensure_company_vendor_conversation(NEW.rfq_id, NEW.id);

  IF NEW.status = 'delivered' THEN
    PERFORM public.append_system_message(
      v_convo_id,
      'booking_delivered',
      jsonb_build_object('bookingReference', NEW.booking_reference, 'vendorName', COALESCE(v_vend_name, '')),
      'Vendor marked booking ' || NEW.booking_reference || ' as delivered.'
    );
    BEGIN
      IF v_comp_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_comp_owner_id,
          'booking_delivered'::public.notification_type,
          'Booking marked as delivered',
          COALESCE(v_vend_name, 'The vendor') || ' marked booking ' || NEW.booking_reference || ' as delivered.',
          '/company/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'vendorName', COALESCE(v_vend_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  ELSIF NEW.status = 'completed' THEN
    PERFORM public.append_system_message(
      v_convo_id,
      'booking_completed',
      jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, '')),
      'Booking ' || NEW.booking_reference || ' confirmed completed.'
    );
    BEGIN
      IF v_vend_owner_id IS NOT NULL THEN
        PERFORM public.create_notification(
          v_vend_owner_id,
          'booking_completed'::public.notification_type,
          'Booking completed',
          COALESCE(v_comp_name, 'The company') || ' confirmed booking ' || NEW.booking_reference || ' is completed.',
          '/vendor/bookings/' || NEW.id::text,
          'booking',
          NEW.id,
          jsonb_build_object('bookingReference', NEW.booking_reference, 'companyName', COALESCE(v_comp_name, ''))
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  ELSIF NEW.status = 'cancelled' THEN
    UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    PERFORM public.append_system_message(
      v_convo_id,
      'booking_cancelled',
      jsonb_build_object('bookingReference', NEW.booking_reference),
      'Booking ' || NEW.booking_reference || ' cancelled — this conversation is now closed.'
    );
    BEGIN
      IF NEW.cancelled_by IS NULL OR NEW.cancelled_by <> v_vend_owner_id THEN
        IF v_vend_owner_id IS NOT NULL THEN
          PERFORM public.create_notification(
            v_vend_owner_id,
            'booking_cancelled'::public.notification_type,
            'Booking cancelled',
            'Booking ' || NEW.booking_reference || ' was cancelled.',
            '/vendor/bookings/' || NEW.id::text,
            'booking',
            NEW.id,
            jsonb_build_object('bookingReference', NEW.booking_reference)
          );
        END IF;
      END IF;

      IF NEW.cancelled_by IS NULL OR NEW.cancelled_by <> v_comp_owner_id THEN
        IF v_comp_owner_id IS NOT NULL THEN
          PERFORM public.create_notification(
            v_comp_owner_id,
            'booking_cancelled'::public.notification_type,
            'Booking cancelled',
            'Booking ' || NEW.booking_reference || ' was cancelled.',
            '/company/bookings/' || NEW.id::text,
            'booking',
            NEW.id,
            jsonb_build_object('bookingReference', NEW.booking_reference)
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._record_notification_trigger_failure();
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_bookings() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_bookings_chat_notify ON public.bookings;
CREATE TRIGGER trg_s09_bookings_chat_notify
  AFTER INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_bookings();

-- 8.7 companies & vendors verification updates (S2 KYC result email + in-app)
CREATE OR REPLACE FUNCTION public.trg_fn_s09_provider_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_type text;
  v_entity_name text;
  v_action_url text;
BEGIN
  IF OLD.verification_status IS NOT DISTINCT FROM NEW.verification_status THEN
    RETURN NEW;
  END IF;

  IF NEW.verification_status NOT IN ('verified', 'rejected', 'suspended') THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'companies' THEN
    v_entity_type := 'company';
    v_entity_name := NEW.company_name;
    v_action_url := '/company/verification';
  ELSE
    v_entity_type := 'vendor';
    v_entity_name := NEW.business_name;
    v_action_url := '/vendor/verification';
  END IF;

  BEGIN
    PERFORM public.create_notification(
      NEW.owner_id,
      'verification_updated'::public.notification_type,
      'Verification status updated',
      'Your ' || v_entity_type || ' verification status for "' || COALESCE(v_entity_name, '') || '" is now ' || NEW.verification_status::text || '.',
      v_action_url,
      v_entity_type,
      NEW.id,
      jsonb_build_object(
        'entityType', v_entity_type,
        'entityName', COALESCE(v_entity_name, ''),
        'status', NEW.verification_status::text
      )
    );
  EXCEPTION WHEN OTHERS THEN
    PERFORM public._record_notification_trigger_failure();
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_s09_provider_verification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_s09_companies_verification_notify ON public.companies;
CREATE TRIGGER trg_s09_companies_verification_notify
  AFTER UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_provider_verification();

DROP TRIGGER IF EXISTS trg_s09_vendors_verification_notify ON public.vendors;
CREATE TRIGGER trg_s09_vendors_verification_notify
  AFTER UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_s09_provider_verification();

-- 9. IDEMPOTENT BACKFILL FOR EXISTING S8 CONVERSATIONS (NO HISTORICAL NOTIFICATIONS) (D3)
CREATE OR REPLACE FUNCTION public.backfill_s09_conversations()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec record;
  v_convo_id uuid;
  v_has_sys boolean;
  v_host_company_count int := 0;
  v_company_vendor_count int := 0;
BEGIN
  -- 1) Backfill host_company threads for shortlisted / accepted bids and awarded+ events
  FOR v_rec IN
    SELECT DISTINCT
      b.event_id,
      b.company_id,
      b.status AS bid_status,
      b.proposed_amount,
      e.title AS event_title,
      e.status AS event_status,
      c.company_name
    FROM public.bids b
    JOIN public.events e ON e.id = b.event_id
    JOIN public.companies c ON c.id = b.company_id
    WHERE e.deleted_at IS NULL
      AND (
        b.status IN ('shortlisted', 'accepted')
        OR (
          e.awarded_company_id = b.company_id
          AND e.status IN ('awarded', 'in_progress', 'completed', 'disputed')
        )
      )
  LOOP
    v_convo_id := public.ensure_host_company_conversation(v_rec.event_id, v_rec.company_id);

    IF v_rec.event_status = 'cancelled' THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.conversation_id = v_convo_id AND m.is_system_message = true
    ) INTO v_has_sys;

    IF NOT v_has_sys THEN
      IF v_rec.bid_status = 'accepted' OR v_rec.event_status IN ('awarded', 'in_progress', 'completed', 'disputed') THEN
        PERFORM public.append_system_message(
          v_convo_id,
          'bid_accepted',
          jsonb_build_object(
            'eventTitle', COALESCE(v_rec.event_title, ''),
            'companyName', COALESCE(v_rec.company_name, ''),
            'amount', v_rec.proposed_amount
          ),
          'Bid accepted — event awarded. Contact details unlock after the advance milestone is funded.'
        );
      ELSE
        PERFORM public.append_system_message(
          v_convo_id,
          'bid_shortlisted',
          jsonb_build_object(
            'eventTitle', COALESCE(v_rec.event_title, ''),
            'companyName', COALESCE(v_rec.company_name, '')
          ),
          'Bid shortlisted — pre-award Q&A chat is now open.'
        );
      END IF;
    END IF;

    v_host_company_count := v_host_company_count + 1;
  END LOOP;

  -- Fallback for awarded+ events that might lack a matching bid row
  FOR v_rec IN
    SELECT e.id AS event_id, e.awarded_company_id AS company_id, e.title AS event_title, e.status AS event_status, e.agreed_total_amount, c.company_name
    FROM public.events e
    JOIN public.companies c ON c.id = e.awarded_company_id
    WHERE e.deleted_at IS NULL
      AND e.awarded_company_id IS NOT NULL
      AND e.status IN ('awarded', 'in_progress', 'completed', 'disputed')
      AND NOT EXISTS (
        SELECT 1 FROM public.conversations conv
        WHERE conv.type = 'host_company'
          AND conv.event_id = e.id
          AND conv.company_id = e.awarded_company_id
      )
  LOOP
    v_convo_id := public.ensure_host_company_conversation(v_rec.event_id, v_rec.company_id);
    PERFORM public.append_system_message(
      v_convo_id,
      'bid_accepted',
      jsonb_build_object(
        'eventTitle', COALESCE(v_rec.event_title, ''),
        'companyName', COALESCE(v_rec.company_name, ''),
        'amount', COALESCE(v_rec.agreed_total_amount, 0)
      ),
      'Bid accepted — event awarded. Contact details unlock after the advance milestone is funded.'
    );
    v_host_company_count := v_host_company_count + 1;
  END LOOP;

  -- 2) Backfill company_vendor threads for existing RFQs & Bookings
  FOR v_rec IN
    SELECT
      r.id AS rfq_id,
      r.title AS rfq_title,
      r.status AS rfq_status,
      c.company_name,
      bk.id AS booking_id,
      bk.booking_reference,
      bk.agreed_amount,
      bk.status AS booking_status
    FROM public.rfqs r
    JOIN public.companies c ON c.id = r.company_id
    LEFT JOIN public.bookings bk ON bk.rfq_id = r.id
  LOOP
    v_convo_id := public.ensure_company_vendor_conversation(v_rec.rfq_id, v_rec.booking_id);

    IF v_rec.rfq_status IN ('declined', 'cancelled', 'expired') OR v_rec.booking_status = 'cancelled' THEN
      UPDATE public.conversations SET is_locked = true WHERE id = v_convo_id AND is_locked = false;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.conversation_id = v_convo_id AND m.is_system_message = true
    ) INTO v_has_sys;

    IF NOT v_has_sys THEN
      IF v_rec.booking_id IS NOT NULL THEN
        PERFORM public.append_system_message(
          v_convo_id,
          'quotation_accepted',
          jsonb_build_object(
            'bookingReference', v_rec.booking_reference,
            'amount', v_rec.agreed_amount,
            'companyName', COALESCE(v_rec.company_name, '')
          ),
          'Quotation accepted — booking ' || v_rec.booking_reference || ' created. Contact details unlock once the advance milestone is funded.'
        );
      ELSE
        PERFORM public.append_system_message(
          v_convo_id,
          'rfq_created',
          jsonb_build_object(
            'rfqTitle', COALESCE(v_rec.rfq_title, ''),
            'companyName', COALESCE(v_rec.company_name, '')
          ),
          'RFQ sent — vendor conversation is now open.'
        );
      END IF;
    END IF;

    v_company_vendor_count := v_company_vendor_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'host_company_processed', v_host_company_count,
    'company_vendor_processed', v_company_vendor_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_s09_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_s09_conversations() TO service_role;

SELECT public.backfill_s09_conversations();
