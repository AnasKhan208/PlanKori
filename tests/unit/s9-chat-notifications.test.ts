import { describe, expect, it, vi } from 'vitest';
import enMessages from '../../messages/en.json';
import bnMessages from '../../messages/bn.json';
import redactionVectors from '../fixtures/contact-redaction-vectors.json';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  after: (cb: () => unknown) => cb(),
}));

import {
  CHAT_ATTACHMENT_NAME_MAX_LEN,
  CHAT_MESSAGE_MAX_LEN,
  SYSTEM_MESSAGE_KEYS,
  computeCounterpartLabel,
  createSendChatMessageSchema,
  isConversationContactsUnlocked,
  sanitizeChatTextForState,
  sendChatMessageSchema,
} from '@/features/chat/schemas';
import {
  ALL_NOTIFICATION_TYPES,
  CRITICAL_EMAIL_NOTIFICATION_TYPES,
  isCriticalEmailNotificationType,
  isSafeNotificationActionUrl,
  shouldPollUnreadCount,
} from '@/features/notifications/schemas';
import { verifyBearerSecret } from '@/lib/email/cron-auth';
import {
  dispatchPendingEmails,
  type ClaimedEmailRow,
  type EmailDispatcherDeps,
} from '@/lib/email/dispatcher';
import {
  buildEmailActionUrl,
  escapeHtml,
  renderNotificationEmail,
} from '@/lib/email/templates';
import {
  CHAT_ATTACHMENT_ALLOWED_MIME_TYPES,
  CHAT_ATTACHMENT_MAX_BYTES,
  isOwnedChatAttachmentPath,
  parseChatAttachmentPath,
  validateChatAttachmentMetadata,
} from '@/lib/utils/storage-safety';

const CONVO_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CONVO_ID = '22222222-2222-4222-8222-222222222222';
const SENDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('S9 contact redaction & unlock state (D4)', () => {
  it('redacts all contact vectors while conversation is locked and keeps text untouched when unlocked', () => {
    for (const vec of redactionVectors) {
      const lockedResult = sanitizeChatTextForState(vec.input, false);
      expect(lockedResult.text, `locked:${vec.name}`).toBe(vec.expected);
      expect(lockedResult.wasRedacted, `flag:${vec.name}`).toBe(
        vec.expectRedacted
      );

      const unlockedResult = sanitizeChatTextForState(vec.input, true);
      expect(unlockedResult.text, `unlocked:${vec.name}`).toBe(vec.input);
      expect(unlockedResult.wasRedacted).toBe(false);
    }
  });

  it('matches stricter docs/05 contact unlock rule for host_company and company_vendor', () => {
    expect(
      isConversationContactsUnlocked({
        type: 'host_company',
        eventStatus: 'published',
      })
    ).toBe(false);
    expect(
      isConversationContactsUnlocked({
        type: 'host_company',
        eventStatus: 'awarded',
      })
    ).toBe(false);
    expect(
      isConversationContactsUnlocked({
        type: 'host_company',
        eventStatus: 'in_progress',
      })
    ).toBe(true);
    expect(
      isConversationContactsUnlocked({
        type: 'host_company',
        eventStatus: 'completed',
      })
    ).toBe(true);

    expect(
      isConversationContactsUnlocked({
        type: 'company_vendor',
        bookingStatus: null,
      })
    ).toBe(false);
    expect(
      isConversationContactsUnlocked({
        type: 'company_vendor',
        bookingStatus: 'pending_advance',
      })
    ).toBe(false);
    expect(
      isConversationContactsUnlocked({
        type: 'company_vendor',
        bookingStatus: 'cancelled',
      })
    ).toBe(false);
    for (const status of [
      'confirmed',
      'in_delivery',
      'delivered',
      'completed',
    ] as const) {
      expect(
        isConversationContactsUnlocked({
          type: 'company_vendor',
          bookingStatus: status,
        })
      ).toBe(true);
    }
  });
});

