import { z } from 'zod';
import type {
  BookingStatus,
  ConversationType,
  EventStatus,
} from '@/lib/supabase/database.types';
import { redactContactInfo } from '@/lib/utils/sanitize';
import { parseChatAttachmentPath } from '@/lib/utils/storage-safety';

export const CHAT_MESSAGE_MAX_LEN = 2000;
export const CHAT_ATTACHMENT_NAME_MAX_LEN = 120;
export const CHAT_PAGE_SIZE = 30;

export const SYSTEM_MESSAGE_KEYS = [
  'bid_shortlisted',
  'bid_accepted',
  'bid_rejected',
  'bid_withdrawn',
  'event_cancelled',
  'event_completed',
  'rfq_created',
  'rfq_declined',
  'rfq_cancelled',
  'rfq_expired',
  'quotation_submitted',
  'quotation_countered',
  'quotation_revised',
  'quotation_withdrawn',
  'quotation_accepted',
  'booking_delivered',
  'booking_completed',
  'booking_cancelled',
  'milestone_funded',
  'contacts_unlocked',
  'release_requested',
  'release_approved',
  'release_auto_approved',
  'payout_recorded',
  'cancelled_by_payer',
  'cancelled_by_payee',
  'refund_settled',
  'strike_recorded',
] as const;

export type ChatSystemMessageKey = (typeof SYSTEM_MESSAGE_KEYS)[number];

export interface ChatValidationMessages {
  conversationInvalid: string;
  bodyOrAttachmentRequired: string;
  bodyMax: string;
  attachmentPathInvalid: string;
  attachmentNameMax: string;
}

const DEFAULT_CHAT_VALIDATION_MESSAGES: ChatValidationMessages = {
  conversationInvalid: 'Invalid conversation.',
  bodyOrAttachmentRequired: 'Please enter a message or attach a file.',
  bodyMax: 'Message cannot exceed 2000 characters.',
  attachmentPathInvalid: 'Invalid attachment path.',
  attachmentNameMax: 'Attachment filename cannot exceed 120 characters.',
};

export function createSendChatMessageSchema(
  msgs: Partial<ChatValidationMessages> = {}
) {
  const m = { ...DEFAULT_CHAT_VALIDATION_MESSAGES, ...msgs };

  return z
    .object({
      conversationId: z.string().uuid(m.conversationInvalid),
      body: z
        .string()
        .transform((val) => val.trim())
        .refine((val) => val.length <= CHAT_MESSAGE_MAX_LEN, m.bodyMax),
      attachmentPath: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null))
        .refine(
          (val) => val === null || parseChatAttachmentPath(val) !== null,
          m.attachmentPathInvalid
        ),
      attachmentName: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null))
        .refine(
          (val) => val === null || val.length <= CHAT_ATTACHMENT_NAME_MAX_LEN,
          m.attachmentNameMax
        ),
    })
    .superRefine((val, ctx) => {
      if (!val.attachmentPath && val.body.length < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['body'],
          message: m.bodyOrAttachmentRequired,
        });
      }
    });
}

export const sendChatMessageSchema = createSendChatMessageSchema();

export const markConversationReadSchema = z.object({
  conversationId: z.string().uuid(),
});

export const loadOlderMessagesSchema = z.object({
  conversationId: z.string().uuid(),
  beforeCreatedAt: z.string().datetime({ offset: true }),
});

export const getChatAttachmentUrlSchema = z.object({
  conversationId: z.string().uuid(),
  filePath: z
    .string()
    .trim()
    .min(1)
    .refine((val) => parseChatAttachmentPath(val) !== null, 'Invalid path'),
});

/**
 * Pure mirror of PostgreSQL `conversation_contacts_unlocked(uuid)` (D4).
 * Contacts stay hidden until advance escrow is funded (`in_progress`/`completed`
 * for `host_company`; `confirmed`/`in_delivery`/`delivered`/`completed` for `company_vendor`).
 */
export function isConversationContactsUnlocked(input: {
  type: ConversationType;
  eventStatus?: EventStatus | null;
  bookingStatus?: BookingStatus | null;
}): boolean {
  if (input.type === 'host_company') {
    return (
      input.eventStatus === 'in_progress' || input.eventStatus === 'completed'
    );
  }
  if (input.type === 'company_vendor') {
    return (
      input.bookingStatus === 'confirmed' ||
      input.bookingStatus === 'in_delivery' ||
      input.bookingStatus === 'delivered' ||
      input.bookingStatus === 'completed'
    );
  }
  return true;
}

/**
 * Applies pre-unlock contact redaction when contacts are still locked.
 */
export function sanitizeChatTextForState(
  text: string,
  contactsUnlocked: boolean
): { text: string; wasRedacted: boolean } {
  if (contactsUnlocked) {
    return { text, wasRedacted: false };
  }
  const { sanitized, wasRedacted } = redactContactInfo(text);
  return { text: sanitized, wasRedacted };
}

/**
 * Pure mirror of `my_conversations` counterpart label privacy rules (D9).
 */
export function computeCounterpartLabel(input: {
  type: ConversationType;
  viewerRole: 'host' | 'company' | 'vendor';
  companyName?: string | null;
  vendorBusinessName?: string | null;
  hostFullName?: string | null;
  eventStatus?: EventStatus | null;
  isAwardedToViewer?: boolean;
}): string {
  if (input.type === 'host_company') {
    if (input.viewerRole === 'host') {
      return input.companyName?.trim() || 'Company';
    }
    const postAward =
      input.isAwardedToViewer !== false &&
      (input.eventStatus === 'awarded' ||
        input.eventStatus === 'in_progress' ||
        input.eventStatus === 'completed' ||
        input.eventStatus === 'disputed');
    if (!postAward) {
      return 'Host';
    }
    const firstName = (input.hostFullName ?? '').trim().split(/\s+/)[0] ?? '';
    return firstName || 'Host';
  }

  if (input.type === 'company_vendor') {
    if (input.viewerRole === 'company') {
      return input.vendorBusinessName?.trim() || 'Vendor';
    }
    return input.companyName?.trim() || 'Company';
  }

  return 'PlanKori Mediation';
}
