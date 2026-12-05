'use client';

import { CheckIcon, SparklesIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { VendorPlanSummary } from '@/features/vendors/queries';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ServiceLimitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plans: VendorPlanSummary[];
  currentPlanCode: string;
  reason?: 'activeLimit' | 'imageLimit' | 'quotationLimit';
}

export function ServiceLimitDialog({
  open,
  onOpenChange,
  plans,
  currentPlanCode,
  reason = 'activeLimit',
}: ServiceLimitDialogProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.upgradeDialog');
  const tCommon = useTranslations('common');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-2xl"
        data-testid="vendor-service-limit-dialog"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary">
            <SparklesIcon className="size-5 shrink-0" />
            <DialogTitle>
              {reason === 'imageLimit'
                ? t('imageLimitTitle')
                : reason === 'quotationLimit'
                  ? t('quotationLimitTitle')
                  : t('activeLimitTitle')}
            </DialogTitle>
          </div>
          <DialogDescription>
            {reason === 'imageLimit'
              ? t('imageLimitDesc')
              : reason === 'quotationLimit'
                ? t('quotationLimitDesc')
                : t('activeLimitDesc')}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = plan.code === currentPlanCode;

            return (
              <div
                key={plan.code}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <p className="text-sm font-bold text-foreground">
                      {locale === 'bn' ? plan.nameBn : plan.nameEn}
                    </p>
                    {isCurrent && (
                      <Badge variant="secondary" className="text-[10px]">
                        {t('currentPlanBadge')}
                      </Badge>
                    )}
                  </div>

                  <p className="font-mono text-base font-extrabold text-primary">
                    {formatBdt(plan.priceMonthlyBdt, { locale })}
                    <span className="font-sans text-xs font-normal text-muted-foreground">
                      {t('perMonth')}
                    </span>
                  </p>

                  <ul className="space-y-1.5 text-xs text-muted-foreground">
                    <li className="flex items-start gap-1.5">
                      <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>
                        {plan.maxActiveServices === null
                          ? t('servicesUnlimited')
                          : t('servicesLimit', {
                              count: fmtNum(plan.maxActiveServices),
                            })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>
                        {t('imagesPerService', {
                          count: fmtNum(plan.maxPortfolioImages),
                        })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>
                        {plan.maxQuotationsPerMonth === null
                          ? t('quotesUnlimited')
                          : t('quotesPerMonth', {
                              count: fmtNum(plan.maxQuotationsPerMonth),
                            })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>
                        {t('commissionRate', {
                          rate: fmtNum(plan.commissionRatePct.toFixed(1)),
                        })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      {plan.isFeaturedEligible ? (
                        <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      ) : (
                        <XIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
                      )}
                      <span>{t('featuredPlacement')}</span>
                    </li>
                  </ul>
                </div>
              </div>
            );
          })}
        </div>

        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          {t('billingComingSoonNote')}
        </p>

        <DialogFooter>
          <DialogClose
            render={
              <Button type="button" variant="default" className="min-h-11 px-5" />
            }
          >
            {tCommon('close')}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { ServiceLimitDialog as VendorUpgradeDialog };