describe('S9 chat message schema & attachment safety (D5, D10)', () => {
  it('rejects empty body without attachment and allows empty body with valid attachment', () => {
    expect(
      sendChatMessageSchema.safeParse({
        conversationId: CONVO_ID,
        body: '   ',
      }).success
    ).toBe(false);

    const withAttachment = createSendChatMessageSchema().safeParse({
      conversationId: CONVO_ID,
      body: '   ',
      attachmentPath: `${CONVO_ID}/${SENDER_ID}/quote.pdf`,
      attachmentName: 'quote.pdf',
    });
    expect(withAttachment.success).toBe(true);
  });

  it('enforces body <= 2000 and attachmentName <= 120', () => {
    expect(
      sendChatMessageSchema.safeParse({
        conversationId: CONVO_ID,
        body: 'a'.repeat(CHAT_MESSAGE_MAX_LEN + 1),
      }).success
    ).toBe(false);

    expect(
      sendChatMessageSchema.safeParse({
        conversationId: CONVO_ID,
        body: 'Attached file',
        attachmentPath: `${CONVO_ID}/${SENDER_ID}/file.webp`,
        attachmentName: 'x'.repeat(CHAT_ATTACHMENT_NAME_MAX_LEN + 1),
      }).success
    ).toBe(false);
  });

  it('validates chat-attachments ownership, path traversal, size (3 MB), and MIME allowlist', () => {
    const validPath = `${CONVO_ID}/${SENDER_ID}/1700000000-photo.webp`;
    expect(parseChatAttachmentPath(validPath)?.normalizedPath).toBe(validPath);
    expect(isOwnedChatAttachmentPath(validPath, CONVO_ID, SENDER_ID)).toBe(true);
    expect(isOwnedChatAttachmentPath(validPath, OTHER_CONVO_ID, SENDER_ID)).toBe(
      false
    );
    expect(isOwnedChatAttachmentPath(validPath, CONVO_ID, OTHER_USER_ID)).toBe(
      false
    );
    expect(
      parseChatAttachmentPath(`${CONVO_ID}/${SENDER_ID}/../evil.pdf`)
    ).toBeNull();
    expect(
      parseChatAttachmentPath(`${CONVO_ID}/${SENDER_ID}/nested/file.pdf`)
    ).toBeNull();
    expect(
      parseChatAttachmentPath(`/${CONVO_ID}/${SENDER_ID}/file.pdf`)
    ).toBeNull();

    for (const mimeType of CHAT_ATTACHMENT_ALLOWED_MIME_TYPES) {
      expect(
        validateChatAttachmentMetadata({
          sizeBytes: CHAT_ATTACHMENT_MAX_BYTES,
          mimeType,
        }).valid
      ).toBe(true);
    }

    expect(
      validateChatAttachmentMetadata({
        sizeBytes: CHAT_ATTACHMENT_MAX_BYTES + 1,
        mimeType: 'application/pdf',
      })
    ).toEqual({ valid: false, reason: 'FILE_TOO_LARGE' });

    expect(
      validateChatAttachmentMetadata({
        sizeBytes: 1024,
        mimeType: 'text/html',
      })
    ).toEqual({ valid: false, reason: 'INVALID_MIME_TYPE' });
  });
});

describe('S9 my_conversations counterpart privacy (D9)', () => {
  it('hides host name before award or for rejected bids, revealing first name only to awarded company', () => {
    expect(
      computeCounterpartLabel({
        type: 'host_company',
        viewerRole: 'company',
        hostFullName: 'Sadia Rahman',
        eventStatus: 'published',
      })
    ).toBe('Host');

    expect(
      computeCounterpartLabel({
        type: 'host_company',
        viewerRole: 'company',
        hostFullName: 'Sadia Rahman',
        eventStatus: 'awarded',
        isAwardedToViewer: false,
      })
    ).toBe('Host');

    expect(
      computeCounterpartLabel({
        type: 'host_company',
        viewerRole: 'company',
        hostFullName: 'Sadia Rahman',
        eventStatus: 'awarded',
        isAwardedToViewer: true,
      })
    ).toBe('Sadia');

    expect(
      computeCounterpartLabel({
        type: 'host_company',
        viewerRole: 'host',
        companyName: 'Utsab Events Ltd.',
      })
    ).toBe('Utsab Events Ltd.');

    expect(
      computeCounterpartLabel({
        type: 'company_vendor',
        viewerRole: 'company',
        vendorBusinessName: 'Sultana Kitchens',
      })
    ).toBe('Sultana Kitchens');
  });
});

