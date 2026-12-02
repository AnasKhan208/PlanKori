'use client';

import { ArrowRightIcon, ShieldAlertIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { VerificationStatus } from '@/lib/supabase/database.types';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface VerificationRequiredCardProps {
  status: VerificationStatus;
  rejectionReason?: string | null;
}

export function VerificationRequiredCard({
  status,
  rejectionReason,
}: VerificationRequiredCardProps) {
  const t = useTranslations('bidding.verificationGate');

  return (
    <Card
      data-testid="verification-required-card"
      className="border-primary/25 bg-card shadow-xs"
    >
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ShieldAlertIcon className="size-5" />
            </div>
            <CardTitle className="text-lg font-extrabold text-foreground sm:text-xl">
              {t('title')}
            </CardTitle>
          </div>
          <VerificationBadge status={status} />
        </div>
        <CardDescription className="text-sm leading-relaxed">
          {status === 'pending' || status === 'under_review'
            ? t('pendingBody')
            : status === 'rejected'
              ? t('rejectedBody')
              : status === 'suspended'
                ? t('suspendedBody')
                : t('unsubmittedBody')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === 'rejected' && rejectionReason && (
          <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-2.5 text-xs font-medium text-destructive sm:text-sm">
            {rejectionReason}
          </div>
        )}

        <Link
          href="/company/verification"
          className={cn(
            buttonVariants({ variant: 'default' }),
            'min-h-11 gap-2 px-5 text-sm font-semibold'
          )}
        >
          <span>{t('cta')}</span>
          <ArrowRightIcon className="size-4" />
        </Link>
      </CardContent>
    </Card>
  );
}
