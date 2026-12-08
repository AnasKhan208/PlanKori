'use client';

import { CalculatorIcon, ShieldCheckIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface CommissionExplainerProps {
  companyPct: number;
  vendorPct: number;
  minPct: number;
  maxPct: number;
}

const EXAMPLE_EVENT_VALUE_BDT = 500000;
const EXAMPLE_BOOKING_VALUE_BDT = 300000;

export function CommissionExplainer({
  companyPct,
  vendorPct,
  minPct,
  maxPct,
}: CommissionExplainerProps) {
  const locale = useLocale();
  const t = useTranslations('pricing.commission');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const companyFee = Math.round((EXAMPLE_EVENT_VALUE_BDT * companyPct) / 100);
  const companyNet = EXAMPLE_EVENT_VALUE_BDT - companyFee;
  const vendorFee = Math.round((EXAMPLE_BOOKING_VALUE_BDT * vendorPct) / 100);
  const vendorNet = EXAMPLE_BOOKING_VALUE_BDT - vendorFee;

  return (
    <Card
      data-testid="commission-explainer-card"
      className="border-border bg-card shadow-xs"
    >
      <CardHeader className="space-y-2">
        <div className="flex items-center gap-2 text-primary">
          <CalculatorIcon className="size-5 shrink-0" />
          <CardTitle className="text-lg font-extrabold text-foreground sm:text-xl">
            {t('title')}
          </CardTitle>
        </div>
        <CardDescription className="text-sm leading-relaxed">
          {t('description', {
            min: fmtNum(minPct.toFixed(0)),
            max: fmtNum(maxPct.toFixed(0)),
            companyPct: fmtNum(companyPct.toFixed(2)),
            vendorPct: fmtNum(vendorPct.toFixed(2)),
          })}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3.5 text-xs leading-relaxed text-foreground sm:text-sm">
          <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>{t('hostZeroNote')}</span>
        </div>

        <div className="space-y-3">
          <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
            {t('workedExampleBadge')}
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div
              data-testid="commission-example-company"
              className="space-y-2 rounded-xl border border-border bg-muted/25 p-4 text-sm"
            >
              <p className="font-bold text-foreground">
                {t('companyExampleHeading')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('companyExampleContract', {
                  amount: formatBdt(EXAMPLE_EVENT_VALUE_BDT, { locale }),
                })}
              </p>
              <div className="flex items-center justify-between border-t border-border/70 pt-2 text-xs">
                <span className="text-muted-foreground">
                  {t('commissionLine', { pct: fmtNum(companyPct.toFixed(2)) })}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {formatBdt(companyFee, { locale })}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs font-semibold text-primary">
                <span>{t('netPayoutLine')}</span>
                <span className="font-mono">
                  {formatBdt(companyNet, { locale })}
                </span>
              </div>
            </div>

            <div
              data-testid="commission-example-vendor"
              className="space-y-2 rounded-xl border border-border bg-muted/25 p-4 text-sm"
            >
              <p className="font-bold text-foreground">
                {t('vendorExampleHeading')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('vendorExampleBooking', {
                  amount: formatBdt(EXAMPLE_BOOKING_VALUE_BDT, { locale }),
                })}
              </p>
              <div className="flex items-center justify-between border-t border-border/70 pt-2 text-xs">
                <span className="text-muted-foreground">
                  {t('commissionLine', { pct: fmtNum(vendorPct.toFixed(2)) })}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {formatBdt(vendorFee, { locale })}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs font-semibold text-primary">
                <span>{t('netPayoutLine')}</span>
                <span className="font-mono">
                  {formatBdt(vendorNet, { locale })}
                </span>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('snapshotNote')}</p>
        </div>
      </CardContent>
    </Card>
  );
}
