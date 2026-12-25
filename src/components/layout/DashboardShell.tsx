'use client';

import { useEffect, useState } from 'react';
import {
  BarChart3Icon,
  BellIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarDaysIcon,
  CalendarPlusIcon,
  ClipboardListIcon,
  CreditCardIcon,
  FileCheck2Icon,
  FileSpreadsheetIcon,
  FolderKanbanIcon,
  GavelIcon,
  HomeIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PackageIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StoreIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { AuthenticatedSessionData } from '@/features/auth/queries';
import { LogoutButton } from '@/features/auth/components/LogoutButton';
import { UnreadBadge } from '@/features/chat/components/UnreadBadge';
import { NotificationBell } from '@/features/notifications/components/NotificationBell';
import type { NotificationItemData } from '@/features/notifications/queries';
import { SubscriptionExpiringBanner } from '@/features/subscriptions/components/SubscriptionExpiringBanner';
import { Link, usePathname } from '@/i18n/navigation';
import { getRealtimeChannelCount } from '@/lib/supabase/client';
import type { UserRole } from '@/lib/supabase/database.types';
import { LocaleSwitcher } from '@/components/layout/LocaleSwitcher';
import { UserAccountDropdown } from '@/components/layout/UserAccountDropdown';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

type NavLabelKey =
  | 'home'
  | 'companyProfile'
  | 'companyEvents'
  | 'vendorProfile'
  | 'events'
  | 'postEvent'
  | 'messages'
  | 'notifications'
  | 'payments'
  | 'disputes'
  | 'jobs'
  | 'workspace'
  | 'bids'
  | 'rfqs'
  | 'bookings'
  | 'services'
  | 'calendar'
  | 'verification'
  | 'analytics'
  | 'kycQueue'
  | 'users'
  | 'moderation'
  | 'auditLogs'
  | 'settings'
  | 'subscription'
  | 'subscriptions';

interface NavItemConfig {
  key: NavLabelKey;
  href?: string;
  icon: LucideIcon;
  comingSoon?: boolean;
}

const SIDEBAR_ITEMS_BY_ROLE: Record<UserRole, NavItemConfig[]> = {
  host: [
    { key: 'home', href: '/host/dashboard', icon: HomeIcon },
    { key: 'events', href: '/host/events', icon: CalendarDaysIcon },
    { key: 'postEvent', href: '/host/events/new', icon: CalendarPlusIcon },
    { key: 'messages', href: '/messages', icon: MessageSquareIcon },
    { key: 'notifications', href: '/notifications', icon: BellIcon },
    { key: 'payments', href: '/host/payments', icon: CreditCardIcon },
    { key: 'disputes', icon: ShieldAlertIcon, comingSoon: true },
  ],
  company: [
    { key: 'home', href: '/company/dashboard', icon: HomeIcon },
    { key: 'companyProfile', href: '/company/profile', icon: Building2Icon },
    { key: 'verification', href: '/company/verification', icon: ShieldCheckIcon },
    { key: 'jobs', href: '/company/jobs', icon: BriefcaseIcon },
    { key: 'bids', href: '/company/bids', icon: GavelIcon },
    { key: 'companyEvents', href: '/company/events', icon: FolderKanbanIcon },
    { key: 'rfqs', href: '/company/rfqs', icon: FileSpreadsheetIcon },
    { key: 'bookings', href: '/company/bookings', icon: ClipboardListIcon },
    { key: 'payments', href: '/company/payments', icon: CreditCardIcon },
    { key: 'messages', href: '/messages', icon: MessageSquareIcon },
    { key: 'notifications', href: '/notifications', icon: BellIcon },
    { key: 'analytics', icon: BarChart3Icon, comingSoon: true },
  ],
  vendor: [
    { key: 'home', href: '/vendor/dashboard', icon: HomeIcon },
    { key: 'vendorProfile', href: '/vendor/profile', icon: StoreIcon },
    { key: 'verification', href: '/vendor/verification', icon: ShieldCheckIcon },
    { key: 'services', href: '/vendor/services', icon: PackageIcon },
    { key: 'calendar', href: '/vendor/availability', icon: CalendarDaysIcon },
    { key: 'rfqs', href: '/vendor/rfqs', icon: FileSpreadsheetIcon },
    { key: 'bookings', href: '/vendor/bookings', icon: ClipboardListIcon },
    { key: 'payments', href: '/vendor/payments', icon: CreditCardIcon },
    { key: 'messages', href: '/messages', icon: MessageSquareIcon },
    { key: 'notifications', href: '/notifications', icon: BellIcon },
    { key: 'analytics', icon: BarChart3Icon, comingSoon: true },
  ],
  admin: [
    { key: 'home', href: '/admin/dashboard', icon: HomeIcon },
    { key: 'kycQueue', href: '/admin/verifications', icon: FileCheck2Icon },
    { key: 'subscriptions', href: '/admin/subscriptions', icon: CreditCardIcon },
    { key: 'messages', href: '/messages', icon: MessageSquareIcon },
    { key: 'notifications', href: '/notifications', icon: BellIcon },
    { key: 'disputes', icon: ShieldAlertIcon, comingSoon: true },
    { key: 'users', icon: UsersIcon, comingSoon: true },
    { key: 'moderation', icon: ClipboardListIcon, comingSoon: true },
    { key: 'auditLogs', icon: ScrollTextIcon, comingSoon: true },
  ],
};

// First 4 items + 5th "More" sheet trigger = exact 5-item mobile bottom bar (docs/11 §2.1)
const MOBILE_PRIMARY_ITEMS_BY_ROLE: Record<UserRole, NavItemConfig[]> = {
  host: [
    { key: 'home', href: '/host/dashboard', icon: HomeIcon },
    { key: 'events', href: '/host/events', icon: CalendarDaysIcon },
    { key: 'postEvent', href: '/host/events/new', icon: CalendarPlusIcon },
    { key: 'messages', href: '/messages', icon: MessageSquareIcon },
  ],
  company: [
    { key: 'home', href: '/company/dashboard', icon: HomeIcon },
    { key: 'jobs', href: '/company/jobs', icon: BriefcaseIcon },
    { key: 'companyEvents', href: '/company/events', icon: FolderKanbanIcon },
    { key: 'rfqs', href: '/company/rfqs', icon: FileSpreadsheetIcon },
  ],
  vendor: [
    { key: 'home', href: '/vendor/dashboard', icon: HomeIcon },
    { key: 'rfqs', href: '/vendor/rfqs', icon: FileSpreadsheetIcon },
    { key: 'calendar', href: '/vendor/availability', icon: CalendarDaysIcon },
    { key: 'bookings', href: '/vendor/bookings', icon: ClipboardListIcon },
  ],
  admin: [
    { key: 'home', href: '/admin/dashboard', icon: HomeIcon },
    { key: 'kycQueue', href: '/admin/verifications', icon: FileCheck2Icon },
    { key: 'disputes', icon: ShieldAlertIcon, comingSoon: true },
    { key: 'users', icon: UsersIcon, comingSoon: true },
  ],
};

const ACCOUNT_ITEMS: NavItemConfig[] = [
  { key: 'settings', href: '/settings/profile', icon: SettingsIcon },
  { key: 'subscription', href: '/settings/subscription', icon: CreditCardIcon },
];

interface DashboardShellProps {
  session: AuthenticatedSessionData;
  initialUnreadNotifications?: number;
  initialRecentNotifications?: NotificationItemData[];
  initialUnreadMessages?: number;
  children: React.ReactNode;
}

export function DashboardShell({
  session,
  initialUnreadNotifications = 0,
  initialRecentNotifications = [],
  initialUnreadMessages = 0,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const locale = useLocale();
  const tCommon = useTranslations('common');
  const tNav = useTranslations('dashboard.nav');
  const tRoles = useTranslations('roles');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  // Test-only Realtime connection hygiene hook (D8: strictly behind NEXT_PUBLIC_E2E=true)
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_E2E !== 'true' || typeof window === 'undefined') {
      return;
    }
    const existingDesc = Object.getOwnPropertyDescriptor(
      window,
      '__plankoriRealtimeChannelCount'
    );
    if (!existingDesc) {
      Object.defineProperty(window, '__plankoriRealtimeChannelCount', {
        configurable: true,
        get() {
          return getRealtimeChannelCount();
        },
      });
    }
  }, []);

  const sidebarItems = SIDEBAR_ITEMS_BY_ROLE[session.role];
  const mobilePrimaryItems = MOBILE_PRIMARY_ITEMS_BY_ROLE[session.role];

  const planBadgeText = session.plan
    ? locale === 'bn'
      ? session.plan.nameBn
      : session.plan.nameEn
    : session.role === 'admin'
      ? tCommon('adminPlanLabel')
      : tCommon('freePlanFallback');

  function isNavItemActive(item: NavItemConfig): boolean {
    if (!item.href) return false;
    if (pathname === item.href) return true;
    if (
      item.href === '/host/events' &&
      pathname.startsWith('/host/events/') &&
      pathname !== '/host/events/new'
    ) {
      return true;
    }
    if (
      item.href === '/company/jobs' &&
      pathname.startsWith('/company/jobs/')
    ) {
      return true;
    }
    if (
      item.href === '/company/events' &&
      pathname.startsWith('/company/events/')
    ) {
      return true;
    }
    if (
      item.href === '/company/rfqs' &&
      pathname.startsWith('/company/rfqs/')
    ) {
      return true;
    }
    if (
      item.href === '/vendor/rfqs' &&
      pathname.startsWith('/vendor/rfqs/')
    ) {
      return true;
    }
    if (
      item.href === '/company/bookings' &&
      pathname.startsWith('/company/bookings/')
    ) {
      return true;
    }
    if (
      item.href === '/vendor/bookings' &&
      pathname.startsWith('/vendor/bookings/')
    ) {
      return true;
    }
    if (item.href === '/messages' && pathname.startsWith('/messages/')) {
      return true;
    }
    return false;
  }

  function renderSidebarNavItem(
    item: NavItemConfig,
    onNavigate?: () => void
  ) {
    const Icon = item.icon;
    const isActive = isNavItemActive(item);

    if (item.comingSoon || !item.href) {
      return (
        <div
          key={item.key}
          aria-disabled="true"
          className="flex min-h-11 cursor-not-allowed items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground/70 select-none"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{tNav(item.key)}</span>
          </span>
          <span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
            {tCommon('comingSoon')}
          </span>
        </div>
      );
    }

    const showMsgBadge = item.key === 'messages' && initialUnreadMessages > 0;
    const showNotifBadge =
      item.key === 'notifications' && initialUnreadNotifications > 0;

    return (
      <Link
        key={item.key}
        href={item.href}
        onClick={onNavigate}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          'flex min-h-11 items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          isActive
            ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
            : 'text-sidebar-foreground hover:bg-muted/70'
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon className="size-4 shrink-0" />
          <span className="truncate">{tNav(item.key)}</span>
        </span>
        {showMsgBadge && (
          <UnreadBadge
            count={initialUnreadMessages}
            testId="sidebar-messages-unread-badge"
          />
        )}
        {showNotifBadge && (
          <UnreadBadge
            count={initialUnreadNotifications}
            testId="sidebar-notifications-unread-badge"
          />
        )}
      </Link>
    );
  }

  return (
    <div className="flex min-h-screen w-full bg-background">
      {/* Desktop Fixed 240px Sidebar (>= 1024px) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-60 lg:flex-col lg:border-r lg:border-sidebar-border lg:bg-sidebar print:hidden">
        <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-base font-extrabold tracking-tight text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <SparklesIcon className="size-4" />
            </span>
            <span>{tCommon('brand')}</span>
          </Link>
        </div>

        <div className="border-b border-sidebar-border bg-muted/40 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {tRoles(`${session.role}.badge`)}
            </span>
            <span className="truncate rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              {planBadgeText}
            </span>
          </div>
        </div>

        <nav
          aria-label={tNav('workspaceLabel')}
          className="flex-1 space-y-5 overflow-y-auto p-3"
        >
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              {tNav('workspaceLabel')}
            </p>
            {sidebarItems.map((item) => renderSidebarNavItem(item))}
          </div>

          <Separator />

          <div className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              {tNav('accountLabel')}
            </p>
            {ACCOUNT_ITEMS.map((item) => renderSidebarNavItem(item))}
          </div>
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <LogoutButton variant="outline" className="w-full justify-start" />
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60 print:pl-0">
        {/* Top Header (Mobile + Desktop) */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-border bg-card/95 px-4 backdrop-blur-sm sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-2 lg:hidden">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-base font-extrabold tracking-tight text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <SparklesIcon className="size-3.5" />
              </span>
              <span className="truncate">{tCommon('brand')}</span>
            </Link>
          </div>

          <div className="hidden items-center gap-3 lg:flex">
            <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
              {tRoles(`${session.role}.label`)}
            </span>
            <Link
              href="/companies"
              className="inline-flex min-h-9 items-center rounded-md px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {tCommon('companiesDirectory')}
            </Link>
            <Link
              href="/vendors"
              className="inline-flex min-h-9 items-center rounded-md px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {tCommon('vendorsDirectory')}
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <NotificationBell
              initialUnreadCount={initialUnreadNotifications}
              initialRecent={initialRecentNotifications}
            />
            <LocaleSwitcher isAuthenticated={true} />
            <UserAccountDropdown
              fullName={session.fullName}
              email={session.email}
              role={session.role}
              avatarUrl={session.avatarUrl}
            />
          </div>
        </header>

        {/* Page Body (pb-24 on mobile clears sticky 5-item bottom bar) */}
        <main className="flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-8 print:p-0">
          <div className="mx-auto max-w-5xl">
            {session.plan?.isPaid &&
              (session.plan.expiringSoon || session.plan.isInGrace) && (
                <div className="mb-6">
                  <SubscriptionExpiringBanner
                    planNameEn={session.plan.nameEn}
                    planNameBn={session.plan.nameBn}
                    isPaid={session.plan.isPaid}
                    isInGrace={session.plan.isInGrace}
                    expiringSoon={session.plan.expiringSoon}
                    daysRemaining={session.plan.daysRemaining}
                    graceDaysRemaining={session.plan.graceDaysRemaining}
                    currentPeriodEnd={session.plan.currentPeriodEnd}
                    cancelAtPeriodEnd={session.plan.cancelAtPeriodEnd}
                  />
                </div>
              )}
            {children}
          </div>
        </main>

        {/* Sticky 5-Item Mobile Bottom Navigation Bar (< 1024px) */}
        <nav
          aria-label="Mobile workspace navigation"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/98 px-1 py-1 backdrop-blur-sm lg:hidden print:hidden"
        >
          <div className="mx-auto grid max-w-lg grid-cols-5 gap-0.5">
            {mobilePrimaryItems.map((item) => {
              const Icon = item.icon;
              const isActive = isNavItemActive(item);

              if (item.comingSoon || !item.href) {
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled
                    title={tCommon('comingSoon')}
                    className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[10px] text-muted-foreground/55"
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="max-w-full truncate">
                      {tNav(item.key)}
                    </span>
                  </button>
                );
              }

              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                    isActive
                      ? 'bg-primary/10 font-semibold text-primary'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="max-w-full truncate">{tNav(item.key)}</span>
                  {item.key === 'messages' && initialUnreadMessages > 0 && (
                    <UnreadBadge
                      count={initialUnreadMessages}
                      testId="mobile-messages-unread-badge"
                      className="absolute top-0.5 right-2 h-4 min-w-4 px-1 text-[10px]"
                    />
                  )}
                </Link>
              );
            })}

            {/* 5th Item: "More" Sheet Drawer */}
            <Sheet open={mobileMoreOpen} onOpenChange={setMobileMoreOpen}>
              <SheetTrigger
                className={cn(
                  'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                  pathname.startsWith('/settings') ||
                    pathname.startsWith('/messages') ||
                    pathname.startsWith('/notifications')
                    ? 'bg-primary/10 font-semibold text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <MoreHorizontalIcon className="size-4 shrink-0" />
                <span className="max-w-full truncate">{tCommon('more')}</span>
                {session.role !== 'host' && initialUnreadMessages > 0 && (
                  <UnreadBadge
                    count={initialUnreadMessages}
                    testId="mobile-more-messages-unread-badge"
                    className="absolute top-0.5 right-2 h-4 min-w-4 px-1 text-[10px]"
                  />
                )}
              </SheetTrigger>

              <SheetContent
                side="bottom"
                className="max-h-[85vh] overflow-y-auto rounded-t-2xl p-0"
              >
                <SheetHeader className="border-b border-border p-4 text-left">
                  <SheetTitle className="flex items-center justify-between gap-2 pr-8 text-base font-bold">
                    <span className="truncate">{session.fullName}</span>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                      {planBadgeText}
                    </span>
                  </SheetTitle>
                </SheetHeader>

                <div className="space-y-4 p-4">
                  <div className="space-y-1">
                    {sidebarItems.map((item) =>
                      renderSidebarNavItem(item, () => setMobileMoreOpen(false))
                    )}
                  </div>

                  <Separator />

                  <div className="space-y-1">
                    {ACCOUNT_ITEMS.map((item) =>
                      renderSidebarNavItem(item, () => setMobileMoreOpen(false))
                    )}
                  </div>

                  <Separator />

                  <LogoutButton variant="outline" className="w-full" />
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </nav>
      </div>
    </div>
  );
}
