'use client';

import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  LockIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ConversationThreadHeader } from '@/features/chat/queries';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ConversationHeaderProps {
  conversation: ConversationThreadHeader;
}

export function ConversationHeader({ conversation }: ConversationHeaderProps) {
  const tThread = useTranslations('chat.thread');
  const tInbox = useTranslations('chat.inbox');

  const typeLabel =
    conversation.type === 'host_company'
      ? tInbox('typeHost')
      : conversation.type === 'company_vendor'
        ? tInbox('typeVendor')
        : tInbox('typeMediation');

  const contextLabel =
    conversation.contextType === 'booking'
      ? tThread('openContextBooking')
      : conversation.contextType === 'rfq'
        ? tThread('openContextRfq')
        : tThread('openContextEvent');

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <Link
          href="/messages"
          aria-label={tThread('backToInbox')}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 min-w-11 shrink-0 px-2.5'
          )}
        >
          <ArrowLeftIcon className="size-4" />
        </Link>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-base font-extrabold text-foreground sm:text-lg">
              {conversation.counterpartLabel}
            </h1>
            <Badge variant="outline" className="text-[11px]">
              {typeLabel}
            </Badge>
            {conversation.isLocked && (
              <Badge
                variant="secondary"
                data-testid="thread-locked-badge"
                className="gap-1 text-[11px]"
              >
                <LockIcon className="size-3" />
                <span>{tInbox('lockedChip')}</span>
              </Badge>
            )}
            {conversation.contactsUnlocked && (
              <Badge
                variant="success"
                data-testid="contacts-unlocked-badge"
                className="gap-1 text-[11px]"
              >
                <ShieldCheckIcon className="size-3" />
                <span>{tThread('contactsUnlockedBadge')}</span>
              </Badge>
            )}
          </div>

          {conversation.title && (
            <p className="truncate text-xs text-muted-foreground">
              {conversation.title}
            </p>
          )}
        </div>
      </div>

      {conversation.contextHref && (
        <Link
          href={conversation.contextHref}
          className={cn(
            buttonVariants({ variant: 'outline', size: 'sm' }),
            'min-h-11 shrink-0 gap-1.5 px-3 text-xs font-semibold'
          )}
        >
          <span>{contextLabel}</span>
          <ExternalLinkIcon className="size-3.5" />
        </Link>
      )}
    </div>
  );
}
