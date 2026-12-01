import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BadgeCheckIcon,
  ClockIcon,
  ShieldAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { VerificationStatus } from '@/lib/supabase/database.types';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface VerificationStatusBannerProps {
  role: 'company' | 'vendor';
  status: VerificationStatus;
  rejectionReason?: string | null;
  hideActionLink?: boolean;
}

export function VerificationStatusBanner({
  role,
  status,
  rejectionReason,
  hideActionLink = false,
}: VerificationStatusBannerProps) {
  const t = useTranslations('verification.banner');
  const verificationHref =
    role === 'company' ? '/company/verification' : '/vendor/verification';

  if (status === 'verified') {
    return (
      <div
        role="status"
        className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-600/25 bg-emerald-50/80 p-4 sm:flex-row sm:items-center"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/15 text-emerald-700">
            <BadgeCheckIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-emerald-950">
                {t('verifiedTitle')}
              </p>
              <VerificationBadge status="verified" />
            </div>
            <p className="text-xs leading-relaxed text-emerald-900/85 sm:text-sm">
              {role === 'company'
                ? t('verifiedCompanyBody')
                : t('verifiedVendorBody')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'pending' || status === 'under_review') {
    return (
      <div
        role="status"
        className="flex flex-col justify-between gap-3 rounded-xl border border-marigold/35 bg-marigold-tint/70 p-4 sm:flex-row sm:items-center"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-marigold/15 text-marigold">
            <ClockIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-accent-foreground">
                {t('pendingTitle')}
              </p>
              <VerificationBadge status={status} />
            </div>
            <p className="text-xs leading-relaxed text-accent-foreground/90 sm:text-sm">
              {t('pendingBody')}
            </p>
          </div>
        </div>

        {!hideActionLink && (
          <Link
            href={verificationHref}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 shrink-0 gap-1.5 bg-card text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('viewSubmissionCta')}</span>
            <ArrowRightIcon className="size-4" />
          </Link>
        )}
      </div>
    );
  }

  if (status === 'rejected') {
    return (
      <div
        role="alert"
        className="flex flex-col justify-between gap-4 rounded-xl border border-destructive/35 bg-destructive/5 p-4 sm:flex-row sm:items-center"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
            <AlertTriangleIcon className="size-5" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-foreground">
                {t('rejectedTitle')}
              </p>
              <VerificationBadge status="rejected" />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {t('rejectedBody')}
            </p>
            {rejectionReason && (
              <div className="rounded-lg border border-destructive/25 bg-card px-3 py-2 text-xs font-medium text-destructive sm:text-sm">
                <span className="font-bold">{t('reasonPrefix')}: </span>
                <span>{rejectionReason}</span>
              </div>
            )}
          </div>
        </div>

        {!hideActionLink && (
          <Link
            href={verificationHref}
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 shrink-0 gap-1.5 text-xs font-semibold sm:text-sm'
            )}
          >
            <span>{t('reuploadCta')}</span>
            <ArrowRightIcon className="size-4" />
          </Link>
        )}
      </div>
    );
  }

  if (status === 'suspended') {
    return (
      <div
        role="alert"
        className="rounded-xl border border-destructive/35 bg-destructive/10 p-4"
      >
        <div className="flex items-start gap-3">
          <ShieldAlertIcon className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-destructive">
                {t('suspendedTitle')}
              </p>
              <VerificationBadge status="suspended" />
            </div>
            <p className="text-xs leading-relaxed text-foreground/85 sm:text-sm">
              {t('suspendedBody')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Default: unsubmitted
  return (
    <div
      role="status"
      className="flex flex-col justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <ShieldAlertIcon className="size-5" />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold text-foreground">
              {t('unsubmittedTitle')}
            </p>
            <VerificationBadge status="unsubmitted" />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {role === 'company'
              ? t('unsubmittedCompanyBody')
              : t('unsubmittedVendorBody')}
          </p>
        </div>
      </div>

      {!hideActionLink && (
        <Link
          href={verificationHref}
          className={cn(
            buttonVariants({ variant: 'default' }),
            'min-h-11 shrink-0 gap-1.5 text-xs font-semibold sm:text-sm'
          )}
        >
          <span>{t('uploadNowCta')}</span>
          <ArrowRightIcon className="size-4" />
        </Link>
      )}
    </div>
  );
}
