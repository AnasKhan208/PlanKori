'use client';

import { useState } from 'react';
import {
  MailPlusIcon,
  MapPinIcon,
  StarIcon,
  UserPlusIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { InviteCompanySheet } from '@/features/events/components/InviteCompanySheet';
import type {
  EventInvitationItem,
  HostQuotaSummary,
} from '@/features/events/queries';
import { getInviteQuotaState } from '@/features/events/schemas';
import { Link } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import type {
  EventStatus,
  InvitationStatus,
} from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDateTime } from '@/lib/utils/date';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface InvitationListProps {
  eventId: string;
  eventStatus: EventStatus;
  eventDivision: string;
  invitations: readonly EventInvitationItem[];
  quota: HostQuotaSummary;
}

function getInvitationStatusVariant(
  status: InvitationStatus
): 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' {
  switch (status) {
    case 'responded':
      return 'success';
    case 'viewed':
      return 'default';
    case 'declined':
      return 'destructive';
    case 'expired':
      return 'secondary';
    case 'pending':
    default:
      return 'warning';
  }
}

export function InvitationList({
  eventId,
  eventStatus,
  eventDivision,
  invitations,
  quota,
}: InvitationListProps) {
  const locale = useLocale();
  const t = useTranslations('events.detail');
  const [sheetOpen, setSheetOpen] = useState(false);

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const canInvite = eventStatus === 'published';
  const inviteQuota = getInviteQuotaState(
    invitations.length,
    quota.activePlan.maxInvitesPerEvent
  );

  // Prompt D9/UI: Hide invitation controls unless event is published
  if (!canInvite && invitations.length === 0) {
    return null;
  }

  return (
    <>
      <Card
        data-testid="host-invitations-section"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <MailPlusIcon className="size-4 text-primary" />
              <span>{t('invitationsSectionTitle')}</span>
            </CardTitle>
            <CardDescription>{t('invitationsSectionDesc')}</CardDescription>
            {canInvite && (
              <p className="text-xs font-medium text-primary">
                {inviteQuota.limit === null
                  ? t('invitesUnlimited', { sent: fmtNum(inviteQuota.sent) })
                  : t('invitesRemaining', {
                      remaining: fmtNum(inviteQuota.remaining ?? 0),
                      limit: fmtNum(inviteQuota.limit),
                    })}
              </p>
            )}
          </div>

          {canInvite && (
            <Button
              type="button"
              data-testid="open-invite-picker-btn"
              onClick={() => setSheetOpen(true)}
              className="min-h-11 w-full gap-2 px-4 text-sm font-semibold sm:w-auto"
            >
              <UserPlusIcon className="size-4" />
              <span>{t('inviteCompanyButton')}</span>
            </Button>
          )}
        </CardHeader>

        <CardContent>
          {invitations.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/20 p-5 text-center text-xs text-muted-foreground sm:text-sm">
              {t('noInvitationsYet')}
            </p>
          ) : (
            <div className="space-y-2.5">
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  data-testid="host-invitation-row"
                  className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {inv.companySlug ? (
                        <Link
                          href={`/companies/${inv.companySlug}`}
                          className="truncate text-sm font-bold text-foreground hover:text-primary hover:underline"
                        >
                          {inv.companyName}
                        </Link>
                      ) : (
                        <span className="truncate text-sm font-bold text-foreground">
                          {inv.companyName}
                        </span>
                      )}
                      <Badge variant={getInvitationStatusVariant(inv.status)}>
                        {t(`invitationStatus.${inv.status}`)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {inv.companyDivision && (
                        <span className="inline-flex items-center gap-1">
                          <MapPinIcon className="size-3 text-primary" />
                          {getDivisionLabel(inv.companyDivision, locale)}
                          {inv.companyDistrict
                            ? `, ${getDistrictLabel(inv.companyDistrict, locale)}`
                            : ''}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-mono">
                        <StarIcon className="size-3 fill-marigold text-marigold" />
                        {fmtNum(inv.companyAvgRating.toFixed(1))} (
                        {fmtNum(inv.companyReviewCount)})
                      </span>
                      <span>
                        {formatDhakaDateTime(inv.createdAt, locale)}
                      </span>
                    </div>

                    {inv.message && (
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        “{inv.message}”
                      </p>
                    )}

                    {inv.status === 'declined' && inv.declineReason && (
                      <p className="text-xs font-medium text-destructive">
                        {t('declineReasonLabel', { reason: inv.declineReason })}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {canInvite && (
        <InviteCompanySheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          eventId={eventId}
          eventDivision={eventDivision}
          sentCount={invitations.length}
          quota={quota}
        />
      )}
    </>
  );
}
