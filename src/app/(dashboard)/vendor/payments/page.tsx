import type { Metadata } from 'next';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { requireRoleProfile } from '@/features/auth/queries';
import { LedgerTable } from '@/features/payments/components/LedgerTable';
import { LedgerTotalsCards } from '@/features/payments/components/LedgerTotalsCards';
import { SandboxPayoutBanner } from '@/features/payments/components/SandboxPayoutBanner';
import { getVendorPaymentsLedger } from '@/features/payments/queries';
import { parseLedgerSearchParams } from '@/features/payments/schemas';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { toBengaliDigits } from '@/lib/utils/currency';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payments.ledger.vendor');
  return { title: t('metaTitle') };
}

interface VendorPaymentsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function VendorPaymentsPage({
  searchParams,
}: VendorPaymentsPageProps) {
  await requireRoleProfile('vendor');
  const sp = await searchParams;
  const filters = parseLedgerSearchParams(sp);

  const [locale, t, tEscrow, ledger] = await Promise.all([
    getLocale(),
    getTranslations('payments.ledger'),
    getTranslations('bidding.escrow'),
    getVendorPaymentsLedger(filters),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const totalItems = [
    {
      key: 'releasedNet',
      label: t('vendor.releasedNetLabel'),
      amount: ledger.totals.releasedNetBdt,
      hint: t('vendor.releasedNetHint'),
      tone: 'primary' as const,
    },
    {
      key: 'pendingNet',
      label: t('vendor.pendingReleaseLabel'),
      amount: ledger.totals.pendingReleaseNetBdt,
      hint: t('vendor.pendingReleaseHint'),
    },
    {
      key: 'commission',
      label: t('vendor.totalCommissionLabel'),
      amount: ledger.totals.totalCommissionBdt,
      hint: t('vendor.totalCommissionHint'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('vendor.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('vendor.subtitle')}</p>
      </div>

      {ledger.payoutMode === 'sandbox_auto' && <SandboxPayoutBanner />}

      <LedgerTotalsCards items={totalItems} />

      {/* Track 2 Milestones */}
      <Card
        data-testid="vendor-milestones-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('vendor.milestonesTitle')}
          </CardTitle>
          <CardDescription>{t('vendor.milestonesDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          {ledger.milestones.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground">
              {t('vendor.emptyMilestones')}
            </div>
          ) : (
            <div className="space-y-2.5">
              {ledger.milestones.map((m) => (
                <div
                  key={m.id}
                  data-testid={`vendor-ledger-milestone-${m.id}`}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        #{fmtNum(m.sequenceOrder)}
                      </span>
                      <span className="text-sm font-bold text-foreground">
                        {m.title}
                      </span>
                      <Badge variant="outline">
                        {tEscrow(`milestoneStatus.${m.status}`)}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {m.bookingReference ?? m.eventTitle} · {m.counterpartLabel}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {m.status === 'refunded' ? (
                        <>
                          <span>
                            {t('refundedShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.refundedAmount}
                              showDecimals={true}
                              className="font-semibold text-foreground"
                            />
                          </span>
                          <span>
                            {t('retainedShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.retainedAmount}
                              showDecimals={true}
                              className="font-semibold text-foreground"
                            />
                          </span>
                          <span>
                            {t('commissionShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.retainedCommissionAmount ?? 0}
                              showDecimals={true}
                              className="font-semibold text-destructive"
                            />
                          </span>
                          <span>
                            {t('netShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.retainedNetPayoutAmount ?? 0}
                              showDecimals={true}
                              className="font-bold text-primary"
                            />
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            {t('grossShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.grossAmount}
                              showDecimals={true}
                              className="font-semibold text-foreground"
                            />
                          </span>
                          <span>
                            {t('commissionShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.commissionAmount ?? 0}
                              showDecimals={true}
                              className="font-semibold text-destructive"
                            />
                          </span>
                          <span>
                            {t('netShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.netPayoutAmount ?? 0}
                              showDecimals={true}
                              className="font-bold text-primary"
                            />
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {m.bookingId && (
                      <Link
                        href={`/vendor/bookings/${m.bookingId}`}
                        className={cn(
                          buttonVariants({ variant: 'ghost', size: 'sm' }),
                          'min-h-11 px-3 text-xs font-semibold'
                        )}
                      >
                        {t('openBooking')}
                      </Link>
                    )}
                    {m.payoutPaymentId && (
                      <Link
                        href={`/payments/receipt/${m.payoutPaymentId}`}
                        data-testid={`vendor-payout-receipt-${m.id}`}
                        className={cn(
                          buttonVariants({ variant: 'outline', size: 'sm' }),
                          'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                        )}
                      >
                        <FileTextIcon className="size-3.5" />
                        <span>{t('viewPayoutAdvice')}</span>
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payout Ledger */}
      <Card
        data-testid="vendor-payouts-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('vendor.payoutsTitle')}
          </CardTitle>
          <CardDescription>{t('vendor.payoutsDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <LedgerTable
            items={ledger.payouts}
            showCommissionColumns={true}
            emptyTitle={t('vendor.emptyPayoutsTitle')}
            emptyBody={t('vendor.emptyPayoutsBody')}
            testId="vendor-payouts-ledger-table"
          />

          {ledger.totalPages > 1 && (
            <nav
              aria-label={t('paginationLabel')}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
            >
              {ledger.page > 1 ? (
                <Link
                  href={`/vendor/payments?page=${ledger.page - 1}`}
                  className={cn(
                    buttonVariants({ variant: 'outline' }),
                    'min-h-11 gap-1.5 px-4 text-sm font-semibold'
                  )}
                >
                  <ChevronLeftIcon className="size-4" />
                  <span>{t('previousPage')}</span>
                </Link>
              ) : (
                <span />
              )}

              <span className="font-mono text-xs text-muted-foreground sm:text-sm">
                {t('pageIndicator', {
                  page: fmtNum(ledger.page),
                  totalPages: fmtNum(ledger.totalPages),
                })}
              </span>

              {ledger.page < ledger.totalPages ? (
                <Link
                  href={`/vendor/payments?page=${ledger.page + 1}`}
                  className={cn(
                    buttonVariants({ variant: 'outline' }),
                    'min-h-11 gap-1.5 px-4 text-sm font-semibold'
                  )}
                >
                  <span>{t('nextPage')}</span>
                  <ChevronRightIcon className="size-4" />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
