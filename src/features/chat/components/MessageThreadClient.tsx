'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  loadOlderMessagesAction,
  markConversationRead,
} from '@/features/chat/actions';
import { ContactsLockedBanner } from '@/features/chat/components/ContactsLockedBanner';
import { ConversationHeader } from '@/features/chat/components/ConversationHeader';
import { MessageComposer } from '@/features/chat/components/MessageComposer';
import { MessageList } from '@/features/chat/components/MessageList';
import type {
  ChatMessageItem,
  ConversationThreadHeader,
} from '@/features/chat/queries';
import { createBrowserClient } from '@/lib/supabase/client';

interface MessageThreadClientProps {
  conversation: ConversationThreadHeader;
  initialMessages: ChatMessageItem[];
  initialHasMore: boolean;
  initialOldestCursor: string | null;
  currentUserId: string;
}

interface RealtimeMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  body: string;
  attachment_path: string | null;
  attachment_name: string | null;
  is_system_message: boolean;
  is_redacted: boolean;
  system_key: string | null;
  system_params: Record<string, unknown> | null;
  created_at: string;
}

function mapRealtimeRow(row: RealtimeMessageRow): ChatMessageItem {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    body: row.body,
    attachmentPath: row.attachment_path,
    attachmentName: row.attachment_name,
    isSystemMessage: row.is_system_message,
    isRedacted: row.is_redacted,
    systemKey: row.system_key ?? null,
    systemParams:
      row.system_params &&
      typeof row.system_params === 'object' &&
      !Array.isArray(row.system_params)
        ? row.system_params
        : null,
    createdAt: row.created_at,
  };
}

export function MessageThreadClient({
  conversation,
  initialMessages,
  initialHasMore,
  initialOldestCursor,
  currentUserId,
}: MessageThreadClientProps) {
  const [messages, setMessages] = useState<ChatMessageItem[]>(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [oldestCursor, setOldestCursor] = useState<string | null>(
    initialOldestCursor
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<string>('CONNECTING');

  const appendUniqueMessage = useCallback((nextMsg: ChatMessageItem) => {
    setMessages((prev) => {
      if (prev.some((m) => m.id === nextMsg.id)) {
        return prev;
      }
      return [...prev, nextMsg];
    });
  }, []);

  // Mark as read on mount (and clear unread chat notification)
  useEffect(() => {
    void markConversationRead({ conversationId: conversation.id });
  }, [conversation.id]);

  // Scoped Realtime subscription: ONLY mounted inside /messages/[conversationId] (D8, ADR-010)
  useEffect(() => {
    const supabase = createBrowserClient();
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function connectRealtime() {
      const { data } = await supabase.auth.getSession();
      if (!active) return;

      if (data.session?.access_token) {
        await supabase.realtime.setAuth(data.session.access_token);
      }
      if (!active) return;

      channel = supabase
        .channel(`chat:${conversation.id}`)
        .on(
          'system',
          {},
          (sysPayload: { status?: string; extension?: string }) => {
            if (
              active &&
              sysPayload?.extension === 'postgres_changes' &&
              sysPayload?.status === 'ok'
            ) {
              setRealtimeStatus('POSTGRES_SUBSCRIBED');
            }
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `conversation_id=eq.${conversation.id}`,
          },
          (payload) => {
            const row = payload.new as RealtimeMessageRow;
            if (!row?.id) return;
            const mapped = mapRealtimeRow(row);
            appendUniqueMessage(mapped);

            if (
              mapped.senderId !== currentUserId &&
              typeof document !== 'undefined' &&
              !document.hidden
            ) {
              void markConversationRead({ conversationId: conversation.id });
            }
          }
        )
        .subscribe((status) => {
          if (!active) return;
          setRealtimeStatus((prev) =>
            status === 'SUBSCRIBED' && prev === 'POSTGRES_SUBSCRIBED'
              ? prev
              : status
          );
        });
    }

    void connectRealtime();

    return () => {
      active = false;
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [conversation.id, currentUserId, appendUniqueMessage]);

  async function handleLoadOlder() {
    if (!oldestCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await loadOlderMessagesAction({
        conversationId: conversation.id,
        beforeCreatedAt: oldestCursor,
      });
      if (!res.success) return;

      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const olderUnique = res.data.messages.filter(
          (m) => !existingIds.has(m.id)
        );
        return [...olderUnique, ...prev];
      });
      setHasMore(res.data.hasMore);
      setOldestCursor(res.data.oldestCursor);
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <div
      data-testid="message-thread-view"
      data-realtime-status={realtimeStatus}
      className="space-y-4"
    >
      <ConversationHeader conversation={conversation} />

      {!conversation.contactsUnlocked && <ContactsLockedBanner />}

      <MessageList
        messages={messages}
        currentUserId={currentUserId}
        hasMore={hasMore}
        loadingOlder={loadingOlder}
        onLoadOlder={handleLoadOlder}
      />

      <MessageComposer
        conversationId={conversation.id}
        currentUserId={currentUserId}
        isLocked={conversation.isLocked}
        onMessageSent={appendUniqueMessage}
      />
    </div>
  );
}
