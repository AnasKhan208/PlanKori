'use client';

import { useEffect, useRef } from 'react';
import { Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MessageBubble } from '@/features/chat/components/MessageBubble';
import type { ChatMessageItem } from '@/features/chat/queries';
import { Button } from '@/components/ui/button';

interface MessageListProps {
  messages: ChatMessageItem[];
  currentUserId: string;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
}

export function MessageList({
  messages,
  currentUserId,
  hasMore,
  loadingOlder,
  onLoadOlder,
}: MessageListProps) {
  const t = useTranslations('chat.thread');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevLastIdRef = useRef<string | null>(null);

  useEffect(() => {
    const lastId = messages[messages.length - 1]?.id ?? null;
    if (lastId && lastId !== prevLastIdRef.current) {
      prevLastIdRef.current = lastId;
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages]);

  return (
    <div
      data-testid="message-list"
      className="flex min-h-72 max-h-[58vh] flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-muted/20 p-4"
    >
      {hasMore && (
        <div className="flex justify-center pb-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onLoadOlder}
            disabled={loadingOlder}
            data-testid="load-older-messages-btn"
            className="min-h-10 gap-1.5 text-xs"
          >
            {loadingOlder && <Loader2Icon className="size-3.5 animate-spin" />}
            <span>{loadingOlder ? t('loadingOlder') : t('loadOlder')}</span>
          </Button>
        </div>
      )}

      {messages.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12 text-center text-sm text-muted-foreground">
          {t('emptyThread')}
        </div>
      ) : (
        messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            message={msg}
            currentUserId={currentUserId}
          />
        ))
      )}

      <div ref={bottomRef} />
    </div>
  );
}
