import {
  AlertTriangleIcon,
  BadgeCheckIcon,
  ClockIcon,
  FileWarningIcon,
  ShieldOffIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { VerificationStatus } from '@/lib/supabase/database.types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface VerificationBadgeProps {
  status: VerificationStatus;
  className?: string;
}

export function VerificationBadge({
  status,
  className,
}: VerificationBadgeProps) {
  const t = useTranslations('verification.statuses');

  switch (status) {
    case 'verified':
      return (
        <Badge variant="success" className={cn('gap-1', className)}>
          <BadgeCheckIcon className="size-3.5 shrink-0" />
          <span>{t('verified')}</span>
        </Badge>
      );
    case 'pending':
    case 'under_review':
      return (
        <Badge variant="warning" className={cn('gap-1', className)}>
          <ClockIcon className="size-3.5 shrink-0" />
          <span>{t(status)}</span>
        </Badge>
      );
    case 'rejected':
      return (
        <Badge variant="destructive" className={cn('gap-1', className)}>
          <AlertTriangleIcon className="size-3.5 shrink-0" />
          <span>{t('rejected')}</span>
        </Badge>
      );
    case 'suspended':
      return (
        <Badge variant="destructive" className={cn('gap-1', className)}>
          <ShieldOffIcon className="size-3.5 shrink-0" />
          <span>{t('suspended')}</span>
        </Badge>
      );
    case 'unsubmitted':
    default:
      return (
        <Badge variant="secondary" className={cn('gap-1', className)}>
          <FileWarningIcon className="size-3.5 shrink-0" />
          <span>{t('unsubmitted')}</span>
        </Badge>
      );
  }
}
