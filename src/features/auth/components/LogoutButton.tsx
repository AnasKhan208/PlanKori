'use client';

import { useTransition } from 'react';
import { LogOutIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { logoutUser } from '@/features/auth/actions';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface LogoutButtonProps {
  variant?: 'default' | 'outline' | 'ghost' | 'destructive';
  className?: string;
}

export function LogoutButton({
  variant = 'outline',
  className,
}: LogoutButtonProps) {
  const t = useTranslations('common');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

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
    <Button
      type="button"
      variant={variant}
      disabled={isPending}
      onClick={handleLogout}
      className={cn('min-h-11 gap-2', className)}
    >
      <LogOutIcon className="size-4" />
      <span>{isPending ? t('loggingOut') : t('logout')}</span>
    </Button>
  );
}
