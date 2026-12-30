import type { NotificationType } from '@/lib/supabase/database.types';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Validates that `actionUrl` is strictly a safe internal relative path
 * starting with a single `/` (never `//`, scheme, backslash, or control chars).
 */
export function isSafeActionUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed || trimmed !== url) {
    return false;
  }
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('://') ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return false;
  }
  return true;
}

export function buildEmailActionUrl(
  appUrl: string,
  actionUrl: string | null | undefined
): string | null {
  if (!isSafeActionUrl(actionUrl)) {
    return null;
  }
  const base = appUrl.replace(/\/+$/, '');
  return `${base}${actionUrl}`;
}

function readParamString(
  params: Record<string, unknown>,
  key: string,
  fallback = ''
): string {
  const val = params[key];
  if (typeof val === 'string') {
    return val.trim();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  return fallback;
}

export interface RenderNotificationEmailInput {
  type: NotificationType;
  locale: 'en' | 'bn';
  params: Record<string, unknown>;
  fallbackTitle: string;
  fallbackBody: string;
  appUrl: string;
  actionUrl: string | null;
}

export interface RenderedEmailContent {
  subject: string;
  html: string;
  text: string;
}

function getLocalizedCopy(
  type: NotificationType,
  locale: 'en' | 'bn',
  params: Record<string, unknown>,
  fallbackTitle: string,
  fallbackBody: string
): { subject: string; heading: string; body: string; ctaLabel: string; footer: string } {
  const eventTitle = readParamString(params, 'eventTitle', 'your event');
  const bookingRef = readParamString(params, 'bookingReference', 'your booking');
  const entityName = readParamString(params, 'entityName', 'your business');
  const milestoneTitle = readParamString(params, 'milestoneTitle', '');
  const amount = readParamString(params, 'amount', '');
  const status = readParamString(params, 'status', '');

  if (locale === 'bn') {
    const ctaLabel = 'প্ল্যানকরি-তে দেখুন';
    const footer =
      'এই বার্তাটি PlanKori থেকে পাঠানো হয়েছে। নিরাপত্তার জন্য আপনার পাসওয়ার্ড বা ব্যক্তিগত তথ্য কখনোই ইমেইলে চাইবো না।';

    switch (type) {
      case 'event_invited':
        return {
          subject: `নতুন ইভেন্ট আমন্ত্রণ: ${eventTitle}`,
          heading: 'আপনাকে একটি ইভেন্টে বিড করার জন্য আমন্ত্রণ জানানো হয়েছে',
          body: `"${eventTitle}" ইভেন্টের জন্য হোস্ট আপনাকে সরাসরি আমন্ত্রণ জানিয়েছেন। বিস্তারিত দেখে বিড জমা দিন।`,
          ctaLabel,
          footer,
        };
      case 'bid_accepted':
        return {
          subject: `অভিনন্দন! আপনার বিড গৃহীত হয়েছে — ${eventTitle}`,
          heading: 'আপনার বিড গৃহীত হয়েছে',
          body: `"${eventTitle}" ইভেন্টে আপনার বিড নির্বাচিত হয়েছে। অ্যাডভান্স মাইলস্টোন ফান্ড হলে যোগাযোগের তথ্য আনলক হবে।`,
          ctaLabel,
          footer,
        };
      case 'verification_updated': {
        const statusBn =
          status === 'verified'
            ? 'যাচাইকৃত (Verified)'
            : status === 'rejected'
              ? 'প্রত্যাখ্যাত (Rejected)'
              : status === 'suspended'
                ? 'স্থগিত (Suspended)'
                : status || 'হালনাগাদ';
        return {
          subject: `ভেরিফিকেশন স্ট্যাটাস হালনাগাদ: ${entityName}`,
          heading: 'কেওয়াইসি (KYC) যাচাইকরণ আপডেট',
          body: `"${entityName}"-এর ভেরিফিকেশন স্ট্যাটাস এখন ${statusBn}। বিস্তারিত দেখতে ড্যাশবোর্ড খুলুন।`,
          ctaLabel,
          footer,
        };
      }
      case 'booking_confirmed':
        return {
          subject: `বুকিং নিশ্চিত হয়েছে: ${bookingRef}`,
          heading: 'বুকিং নিশ্চিত হয়েছে',
          body: `বুকিং ${bookingRef}-এর অ্যাডভান্স মাইলস্টোন ফান্ড হয়েছে এবং তারিখ লক করা হয়েছে।`,
          ctaLabel,
          footer,
        };
      case 'milestone_funded':
        return {
          subject: milestoneTitle
            ? `এসক্রো মাইলস্টোন ফান্ড হয়েছে: ${milestoneTitle}`
            : 'এসক্রো মাইলস্টোন ফান্ড হয়েছে',
          heading: 'মাইলস্টোন পেমেন্ট সম্পন্ন',
          body: milestoneTitle
            ? `${milestoneTitle}${amount ? ` (৳ ${amount})` : ''} সফলভাবে এসক্রোতে ফান্ড হয়েছে। PlanKori-তে বিস্তারিত দেখুন।`
            : 'একটি এসক্রো মাইলস্টোন সফলভাবে ফান্ড করা হয়েছে। PlanKori-তে বিস্তারিত দেখুন।',
          ctaLabel,
          footer,
        };
      case 'payment_refund_pending':
        return {
          subject: 'বিরোধপূর্ণ পেমেন্টের রিফান্ড রেকর্ড হয়েছে',
          heading: 'রিফান্ড প্রক্রিয়াধীন',
          body: `আপনার ${amount ? `৳ ${amount} ` : ''}পেমেন্টটি প্রয়োগ করা যায়নি কারণ চুক্তি বা বুকিংয়ের তারিখ পরিবর্তন হয়েছে। আপনার রিফান্ড রেকর্ড করা হয়েছে এবং পরবর্তী ধাপে প্রক্রিয়া করা হবে।`,
          ctaLabel,
          footer,
        };
      case 'contract_cancelled': {
        const refText = bookingRef !== 'your booking' ? bookingRef : eventTitle;
        const refundedAmount = readParamString(params, 'refundedAmount', '');
        const retainedNetAmount = readParamString(params, 'retainedNetAmount', '');
        const detail = refundedAmount
          ? ` রিফান্ড: ৳ ${refundedAmount}।`
          : retainedNetAmount
            ? ` নিট রিটেনশন পেআউট: ৳ ${retainedNetAmount}।`
            : '';
        return {
          subject: `চুক্তি বাতিল হয়েছে: ${refText}`,
          heading: 'চুক্তি বাতিলের বিজ্ঞপ্তি',
          body: `"${refText}" বাতিল করা হয়েছে।${detail} বিস্তারিত দেখতে PlanKori-তে লগইন করুন।`,
          ctaLabel,
          footer,
        };
      }
      case 'refund_settled': {
        const refundedAmount = readParamString(params, 'refundedAmount', amount);
        const paymentReference = readParamString(params, 'paymentReference', '');
        return {
          subject: `রিফান্ড সম্পন্ন হয়েছে${paymentReference ? `: ${paymentReference}` : ''}`,
          heading: 'রিফান্ড সম্পন্ন',
          body: `আপনার ${refundedAmount ? `৳ ${refundedAmount} ` : ''}রিফান্ড সফলভাবে রেকর্ড ও সম্পন্ন হয়েছে। PlanKori-তে রিফান্ড অ্যাডভাইস দেখুন।`,
          ctaLabel,
          footer,
        };
      }
      case 'milestone_released':
        return {
          subject: 'মাইলস্টোন পেমেন্ট রিলিজ হয়েছে',
          heading: 'মাইলস্টোন রিলিজ সম্পন্ন',
          body: 'আপনার এসক্রো মাইলস্টোন পেমেন্ট রিলিজ হয়েছে। PlanKori-তে হিসাব দেখুন।',
          ctaLabel,
          footer,
        };
      case 'dispute_opened':
        return {
          subject: 'নতুন ডিসপিউট খোলা হয়েছে',
          heading: 'ডিসপিউট নোটিশ',
          body: 'একটি চুক্তিতে ডিসপিউট খোলা হয়েছে। অনুগ্রহ করে ৪৮ ঘণ্টার মধ্যে আপনার জবাব দিন।',
          ctaLabel,
          footer,
        };
      case 'dispute_resolved':
        return {
          subject: 'ডিসপিউট সমাধান হয়েছে',
          heading: 'অ্যাডমিন সমাধান প্রদান করেছেন',
          body: 'আপনার ডিসপিউট পর্যালোচনা শেষে সমাধান করা হয়েছে। বিস্তারিত দেখুন।',
          ctaLabel,
          footer,
        };
      case 'subscription_expiring':
        return {
          subject: 'সাবস্ক্রিপশন মেয়াদ শীঘ্রই শেষ হচ্ছে',
          heading: 'সাবস্ক্রিপশন রিনিউয়াল স্মরণিকা',
          body: 'আপনার PlanKori সাবস্ক্রিপশনের মেয়াদ শীঘ্রই শেষ হবে। বিরতিহীন সুবিধা পেতে নবায়ন বা পরিচালনা করুন।',
          ctaLabel,
          footer,
        };
      default:
        return {
          subject: fallbackTitle,
          heading: fallbackTitle,
          body: fallbackBody,
          ctaLabel,
          footer,
        };
    }
  }

  const ctaLabel = 'View on PlanKori';
  const footer =
    'Sent by PlanKori (Bangladesh Event Marketplace). Do not reply directly to this email.';

  switch (type) {
    case 'event_invited':
      return {
        subject: `Event invitation: ${eventTitle}`,
        heading: 'You received a direct event invitation',
        body: `A host invited your agency to submit a bid for "${eventTitle}". Open the brief to review requirements.`,
        ctaLabel,
        footer,
      };
    case 'bid_accepted':
      return {
        subject: `Bid accepted: ${eventTitle}`,
        heading: 'Congratulations — your bid was accepted',
        body: `Your proposal for "${eventTitle}" won the award. Contact details will unlock automatically after the advance milestone is funded.`,
        ctaLabel,
        footer,
      };
    case 'verification_updated':
      return {
        subject: `Verification update for ${entityName}`,
        heading: 'KYC Verification Status Updated',
        body: `Your verification status for "${entityName}" is now "${status || 'updated'}". Sign in to review the details.`,
        ctaLabel,
        footer,
      };
    case 'booking_confirmed':
      return {
        subject: `Booking confirmed: ${bookingRef}`,
        heading: 'Booking Confirmed',
        body: `Advance escrow for booking ${bookingRef} is funded and the service date is locked.`,
        ctaLabel,
        footer,
      };
    case 'milestone_funded':
      return {
        subject: milestoneTitle
          ? `Escrow milestone funded: ${milestoneTitle}`
          : 'Escrow milestone funded',
        heading: 'Escrow Milestone Funded',
        body: milestoneTitle
          ? `${milestoneTitle}${amount ? ` (BDT ${amount})` : ''} has been funded in escrow on PlanKori. Open your workspace to inspect the schedule.`
          : 'An escrow milestone has been funded on PlanKori. Open your workspace to inspect the schedule.',
        ctaLabel,
        footer,
      };
    case 'payment_refund_pending':
      return {
        subject: 'Refund recorded for conflicting payment',
        heading: 'Refund Pending',
        body: `Your payment${amount ? ` of BDT ${amount}` : ''} could not be applied because the contract or booking date changed. A refund has been recorded and will be processed.`,
        ctaLabel,
        footer,
      };
    case 'contract_cancelled': {
      const refText = bookingRef !== 'your booking' ? bookingRef : eventTitle;
      const refundedAmount = readParamString(params, 'refundedAmount', '');
      const retainedNetAmount = readParamString(params, 'retainedNetAmount', '');
      const detail = refundedAmount
        ? ` Refund to payer: BDT ${refundedAmount}.`
        : retainedNetAmount
          ? ` Net retention payout: BDT ${retainedNetAmount}.`
          : '';
      return {
        subject: `Contract cancelled: ${refText}`,
        heading: 'Contract Cancellation Notice',
        body: `"${refText}" has been cancelled.${detail} Sign in to PlanKori to review the outcome and ledger entries.`,
        ctaLabel,
        footer,
      };
    }
    case 'refund_settled': {
      const refundedAmount = readParamString(params, 'refundedAmount', amount);
      const paymentReference = readParamString(params, 'paymentReference', '');
      return {
        subject: `Refund settled${paymentReference ? `: ${paymentReference}` : ''}`,
        heading: 'Refund Settled',
        body: `Your refund${refundedAmount ? ` of BDT ${refundedAmount}` : ''} has been settled. Sign in to PlanKori to view your refund advice.`,
        ctaLabel,
        footer,
      };
    }
    case 'milestone_released':
      return {
        subject: 'Escrow milestone released',
        heading: 'Milestone Payout Released',
        body: 'An escrow milestone payout has been released on PlanKori. Sign in to view the breakdown.',
        ctaLabel,
        footer,
      };
    case 'dispute_opened':
      return {
        subject: 'Formal dispute opened',
        heading: 'Escrow Dispute Opened',
        body: 'A formal dispute has been opened on your contract. Please review and submit your response within 48 hours.',
        ctaLabel,
        footer,
      };
    case 'dispute_resolved':
      return {
        subject: 'Dispute resolved',
        heading: 'Dispute Resolution Notice',
        body: 'An administrator has resolved your dispute. Sign in to view the final decision.',
        ctaLabel,
        footer,
      };
    case 'subscription_expiring':
      return {
        subject: 'Your PlanKori subscription is expiring soon',
        heading: 'Subscription Renewal Reminder',
        body: 'Your paid PlanKori subscription period is ending soon. Visit Subscription Settings to review or manage your plan.',
        ctaLabel,
        footer,
      };
    default:
      return {
        subject: fallbackTitle,
        heading: fallbackTitle,
        body: fallbackBody,
        ctaLabel,
        footer,
      };
  }
}

export function renderNotificationEmail(
  input: RenderNotificationEmailInput
): RenderedEmailContent {
  const copy = getLocalizedCopy(
    input.type,
    input.locale,
    input.params,
    input.fallbackTitle,
    input.fallbackBody
  );

  const safeTargetUrl = buildEmailActionUrl(input.appUrl, input.actionUrl);
  const safeHeading = escapeHtml(copy.heading);
  const safeBody = escapeHtml(copy.body);
  const safeCtaLabel = escapeHtml(copy.ctaLabel);
  const safeFooter = escapeHtml(copy.footer);
  const safeUrlHtml = safeTargetUrl ? escapeHtml(safeTargetUrl) : null;

  const buttonHtml = safeUrlHtml
    ? `<p style="margin:24px 0;"><a href="${safeUrlHtml}" style="display:inline-block;background-color:#0F766E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">${safeCtaLabel}</a></p>`
    : '';

  const html = `<!doctype html>
<html lang="${input.locale === 'bn' ? 'bn' : 'en'}">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
    <div style="background-color:#0F766E;padding:18px 24px;color:#FFFFFF;font-size:18px;font-weight:800;letter-spacing:-0.01em;">
      PlanKori
    </div>
    <div style="padding:24px;">
      <h1 style="margin:0 0 12px 0;font-size:18px;line-height:1.4;color:#0F172A;">${safeHeading}</h1>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#334155;">${safeBody}</p>
      ${buttonHtml}
      <hr style="border:none;border-top:1px solid #E2E8F0;margin:24px 0 16px 0;" />
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">${safeFooter}</p>
    </div>
  </div>
</body>
</html>`;

  const text = [
    'PlanKori',
    '',
    copy.heading,
    copy.body,
    safeTargetUrl ? `${copy.ctaLabel}: ${safeTargetUrl}` : '',
    '',
    copy.footer,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    subject: copy.subject,
    html,
    text,
  };
}
