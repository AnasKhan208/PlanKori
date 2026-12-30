import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadSeedEnv } from '../../../scripts/seed/env';
import type {
  Database,
  TaskStatus,
} from '../../../src/lib/supabase/database.types';

export interface PublicSupabaseTestConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export function getPublicSupabaseTestConfig(): PublicSupabaseTestConfig {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  return {
    supabaseUrl: env.supabaseUrl,
    supabaseAnonKey: env.supabaseAnonKey,
  };
}

export function createAnonSupabaseTestClient(): SupabaseClient<Database> {
  const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface AuthenticatedSupabaseTestSession {
  client: SupabaseClient<Database>;
  accessToken: string;
  userId: string;
}

/**
 * Creates an isolated, RLS-enforced Supabase client signed in as the given `@plankori.test` user.
 */
export async function createUserSupabaseTestClient(
  email: string,
  passwordOverride?: string
): Promise<AuthenticatedSupabaseTestSession> {
  const env = loadSeedEnv({ requireAllowDevSeed: true });
  const password = passwordOverride ?? env.seedUserPassword;

  const signInClient = createClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );

  const { data, error } = await signInClient.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.session || !data.user) {
    throw new Error(
      `Failed to sign in test Supabase client for ${email}: ${error?.message ?? 'no session'}`
    );
  }

  const accessToken = data.session.access_token;
  const scopedClient = createClient<Database>(
    env.supabaseUrl,
    env.supabaseAnonKey,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    }
  );

  return {
    client: scopedClient,
    accessToken,
    userId: data.user.id,
  };
}

export async function submitBidViaCompanyClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    proposedAmount: number;
    coverLetter?: string;
    validUntilIso: string;
  }
) {
  return client.rpc('submit_bid', {
    p_event_id: params.eventId,
    p_proposed_amount: params.proposedAmount,
    p_cover_letter:
      params.coverLetter ??
      'Verified E2E company bid proposal covering full event planning, vendor staging, decor, and on-site hospitality logistics.',
    p_package_details: [
      {
        title: 'Core Event Production',
        description: 'Stage, decor, sound, lighting, and coordination',
        quantity: 1,
        unit_price: params.proposedAmount,
      },
    ],
    p_proposed_timeline: [
      {
        title: 'Pre-event Walkthrough',
        due_date: null,
        notes: 'On-site inspection with host',
      },
    ],
    p_valid_until: params.validUntilIso,
  });
}

export async function inviteCompanyViaHostClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    companyId: string;
    message?: string | null;
  }
) {
  return client.rpc('invite_company_to_event', {
    p_event_id: params.eventId,
    p_company_id: params.companyId,
    p_message: params.message ?? null,
  });
}

export async function sendRfqViaCompanyClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    vendorId: string;
    vendorServiceId?: string | null;
    categoryId: string;
    title: string;
    requirements: string;
    serviceDate: string;
    guestOrUnitCount: number;
    targetBudget?: number | null;
    deliveryLocation: string;
    responseDeadlineIso: string;
  }
) {
  return client.rpc('send_rfq', {
    p_event_id: params.eventId,
    p_vendor_id: params.vendorId,
    p_vendor_service_id: params.vendorServiceId ?? null,
    p_category_id: params.categoryId,
    p_title: params.title,
    p_requirements: params.requirements,
    p_service_date: params.serviceDate,
    p_guest_or_unit_count: params.guestOrUnitCount,
    p_target_budget: params.targetBudget ?? null,
    p_delivery_location: params.deliveryLocation,
    p_response_deadline: params.responseDeadlineIso,
  });
}

export async function cancelRfqViaCompanyClient(
  client: SupabaseClient<Database>,
  rfqId: string,
  note?: string | null
) {
  return client.rpc('cancel_rfq', {
    p_rfq_id: rfqId,
    p_note: note ?? null,
  });
}

export async function declineRfqViaVendorClient(
  client: SupabaseClient<Database>,
  rfqId: string,
  reason?: string | null
) {
  return client.rpc('decline_rfq', {
    p_rfq_id: rfqId,
    p_reason: reason ?? null,
  });
}

export async function submitQuotationViaVendorClient(
  client: SupabaseClient<Database>,
  params: {
    rfqId: string;
    quotedAmount: number;
    lineItems: Array<{
      title: string;
      description?: string;
      quantity: number;
      unit_price: number;
    }>;
    inclusions?: string | null;
    exclusions?: string | null;
    terms?: string | null;
    validUntilIso?: string | null;
  }
) {
  return client.rpc('submit_quotation', {
    p_rfq_id: params.rfqId,
    p_quoted_amount: params.quotedAmount,
    p_line_items: params.lineItems,
    p_inclusions: params.inclusions ?? null,
    p_exclusions: params.exclusions ?? null,
    p_terms: params.terms ?? null,
    p_valid_until: params.validUntilIso ?? null,
  });
}

