'use client';

import { ArrowUpRightIcon, CheckCircle2Icon, LockIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { SubscriberRole } from '@/features/subscriptions/helpers';
import type { SubscriptionRequiredReason } from '@/features/subscriptions/components/SubscriptionRequiredCard';
import { Link } from '@/i18n/navigation';
import { formatBdt } from '@/lib/utils/currency';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

interface SubscriptionRequiredDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: SubscriberRole;
  reason?: SubscriptionRequiredReason;
}

export function SubscriptionRequiredDialog({
  open,
  onOpenChange,
  role,
  reason,
}: SubscriptionRequiredDialogProps) {
  const locale = useLocale();
  const t = useTranslations('subscription.paywall');
  const tCommon = useTranslations('common');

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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg"
        data-testid="subscription-required-dialog"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary">
            <LockIcon className="size-5 shrink-0" />
            <DialogTitle>{t('title', { plan: planMeta.planName })}</DialogTitle>
          </div>
          <DialogDescription className="text-sm leading-relaxed">
            {reasonText}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline gap-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
            <span className="font-mono text-xl font-extrabold text-primary">
              {planMeta.monthlyPrice}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {t('perMonthOrAnnual', { annual: planMeta.annualPrice })}
            </span>
          </div>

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

          <p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {t('checkoutComingSoonNote')}
          </p>
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <DialogClose
            render={
              <Button
                type="button"
                variant="outline"
                className="min-h-11 px-4"
              />
            }
          >
            {tCommon('close')}
          </DialogClose>
          <Button
            type="button"
            disabled
            data-testid="dialog-checkout-coming-soon-btn"
            className="min-h-11 px-4 font-semibold"
          >
            {t('subscribeButton')}
          </Button>
          <Link
            href="/settings/subscription"
            onClick={() => onOpenChange(false)}
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 gap-1.5 px-4 font-semibold'
            )}
          >
            <span>{t('manageSubscriptionLink')}</span>
            <ArrowUpRightIcon className="size-4" />
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
