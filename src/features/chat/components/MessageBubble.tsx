'use client';

import { useState } from 'react';
import {
  EyeOffIcon,
  FileTextIcon,
  Loader2Icon,
  PaperclipIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { getChatAttachmentUrl } from '@/features/chat/actions';
import type { ChatMessageItem } from '@/features/chat/queries';
import {
  SYSTEM_MESSAGE_KEYS,
  type ChatSystemMessageKey,
} from '@/features/chat/schemas';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { cn } from '@/lib/utils';

interface MessageBubbleProps {
  message: ChatMessageItem;
  currentUserId: string;
}

function isKnownSystemKey(key: string | null): key is ChatSystemMessageKey {
  return (
    key !== null && (SYSTEM_MESSAGE_KEYS as readonly string[]).includes(key)
  );
}

function normalizeSystemParams(
  params: Record<string, unknown> | null
): Record<string, string | number> {
  const bookingReference =
    typeof params?.bookingReference === 'string'
      ? params.bookingReference
      : '';
  const milestoneTitle =
    typeof params?.milestoneTitle === 'string' ? params.milestoneTitle : '';
  const amount =
    typeof params?.amount === 'string' || typeof params?.amount === 'number'
      ? params.amount
      : '';
  const refundedAmount =
    typeof params?.refundedAmount === 'string' ||
    typeof params?.refundedAmount === 'number'
      ? params.refundedAmount
      : '';
  const retainedAmount =
    typeof params?.retainedAmount === 'string' ||
    typeof params?.retainedAmount === 'number'
      ? params.retainedAmount
      : '';
  const paymentReference =
    typeof params?.paymentReference === 'string' ? params.paymentReference : '';
  const providerName =
    typeof params?.providerName === 'string' ? params.providerName : '';
  const eventTitle =
    typeof params?.eventTitle === 'string' ? params.eventTitle : '';
  return {
    bookingReference,
    milestoneTitle,
    amount,
    refundedAmount,
    retainedAmount,
    paymentReference,
    providerName,
    eventTitle,
  };
}

export function MessageBubble({ message, currentUserId }: MessageBubbleProps) {
  const locale = useLocale();
  const tThread = useTranslations('chat.thread');
  const tSys = useTranslations('chat.systemMessages');
  const [openingAttachment, setOpeningAttachment] = useState(false);

  if (message.isSystemMessage) {
    const sysText = isKnownSystemKey(message.systemKey)
      ? tSys(message.systemKey, normalizeSystemParams(message.systemParams))
      : message.body;

    return (
      <div
        data-testid="system-message-bubble"
        className="flex justify-center py-1"
      >
        <div className="max-w-lg rounded-full border border-border bg-muted/70 px-4 py-1.5 text-center text-xs font-medium text-muted-foreground">
          <span>{sysText}</span>
        </div>
      </div>
    );
  }

  const isOwn = message.senderId === currentUserId;

  async function handleOpenAttachment() {
    if (!message.attachmentPath || openingAttachment) return;
    setOpeningAttachment(true);
    try {
      const res = await getChatAttachmentUrl({
        conversationId: message.conversationId,
        filePath: message.attachmentPath,
      });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      window.open(res.data.signedUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningAttachment(false);
    }
  }

  return (
    <div
      data-testid={isOwn ? 'chat-bubble-own' : 'chat-bubble-other'}
      className={cn('flex flex-col gap-1', isOwn ? 'items-end' : 'items-start')}
    >
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-xs sm:max-w-[75%]',
          isOwn
            ? 'rounded-br-sm bg-primary text-primary-foreground'
            : 'rounded-bl-sm border border-border bg-card text-foreground'
        )}
      >
        {message.body.trim().length > 0 && (
          <p className="break-words whitespace-pre-wrap leading-relaxed">
            {message.body}
          </p>
        )}

        {message.attachmentPath && (
          <button
            type="button"
            onClick={handleOpenAttachment}
            disabled={openingAttachment}
            data-testid="chat-attachment-link"
            className={cn(
              'mt-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors',
              isOwn
                ? 'border-primary-foreground/30 bg-primary-foreground/10 text-primary-foreground hover:bg-primary-foreground/20'
                : 'border-border bg-muted/50 text-foreground hover:bg-muted'
            )}
          >
            {openingAttachment ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : message.attachmentPath.endsWith('.pdf') ? (
              <FileTextIcon className="size-3.5 shrink-0" />
            ) : (
              <PaperclipIcon className="size-3.5 shrink-0" />
            )}
            <span className="max-w-48 truncate">
              {openingAttachment
                ? tThread('loadingAttachment')
                : message.attachmentName || tThread('openAttachment')}
            </span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] text-muted-foreground">
        <span>{formatDhakaDateTime(message.createdAt, locale)}</span>
        {message.isRedacted && (
          <span
            data-testid="redacted-hint"
            className="inline-flex items-center gap-1 font-medium text-amber-700"
          >
            <EyeOffIcon className="size-3" />
            <span>{tThread('redactedHint')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
