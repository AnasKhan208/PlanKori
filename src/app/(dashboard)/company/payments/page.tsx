import type { Metadata } from 'next';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  FlaskConicalIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { RefundStatusBadge } from '@/features/payments/components/RefundStatusBadge';
import { SandboxPayoutBanner } from '@/features/payments/components/SandboxPayoutBanner';
import { getCompanyPaymentsLedger } from '@/features/payments/queries';
import { parseLedgerSearchParams } from '@/features/payments/schemas';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { toBengaliDigits } from '@/lib/utils/currency';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payments.ledger.company');
  return { title: t('metaTitle') };
}

interface CompanyPaymentsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function CompanyPaymentsPage({
  searchParams,
}: CompanyPaymentsPageProps) {
  await requireRoleProfile('company');
  const sp = await searchParams;
  const filters = parseLedgerSearchParams(sp);

  const [locale, t, tEscrow, ledger] = await Promise.all([
    getLocale(),
    getTranslations('payments.ledger'),
    getTranslations('bidding.escrow'),
    getCompanyPaymentsLedger(filters),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const totalItems = [
    {
      key: 'releasedNet',
      label: t('company.releasedNetLabel'),
      amount: ledger.incomingTotals.releasedNetBdt,
      hint: t('company.releasedNetHint'),
      tone: 'primary' as const,
    },
    {
      key: 'pendingNet',
      label: t('company.pendingReleaseLabel'),
      amount: ledger.incomingTotals.pendingReleaseNetBdt,
      hint: t('company.pendingReleaseHint'),
    },
    {
      key: 'commission',
      label: t('company.totalCommissionLabel'),
      amount: ledger.incomingTotals.totalCommissionBdt,
      hint: t('company.totalCommissionHint'),
    },
    {
      key: 'outgoingEscrow',
      label: t('company.outgoingEscrowLabel'),
      amount: ledger.outgoingTotals.inEscrowBdt,
      hint: t('company.outgoingEscrowHint'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('company.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('company.subtitle')}</p>
      </div>

      {ledger.payoutMode === 'sandbox_auto' && <SandboxPayoutBanner />}

      {ledger.refundMode === 'sandbox_auto' && ledger.refunds.length > 0 && (
        <Alert
          data-testid="sandbox-refund-banner"
          className="border-amber-500/40 bg-amber-50/75 text-amber-950"
        >
          <FlaskConicalIcon className="size-4 shrink-0 text-amber-700" />
          <AlertDescription className="text-xs font-medium">
            {t('sandboxRefundBanner')}
          </AlertDescription>
        </Alert>
      )}

      <LedgerTotalsCards items={totalItems} />

      {ledger.refunds.length > 0 && (
        <Card
          data-testid="company-refunds-section"
          className="border-border bg-card shadow-xs"
        >
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('refundsSectionTitle')}
            </CardTitle>
            <CardDescription>{t('refundsSectionDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {ledger.refunds.map((rf) => (
              <div
                key={rf.id}
                data-testid={`company-refund-row-${rf.id}`}
                className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-foreground">
                      {rf.paymentReference}
                    </span>
                    <RefundStatusBadge status={rf.status} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {rf.bookingReference ?? rf.eventTitle ?? t('purposes.refund')}
                    {rf.originalPaymentReference
                      ? ` · ${t('originalRefShort')}: ${rf.originalPaymentReference}`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <CurrencyDisplay
                    amount={rf.amount}
                    showDecimals={true}
                    className="text-base font-extrabold text-emerald-700"
                  />
                  <Link
                    href={`/payments/receipt/${rf.id}`}
                    data-testid={`refund-advice-link-${rf.id}`}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'sm' }),
                      'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                    )}
                  >
                    <FileTextIcon className="size-3.5" />
                    <span>{t('viewRefundAdvice')}</span>
                  </Link>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Section 1: Incoming Track 1 Milestones & Payouts */}
      <Card
        data-testid="company-incoming-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('company.incomingTitle')}
          </CardTitle>
          <CardDescription>{t('company.incomingDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {ledger.incomingMilestones.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground">
              {t('company.emptyIncoming')}
            </div>
          ) : (
            <div className="space-y-2.5">
              {ledger.incomingMilestones.map((m) => (
                <div
                  key={m.id}
                  data-testid={`company-incoming-milestone-${m.id}`}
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
                      {m.eventTitle} · {m.counterpartLabel}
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
                    <Link
                      href={`/company/events/${m.eventId}?tab=overview`}
                      className={cn(
                        buttonVariants({ variant: 'ghost', size: 'sm' }),
                        'min-h-11 px-3 text-xs font-semibold'
                      )}
                    >
                      {t('openEvent')}
                    </Link>
                    {m.payoutPaymentId && (
                      <Link
                        href={`/payments/receipt/${m.payoutPaymentId}`}
                        data-testid={`company-payout-receipt-${m.id}`}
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

          {ledger.incomingPayouts.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">
                {t('company.payoutRecordsTitle')}
              </h3>
              <LedgerTable
                items={ledger.incomingPayouts}
                showCommissionColumns={true}
                emptyTitle={t('company.emptyPayouts')}
                emptyBody=""
                testId="company-payouts-ledger-table"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 2: Outgoing Track 2 Vendor Payments */}
      <Card
        data-testid="company-outgoing-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('company.outgoingTitle')}
          </CardTitle>
          <CardDescription>{t('company.outgoingDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <LedgerTable
            items={ledger.outgoingPayments}
            showCommissionColumns={false}
            emptyTitle={t('company.emptyOutgoingTitle')}
            emptyBody={t('company.emptyOutgoingBody')}
            testId="company-outgoing-ledger-table"
          />

          {ledger.totalPages > 1 && (
            <nav
              aria-label={t('paginationLabel')}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
            >
              {ledger.page > 1 ? (
                <Link
                  href={`/company/payments?page=${ledger.page - 1}`}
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
                  href={`/company/payments?page=${ledger.page + 1}`}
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
