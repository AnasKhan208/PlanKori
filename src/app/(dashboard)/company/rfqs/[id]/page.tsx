import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  CalendarDaysIcon,
  ClockIcon,
  MapPinIcon,
  StarIcon,
  StoreIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { getConversationIdByRfqId } from '@/features/chat/queries';
import { getAvailableGateways } from '@/features/payments/actions';
import { BookingSummaryCard } from '@/features/rfq/components/BookingSummaryCard';
import { CompanyRfqDetailActions } from '@/features/rfq/components/CompanyRfqDetailActions';
import { NegotiationTimeline } from '@/features/rfq/components/NegotiationTimeline';
import {
  QuotationStatusBadge,
  RfqStatusBadge,
} from '@/features/rfq/components/RfqStatusBadge';
import { getCompanyRfqDetail } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { calculateLineItemsTotal, toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface CompanyRfqDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: CompanyRfqDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('company');
  const [t, data] = await Promise.all([
    getTranslations('rfq.companyDetail'),
    getCompanyRfqDetail(session.userId, id),
  ]);
  if (!data) {
    return { title: t('metaTitle') };
  }
  return { title: `${data.rfq.title} | PlanKori` };
}

export default async function CompanyRfqDetailPage({
  params,
}: CompanyRfqDetailPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('company');
  const [locale, t, data, conversationId, availableGateways] = await Promise.all([
    getLocale(),
    getTranslations('rfq.companyDetail'),
    getCompanyRfqDetail(session.userId, id),
    getConversationIdByRfqId(id),
    getAvailableGateways(),
  ]);

  if (!data) {
    notFound();
  }

  const { rfq, event, commissionRatePct } = data;
  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);
  const categoryName =
    locale === 'bn' ? rfq.categoryNameBn : rfq.categoryNameEn;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/company/rfqs"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToRfqs')}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {conversationId && <OpenChatButton conversationId={conversationId} />}
          {event && (
            <Link
              href={`/company/events/${event.id}`}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-3 text-xs font-semibold'
              )}
            >
              {t('openEventWorkspace')}
            </Link>
          )}
        </div>
      </div>

      {/* RFQ Facts */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant="outline">{categoryName}</Badge>
            <RfqStatusBadge
              status={rfq.status}
              responseDeadline={rfq.responseDeadline}
              quotationStatus={rfq.quotation?.status}
              quotationValidUntil={rfq.quotation?.validUntil}
            />
          </div>
          <h1 className="font-heading text-xl leading-snug font-extrabold sm:text-2xl">
            {rfq.title}
          </h1>
          {event && (
            <CardDescription>{t('forEvent', { event: event.title })}</CardDescription>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
            {rfq.requirementsDescription}
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">{t('serviceDateLabel')}</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono font-bold text-foreground">
                <CalendarDaysIcon className="size-3.5 text-primary" />
                <span>{formatDhakaDate(rfq.serviceDate, locale)}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">{t('guestCountLabel')}</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono font-bold text-foreground">
                <UsersIcon className="size-3.5 text-primary" />
                <span>{fmtNum(rfq.guestOrUnitCount)}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">{t('locationLabel')}</p>
              <p className="mt-1 flex items-center gap-1.5 font-semibold text-foreground">
                <MapPinIcon className="size-3.5 shrink-0 text-primary" />
                <span>{rfq.deliveryLocation}</span>
              </p>
            </div>

            <div className="rounded-xl bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">{t('deadlineLabel')}</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono font-semibold text-foreground">
                <ClockIcon className="size-3.5 shrink-0 text-primary" />
                <span>{formatDhakaDateTime(rfq.responseDeadline, locale)}</span>
              </p>
            </div>
          </div>

          {rfq.targetBudget !== null && (
            <div className="flex items-center justify-between rounded-xl border border-border bg-background/60 px-4 py-2.5 text-xs sm:text-sm">
              <span className="font-medium text-muted-foreground">
                {t('targetBudgetLabel')}
              </span>
              <CurrencyDisplay
                amount={rfq.targetBudget}
                className="font-bold text-foreground"
              />
            </div>
          )}

          {rfq.status === 'declined' && rfq.declineReason && (
            <div
              data-testid="rfq-decline-reason"
              className="rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs sm:text-sm"
            >
              <p className="font-bold text-destructive">
                {t('declineReasonTitle')}
              </p>
              <p className="mt-1 text-foreground">{rfq.declineReason}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Vendor Card */}
      {rfq.vendor && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-bold">
              <StoreIcon className="size-4 text-primary" />
              <span>{t('vendorCardTitle')}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/vendors/${rfq.vendor.slug}`}
                  className="text-base font-bold text-foreground hover:text-primary hover:underline"
                >
                  {rfq.vendor.businessName}
                </Link>
                <VerificationBadge status="verified" />
              </div>
              <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {rfq.vendor.division && (
                  <span>
                    {getDivisionLabel(rfq.vendor.division, locale)}
                    {rfq.vendor.district
                      ? `, ${getDistrictLabel(rfq.vendor.district, locale)}`
                      : ''}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 font-mono">
                  <StarIcon className="size-3.5 fill-marigold text-marigold" />
                  <span>{rfq.vendor.avgRating.toFixed(1)}</span>
                  <span>({fmtNum(rfq.vendor.reviewCount)})</span>
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Quotation Line Items & Terms */}
      {rfq.quotation && (
        <Card
          data-testid="company-quotation-card"
          className="border-border bg-card shadow-xs"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('quotationTitle')}
              </CardTitle>
              <CardDescription className="font-mono text-xs">
                {t('validUntilLabel', {
                  date: formatDhakaDateTime(rfq.quotation.validUntil, locale),
                })}
              </CardDescription>
            </div>
            <QuotationStatusBadge
              status={rfq.quotation.status}
              validUntil={rfq.quotation.validUntil}
            />
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="space-y-2">
              {rfq.quotation.lineItems.map((item, idx) => {
                const sub = calculateLineItemsTotal([
                  { quantity: item.quantity, unit_price: item.unit_price },
                ]);
                return (
                  <div
                    key={`${idx}-${item.title}`}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background/60 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-foreground">
                        {item.title}
                      </p>
                      {item.description && (
                        <p className="text-xs text-muted-foreground">
                          {item.description}
                        </p>
                      )}
                      <p className="font-mono text-xs text-muted-foreground">
                        {fmtNum(item.quantity)} ×{' '}
                        <CurrencyDisplay
                          amount={item.unit_price}
                          showDecimals={true}
                        />
                      </p>
                    </div>
                    <CurrencyDisplay
                      amount={sub}
                      showDecimals={true}
                      className="text-sm font-extrabold text-foreground"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
              <span className="text-sm font-bold text-foreground">
                {t('quotedTotalLabel')}
              </span>
              <CurrencyDisplay
                amount={rfq.quotation.quotedAmount}
                showDecimals={true}
                data-testid="company-quoted-amount"
                className="text-lg font-extrabold text-primary"
              />
            </div>

            {(rfq.quotation.inclusions ||
              rfq.quotation.exclusions ||
              rfq.quotation.termsAndConditions) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {rfq.quotation.inclusions && (
                  <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs">
                    <p className="font-bold text-foreground">
                      {t('inclusionsLabel')}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">
                      {rfq.quotation.inclusions}
                    </p>
                  </div>
                )}
                {rfq.quotation.exclusions && (
                  <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs">
                    <p className="font-bold text-foreground">
                      {t('exclusionsLabel')}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">
                      {rfq.quotation.exclusions}
                    </p>
                  </div>
                )}
                {rfq.quotation.termsAndConditions && (
                  <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs sm:col-span-2">
                    <p className="font-bold text-foreground">
                      {t('termsLabel')}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">
                      {rfq.quotation.termsAndConditions}
                    </p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Booking Summary after Acceptance */}
      {rfq.booking && (
        <BookingSummaryCard
          booking={rfq.booking}
          perspective="company"
          counterpartyName={rfq.vendor?.businessName}
          categoryLabel={categoryName}
          availableGateways={availableGateways}
        />
      )}

      {/* Negotiation Timeline */}
      {rfq.quotation && (
        <NegotiationTimeline
          entries={rfq.quotation.negotiationHistory}
          revisionNumber={rfq.quotation.revisionNumber}
        />
      )}

      {/* Actions */}
      <CompanyRfqDetailActions
        rfq={rfq}
        commissionRatePct={commissionRatePct ?? 5}
      />
    </div>
  );
}
