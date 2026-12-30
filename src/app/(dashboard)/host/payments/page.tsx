import type { Metadata } from 'next';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  FlaskConicalIcon,
  SearchIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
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
import { getHostPaymentsLedger } from '@/features/payments/queries';
import {
  parseLedgerSearchParams,
  type ParsedLedgerSearchParams,
} from '@/features/payments/schemas';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payments.ledger.host');
  return { title: t('metaTitle') };
}

interface HostPaymentsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function buildHostLedgerHref(
  params: Partial<ParsedLedgerSearchParams>,
  overridePage?: number
): string {
  const sp = new URLSearchParams();
  if (params.tab === 'milestones') sp.set('tab', 'milestones');
  if (params.eventId) sp.set('eventId', params.eventId);
  if (params.status) sp.set('status', params.status);
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  const page = overridePage ?? params.page ?? 1;
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/host/payments?${qs}` : '/host/payments';
}

export default async function HostPaymentsPage({
  searchParams,
}: HostPaymentsPageProps) {
  const session = await requireRoleProfile('host');
  const sp = await searchParams;
  const filters = parseLedgerSearchParams(sp);

  const [locale, t, tEscrow, ledger] = await Promise.all([
    getLocale(),
    getTranslations('payments.ledger'),
    getTranslations('bidding.escrow'),
    getHostPaymentsLedger(session.userId, filters),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const totalItems = [
    {
      key: 'paid',
      label: t('host.totalPaidLabel'),
      amount: ledger.totals.paidBdt,
      hint: t('host.totalPaidHint'),
    },
    {
      key: 'escrow',
      label: t('host.inEscrowLabel'),
      amount: ledger.totals.inEscrowBdt,
      hint: t('host.inEscrowHint'),
      tone: 'primary' as const,
    },
    {
      key: 'released',
      label: t('host.releasedLabel'),
      amount: ledger.totals.releasedBdt,
      hint: t('host.releasedHint'),
    },
    {
      key: 'refunded',
      label: t('host.refundedLabel'),
      amount: ledger.totals.refundedBdt,
      hint: t('host.refundedHint'),
      tone: 'warning' as const,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('host.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('host.subtitle')}</p>
      </div>

      {ledger.payoutMode === 'sandbox_auto' &&
        ledger.totals.releasedBdt > 0 && <SandboxPayoutBanner />}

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
          data-testid="host-refunds-section"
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
                data-testid={`host-refund-row-${rf.id}`}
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
                    {rf.eventTitle ?? t('purposes.refund')}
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

      {/* Tabs: Payments | Milestones by Event */}
      <div
        role="tablist"
        aria-label={t('host.title')}
        className="flex flex-wrap gap-2"
      >
        <Link
          href={buildHostLedgerHref({ ...filters, tab: 'payments' }, 1)}
          role="tab"
          aria-selected={filters.tab === 'payments'}
          data-testid="host-ledger-tab-payments"
          className={cn(
            'inline-flex min-h-11 items-center rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            filters.tab === 'payments'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          {t('host.tabPayments')}
        </Link>
        <Link
          href={buildHostLedgerHref({ ...filters, tab: 'milestones' }, 1)}
          role="tab"
          aria-selected={filters.tab === 'milestones'}
          data-testid="host-ledger-tab-milestones"
          className={cn(
            'inline-flex min-h-11 items-center rounded-xl border px-4 text-xs font-semibold transition-colors sm:text-sm',
            filters.tab === 'milestones'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground hover:bg-muted'
          )}
        >
          {t('host.tabMilestones')}
        </Link>
      </div>

      {/* Filters */}
      <form
        method="GET"
        action=""
        className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-5"
      >
        <input type="hidden" name="tab" value={filters.tab} />
        <div className="space-y-1">
          <label
            htmlFor="filter-event"
            className="text-xs font-semibold text-muted-foreground"
          >
            {t('filters.eventLabel')}
          </label>
          <select
            id="filter-event"
            name="eventId"
            defaultValue={filters.eventId}
            className="h-11 w-full rounded-lg border border-input bg-background px-3 text-xs sm:text-sm"
          >
            <option value="">{t('filters.allEvents')}</option>
            {ledger.eventOptions.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="filter-status"
            className="text-xs font-semibold text-muted-foreground"
          >
            {t('filters.statusLabel')}
          </label>
          <select
            id="filter-status"
            name="status"
            defaultValue={filters.status}
            className="h-11 w-full rounded-lg border border-input bg-background px-3 text-xs sm:text-sm"
          >
            <option value="">{t('filters.allStatuses')}</option>
            {filters.tab === 'payments' ? (
              <>
                <option value="succeeded">{t('filters.succeeded')}</option>
                <option value="initiated">{t('filters.initiated')}</option>
                <option value="processing">{t('filters.processing')}</option>
                <option value="failed">{t('filters.failed')}</option>
                <option value="cancelled">{t('filters.cancelled')}</option>
              </>
            ) : (
              <>
                <option value="pending">{tEscrow('milestoneStatus.pending')}</option>
                <option value="funded">{tEscrow('milestoneStatus.funded')}</option>
                <option value="release_requested">
                  {tEscrow('milestoneStatus.release_requested')}
                </option>
                <option value="approved_for_release">
                  {tEscrow('milestoneStatus.approved_for_release')}
                </option>
                <option value="released">{tEscrow('milestoneStatus.released')}</option>
                <option value="refunded">{tEscrow('milestoneStatus.refunded')}</option>
              </>
            )}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="filter-from"
            className="text-xs font-semibold text-muted-foreground"
          >
            {t('filters.fromDateLabel')}
          </label>
          <input
            id="filter-from"
            type="date"
            name="from"
            defaultValue={filters.from}
            className="h-11 w-full rounded-lg border border-input bg-background px-3 text-xs sm:text-sm"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="filter-to"
            className="text-xs font-semibold text-muted-foreground"
          >
            {t('filters.toDateLabel')}
          </label>
          <input
            id="filter-to"
            type="date"
            name="to"
            defaultValue={filters.to}
            className="h-11 w-full rounded-lg border border-input bg-background px-3 text-xs sm:text-sm"
          />
        </div>

        <div className="flex items-end gap-2">
          <Button
            type="submit"
            data-testid="ledger-filter-apply"
            className="min-h-11 flex-1 gap-1.5 text-xs font-semibold sm:text-sm"
          >
            <SearchIcon className="size-4" />
            <span>{t('filters.applyButton')}</span>
          </Button>
          <Link
            href={buildHostLedgerHref({ tab: filters.tab }, 1)}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 px-3 text-xs font-semibold sm:text-sm'
            )}
          >
            {t('filters.resetButton')}
          </Link>
        </div>
      </form>

      {filters.tab === 'payments' ? (
        <>
          <LedgerTable
            items={ledger.payments}
            showCommissionColumns={false}
            emptyTitle={t('host.emptyPaymentsTitle')}
            emptyBody={t('host.emptyPaymentsBody')}
            testId="host-payments-ledger-table"
          />

          {ledger.totalPages > 1 && (
            <nav
              aria-label={t('paginationLabel')}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
            >
              {ledger.page > 1 ? (
                <Link
                  href={buildHostLedgerHref(filters, ledger.page - 1)}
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
                  href={buildHostLedgerHref(filters, ledger.page + 1)}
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
        </>
      ) : (
        <div
          data-testid="host-milestones-by-event"
          className="space-y-4"
        >
          {ledger.milestonesByEvent.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-muted/20 p-8 text-center">
              <p className="text-sm font-bold text-foreground">
                {t('host.emptyMilestonesTitle')}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('host.emptyMilestonesBody')}
              </p>
            </div>
          ) : (
            ledger.milestonesByEvent.map((group) => (
              <Card
                key={group.eventId}
                className="border-border bg-card shadow-xs"
              >
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                  <CardTitle className="text-base font-bold text-foreground">
                    {group.eventTitle}
                  </CardTitle>
                  <Link
                    href={`/host/events/${group.eventId}`}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'sm' }),
                      'min-h-11 px-3 text-xs font-semibold'
                    )}
                  >
                    {t('host.openEventCta')}
                  </Link>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {group.milestones.map((m) => (
                    <div
                      key={m.id}
                      data-testid={`host-ledger-milestone-${m.id}`}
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
                          {m.counterpartLabel} ·{' '}
                          {tEscrow('dueDateLabel', {
                            date: formatDhakaDate(m.dueDate, locale),
                          })}
                        </p>
                        {m.status === 'refunded' && (
                          <p className="text-xs text-muted-foreground">
                            {t('refundedShort')}:{' '}
                            <CurrencyDisplay
                              amount={m.refundedAmount}
                              showDecimals={true}
                              className="font-semibold text-emerald-700"
                            />
                            {m.retainedAmount > 0 && (
                              <>
                                {' · '}
                                {t('retainedShort')}:{' '}
                                <CurrencyDisplay
                                  amount={m.retainedAmount}
                                  showDecimals={true}
                                  className="font-semibold text-foreground"
                                />
                              </>
                            )}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                        <CurrencyDisplay
                          amount={m.grossAmount}
                          showDecimals={true}
                          className="text-base font-extrabold text-foreground"
                        />
                        {m.fundedPaymentId && (
                          <Link
                            href={`/payments/receipt/${m.fundedPaymentId}`}
                            className={cn(
                              buttonVariants({ variant: 'outline', size: 'sm' }),
                              'min-h-11 gap-1.5 px-3 text-xs font-semibold'
                            )}
                          >
                            <FileTextIcon className="size-3.5" />
                            <span>{t('viewReceipt')}</span>
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
