import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ArrowLeftIcon,
  Building2Icon,
  CalendarDaysIcon,
  ClockIcon,
  InfoIcon,
  MapPinIcon,
  StarIcon,
  UsersIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { getConversationIdByRfqId } from '@/features/chat/queries';
import { BookingSummaryCard } from '@/features/rfq/components/BookingSummaryCard';
import { NegotiationTimeline } from '@/features/rfq/components/NegotiationTimeline';
import { QuotationBuilder } from '@/features/rfq/components/QuotationBuilder';
import { ReviseQuotationForm } from '@/features/rfq/components/ReviseQuotationForm';
import { VendorQuotationQuotaSection } from '@/features/rfq/components/RfqQuotaSections';
import {
  QuotationStatusBadge,
  RfqStatusBadge,
} from '@/features/rfq/components/RfqStatusBadge';
import { VendorRfqDetailActions } from '@/features/rfq/components/VendorRfqDetailActions';
import { getVendorRfqDetail } from '@/features/rfq/queries';
import { SubscriptionRequiredCard } from '@/features/subscriptions/components/SubscriptionRequiredCard';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import {
  canVendorReviseQuotation,
  canVendorSubmitQuotation,
  isRfqDerivedExpired,
} from '@/lib/constants/state-transitions';
import { calculateLineItemsTotal, toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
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
import { cn } from '@/lib/utils';

interface VendorRfqDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: VendorRfqDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const session = await requireRoleProfile('vendor');
  const [t, data] = await Promise.all([
    getTranslations('rfq.vendorDetail'),
    getVendorRfqDetail(session.userId, id),
  ]);
  if (!data) {
    return { title: t('metaTitle') };
  }
  return { title: `${data.rfq.title} | PlanKori` };
}

export default async function VendorRfqDetailPage({
  params,
}: VendorRfqDetailPageProps) {
  const { id } = await params;
  const session = await requireRoleProfile('vendor');
  const [locale, t, data, conversationId] = await Promise.all([
    getLocale(),
    getTranslations('rfq.vendorDetail'),
    getVendorRfqDetail(session.userId, id),
    getConversationIdByRfqId(id),
  ]);

  if (!data) {
    notFound();
  }

  const { rfq, quota } = data;
  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);
  const categoryName =
    locale === 'bn' ? rfq.categoryNameBn : rfq.categoryNameEn;

  const isExpiredSent = isRfqDerivedExpired(rfq.status, rfq.responseDeadline);
  const canQuote =
    data.context?.verificationStatus === 'verified' &&
    canVendorSubmitQuotation(rfq.status, rfq.responseDeadline);
  const canRevise =
    data.context?.verificationStatus === 'verified' &&
    rfq.quotation !== null &&
    canVendorReviseQuotation(
      rfq.status,
      rfq.quotation.status,
      rfq.quotation.revisionNumber
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/vendor/rfqs"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm'
          )}
        >
          <ArrowLeftIcon className="size-4" />
          <span>{t('backToInbox')}</span>
        </Link>
        {conversationId && <OpenChatButton conversationId={conversationId} />}
      </div>

      <VendorQuotationQuotaSection quota={quota} />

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
        </CardHeader>

        <CardContent className="space-y-4">
          <p
            data-testid="vendor-rfq-requirements"
            className="whitespace-pre-line text-sm leading-relaxed text-foreground/90"
          >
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
        </CardContent>
      </Card>

      {/* Company Card from public_companies */}
      {rfq.company && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-bold">
              <Building2Icon className="size-4 text-primary" />
              <span>{t('companyCardTitle')}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/companies/${rfq.company.slug}`}
                className="text-base font-bold text-foreground hover:text-primary hover:underline"
              >
                {rfq.company.companyName}
              </Link>
              <VerificationBadge status="verified" />
            </div>
            <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {rfq.company.division && (
                <span>
                  {getDivisionLabel(rfq.company.division, locale)}
                  {rfq.company.district
                    ? `, ${getDistrictLabel(rfq.company.district, locale)}`
                    : ''}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono">
                <StarIcon className="size-3.5 fill-marigold text-marigold" />
                <span>{rfq.company.avgRating.toFixed(1)}</span>
                <span>({fmtNum(rfq.company.reviewCount)})</span>
              </span>
            </p>
          </CardContent>
        </Card>
      )}

      {/* Expired RFQ notice */}
      {(isExpiredSent || rfq.status === 'expired') && !rfq.quotation && (
        <Alert
          data-testid="rfq-expired-alert"
          className="border-destructive/30 bg-destructive/5"
        >
          <InfoIcon className="size-4 text-destructive" />
          <AlertDescription className="text-xs font-medium text-foreground">
            {t('rfqExpiredNotice')}
          </AlertDescription>
        </Alert>
      )}

      {/* Quotation Builder when status === sent and active */}
      {canQuote &&
        (quota.canTransact ? (
          <QuotationBuilder
            rfqId={rfq.id}
            rfqTitle={rfq.title}
            defaultGuestCount={rfq.guestOrUnitCount}
            quota={quota}
          />
        ) : (
          <SubscriptionRequiredCard role="vendor" reason="vendorQuote" />
        ))}

      {/* Existing Quotation Summary */}
      {rfq.quotation && (
        <Card
          data-testid="vendor-quotation-card"
          className="border-border bg-card shadow-xs"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('quotationSummaryTitle')}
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
                data-testid="vendor-quoted-amount"
                className="text-lg font-extrabold text-primary"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Revise Form when countered */}
      {canRevise && rfq.quotation && (
        <ReviseQuotationForm
          quotationId={rfq.quotation.id}
          initialLineItems={rfq.quotation.lineItems}
          currentRevision={rfq.quotation.revisionNumber}
        />
      )}

      {/* Booking Summary after acceptance (exact delivery address revealed!) */}
      {rfq.booking && (
        <BookingSummaryCard
          booking={rfq.booking}
          perspective="vendor"
          counterpartyName={rfq.company?.companyName}
          categoryLabel={categoryName}
        />
      )}

      {/* Negotiation Timeline */}
      {rfq.quotation && (
        <NegotiationTimeline
          entries={rfq.quotation.negotiationHistory}
          revisionNumber={rfq.quotation.revisionNumber}
        />
      )}

      {/* Decline / Withdraw Actions */}
      <VendorRfqDetailActions rfq={rfq} />
    </div>
  );
}
