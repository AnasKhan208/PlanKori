import type { Metadata } from 'next';
import {
  BriefcaseIcon,
  CalendarDaysIcon,
  FolderKanbanIcon,
  MapPinIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { VerificationRequiredCard } from '@/features/bidding/components/VerificationRequiredCard';
import { EventStatusBadge } from '@/features/events/components/EventStatusBadge';
import { getCompanyAwardedEventsList } from '@/features/rfq/queries';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate } from '@/lib/utils/date';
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
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('rfq.companyEvents');
  return { title: t('metaTitle') };
}

export default async function CompanyAwardedEventsPage() {
  const session = await requireRoleProfile('company');
  const [locale, t, data] = await Promise.all([
    getLocale(),
    getTranslations('rfq.companyEvents'),
    getCompanyAwardedEventsList(session.userId),
  ]);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const isVerified = data.context?.verificationStatus === 'verified';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <Link
          href="/company/rfqs"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto'
          )}
        >
          <FolderKanbanIcon className="size-4" />
          <span>{t('allRfqsCta')}</span>
        </Link>
      </div>

      {!isVerified && data.context ? (
        <VerificationRequiredCard
          status={data.context.verificationStatus}
          rejectionReason={data.context.rejectionReason}
        />
      ) : data.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <BriefcaseIcon className="size-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">
              {t('emptyTitle')}
            </h2>
            <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
              {t('emptyBody')}
            </p>
          </div>
          <Link
            href="/company/jobs"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 gap-2 px-5 text-sm font-semibold'
            )}
          >
            <BriefcaseIcon className="size-4" />
            <span>{t('browseJobsCta')}</span>
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.items.map((evt) => (
            <Card
              key={evt.id}
              data-testid={`awarded-event-card-${evt.id}`}
              className="flex flex-col justify-between border-border bg-card shadow-xs transition-colors hover:border-primary/40"
            >
              <CardHeader className="space-y-2 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="outline" className="text-[11px]">
                    {locale === 'bn' ? evt.categoryNameBn : evt.categoryNameEn}
                  </Badge>
                  <EventStatusBadge status={evt.status} />
                </div>
                <CardTitle className="line-clamp-2 text-lg font-bold text-foreground">
                  {evt.title}
                </CardTitle>
                <CardDescription className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <CalendarDaysIcon className="size-3.5 text-primary" />
                    <span>{formatDhakaDate(evt.eventDate, locale)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPinIcon className="size-3.5 text-primary" />
                    <span>
                      {evt.venueName ? `${evt.venueName}, ` : ''}
                      {getDistrictLabel(evt.district, locale)},{' '}
                      {getDivisionLabel(evt.division, locale)}
                    </span>
                  </span>
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-3 pt-0">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="text-muted-foreground">{t('agreedTotal')}</p>
                    {evt.agreedTotalAmount !== null ? (
                      <CurrencyDisplay
                        amount={evt.agreedTotalAmount}
                        className="text-sm font-extrabold text-primary"
                      />
                    ) : (
                      <span>—</span>
                    )}
                  </div>
                  <div className="text-right font-mono">
                    <p className="text-foreground font-semibold">
                      {t('rfqsCount', { count: fmtNum(evt.rfqCount) })}
                    </p>
                    <p className="text-muted-foreground">
                      {t('bookingsCount', { count: fmtNum(evt.bookingCount) })}
                    </p>
                  </div>
                </div>

                <Link
                  href={`/company/events/${evt.id}`}
                  data-testid={`open-awarded-event-${evt.id}`}
                  className={cn(
                    buttonVariants({ variant: 'default' }),
                    'min-h-11 w-full px-4 text-sm font-semibold'
                  )}
                >
                  {t('openWorkspaceCta')}
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