export async function counterQuotationViaCompanyClient(
  client: SupabaseClient<Database>,
  quotationId: string,
  counterAmount: number,
  note?: string | null
) {
  return client.rpc('counter_quotation', {
    p_quotation_id: quotationId,
    p_counter_amount: counterAmount,
    p_note: note ?? null,
  });
}

export async function reviseQuotationViaVendorClient(
  client: SupabaseClient<Database>,
  params: {
    quotationId: string;
    revisedAmount: number;
    lineItems: Array<{
      title: string;
      description?: string;
      quantity: number;
      unit_price: number;
    }>;
    note?: string | null;
    validUntilIso?: string | null;
  }
) {
  return client.rpc('revise_quotation', {
    p_quotation_id: params.quotationId,
    p_revised_amount: params.revisedAmount,
    p_line_items: params.lineItems,
    p_note: params.note ?? null,
    p_valid_until: params.validUntilIso ?? null,
  });
}

export async function withdrawQuotationViaVendorClient(
  client: SupabaseClient<Database>,
  quotationId: string,
  note?: string | null
) {
  return client.rpc('withdraw_quotation', {
    p_quotation_id: quotationId,
    p_note: note ?? null,
  });
}

export async function acceptQuotationViaCompanyClient(
  client: SupabaseClient<Database>,
  quotationId: string
) {
  return client.rpc('accept_quotation', {
    p_quotation_id: quotationId,
  });
}

export async function startDeliveryViaVendorClient(
  client: SupabaseClient<Database>,
  bookingId: string
) {
  return client.rpc('start_delivery', {
    p_booking_id: bookingId,
  });
}

export async function markDeliveredViaVendorClient(
  client: SupabaseClient<Database>,
  bookingId: string,
  note?: string | null
) {
  return client.rpc('mark_delivered', {
    p_booking_id: bookingId,
    p_note: note ?? null,
  });
}

type RawRpcInvoker = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

export async function callRawRpcViaClient(
  client: SupabaseClient<Database>,
  fn: string,
  args: Record<string, unknown> = {}
) {
  return (client as unknown as RawRpcInvoker).rpc(fn, args);
}

export async function confirmBookingCompletedViaCompanyClient(
  client: SupabaseClient<Database>,
  bookingId: string
) {
  return callRawRpcViaClient(client, 'confirm_booking_completed', {
    p_booking_id: bookingId,
  });
}

export async function cancelBookingViaClient(
  client: SupabaseClient<Database>,
  bookingId: string,
  reason: string,
  expectedHash?: string | null
) {
  return client.rpc('cancel_booking', {
    p_booking_id: bookingId,
    p_reason: reason,
    p_expected_hash: expectedHash ?? null,
  });
}

export async function upsertEventTaskViaCompanyClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    taskId?: string | null;
    title: string;
    description?: string | null;
    dueAt?: string | null;
    bookingId?: string | null;
    assignedToProfileId?: string | null;
    isVisibleToHost?: boolean;
    status?: TaskStatus;
  }
) {
  return client.rpc('upsert_event_task', {
    p_event_id: params.eventId,
    p_task_id: params.taskId ?? null,
    p_title: params.title,
    p_description: params.description ?? null,
    p_due_at: params.dueAt ?? null,
    p_booking_id: params.bookingId ?? null,
    p_assigned_to_profile_id: params.assignedToProfileId ?? null,
    p_is_visible_to_host: params.isVisibleToHost ?? true,
    p_status: params.status ?? 'todo',
  });
}

export async function setTaskStatusViaClient(
  client: SupabaseClient<Database>,
  taskId: string,
  status: TaskStatus,
  note?: string | null
) {
  return client.rpc('set_task_status', {
    p_task_id: taskId,
    p_status: status,
    p_note: note ?? null,
  });
}

export async function reorderEventTasksViaCompanyClient(
  client: SupabaseClient<Database>,
  eventId: string,
  taskIds: string[]
) {
  return client.rpc('reorder_event_tasks', {
    p_event_id: eventId,
    p_task_ids: taskIds,
  });
}

export async function markEventReadyViaCompanyClient(
  client: SupabaseClient<Database>,
  eventId: string
) {
  return client.rpc('mark_event_ready', {
    p_event_id: eventId,
  });
}

export async function confirmEventCompletedViaHostClient(
  client: SupabaseClient<Database>,
  eventId: string
) {
  return callRawRpcViaClient(client, 'confirm_event_completed', {
    p_event_id: eventId,
  });
}

