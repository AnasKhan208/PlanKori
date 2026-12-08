'use client';

import { ArrowUpRightIcon, CheckCircle2Icon, LockIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { SubscriberRole } from '@/features/subscriptions/helpers';
import { Link } from '@/i18n/navigation';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export type SubscriptionRequiredReason =
  | 'hostEventsLimit'
  | 'hostInviteLimit'
  | 'companyJobBoard'
  | 'companyBid'
  | 'companyQuota'
  | 'vendorQuote'
  | 'vendorServiceLimit'
  | 'vendorImageLimit'
  | 'vendorQuota';

interface SubscriptionRequiredCardProps {
  role: SubscriberRole;
  reason?: SubscriptionRequiredReason;
  pendingInvitationsCount?: number;
  className?: string;
}

export function SubscriptionRequiredCard({
  role,
  reason,
  pendingInvitationsCount = 0,
  className,
}: SubscriptionRequiredCardProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.paywall');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const planMeta =
    role === 'host'
      ? {
          planName: t('plans.hostMonthlyName'),
          monthlyPrice: formatBdt(100, { locale }),
          annualPrice: formatBdt(1000, { locale }),
          freeItems: [t('staysFree.host1'), t('staysFree.host2')],
        }
      : role === 'company'
        ? {
            planName: t('plans.companyProName'),
            monthlyPrice: formatBdt(3000, { locale }),
            annualPrice: formatBdt(30000, { locale }),
            freeItems: [t('staysFree.company1'), t('staysFree.company2')],
          }
        : {
            planName: t('plans.vendorProName'),
            monthlyPrice: formatBdt(2500, { locale }),
            annualPrice: formatBdt(25000, { locale }),
            freeItems: [t('staysFree.vendor1'), t('staysFree.vendor2')],
          };

  const reasonText = reason ? t(`reasons.${reason}`) : t(`reasons.default_${role}`);

  return (
    <Card
      data-testid="subscription-required-card"
      className={cn('border-primary/35 bg-card shadow-xs', className)}
    >
      <CardHeader className="space-y-2">
        <div className="flex items-center gap-2 text-primary">
          <LockIcon className="size-5 shrink-0" />
          <CardTitle className="text-lg font-extrabold text-foreground">
            {t('title', { plan: planMeta.planName })}
          </CardTitle>
        </div>
        <CardDescription className="text-sm leading-relaxed">
          {reasonText}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-baseline gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
          <span className="font-mono text-xl font-extrabold text-primary">
            {planMeta.monthlyPrice}
          </span>
          <span className="text-xs font-medium text-muted-foreground">
            {t('perMonthOrAnnual', { annual: planMeta.annualPrice })}
          </span>
        </div>

        {role === 'company' && pendingInvitationsCount > 0 && (
          <p
            data-testid="paywall-pending-invitations"
            className="rounded-lg border border-marigold/40 bg-marigold-tint/45 px-3.5 py-2 text-xs font-semibold text-foreground"
          >
            {t('pendingInvitationsNote', {
              count: fmtNum(pendingInvitationsCount),
            })}
          </p>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
            {t('whatStaysFreeLabel')}
          </p>
          <ul className="space-y-1.5 text-xs text-muted-foreground sm:text-sm">
            {planMeta.freeItems.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p
          data-testid="checkout-coming-soon-note"
          className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground"
        >
          {t('checkoutComingSoonNote')}
        </p>
      </CardContent>

      <CardFooter className="flex flex-col gap-2.5 border-t border-border/60 pt-4 sm:flex-row">
        <Button
          type="button"
          disabled
          data-testid="checkout-coming-soon-btn"
          className="min-h-11 w-full font-semibold sm:w-auto"
        >
          {t('subscribeButton')}
        </Button>
        <Link
          href="/settings/subscription"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 w-full gap-1.5 px-4 font-semibold sm:w-auto'
          )}
        >
          <span>{t('manageSubscriptionLink')}</span>
          <ArrowUpRightIcon className="size-4" />
        </Link>
      </CardFooter>
    </Card>
  );
}
