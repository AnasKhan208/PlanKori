'use client';

import { useState, useTransition } from 'react';
import { Loader2Icon, PercentIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { setCommissionRateAction } from '@/features/subscriptions/actions';
import type { CommissionAuditEntry } from '@/features/subscriptions/queries';
import { useRouter } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface CommissionSettingsFormProps {
  initialCompanyPct: number;
  initialVendorPct: number;
  auditHistory: CommissionAuditEntry[];
}

export function CommissionSettingsForm({
  initialCompanyPct,
  initialVendorPct,
  auditHistory,
}: CommissionSettingsFormProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('subscription.admin.commission');

  const [companyPct, setCompanyPct] = useState(initialCompanyPct.toFixed(2));
  const [vendorPct, setVendorPct] = useState(initialVendorPct.toFixed(2));
  const [isPending, startTransition] = useTransition();

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function handleSave(party: 'company' | 'vendor') {
    const raw = party === 'company' ? companyPct : vendorPct;
    const pct = Number(raw);

    startTransition(async () => {
      const res = await setCommissionRateAction({ party, pct });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      if (party === 'company') {
        setCompanyPct(res.data.pct.toFixed(2));
      } else {
        setVendorPct(res.data.pct.toFixed(2));
      }
      toast.success(t('savedToast', { pct: res.data.pct.toFixed(2) }));
      router.refresh();
    });
  }

  return (
    <Card
      data-testid="admin-commission-settings-card"
      className="border-border bg-card shadow-xs"
    >
      <CardHeader>
        <div className="flex items-center gap-2 text-primary">
          <PercentIcon className="size-5 shrink-0" />
          <CardTitle className="text-lg font-extrabold text-foreground">
            {t('title')}
          </CardTitle>
        </div>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-4">
            <Label htmlFor="commission-company-pct">
              {t('companyRateLabel')}
            </Label>
            <div className="flex gap-2">
              <Input
                id="commission-company-pct"
                data-testid="admin-commission-company-input"
                type="number"
                step="0.01"
                min="3"
                max="5"
                value={companyPct}
                onChange={(e) => setCompanyPct(e.target.value)}
                disabled={isPending}
                className="min-h-11 font-mono"
              />
              <Button
                type="button"
                disabled={isPending}
                onClick={() => handleSave('company')}
                data-testid="admin-commission-company-save-btn"
                className="min-h-11 shrink-0 px-4 font-semibold"
              >
                {isPending && <Loader2Icon className="mr-1.5 size-4 animate-spin" />}
                {t('saveButton')}
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-4">
            <Label htmlFor="commission-vendor-pct">
              {t('vendorRateLabel')}
            </Label>
            <div className="flex gap-2">
              <Input
                id="commission-vendor-pct"
                data-testid="admin-commission-vendor-input"
                type="number"
                step="0.01"
                min="3"
                max="5"
                value={vendorPct}
                onChange={(e) => setVendorPct(e.target.value)}
                disabled={isPending}
                className="min-h-11 font-mono"
              />
              <Button
                type="button"
                disabled={isPending}
                onClick={() => handleSave('vendor')}
                data-testid="admin-commission-vendor-save-btn"
                className="min-h-11 shrink-0 px-4 font-semibold"
              >
                {isPending && <Loader2Icon className="mr-1.5 size-4 animate-spin" />}
                {t('saveButton')}
              </Button>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
            {t('auditHeading')}
          </h3>
          {auditHistory.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              {t('auditEmpty')}
            </p>
          ) : (
            <ul
              data-testid="admin-commission-audit-list"
              className="divide-y divide-border rounded-xl border border-border bg-background/60 text-xs"
            >
              {auditHistory.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <span className="font-medium text-foreground">
                    {t(`parties.${entry.party}`)}:{' '}
                    <span className="font-mono">
                      {entry.oldPct !== null
                        ? `${fmtNum(entry.oldPct.toFixed(2))}%`
                        : '—'}{' '}
                      → {fmtNum(entry.newPct.toFixed(2))}%
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    {entry.actorName ?? t('adminFallback')} ·{' '}
                    {formatDhakaDateTime(entry.createdAt, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