describe('S9 notifications, URL safety & EN/BN translation completeness (D3, D6, D8)', () => {
  it('accepts safe internal relative paths and rejects open redirects or scripts', () => {
    expect(isSafeNotificationActionUrl('/messages/123')).toBe(true);
    expect(isSafeNotificationActionUrl('/host/events/abc?tab=bids')).toBe(true);

    expect(isSafeNotificationActionUrl('https://evil.com/phish')).toBe(false);
    expect(isSafeNotificationActionUrl('//evil.com/phish')).toBe(false);
    expect(isSafeNotificationActionUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeNotificationActionUrl('/messages\\evil')).toBe(false);
    expect(isSafeNotificationActionUrl('/messages\nLocation: evil')).toBe(false);
  });

  it('has complete EN and BN translations for all 28 notification_type values and 20 system_key values', () => {
    expect(ALL_NOTIFICATION_TYPES).toHaveLength(28);
    expect(SYSTEM_MESSAGE_KEYS).toHaveLength(20);

    const enTypes = enMessages.notifications.types as Record<
      string,
      { title: string; body: string }
    >;
    const bnTypes = bnMessages.notifications.types as Record<
      string,
      { title: string; body: string }
    >;

    for (const type of ALL_NOTIFICATION_TYPES) {
      expect(typeof enTypes[type]?.title, `en.notifications.types.${type}.title`).toBe(
        'string'
      );
      expect(enTypes[type]!.title.trim().length).toBeGreaterThan(0);
      expect(typeof enTypes[type]?.body, `en.notifications.types.${type}.body`).toBe(
        'string'
      );
      expect(enTypes[type]!.body.trim().length).toBeGreaterThan(0);
      expect(typeof bnTypes[type]?.title, `bn.notifications.types.${type}.title`).toBe(
        'string'
      );
      expect(bnTypes[type]!.title.trim().length).toBeGreaterThan(0);
      expect(typeof bnTypes[type]?.body, `bn.notifications.types.${type}.body`).toBe(
        'string'
      );
      expect(bnTypes[type]!.body.trim().length).toBeGreaterThan(0);
    }

    const enSys = enMessages.chat.systemMessages as Record<string, string>;
    const bnSys = bnMessages.chat.systemMessages as Record<string, string>;

    for (const key of SYSTEM_MESSAGE_KEYS) {
      expect(typeof enSys[key], `en.chat.systemMessages.${key}`).toBe('string');
      expect(enSys[key]!.trim().length).toBeGreaterThan(0);
      expect(typeof bnSys[key], `bn.chat.systemMessages.${key}`).toBe('string');
      expect(bnSys[key]!.trim().length).toBeGreaterThan(0);
    }
  });

  it('pauses unread polling when browser tab is hidden or offline', () => {
    expect(shouldPollUnreadCount({ isHidden: false, isOnline: true })).toBe(
      true
    );
    expect(shouldPollUnreadCount({ isHidden: true, isOnline: true })).toBe(
      false
    );
    expect(shouldPollUnreadCount({ isHidden: false, isOnline: false })).toBe(
      false
    );
  });
});

