import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { NotificationsListClient } from '@/features/notifications/components/NotificationsListClient';
import { getNotificationsList } from '@/features/notifications/queries';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('notifications.page');
  return { title: t('metaTitle') };
}

interface NotificationsPageProps {
  searchParams: Promise<{
    filter?: string;
    page?: string;
  }>;
}

export default async function NotificationsPage({
  searchParams,
}: NotificationsPageProps) {
  const [session, sp] = await Promise.all([
    requireAuthenticatedProfile(),
    searchParams,
  ]);

  const data = await getNotificationsList(session.userId, {
    filter: sp.filter,
    page: sp.page,
  });

  return (
    <NotificationsListClient
      initialItems={data.items}
      initialUnreadCount={data.unreadCount}
      filter={data.filter}
      page={data.page}
      totalPages={data.totalPages}
    />
  );
}
