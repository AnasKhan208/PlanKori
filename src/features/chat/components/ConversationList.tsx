'use client';

import { LockIcon, MessageSquareIcon, PaperclipIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { MyConversationItem } from '@/features/chat/queries';
import { UnreadBadge } from '@/features/chat/components/UnreadBadge';
import { Link } from '@/i18n/navigation';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface ConversationListProps {
  conversations: MyConversationItem[];
}

function getInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PK';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function ConversationList({ conversations }: ConversationListProps) {
  const locale = useLocale();
  const t = useTranslations('chat.inbox');

  if (conversations.length === 0) {
    return (
      <Card
        data-testid="messages-empty-state"
        className="border-border bg-card shadow-xs"
      >
        <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <MessageSquareIcon className="size-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground sm:text-lg">
              {t('emptyTitle')}
            </h2>
            <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
              {t('emptyBody')}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div data-testid="conversation-list" className="space-y-3">
      {conversations.map((convo) => {
        const typeLabel =
          convo.type === 'host_company'
            ? t('typeHost')
            : convo.type === 'company_vendor'
              ? t('typeVendor')
              : t('typeMediation');

        return (
          <Link
            key={convo.id}
            href={`/messages/${convo.id}`}
            data-testid={`conversation-item-${convo.id}`}
            className={cn(
              'flex min-h-14 items-start gap-3 rounded-2xl border bg-card p-4 shadow-xs transition-colors hover:border-primary/40 hover:bg-muted/30 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
              convo.unreadCount > 0 ? 'border-primary/40' : 'border-border'
            )}
          >
            <Avatar className="mt-0.5 size-10 shrink-0">
              {convo.counterpartLogoUrl && (
                <AvatarImage
                  src={convo.counterpartLogoUrl}
                  alt={convo.counterpartLabel}
                />
              )}
              <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
                {getInitials(convo.counterpartLabel)}
              </AvatarFallback>
            </Avatar>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-bold text-foreground sm:text-base">
                    {convo.counterpartLabel}
                  </span>
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    {typeLabel}
                  </Badge>
                  {convo.isLocked && (
                    <Badge
                      variant="secondary"
                      className="shrink-0 gap-1 text-[10px]"
                    >
                      <LockIcon className="size-3" />
                      <span>{t('lockedChip')}</span>
                    </Badge>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {convo.lastMessageAt && (
                    <span className="text-[11px] text-muted-foreground">
                      {formatDhakaDateTime(convo.lastMessageAt, locale)}
                    </span>
                  )}
                  <UnreadBadge
                    count={convo.unreadCount}
                    testId={`conversation-unread-${convo.id}`}
                    ariaLabel={t('unreadAria', { count: convo.unreadCount })}
                  />
                </div>
              </div>

              {convo.title && (
                <p className="truncate text-xs font-medium text-foreground/80">
                  {convo.title}
                </p>
              )}

              <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                {convo.lastMessagePreview ? (
                  <span className="truncate">{convo.lastMessagePreview}</span>
                ) : convo.lastMessageAt ? (
                  <>
                    <PaperclipIcon className="size-3 shrink-0" />
                    <span>{t('attachmentFallback')}</span>
                  </>
                ) : (
                  <span>{t('noMessagesYet')}</span>
                )}
              </p>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
