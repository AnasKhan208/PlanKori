'use client';

import { useState, useTransition } from 'react';
import {
  BanIcon,
  GiftIcon,
  Loader2Icon,
  SearchIcon,
  UsersIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  grantSubscriptionAction,
  revokeSubscriptionAction,
  searchAdminSubscriptionsAction,
} from '@/features/subscriptions/actions';
import {
  PAID_PLAN_CODE_BY_ROLE,
  type PaidPlanCode,
} from '@/features/subscriptions/helpers';
import type {
  AdminUserSubscriptionRow,
  SubscriptionAuditEntry,
} from '@/features/subscriptions/queries';
import { PlanBadge } from '@/features/subscriptions/components/PlanBadge';
import { useRouter } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import { formatDhakaDate, formatDhakaDateTime } from '@/lib/utils/date';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

interface AdminSubscriptionsManagerProps {
  initialUsers: AdminUserSubscriptionRow[];
  auditHistory: SubscriptionAuditEntry[];
}

export function AdminSubscriptionsManager({
  initialUsers,
  auditHistory,
}: AdminSubscriptionsManagerProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('subscription.admin.users');
  const tCommon = useTranslations('common');
  const tRoles = useTranslations('roles');

  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUserSubscriptionRow[]>(initialUsers);
  const [isSearching, startSearching] = useTransition();
  const [isMutating, startMutating] = useTransition();

  const [grantTarget, setGrantTarget] =
    useState<AdminUserSubscriptionRow | null>(null);
  const [grantPlanCode, setGrantPlanCode] =
    useState<PaidPlanCode>('host_monthly');
  const [grantDays, setGrantDays] = useState('30');
  const [grantStatus, setGrantStatus] = useState<'active' | 'trialing'>(
    'active'
  );
  const [grantReason, setGrantReason] = useState('');

  const [revokeTarget, setRevokeTarget] =
    useState<AdminUserSubscriptionRow | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function refreshSearch(nextQuery: string) {
    startSearching(async () => {
      const res = await searchAdminSubscriptionsAction({ query: nextQuery });
      if (res.success) {
        setUsers(res.data.rows);
      } else {
        toast.error(res.error.message);
      }
    });
  }

  function openGrantDialog(user: AdminUserSubscriptionRow) {
    setGrantTarget(user);
    setGrantPlanCode(PAID_PLAN_CODE_BY_ROLE[user.role]);
    setGrantDays('30');
    setGrantStatus('active');
    setGrantReason('');
  }

  function handleGrantSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!grantTarget) return;

    startMutating(async () => {
      const res = await grantSubscriptionAction({
        userId: grantTarget.userId,
        planCode: grantPlanCode,
        days: Number(grantDays),
        status: grantStatus,
        reason: grantReason,
      });

      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      toast.success(t('grantedToast', { name: grantTarget.fullName }));
      setGrantTarget(null);
      refreshSearch(query);
      router.refresh();
    });
  }

  function openRevokeDialog(user: AdminUserSubscriptionRow) {
    setRevokeTarget(user);
    setRevokeReason('');
  }

  function handleRevokeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!revokeTarget) return;

    startMutating(async () => {
      const res = await revokeSubscriptionAction({
        userId: revokeTarget.userId,
        reason: revokeReason,
      });

      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      toast.success(t('revokedToast', { name: revokeTarget.fullName }));
      setRevokeTarget(null);
      refreshSearch(query);
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <Card
        data-testid="admin-subscriptions-search-card"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <div className="flex items-center gap-2 text-primary">
            <UsersIcon className="size-5 shrink-0" />
            <CardTitle className="text-lg font-extrabold text-foreground">
              {t('title')}
            </CardTitle>
          </div>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              refreshSearch(query);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <Input
              data-testid="admin-sub-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="min-h-11 flex-1"
            />
            <Button
              type="submit"
              disabled={isSearching}
              data-testid="admin-sub-search-btn"
              className="min-h-11 gap-2 px-5 font-semibold"
            >
              {isSearching ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <SearchIcon className="size-4" />
              )}
              <span>{t('searchButton')}</span>
            </Button>
          </form>

          {users.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground sm:text-sm">
              {t('emptySearch')}
            </p>
          ) : (
            <div className="space-y-3">
              {users.map((user) => (
                <div
                  key={user.userId}
                  data-testid={`admin-sub-user-row-${user.email}`}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-background/70 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">
                        {user.fullName}
                      </span>
                      <Badge variant="outline" className="text-[11px]">
                        {tRoles(`${user.role}.badge`)}
                      </Badge>
                      <PlanBadge
                        planNameEn={user.effectivePlanNameEn}
                        planNameBn={user.effectivePlanNameBn}
                        isPaid={user.isPaid}
                        isInGrace={user.isInGrace}
                        status={user.subscriptionStatus}
                        cancelAtPeriodEnd={user.cancelAtPeriodEnd}
                      />
                    </div>

                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {user.email}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {user.isPaid && user.currentPeriodEnd && (
                        <span>
                          {t('periodEnd', {
                            date: formatDhakaDate(
                              user.currentPeriodEnd,
                              locale
                            ),
                          })}
                        </span>
                      )}
                      {user.role === 'host' && (
                        <span className="font-mono">
                          {t('hostLifetimeCount', {
                            count: fmtNum(user.usage.lifetimeEventsPublished),
                          })}
                        </span>
                      )}
                      {user.role === 'company' && (
                        <span className="font-mono">
                          {t('companyUsageCount', {
                            bids: fmtNum(user.usage.bidsSubmittedCount),
                            rfqs: fmtNum(user.usage.rfqsSentCount),
                          })}
                        </span>
                      )}
                      {user.role === 'vendor' && (
                        <span className="font-mono">
                          {t('vendorUsageCount', {
                            quotes: fmtNum(user.usage.quotationsSubmittedCount),
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => openGrantDialog(user)}
                      data-testid={`admin-grant-btn-${user.email}`}
                      className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold"
                    >
                      <GiftIcon className="size-3.5" />
                      <span>{t('grantButton')}</span>
                    </Button>
                    {user.isPaid && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openRevokeDialog(user)}
                        data-testid={`admin-revoke-btn-${user.email}`}
                        className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold text-destructive hover:text-destructive"
                      >
                        <BanIcon className="size-3.5" />
                        <span>{t('revokeButton')}</span>
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Subscription Audit History */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-base font-extrabold text-foreground">
            {t('auditHeading')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {auditHistory.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              {t('auditEmpty')}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-background/60 text-xs">
              {auditHistory.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-foreground">
                      {entry.action === 'subscription_granted'
                        ? t('auditGranted', {
                            plan: entry.planCode ?? '',
                            days: fmtNum(entry.days ?? 0),
                          })
                        : t('auditRevoked', { plan: entry.planCode ?? '' })}
                    </p>
                    {entry.reason && (
                      <p className="text-muted-foreground">{entry.reason}</p>
                    )}
                  </div>
                  <span className="text-muted-foreground">
                    {entry.actorName ?? t('adminFallback')} ·{' '}
                    {formatDhakaDateTime(entry.createdAt, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Grant Plan Dialog */}
      <Dialog
        open={Boolean(grantTarget)}
        onOpenChange={(next) => !next && setGrantTarget(null)}
      >
        <DialogContent
          className="max-w-md"
          data-testid="admin-grant-subscription-dialog"
        >
          <form onSubmit={handleGrantSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('grantDialogTitle')}</DialogTitle>
              <DialogDescription>
                {grantTarget
                  ? `${grantTarget.fullName} (${grantTarget.email})`
                  : ''}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="grid gap-1.5">
                <Label htmlFor="grant-plan-code">{t('planLabel')}</Label>
                <Select
                  value={grantPlanCode}
                  onValueChange={(val) =>
                    setGrantPlanCode(val as PaidPlanCode)
                  }
                >
                  <SelectTrigger
                    id="grant-plan-code"
                    data-testid="admin-grant-plan-select"
                    className="min-h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {grantTarget && (
                      <SelectItem
                        value={PAID_PLAN_CODE_BY_ROLE[grantTarget.role]}
                        className="min-h-10"
                      >
                        {PAID_PLAN_CODE_BY_ROLE[grantTarget.role]}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="grant-days">{t('daysLabel')}</Label>
                  <Input
                    id="grant-days"
                    data-testid="admin-grant-days-input"
                    type="number"
                    min={1}
                    max={365}
                    value={grantDays}
                    onChange={(e) => setGrantDays(e.target.value)}
                    disabled={isMutating}
                    className="min-h-11 font-mono"
                  />
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="grant-status">{t('statusLabel')}</Label>
                  <Select
                    value={grantStatus}
                    onValueChange={(val) =>
                      setGrantStatus(val as 'active' | 'trialing')
                    }
                  >
                    <SelectTrigger
                      id="grant-status"
                      data-testid="admin-grant-status-select"
                      className="min-h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active" className="min-h-10">
                        {t('statusActive')}
                      </SelectItem>
                      <SelectItem value="trialing" className="min-h-10">
                        {t('statusTrial')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="grant-reason">{t('reasonLabel')}</Label>
                <Textarea
                  id="grant-reason"
                  data-testid="admin-grant-reason-input"
                  rows={3}
                  value={grantReason}
                  onChange={(e) => setGrantReason(e.target.value)}
                  placeholder={t('reasonPlaceholder')}
                  disabled={isMutating}
                />
              </div>
            </div>

            <DialogFooter className="gap-2">
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isMutating}
                    className="min-h-11 px-4"
                  />
                }
              >
                {tCommon('cancel')}
              </DialogClose>
              <Button
                type="submit"
                disabled={isMutating}
                data-testid="admin-grant-submit-btn"
                className="min-h-11 px-4 font-semibold"
              >
                {isMutating && (
                  <Loader2Icon className="mr-1.5 size-4 animate-spin" />
                )}
                {t('confirmGrantButton')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Revoke Plan Dialog */}
      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(next) => !next && setRevokeTarget(null)}
      >
        <DialogContent
          className="max-w-md"
          data-testid="admin-revoke-subscription-dialog"
        >
          <form onSubmit={handleRevokeSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('revokeDialogTitle')}</DialogTitle>
              <DialogDescription>
                {revokeTarget
                  ? `${revokeTarget.fullName} (${revokeTarget.email})`
                  : ''}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-1.5">
              <Label htmlFor="revoke-reason">{t('reasonLabel')}</Label>
              <Textarea
                id="revoke-reason"
                data-testid="admin-revoke-reason-input"
                rows={3}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder={t('reasonPlaceholder')}
                disabled={isMutating}
              />
            </div>

            <DialogFooter className="gap-2">
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isMutating}
                    className="min-h-11 px-4"
                  />
                }
              >
                {tCommon('cancel')}
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={isMutating}
                data-testid="admin-revoke-submit-btn"
                className="min-h-11 px-4 font-semibold"
              >
                {isMutating && (
                  <Loader2Icon className="mr-1.5 size-4 animate-spin" />
                )}
                {t('confirmRevokeButton')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
