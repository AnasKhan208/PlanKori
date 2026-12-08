'use client';

import { AlertTriangleIcon, ArrowUpRightIcon, ClockIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface SubscriptionExpiringBannerProps {
  planNameEn: string;
  planNameBn: string;
  isPaid: boolean;
  isInGrace: boolean;
  expiringSoon: boolean;
  daysRemaining: number;
  graceDaysRemaining: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export function SubscriptionExpiringBanner({
  planNameEn,
  planNameBn,
  isPaid,
  isInGrace,
  expiringSoon,
  daysRemaining,
  graceDaysRemaining,
  currentPeriodEnd,
  cancelAtPeriodEnd,
}: SubscriptionExpiringBannerProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.banner');

  if (!isPaid || (!expiringSoon && !isInGrace)) {
    return null;
  }

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);
  const planName = locale === 'bn' ? planNameBn : planNameEn;
  const formattedEnd = currentPeriodEnd
    ? formatDhakaDate(currentPeriodEnd, locale)
    : '';

  return (
    <Alert
      variant={isInGrace ? 'destructive' : 'warning'}
      data-testid="subscription-expiring-banner"
      className="mb-5"
    >
      {isInGrace ? (
        <AlertTriangleIcon className="size-4" />
      ) : (
        <ClockIcon className="size-4" />
      )}
      <AlertTitle>
        {isInGrace
          ? t('graceTitle', { plan: planName })
          : cancelAtPeriodEnd
            ? t('cancellingTitle', { plan: planName })
            : t('expiringTitle', { plan: planName })}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span>
          {isInGrace
            ? t('graceBody', { days: fmtNum(graceDaysRemaining) })
            : t('expiringBody', {
                days: fmtNum(daysRemaining),
                date: formattedEnd,
              })}
        </span>
        <Link
          href="/settings/subscription"
          className={cn(
            buttonVariants({ variant: 'outline', size: 'sm' }),
            'min-h-11 shrink-0 gap-1.5 bg-background px-4 text-xs font-semibold sm:text-sm'
          )}
        >
          <span>{t('manageCta')}</span>
          <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </AlertDescription>
    </Alert>
  );
}
