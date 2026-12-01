import {
  Building2Icon,
  CheckCircle2Icon,
  ClockIcon,
  StoreIcon,
} from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { AdminVerificationReviewPanel } from '@/features/profiles/components/AdminVerificationReviewPanel';
import { getAdminVerificationQueue } from '@/features/profiles/queries';
import { Link } from '@/i18n/navigation';
import { getDivisionLabel } from '@/lib/constants/bd-locations';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface AdminVerificationsPageProps {
  searchParams: Promise<{
    type?: string;
    id?: string;
  }>;
}

export default async function AdminVerificationsPage({
  searchParams,
}: AdminVerificationsPageProps) {
  await requireRoleProfile('admin');
  const params = await searchParams;
  const [locale, t, tRoles, queueData] = await Promise.all([
    getLocale(),
    getTranslations('adminVerifications'),
    getTranslations('roles'),
    getAdminVerificationQueue({
      type: params.type,
      id: params.id,
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>

      {/* Queue Counts */}
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="p-4">
            <CardDescription className="flex items-center gap-1.5 text-xs font-medium">
              <ClockIcon className="size-3.5 text-marigold" />
              <span>{t('totalPendingLabel')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {queueData.counts.total}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="p-4">
            <CardDescription className="flex items-center gap-1.5 text-xs font-medium">
              <Building2Icon className="size-3.5 text-primary" />
              <span>{t('companiesCountLabel')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {queueData.counts.companies}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="p-4">
            <CardDescription className="flex items-center gap-1.5 text-xs font-medium">
              <StoreIcon className="size-3.5 text-primary" />
              <span>{t('vendorsCountLabel')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-extrabold text-foreground">
              {queueData.counts.vendors}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {queueData.queue.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2Icon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {t('emptyBody')}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Column: Oldest-First Queue */}
          <div className="min-w-0 space-y-2.5 lg:col-span-5">
            <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">
              {t('oldestFirstHeading')}
            </p>
            <div className="space-y-2">
              {queueData.queue.map((item) => {
                const isSelected =
                  queueData.selectedDetail?.entityType === item.entityType &&
                  queueData.selectedDetail?.entityId === item.entityId;

                const formattedDate = new Intl.DateTimeFormat(
                  locale === 'bn' ? 'bn-BD' : 'en-BD',
                  {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'Asia/Dhaka',
                  }
                ).format(new Date(item.submittedAt));

                return (
                  <Link
                    key={`${item.entityType}-${item.entityId}`}
                    href={`/admin/verifications?type=${item.entityType}&id=${item.entityId}`}
                    className={cn(
                      'block rounded-xl border p-3.5 transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                      isSelected
                        ? 'border-primary bg-primary/5 ring-1 ring-primary'
                        : 'border-border bg-card hover:bg-muted/50'
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <p className="truncate text-sm font-bold text-foreground">
                          {item.displayName}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="text-[11px]">
                            {tRoles(`${item.entityType}.badge`)}
                          </Badge>
                          {item.division && (
                            <span className="text-xs text-muted-foreground">
                              {getDivisionLabel(item.division, locale)}
                            </span>
                          )}
                        </div>
                      </div>
                      <VerificationBadge status={item.status} />
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {formattedDate}
                    </p>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Right Column: Detail & Decision Panel */}
          <div className="min-w-0 lg:col-span-7">
            {queueData.selectedDetail && (
              <AdminVerificationReviewPanel
                key={`${queueData.selectedDetail.entityType}-${queueData.selectedDetail.entityId}`}
                detail={queueData.selectedDetail}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
