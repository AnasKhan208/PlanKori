'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  MapPinIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  StarIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  inviteCompanyToEvent,
  searchInvitableCompaniesAction,
} from '@/features/events/actions';
import { HostUpgradeDialog } from '@/features/events/components/HostUpgradeDialog';
import type {
  HostQuotaSummary,
  InvitableCompaniesResult,
} from '@/features/events/queries';
import {
  getInviteQuotaState,
  INVITE_MESSAGE_MAX_LEN,
} from '@/features/events/schemas';
import { useRouter } from '@/i18n/navigation';
import {
  BD_DIVISIONS,
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

interface InviteCompanySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
  eventDivision: string;
  sentCount: number;
  quota: HostQuotaSummary;
}

export function InviteCompanySheet({
  open,
  onOpenChange,
  eventId,
  eventDivision,
  sentCount,
  quota,
}: InviteCompanySheetProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('events.detail.invitePicker');
  const tDetail = useTranslations('events.detail');

  const [q, setQ] = useState('');
  const [division, setDivision] = useState('');
  const [serviceAreaOnly, setServiceAreaOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<InvitableCompaniesResult | null>(null);
  const [localSentCount, setLocalSentCount] = useState(sentCount);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [invitingCompanyId, setInvitingCompanyId] = useState<string | null>(null);
  const [isLoading, startLoading] = useTransition();
  const [isSending, startSending] = useTransition();

  const effectiveSentCount = Math.max(sentCount, localSentCount);

  const loadCompanies = useCallback(
    (nextPage: number, nextQ: string, nextDiv: string, nextArea: boolean) => {
      startLoading(async () => {
        const res = await searchInvitableCompaniesAction({
          eventId,
          q: nextQ,
          division: nextDiv,
          serviceAreaOnly: nextArea,
          page: nextPage,
        });
        if (res.success) {
          setResult(res.data);
          setPage(res.data.page);
        } else {
          toast.error(res.error.message);
        }
      });
    },
    [eventId]
  );

  useEffect(() => {
    if (open) {
      loadCompanies(1, q, division, serviceAreaOnly);
    }
    // Load when sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const inviteQuota = getInviteQuotaState(
    effectiveSentCount,
    quota.activePlan.maxInvitesPerEvent
  );

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    loadCompanies(1, q, division, serviceAreaOnly);
  }

  function handleInvite(companyId: string, companyName: string) {
    if (message.trim().length > INVITE_MESSAGE_MAX_LEN) {
      return;
    }

    setInvitingCompanyId(companyId);
    startSending(async () => {
      const res = await inviteCompanyToEvent({
        eventId,
        companyId,
        message: message.trim() || null,
      });

      setInvitingCompanyId(null);

      if (!res.success) {
        if (res.error.code === 'INVITE_LIMIT_REACHED') {
          onOpenChange(false);
          setUpgradeOpen(true);
        }
        toast.error(res.error.message);
        return;
      }

      toast.success(t('invitedToast', { name: companyName }));
      setLocalSentCount((prev) => Math.max(prev, sentCount) + 1);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.id === companyId
                  ? {
                      ...item,
                      alreadyInvited: true,
                      invitationStatus: 'pending',
                    }
                  : item
              ),
            }
          : prev
      );
      router.refresh();
    });
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          data-testid="invite-company-sheet"
          className="flex w-full flex-col gap-4 overflow-y-auto p-4 sm:max-w-lg sm:p-6"
        >
          <SheetHeader className="p-0 pr-8 text-left">
            <SheetTitle className="text-lg font-extrabold">
              {t('title')}
            </SheetTitle>
            <SheetDescription>{t('description')}</SheetDescription>
          </SheetHeader>

          <div
            data-testid="invite-remaining-banner"
            className="rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs font-semibold text-foreground"
          >
            {inviteQuota.limit === null
              ? tDetail('invitesUnlimited', { sent: fmtNum(inviteQuota.sent) })
              : tDetail('invitesRemaining', {
                  remaining: fmtNum(inviteQuota.remaining ?? 0),
                  limit: fmtNum(inviteQuota.limit),
                })}
          </div>

          <form onSubmit={handleSearchSubmit} className="space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="invite-search-q">{t('searchLabel')}</Label>
              <div className="flex gap-2">
                <Input
                  id="invite-search-q"
                  data-testid="invite-search-input"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('searchPlaceholder')}
                  className="min-h-11 bg-background"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  aria-label={t('searchLabel')}
                  data-testid="invite-search-btn"
                  disabled={isLoading}
                  className="min-h-11 shrink-0 px-4"
                >
                  {isLoading ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <SearchIcon className="size-4" />
                  )}
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="invite-filter-division">
                  {t('divisionLabel')}
                </Label>
                <Select
                  value={division || 'all'}
                  onValueChange={(val) => {
                    const nextDiv = !val || val === 'all' ? '' : val;
                    setDivision(nextDiv);
                    loadCompanies(1, q, nextDiv, serviceAreaOnly);
                  }}
                >
                  <SelectTrigger
                    id="invite-filter-division"
                    className="min-h-11 w-full bg-background"
                  >
                    <SelectValue>
                      {division
                        ? getDivisionLabel(division, locale)
                        : t('allDivisions')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="min-h-10">
                      {t('allDivisions')}
                    </SelectItem>
                    {BD_DIVISIONS.map((div) => (
                      <SelectItem
                        key={div.name_en}
                        value={div.name_en}
                        className="min-h-10"
                      >
                        {locale === 'bn' ? div.name_bn : div.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2">
                <Label
                  htmlFor="invite-service-area-switch"
                  className="cursor-pointer text-xs font-medium leading-snug"
                >
                  {t('serviceAreaOnlyLabel', {
                    division: getDivisionLabel(eventDivision, locale),
                  })}
                </Label>
                <Switch
                  id="invite-service-area-switch"
                  checked={serviceAreaOnly}
                  onCheckedChange={(checked) => {
                    setServiceAreaOnly(checked);
                    loadCompanies(1, q, division, checked);
                  }}
                />
              </div>
            </div>
          </form>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between text-xs">
              <Label htmlFor="invite-message-textarea">{t('messageLabel')}</Label>
              <span className="font-mono text-muted-foreground">
                {fmtNum(message.length)}/{fmtNum(INVITE_MESSAGE_MAX_LEN)}
              </span>
            </div>
            <Textarea
              id="invite-message-textarea"
              data-testid="invite-message-input"
              rows={2}
              maxLength={INVITE_MESSAGE_MAX_LEN}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t('messagePlaceholder')}
              className="bg-background"
            />
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            {isLoading && !result ? (
              <div className="flex items-center justify-center py-10">
                <Loader2Icon className="size-6 animate-spin text-primary" />
              </div>
            ) : !result || result.items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center">
                <p className="text-sm font-bold text-foreground">
                  {t('emptyTitle')}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('emptyBody')}
                </p>
              </div>
            ) : (
              result.items.map((company) => {
                const isThisSending =
                  isSending && invitingCompanyId === company.id;
                return (
                  <div
                    key={company.id}
                    data-testid="invite-company-row"
                    className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-foreground">
                          {company.companyName}
                        </span>
                        {company.isFeatured && (
                          <Badge variant="warning" className="gap-1 text-[10px]">
                            <SparklesIcon className="size-3" />
                            <span>{t('featuredBadge')}</span>
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        {company.division && (
                          <span className="inline-flex items-center gap-1">
                            <MapPinIcon className="size-3 text-primary" />
                            {getDivisionLabel(company.division, locale)}
                            {company.district
                              ? `, ${getDistrictLabel(company.district, locale)}`
                              : ''}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 font-mono">
                          <StarIcon className="size-3 fill-marigold text-marigold" />
                          {t('ratingLabel', {
                            rating: fmtNum(company.avgRating.toFixed(1)),
                            count: fmtNum(company.reviewCount),
                          })}
                        </span>
                        <span>
                          {t('completedLabel', {
                            count: fmtNum(company.completedEventsCount),
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {company.alreadyInvited ? (
                        <Badge
                          variant="secondary"
                          data-testid="invite-already-badge"
                          className="min-h-9 gap-1 px-3 text-xs"
                        >
                          <CheckCircle2Icon className="size-3.5 text-primary" />
                          <span>{t('alreadyInvitedBadge')}</span>
                        </Badge>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          data-testid="invite-send-btn"
                          disabled={isSending}
                          onClick={() =>
                            handleInvite(company.id, company.companyName)
                          }
                          className="min-h-11 w-full gap-1.5 px-4 text-xs font-semibold sm:w-auto"
                        >
                          {isThisSending ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <SendIcon className="size-3.5" />
                          )}
                          <span>{t('sendInviteButton')}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {result && result.totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLoading || page <= 1}
                onClick={() =>
                  loadCompanies(page - 1, q, division, serviceAreaOnly)
                }
                className="min-h-11 gap-1 px-3 text-xs"
              >
                <ChevronLeftIcon className="size-4" />
                <span>{t('previousPage')}</span>
              </Button>

              <span className="font-mono text-xs text-muted-foreground">
                {t('pageIndicator', {
                  page: fmtNum(result.page),
                  totalPages: fmtNum(result.totalPages),
                })}
              </span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLoading || page >= result.totalPages}
                onClick={() =>
                  loadCompanies(page + 1, q, division, serviceAreaOnly)
                }
                className="min-h-11 gap-1 px-3 text-xs"
              >
                <span>{t('nextPage')}</span>
                <ChevronRightIcon className="size-4" />
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <HostUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        reason="inviteLimit"
        plans={quota.allHostPlans}
        currentPlanCode={quota.activePlan.code}
      />
    </>
  );
}
