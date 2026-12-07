import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { ConversationList } from '@/features/chat/components/ConversationList';
import { getMyConversations } from '@/features/chat/queries';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('chat.inbox');
  return { title: t('metaTitle') };
}

export default async function MessagesInboxPage() {
  await requireAuthenticatedProfile();
  const [t, conversations] = await Promise.all([
    getTranslations('chat.inbox'),
    getMyConversations(),
  ]);

  return (
    <div data-testid="messages-inbox-page" className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <ConversationList conversations={conversations} />
    </div>
  );
}