export async function sendChatMessageViaClient(
  client: SupabaseClient<Database>,
  params: {
    conversationId: string;
    body: string;
    attachmentPath?: string | null;
    attachmentName?: string | null;
  }
) {
  return client.rpc('send_chat_message', {
    p_conversation_id: params.conversationId,
    p_body: params.body,
    p_attachment_path: params.attachmentPath ?? null,
    p_attachment_name: params.attachmentName ?? null,
  });
}

export async function markConversationReadViaClient(
  client: SupabaseClient<Database>,
  conversationId: string
) {
  return client.rpc('mark_conversation_read', {
    p_conversation_id: conversationId,
  });
}

export async function markNotificationsReadViaClient(
  client: SupabaseClient<Database>,
  ids?: string[] | null
) {
  return client.rpc('mark_notifications_read', {
    p_ids: ids ?? undefined,
  });
}

export async function publishEventViaHostClient(
  client: SupabaseClient<Database>,
  eventId: string
) {
  return client.rpc('publish_event', {
    p_event_id: eventId,
  });
}

export async function getMySubscriptionSummaryViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('get_my_subscription_summary');
}

export async function getPublicPricingViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('get_public_pricing');
}

export async function adminSetCommissionRateViaClient(
  client: SupabaseClient<Database>,
  party: 'company' | 'vendor',
  pct: number
) {
  return client.rpc('admin_set_commission_rate', {
    p_party: party,
    p_pct: pct,
  });
}

export async function adminGrantSubscriptionViaClient(
  client: SupabaseClient<Database>,
  params: {
    userId: string;
    planCode: string;
    days: number;
    status?: 'active' | 'trialing';
    reason: string;
  }
) {
  return client.rpc('admin_grant_subscription', {
    p_user_id: params.userId,
    p_plan_code: params.planCode,
    p_days: params.days,
    p_status: params.status ?? 'active',
    p_reason: params.reason,
  });
}

export async function adminRevokeSubscriptionViaClient(
  client: SupabaseClient<Database>,
  userId: string,
  reason: string
) {
  return client.rpc('admin_revoke_subscription', {
    p_user_id: userId,
    p_reason: reason,
  });
}

export async function scheduleCancelAtPeriodEndViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('schedule_cancel_at_period_end');
}

export async function resumeSubscriptionViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('resume_subscription');
}

export async function requestMilestoneReleaseViaClient(
  client: SupabaseClient<Database>,
  milestoneId: string,
  note?: string | null
) {
  return client.rpc('request_milestone_release', {
    p_milestone_id: milestoneId,
    p_note: note ?? null,
  });
}

export async function approveMilestoneReleaseViaClient(
  client: SupabaseClient<Database>,
  milestoneId: string
) {
  return client.rpc('approve_milestone_release', {
    p_milestone_id: milestoneId,
  });
}

export async function adminLogPayoutViaClient(
  client: SupabaseClient<Database>,
  params: {
    milestoneId: string;
    reference: string;
    note?: string | null;
  }
) {
  return client.rpc('admin_log_payout', {
    p_milestone_id: params.milestoneId,
    p_reference: params.reference,
    p_note: params.note ?? null,
  });
}

export async function getReceiptViaClient(
  client: SupabaseClient<Database>,
  paymentId: string
) {
  return client.rpc('get_receipt', {
    p_payment_id: paymentId,
  });
}

export async function getPayoutModeViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('get_payout_mode');
}

export async function getRefundModeViaClient(
  client: SupabaseClient<Database>
) {
  return client.rpc('get_refund_mode');
}

export async function previewCancellationViaClient(
  client: SupabaseClient<Database>,
  params: {
    targetType: 'event' | 'company_withdrawal' | 'booking';
    targetId: string;
  }
) {
  return client.rpc('preview_cancellation', {
    p_target_type: params.targetType,
    p_target_id: params.targetId,
  });
}

export async function cancelEventViaClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    reason: string;
    expectedHash?: string | null;
  }
) {
  return client.rpc('cancel_event', {
    p_event_id: params.eventId,
    p_reason: params.reason,
    p_expected_hash: params.expectedHash ?? null,
  });
}

export async function companyWithdrawFromEventViaClient(
  client: SupabaseClient<Database>,
  params: {
    eventId: string;
    reason: string;
    expectedHash: string;
  }
) {
  return client.rpc('company_withdraw_from_event', {
    p_event_id: params.eventId,
    p_reason: params.reason,
    p_expected_hash: params.expectedHash,
  });
}

export async function adminLogRefundViaClient(
  client: SupabaseClient<Database>,
  params: {
    paymentId: string;
    reference: string;
    note?: string | null;
  }
) {
  return client.rpc('admin_log_refund', {
    p_payment_id: params.paymentId,
    p_reference: params.reference,
    p_note: params.note ?? null,
  });
}
