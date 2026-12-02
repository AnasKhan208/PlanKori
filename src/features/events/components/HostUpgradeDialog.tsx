'use client';

import { CheckIcon, SparklesIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { HostPlanSummary } from '@/features/events/queries';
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

interface HostUpgradeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reason: 'quota' | 'inviteOnly' | 'inviteLimit';
  plans: HostPlanSummary[];
  currentPlanCode: string;
}

function getInviteLimitText(
  plan: HostPlanSummary,
  locale: string,
  unlimitedLabel: string
): string {
  if (plan.maxInvitesPerEvent === null) return unlimitedLabel;
  const count = String(plan.maxInvitesPerEvent);
  return locale === 'bn' ? toBengaliDigits(count) : count;
}

export function HostUpgradeDialog({
  open,
  onOpenChange,
  reason,
  plans,
  currentPlanCode,
}: HostUpgradeDialogProps) {
  const locale = useLocale();
  const t = useTranslations('events.upgradeDialog');
  const tCommon = useTranslations('common');

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="host-upgrade-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary">
            <SparklesIcon className="size-5 shrink-0" />
            <DialogTitle>
              {reason === 'quota'
                ? t('quotaTitle')
                : reason === 'inviteLimit'
                  ? t('inviteLimitTitle')
                  : t('inviteOnlyTitle')}
            </DialogTitle>
          </div>
          <DialogDescription>
            {reason === 'quota'
              ? t('quotaDesc')
              : reason === 'inviteLimit'
                ? t('inviteLimitDesc')
                : t('inviteOnlyDesc')}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = plan.code === currentPlanCode;
            const supportsInviteOnly =
              plan.tier === 'basic' || plan.tier === 'premium';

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
                        {plan.maxEventsPerMonth === null
                          ? t('eventsUnlimited')
                          : t('eventsPerMonth', {
                              count: fmtNum(plan.maxEventsPerMonth),
                            })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>
                        {t('invitesPerEvent', {
                          count: getInviteLimitText(
                            plan,
                            locale,
                            t('unlimitedLabel')
                          ),
                        })}
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      {supportsInviteOnly ? (
                        <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      ) : (
                        <XIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
                      )}
                      <span>{t('inviteOnlyFeature')}</span>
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
