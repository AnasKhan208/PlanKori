import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { getTotalUnreadMessagesCount } from '@/features/chat/queries';
import {
  getRecentNotifications,
  getUnreadNotificationCount,
} from '@/features/notifications/queries';
import { DashboardShell } from '@/components/layout/DashboardShell';

export default async function DashboardGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireAuthenticatedProfile();
  const [unreadNotifications, recentNotifications, unreadMessages] =
    await Promise.all([
      getUnreadNotificationCount(session.userId),
      getRecentNotifications(session.userId, 5),
      getTotalUnreadMessagesCount(),
    ]);

  return (
    <DashboardShell
      session={session}
      initialUnreadNotifications={unreadNotifications}
      initialRecentNotifications={recentNotifications}
      initialUnreadMessages={unreadMessages}
    >
      {children}
    </DashboardShell>
  );
}
