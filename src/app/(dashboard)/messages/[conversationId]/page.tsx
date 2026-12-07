import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { MessageThreadClient } from '@/features/chat/components/MessageThreadClient';
import {
  getConversationHeader,
  getConversationMessages,
} from '@/features/chat/queries';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface MessageThreadPageProps {
  params: Promise<{ conversationId: string }>;
}

export async function generateMetadata({
  params,
}: MessageThreadPageProps): Promise<Metadata> {
  const { conversationId } = await params;
  const t = await getTranslations('chat.thread');
  if (!UUID_REGEX.test(conversationId)) {
    return { title: t('metaTitle') };
  }
  const session = await requireAuthenticatedProfile();
  const convo = await getConversationHeader(conversationId, session.role);
  if (!convo) {
    return { title: t('metaTitle') };
  }
  return { title: `${convo.counterpartLabel} · PlanKori` };
}

export default async function MessageThreadPage({
  params,
}: MessageThreadPageProps) {
  const { conversationId } = await params;
  if (!UUID_REGEX.test(conversationId)) {
    notFound();
  }

  const session = await requireAuthenticatedProfile();
  const conversation = await getConversationHeader(
    conversationId,
    session.role
  );

  if (!conversation) {
    notFound();
  }

  const initialPage = await getConversationMessages(conversation.id);

  return (
    <MessageThreadClient
      conversation={conversation}
      initialMessages={initialPage.messages}
      initialHasMore={initialPage.hasMore}
      initialOldestCursor={initialPage.oldestCursor}
      currentUserId={session.userId}
    />
  );
}
