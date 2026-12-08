'use client';

import { useState } from 'react';
import {
  Building2Icon,
  CalendarHeartIcon,
  CheckCircle2Icon,
  SparklesIcon,
  StoreIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type {
  PlanPricingItem,
  SubscriberRole,
} from '@/features/subscriptions/helpers';
import { Link } from '@/i18n/navigation';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface PricingCardsProps {
  plans: PlanPricingItem[];
  companyCommissionPct: number;
  vendorCommissionPct: number;
  isAuthenticated?: boolean;
}

const ROLE_ORDER: SubscriberRole[] = ['host', 'company', 'vendor'];

export function PricingCards({
  plans,
  companyCommissionPct,
  vendorCommissionPct,
  isAuthenticated = false,
}: PricingCardsProps) {
  const locale = useLocale();
  const t = useTranslations('pricing');
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const roleMeta: Record<
    SubscriberRole,
    {
      icon: typeof CalendarHeartIcon;
      title: string;
      subtitle: string;
      freeItems: string[];
      paidItems: string[];
      commissionNote: string;
    }
  > = {
    host: {
      icon: CalendarHeartIcon,
      title: t('roles.host.title'),
      subtitle: t('roles.host.subtitle'),
      freeItems: [
        t('roles.host.freeItem1'),
        t('roles.host.freeItem2'),
        t('roles.host.freeItem3'),
      ],
      paidItems: [
        t('roles.host.paidItem1'),
        t('roles.host.paidItem2'),
        t('roles.host.paidItem3'),
      ],
      commissionNote: t('roles.host.commissionNote'),
    },
    company: {
      icon: Building2Icon,
      title: t('roles.company.title'),
      subtitle: t('roles.company.subtitle'),
      freeItems: [
        t('roles.company.freeItem1'),
        t('roles.company.freeItem2'),
        t('roles.company.freeItem3'),
      ],
      paidItems: [
        t('roles.company.paidItem1'),
        t('roles.company.paidItem2'),
        t('roles.company.paidItem3'),
      ],
      commissionNote: t('roles.company.commissionNote', {
        pct: fmtNum(companyCommissionPct.toFixed(2)),
      }),
    },
    vendor: {
      icon: StoreIcon,
      title: t('roles.vendor.title'),
      subtitle: t('roles.vendor.subtitle'),
      freeItems: [
        t('roles.vendor.freeItem1'),
        t('roles.vendor.freeItem2'),
        t('roles.vendor.freeItem3'),
      ],
      paidItems: [
        t('roles.vendor.paidItem1'),
        t('roles.vendor.paidItem2'),
        t('roles.vendor.paidItem3'),
      ],
      commissionNote: t('roles.vendor.commissionNote', {
        pct: fmtNum(vendorCommissionPct.toFixed(2)),
      }),
    },
  };

  return (
    <div className="space-y-8">
      {/* Billing Cycle Toggle */}
      <div className="flex flex-col items-center gap-3">
        <div
          role="group"
          aria-label={t('billingToggleLabel')}
          className="inline-flex rounded-xl border border-border bg-muted/40 p-1"
        >
          <button
            type="button"
            data-testid="pricing-toggle-monthly"
            aria-pressed={cycle === 'monthly'}
            onClick={() => setCycle('monthly')}
            className={cn(
              'min-h-11 rounded-lg px-4 text-sm font-semibold transition-colors',
              cycle === 'monthly'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('monthlyLabel')}
          </button>
          <button
            type="button"
            data-testid="pricing-toggle-annual"
            aria-pressed={cycle === 'annual'}
            onClick={() => setCycle('annual')}
            className={cn(
              'inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors',
              cycle === 'annual'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <span>{t('annualLabel')}</span>
            <Badge
              variant="warning"
              className="text-[10px] font-bold"
            >
              {t('twoMonthsFreeBadge')}
            </Badge>
          </button>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          {t('annualSavingsHint')}
        </p>
      </div>

      {/* Role Sections */}
      <div className="space-y-10">
        {ROLE_ORDER.map((role) => {
          const rolePlans = plans.filter((p) => p.targetRole === role);
          const freePlan = rolePlans.find((p) => p.tier === 'free');
          const paidPlan = rolePlans.find((p) => p.tier !== 'free');
          const meta = roleMeta[role];
          const RoleIcon = meta.icon;

          const paidPrice = paidPlan
            ? cycle === 'annual'
              ? paidPlan.priceAnnualBdt
              : paidPlan.priceMonthlyBdt
            : 0;

          return (
            <section
              key={role}
              data-testid={`pricing-section-${role}`}
              className="space-y-4"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <RoleIcon className="size-5" />
                  </span>
                  <div>
                    <h2 className="text-xl font-extrabold text-foreground">
                      {meta.title}
                    </h2>
                    <p className="text-xs text-muted-foreground sm:text-sm">
                      {meta.subtitle}
                    </p>
                  </div>
                </div>
                <p className="text-xs font-semibold text-primary">
                  {meta.commissionNote}
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {/* Free Plan Card */}
                {freePlan && (
                  <Card
                    data-testid={`pricing-card-${freePlan.code}`}
                    className="flex flex-col border-border bg-card shadow-xs"
                  >
                    <CardHeader className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-lg font-extrabold">
                          {locale === 'bn' ? freePlan.nameBn : freePlan.nameEn}
                        </CardTitle>
                        <Badge variant="outline">{t('freeBadge')}</Badge>
                      </div>
                      <CardDescription>
                        {t('freeCardSubtitle')}
                      </CardDescription>
                      <div className="pt-1 font-mono text-2xl font-extrabold text-foreground">
                        {formatBdt(0, { locale })}
                      </div>
                    </CardHeader>
                    <CardContent className="flex-1 space-y-2.5">
                      <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                        {t('whatStaysFreeHeading')}
                      </p>
                      <ul className="space-y-2 text-sm text-foreground">
                        {meta.freeItems.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                    <CardFooter className="border-t border-border/60 pt-4">
                      <Link
                        href={isAuthenticated ? '/settings/subscription' : '/register'}
                        className={cn(
                          buttonVariants({ variant: 'outline' }),
                          'min-h-11 w-full font-semibold'
                        )}
                      >
                        {isAuthenticated ? t('managePlanCta') : t('startFreeCta')}
                      </Link>
                    </CardFooter>
                  </Card>
                )}

                {/* Paid Plan Card */}
                {paidPlan && (
                  <Card
                    data-testid={`pricing-card-${paidPlan.code}`}
                    className="flex flex-col border-primary/40 bg-card shadow-sm"
                  >
                    <CardHeader className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-lg font-extrabold text-foreground">
                          {locale === 'bn' ? paidPlan.nameBn : paidPlan.nameEn}
                        </CardTitle>
                        <Badge variant="default" className="gap-1">
                          <SparklesIcon className="size-3" />
                          <span>{t('recommendedPaidBadge')}</span>
                        </Badge>
                      </div>
                      <CardDescription>
                        {t('paidCardSubtitle')}
                      </CardDescription>
                      <div className="flex flex-wrap items-baseline gap-1.5 pt-1">
                        <span
                          data-testid={`pricing-amount-${paidPlan.code}`}
                          className="font-mono text-2xl font-extrabold text-primary sm:text-3xl"
                        >
                          {formatBdt(paidPrice, { locale })}
                        </span>
                        <span className="text-xs font-medium text-muted-foreground">
                          {cycle === 'annual' ? t('perYear') : t('perMonth')}
                        </span>
                      </div>
                    </CardHeader>
                    <CardContent className="flex-1 space-y-2.5">
                      <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                        {t('whatYouUnlockHeading')}
                      </p>
                      <ul className="space-y-2 text-sm text-foreground">
                        {meta.paidItems.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                    <CardFooter className="border-t border-border/60 pt-4">
                      <Link
                        href={isAuthenticated ? '/settings/subscription' : '/register'}
                        className={cn(
                          buttonVariants({ variant: 'default' }),
                          'min-h-11 w-full font-semibold'
                        )}
                      >
                        {isAuthenticated ? t('managePlanCta') : t('getStartedCta')}
                      </Link>
                    </CardFooter>
                  </Card>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
