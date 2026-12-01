'use client';

import { useTransition } from 'react';
import {
  LayoutDashboardIcon,
  LogOutIcon,
  SettingsIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { logoutUser } from '@/features/auth/actions';
import { useRouter } from '@/i18n/navigation';
import type { UserRole } from '@/lib/supabase/database.types';
import { getDashboardPathForRole } from '@/lib/utils/auth-routing';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface UserAccountDropdownProps {
  fullName: string;
  email: string;
  role: UserRole;
  avatarUrl?: string | null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'PK';
  }
  const first = parts[0]?.[0] ?? 'P';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

export function UserAccountDropdown({
  fullName,
  email,
  role,
  avatarUrl,
}: UserAccountDropdownProps) {
  const tCommon = useTranslations('common');
  const tRoles = useTranslations('roles');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const dashboardHref = getDashboardPathForRole(role);

  function handleLogout() {
    startTransition(async () => {
      const result = await logoutUser();
      if (result && !result.success) {
        router.push('/login');
        router.refresh();
      }
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={fullName}
        className="inline-flex min-h-11 min-w-11 items-center gap-2 rounded-full border border-border bg-card p-1 pr-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <Avatar className="size-8 bg-primary/10 text-primary">
          {avatarUrl && <AvatarImage src={avatarUrl} alt={fullName} />}
          <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
            {getInitials(fullName)}
          </AvatarFallback>
        </Avatar>
        <span className="hidden max-w-28 truncate text-xs font-semibold sm:inline">
          {fullName}
        </span>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="space-y-1 py-2">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-semibold text-foreground">
                {fullName}
              </p>
              <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                {tRoles(`${role}.badge`)}
              </span>
            </div>
            <p className="truncate text-xs font-normal text-muted-foreground">
              {email}
            </p>
          </DropdownMenuLabel>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => router.push(dashboardHref)}
            className="min-h-11 cursor-pointer gap-2"
          >
            <LayoutDashboardIcon className="size-4" />
            <span>{tCommon('goToDashboard')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => router.push('/settings/profile')}
            className="min-h-11 cursor-pointer gap-2"
          >
            <SettingsIcon className="size-4" />
            <span>{tCommon('settings')}</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            disabled={isPending}
            onClick={handleLogout}
            className="min-h-11 cursor-pointer gap-2"
          >
            <LogOutIcon className="size-4" />
            <span>
              {isPending ? tCommon('loggingOut') : tCommon('logout')}
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