describe('S9 transactional email templates, dispatcher & cron auth (D7)', () => {
  it('identifies strictly the 10 critical email notification types', () => {
    expect(CRITICAL_EMAIL_NOTIFICATION_TYPES).toHaveLength(10);
    for (const type of ALL_NOTIFICATION_TYPES) {
      const expected = (
        CRITICAL_EMAIL_NOTIFICATION_TYPES as readonly string[]
      ).includes(type);
      expect(isCriticalEmailNotificationType(type)).toBe(expected);
    }
  });

  it('escapes HTML safely in rendered emails, uses safe URLs, and omits contact PII', () => {
    expect(escapeHtml('<script>alert("x")</script> & \'y\'')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;'
    );
    expect(
      buildEmailActionUrl('https://plankori.app/', 'https://evil.com')
    ).toBeNull();
    expect(
      buildEmailActionUrl('https://plankori.app/', '/host/events/evt-1')
    ).toBe('https://plankori.app/host/events/evt-1');

    const renderedEn = renderNotificationEmail({
      type: 'bid_accepted',
      locale: 'en',
      params: { eventTitle: '<img src=x onerror=alert(1)>' },
      fallbackTitle: 'Bid accepted',
      fallbackBody: 'Accepted',
      appUrl: 'https://plankori.app',
      actionUrl: '/company/events/evt-1',
    });
    expect(renderedEn.html).not.toContain('<img src=x');
    expect(renderedEn.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(renderedEn.html).toContain('https://plankori.app/company/events/evt-1');
    expect(renderedEn.text).toContain('PlanKori');

    const renderedBn = renderNotificationEmail({
      type: 'verification_updated',
      locale: 'bn',
      params: { entityName: 'উৎসব ইভেন্টস', status: 'verified' },
      fallbackTitle: 'KYC',
      fallbackBody: 'KYC',
      appUrl: 'https://plankori.app',
      actionUrl: '/company/profile',
    });
    expect(renderedBn.html).toContain('lang="bn"');
    expect(renderedBn.subject).toContain('উৎসব ইভেন্টস');
    expect(renderedBn.html).toContain('যাচাইকৃত');

    const refundEmailEn = renderNotificationEmail({
      type: 'payment_refund_pending',
      locale: 'en',
      params: { amount: '15000.00' },
      fallbackTitle: 'Refund recorded',
      fallbackBody: 'Refund recorded',
      appUrl: 'https://plankori.app',
      actionUrl: '/company/bookings/b1',
    });
    expect(refundEmailEn.subject).toContain('Refund');
    expect(refundEmailEn.html).toContain('15000.00');
  });

  it('respects dailyCap, dryRun mode, missing API key, and failure marking in dispatchPendingEmails', async () => {
    const sampleRows: ClaimedEmailRow[] = [
      {
        id: 'notif-1',
        recipient_id: SENDER_ID,
        recipient_email: 'user@plankori.test',
        preferred_locale: 'en',
        type: 'bid_accepted',
        title: 'Bid accepted',
        body: 'Accepted',
        params: { eventTitle: 'Dhaka Gala' },
        action_url: '/company/events/1',
        email_attempts: 0,
        created_at: new Date().toISOString(),
      },
      {
        id: 'notif-2',
        recipient_id: OTHER_USER_ID,
        recipient_email: 'other@plankori.test',
        preferred_locale: 'bn',
        type: 'verification_updated',
        title: 'Verified',
        body: 'Verified',
        params: { entityName: 'Vendor X', status: 'verified' },
        action_url: '/vendor/profile',
        email_attempts: 2,
        created_at: new Date().toISOString(),
      },
    ];

    // 1. Missing API key & dryRun=false -> returns safe skip without claiming
    const claimMissingKey = vi.fn(async () => sampleRows);
    const missingRes = await dispatchPendingEmails(
      { limit: 10 },
      {
        claimPending: claimMissingKey,
        markEmailed: vi.fn(),
        sendViaResend: vi.fn(),
        env: {
          resEndApiKey: undefined,
          fromEmail: 'PlanKori <onboarding@resend.dev>',
          appUrl: 'http://localhost:3000',
          dailyCap: 60,
          dryRun: false,
        },
      }
    );
    expect(missingRes).toEqual({
      processed: 0,
      sent: 0,
      failed: 0,
      dryRun: false,
      reason: 'missing_api_key',
    });
    expect(claimMissingKey).not.toHaveBeenCalled();

    // 2. Dry-run -> marks sent with 'dry-run' and never hits Resend fetch
    const markDry = vi.fn(async () => {});
    const resendDry = vi.fn();
    const dryRes = await dispatchPendingEmails(
      { limit: 10 },
      {
        claimPending: async () => sampleRows,
        markEmailed: markDry,
        sendViaResend: resendDry as EmailDispatcherDeps['sendViaResend'],
        env: {
          resEndApiKey: undefined,
          fromEmail: 'PlanKori <onboarding@resend.dev>',
          appUrl: 'http://localhost:3000',
          dailyCap: 60,
          dryRun: true,
        },
      }
    );
    expect(dryRes).toEqual({
      processed: 2,
      sent: 2,
      failed: 0,
      dryRun: true,
    });
    expect(resendDry).not.toHaveBeenCalled();
    expect(markDry).toHaveBeenCalledWith('notif-1', true, 'dry-run');

    // 3. Live mode mixed success + failure
    const markLive = vi.fn(async () => {});
    const resendLive = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, id: 'email_1' })
      .mockResolvedValueOnce({ ok: false, error: 'HTTP 429' });
    const liveRes = await dispatchPendingEmails(
      { limit: 5 },
      {
        claimPending: async (_limit, cap) => {
          expect(cap).toBe(25);
          return sampleRows;
        },
        markEmailed: markLive,
        sendViaResend: resendLive as EmailDispatcherDeps['sendViaResend'],
        env: {
          resEndApiKey: 're_test_key',
          fromEmail: 'PlanKori <onboarding@resend.dev>',
          appUrl: 'https://plankori.app',
          dailyCap: 25,
          dryRun: false,
        },
      }
    );
    expect(liveRes).toEqual({
      processed: 2,
      sent: 1,
      failed: 1,
      dryRun: false,
    });
    expect(markLive).toHaveBeenNthCalledWith(1, 'notif-1', true, null);
    expect(markLive).toHaveBeenNthCalledWith(2, 'notif-2', false, 'HTTP 429');
  });

  it('verifies Bearer secrets with constant-time matching', () => {
    const secret = 's9-e2e-test-cron-secret-32-chars-min';
    expect(verifyBearerSecret(`Bearer ${secret}`, secret)).toBe(true);
    expect(verifyBearerSecret('Bearer wrong-token', secret)).toBe(false);
    expect(verifyBearerSecret(secret, secret)).toBe(false);
    expect(verifyBearerSecret(null, secret)).toBe(false);
    expect(verifyBearerSecret(`Bearer ${secret}`, undefined)).toBe(false);
  });
});
