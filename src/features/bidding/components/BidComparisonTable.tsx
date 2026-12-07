'use client';

import { useMemo, useState, useTransition } from 'react';
import {
  AwardIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Columns2Icon,
  FileTextIcon,
  Loader2Icon,
  PhoneIcon,
  SaveIcon,
  ShieldCheckIcon,
  StarIcon,
  XCircleIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  saveBidHostNotes,
  shortlistOrRejectBid,
} from '@/features/bidding/actions';
import { AwardConfirmDialog } from '@/features/bidding/components/AwardConfirmDialog';
import { BidCompareDrawer } from '@/features/bidding/components/BidCompareDrawer';
import { BidStatusBadge } from '@/features/bidding/components/BidStatusBadge';
import type { HostBidComparisonItem } from '@/features/bidding/queries';
import {
  computeBudgetDelta,
  HOST_BID_SORT_OPTIONS,
  HOST_NOTES_MAX_LEN,
  sortHostBids,
  type HostBidSort,
} from '@/features/bidding/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import type { EventStatus } from '@/lib/supabase/database.types';
import { formatBdt, toBengaliDigits } from '@/lib/utils/currency';
import {
  formatDhakaDate,
  formatDhakaDateTime,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { OpenChatButton } from '@/features/chat/components/OpenChatButton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface BidComparisonTableProps {
  event: {
    id: string;
    title: string;
    status: EventStatus;
    eventDate: string;
    eventEndDate: string | null;
    biddingDeadline: string;
    isWithinAwardWindow: boolean;
    isEventDateFuture: boolean;
    budgetMin: number;
    budgetMax: number;
  };
  hostHasPhone: boolean;
  initialActiveBids: HostBidComparisonItem[];
  initialOtherBids: HostBidComparisonItem[];
  conversationIdByCompanyId?: Record<string, string>;
}

export function BidComparisonTable({
  event,
  hostHasPhone,
  initialActiveBids,
  initialOtherBids,
  conversationIdByCompanyId,
}: BidComparisonTableProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bidding.comparison');

  const [localStatusById, setLocalStatusById] = useState<
    Record<string, 'shortlisted' | 'rejected'>
  >({});
  const [localNotesById, setLocalNotesById] = useState<Record<string, string>>(
    {}
  );
  const [sortBy, setSortBy] = useState<HostBidSort>('price_asc');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savedIndicatorById, setSavedIndicatorById] = useState<
    Record<string, boolean>
  >({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [awardTargetBid, setAwardTargetBid] =
    useState<HostBidComparisonItem | null>(null);
  const [isPending, startTransition] = useTransition();

  const { activeBids, otherBids } = useMemo(() => {
    const active: HostBidComparisonItem[] = [];
    const others: HostBidComparisonItem[] = [];

    for (const bid of initialActiveBids) {
      const statusOverride = localStatusById[bid.id];
      const hostNotesOverride = localNotesById[bid.id];
      const merged: HostBidComparisonItem = {
        ...bid,
        status: statusOverride ?? bid.status,
        hostNotes: hostNotesOverride ?? bid.hostNotes,
      };
      if (merged.status === 'rejected') {
        others.push(merged);
      } else {
        active.push(merged);
      }
    }

    for (const bid of initialOtherBids) {
      const hostNotesOverride = localNotesById[bid.id];
      others.push(
        hostNotesOverride !== undefined
          ? { ...bid, hostNotes: hostNotesOverride }
          : bid
      );
    }

    return { activeBids: active, otherBids: others };
  }, [initialActiveBids, initialOtherBids, localStatusById, localNotesById]);

  const sortedActiveBids = useMemo(
    () => sortHostBids(activeBids, sortBy),
    [activeBids, sortBy]
  );

  const selectedBids = useMemo(
    () => sortedActiveBids.filter((b) => selectedIds.includes(b.id)),
    [sortedActiveBids, selectedIds]
  );

  const fmtNum = (n: number | string) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const canMutate =
    (event.status === 'published' || event.status === 'bidding_closed') &&
    event.isWithinAwardWindow &&
    event.isEventDateFuture;

  const canShortlistOrReject =
    event.status === 'published' || event.status === 'bidding_closed';

  function toggleSelected(bidId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(bidId)) {
        return prev.filter((id) => id !== bidId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), bidId];
      }
      return [...prev, bidId];
    });
  }

  function toggleExpanded(bidId: string) {
    setExpandedIds((prev) => ({ ...prev, [bidId]: !prev[bidId] }));
  }

  function handleSaveNote(bidId: string) {
    const existingBid =
      activeBids.find((b) => b.id === bidId) ??
      otherBids.find((b) => b.id === bidId);
    const notes = noteDrafts[bidId] ?? existingBid?.hostNotes ?? '';
    if (notes.trim().length > HOST_NOTES_MAX_LEN) {
      return;
    }

    startTransition(async () => {
      const res = await saveBidHostNotes({ bidId, hostNotes: notes });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      setLocalNotesById((prev) => ({ ...prev, [bidId]: notes.trim() }));
      setSavedIndicatorById((prev) => ({ ...prev, [bidId]: true }));
      toast.success(t('noteSavedToast'));
      router.refresh();
    });
  }

  function handleDecision(
    bidId: string,
    decision: 'shortlisted' | 'rejected'
  ) {
    startTransition(async () => {
      const res = await shortlistOrRejectBid({ bidId, decision });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      setLocalStatusById((prev) => ({ ...prev, [bidId]: decision }));
      if (decision === 'shortlisted') {
        toast.success(t('shortlistedToast'));
      } else {
        setSelectedIds((prev) => prev.filter((id) => id !== bidId));
        toast.success(t('rejectedToast'));
      }
      router.refresh();
    });
  }

  function renderBudgetDeltaLabel(bid: HostBidComparisonItem) {
    const delta = computeBudgetDelta(
      bid.proposedAmount,
      event.budgetMin,
      event.budgetMax
    );
    if (delta.status === 'within') {
      return (
        <span className="text-xs font-medium text-emerald-700">
          {t('budgetWithin')}
        </span>
      );
    }
    if (delta.status === 'below') {
      return (
        <span className="text-xs font-medium text-primary">
          {t('budgetBelow', {
            amount: formatBdt(Math.abs(delta.deltaAmount), { locale }),
          })}
        </span>
      );
    }
    return (
      <span className="text-xs font-medium text-amber-700">
        {t('budgetAbove', {
          amount: formatBdt(delta.deltaAmount, { locale }),
        })}
      </span>
    );
  }

  function renderExpandedDetails(bid: HostBidComparisonItem) {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-3.5 text-xs">
        <div className="space-y-1">
          <p className="font-bold text-foreground">{t('coverLetterHeading')}</p>
          <p className="whitespace-pre-line leading-relaxed text-muted-foreground">
            {bid.coverLetter}
          </p>
        </div>

        <div className="space-y-1.5 border-t border-border pt-2.5">
          <p className="font-bold text-foreground">
            {t('lineItemsHeading')} ({fmtNum(bid.packageDetails.length)})
          </p>
          <div className="space-y-1">
            {bid.packageDetails.map((item, idx) => (
              <div
                key={`${bid.id}-item-${idx}`}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-background/80 px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-foreground">
                    {item.title}
                  </span>
                  {item.description && (
                    <p className="text-[11px] text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-mono text-foreground">
                  {fmtNum(item.quantity)} ×{' '}
                  {formatBdt(item.unit_price, { locale })}
                </span>
              </div>
            ))}
          </div>
        </div>

        {bid.proposedTimeline.length > 0 && (
          <div className="space-y-1 border-t border-border pt-2.5">
            <p className="font-bold text-foreground">{t('timelineHeading')}</p>
            <ul className="space-y-1 text-muted-foreground">
              {bid.proposedTimeline.map((tl, idx) => (
                <li key={`${bid.id}-tl-${idx}`}>
                  <span className="font-semibold text-foreground">
                    {tl.title}
                  </span>
                  {tl.due_date
                    ? ` · ${formatDhakaDate(tl.due_date, locale)}`
                    : ''}
                  {tl.notes ? ` — ${tl.notes}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!hostHasPhone && canMutate && activeBids.length > 0 && (
        <Alert variant="destructive" data-testid="host-phone-required-prompt">
          <PhoneIcon className="size-4" />
          <AlertTitle>{t('phoneRequiredTitle')}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{t('phoneRequiredBody')}</p>
            <Link
              href="/settings/profile"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'min-h-11 px-4 text-xs font-semibold'
              )}
            >
              {t('goToProfileSettings')}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {/* Sort & Compare Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold text-muted-foreground">
            {t('sortLabel')}
          </span>
          <Select
            value={sortBy}
            onValueChange={(val) => {
              if (
                val === 'price_asc' ||
                val === 'price_desc' ||
                val === 'rating_desc'
              ) {
                setSortBy(val);
              }
            }}
          >
            <SelectTrigger
              data-testid="bid-sort-select"
              className="min-h-11 w-full bg-background sm:w-56"
            >
              <SelectValue>{t(`sortOptions.${sortBy}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {HOST_BID_SORT_OPTIONS.map((opt) => (
                <SelectItem key={opt} value={opt} className="min-h-10">
                  {t(`sortOptions.${opt}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <span className="text-xs text-muted-foreground">
            {t('compareHint')}
          </span>
          <Button
            type="button"
            variant="secondary"
            data-testid="compare-selected-btn"
            disabled={selectedIds.length < 2 || selectedIds.length > 3}
            onClick={() => setDrawerOpen(true)}
            className="min-h-11 w-full gap-2 px-4 text-xs font-semibold sm:w-auto sm:text-sm"
          >
            <Columns2Icon className="size-4" />
            <span>
              {t('compareSelectedButton', {
                count: fmtNum(selectedIds.length),
              })}
            </span>
          </Button>
        </div>
      </div>

      {sortedActiveBids.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="py-12 text-center">
            <p className="text-base font-bold text-foreground">
              {t('emptyActiveTitle')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
              {t('emptyActiveBody')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Comparison Table (sticky header) */}
          <div
            data-testid="bid-comparison-desktop"
            className="hidden overflow-x-auto rounded-2xl border border-border bg-card shadow-xs md:block"
          >
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 border-b border-border bg-muted/85 text-xs font-bold text-muted-foreground backdrop-blur-xs">
                <tr>
                  <th className="w-16 p-3.5">{t('tableHeaders.select')}</th>
                  <th className="p-3.5">{t('tableHeaders.agency')}</th>
                  <th className="p-3.5">{t('tableHeaders.price')}</th>
                  <th className="p-3.5">{t('tableHeaders.validity')}</th>
                  <th className="w-64 p-3.5">{t('tableHeaders.notes')}</th>
                  <th className="p-3.5 text-right">{t('tableHeaders.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedActiveBids.map((bid) => {
                  const isExpanded = Boolean(expandedIds[bid.id]);
                  const isSelected = selectedIds.includes(bid.id);
                  const noteVal = noteDrafts[bid.id] ?? bid.hostNotes;
                  const isSaved = Boolean(savedIndicatorById[bid.id]);

                  return (
                    <tr
                      key={bid.id}
                      data-testid={`bid-row-${bid.id}`}
                      className="align-top transition-colors hover:bg-muted/20"
                    >
                      <td className="p-3.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelected(bid.id)}
                          aria-label={t('selectForCompareAria', {
                            company: bid.company.companyName,
                          })}
                          data-testid={`compare-checkbox-${bid.id}`}
                          className="size-5 cursor-pointer rounded border-border accent-primary"
                        />
                      </td>

                      <td className="p-3.5">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {bid.company.slug ? (
                              <Link
                                href={`/companies/${bid.company.slug}`}
                                className="font-bold text-foreground hover:text-primary hover:underline"
                              >
                                {bid.company.companyName}
                              </Link>
                            ) : (
                              <span className="font-bold text-foreground">
                                {bid.company.companyName}
                              </span>
                            )}
                            <BidStatusBadge
                              status={bid.status}
                              validUntil={bid.validUntil}
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {bid.company.isVerified && (
                              <Badge variant="success" className="gap-1 text-[10px]">
                                <ShieldCheckIcon className="size-3" />
                                <span>{t('verifiedBadge')}</span>
                              </Badge>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <StarIcon className="size-3 fill-marigold text-marigold" />
                              {t('ratingEventsLabel', {
                                rating: fmtNum(bid.company.avgRating.toFixed(1)),
                                reviews: fmtNum(bid.company.reviewCount),
                                completed: fmtNum(bid.company.completedEventsCount),
                              })}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="p-3.5">
                        <div className="space-y-1">
                          <CurrencyDisplay
                            amount={bid.proposedAmount}
                            showDecimals={true}
                            className="text-base font-extrabold text-primary"
                          />
                          <div>{renderBudgetDeltaLabel(bid)}</div>
                        </div>
                      </td>

                      <td className="p-3.5">
                        <div className="space-y-1.5 text-xs text-muted-foreground">
                          <p>
                            {t('validUntilLabel', {
                              datetime: formatDhakaDateTime(
                                bid.validUntil,
                                locale
                              ),
                            })}
                          </p>
                          <p>
                            {t('lineItemsCount', {
                              count: fmtNum(bid.packageDetails.length),
                            })}
                          </p>
                          <button
                            type="button"
                            onClick={() => toggleExpanded(bid.id)}
                            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                          >
                            <span>
                              {isExpanded
                                ? t('toggleDetailsHide')
                                : t('toggleDetailsShow')}
                            </span>
                            {isExpanded ? (
                              <ChevronUpIcon className="size-3.5" />
                            ) : (
                              <ChevronDownIcon className="size-3.5" />
                            )}
                          </button>

                          {isExpanded && renderExpandedDetails(bid)}
                        </div>
                      </td>

                      <td className="p-3.5">
                        <div className="space-y-2">
                          <Textarea
                            rows={2}
                            maxLength={HOST_NOTES_MAX_LEN}
                            value={noteVal}
                            data-testid={`host-note-input-${bid.id}`}
                            onChange={(e) => {
                              setNoteDrafts((prev) => ({
                                ...prev,
                                [bid.id]: e.target.value,
                              }));
                              setSavedIndicatorById((prev) => ({
                                ...prev,
                                [bid.id]: false,
                              }));
                            }}
                            placeholder={t('hostNotesPlaceholder')}
                            className="min-h-16 bg-background text-xs"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-testid={`save-note-btn-${bid.id}`}
                              disabled={isPending}
                              onClick={() => handleSaveNote(bid.id)}
                              className="min-h-9 gap-1 px-3 text-xs"
                            >
                              <SaveIcon className="size-3" />
                              <span>{t('saveNoteButton')}</span>
                            </Button>
                            {isSaved && (
                              <Badge
                                variant="secondary"
                                data-testid={`note-saved-badge-${bid.id}`}
                                className="text-[10px]"
                              >
                                {t('noteSavedBadge')}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="p-3.5">
                        {(canShortlistOrReject ||
                          Boolean(conversationIdByCompanyId?.[bid.company.id])) && (
                          <div className="flex flex-col items-end gap-2">
                            {conversationIdByCompanyId?.[bid.company.id] && (
                              <OpenChatButton
                                conversationId={
                                  conversationIdByCompanyId[bid.company.id]!
                                }
                                testId={`open-chat-btn-${bid.company.id}`}
                                className="w-full justify-center"
                              />
                            )}
                            {canShortlistOrReject && bid.status === 'submitted' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-testid={`shortlist-btn-${bid.id}`}
                                disabled={isPending}
                                onClick={() =>
                                  handleDecision(bid.id, 'shortlisted')
                                }
                                className="min-h-11 w-full justify-center gap-1.5 px-3 text-xs font-semibold"
                              >
                                <CheckIcon className="size-3.5" />
                                <span>{t('shortlistButton')}</span>
                              </Button>
                            )}

                            {canShortlistOrReject && canMutate && (
                              <Button
                                type="button"
                                size="sm"
                                data-testid={`award-btn-${bid.id}`}
                                disabled={isPending}
                                onClick={() => setAwardTargetBid(bid)}
                                className="min-h-11 w-full justify-center gap-1.5 px-3 text-xs font-semibold"
                              >
                                <AwardIcon className="size-3.5" />
                                <span>{t('awardButton')}</span>
                              </Button>
                            )}

                            {canShortlistOrReject && (
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                data-testid={`reject-btn-${bid.id}`}
                                disabled={isPending}
                                onClick={() => handleDecision(bid.id, 'rejected')}
                                className="min-h-11 w-full justify-center gap-1.5 px-3 text-xs font-semibold"
                              >
                                <XCircleIcon className="size-3.5" />
                                <span>{t('rejectButton')}</span>
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Comparison Cards (< 768px) */}
          <div
            data-testid="bid-comparison-mobile"
            className="space-y-4 md:hidden"
          >
            {sortedActiveBids.map((bid) => {
              const isExpanded = Boolean(expandedIds[bid.id]);
              const isSelected = selectedIds.includes(bid.id);
              const noteVal = noteDrafts[bid.id] ?? bid.hostNotes;
              const isSaved = Boolean(savedIndicatorById[bid.id]);

              return (
                <Card
                  key={bid.id}
                  data-testid={`bid-mobile-card-${bid.id}`}
                  className="border-border bg-card shadow-xs"
                >
                  <CardHeader className="space-y-2 pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <CardTitle className="truncate text-base font-bold">
                          {bid.company.companyName}
                        </CardTitle>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {bid.company.isVerified && (
                            <Badge variant="success" className="gap-1 text-[10px]">
                              <ShieldCheckIcon className="size-3" />
                              <span>{t('verifiedBadge')}</span>
                            </Badge>
                          )}
                          <BidStatusBadge
                            status={bid.status}
                            validUntil={bid.validUntil}
                          />
                        </div>
                      </div>

                      <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg border border-border bg-background">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelected(bid.id)}
                          aria-label={t('selectForCompareAria', {
                            company: bid.company.companyName,
                          })}
                          className="size-5 accent-primary"
                        />
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <StarIcon className="size-3.5 fill-marigold text-marigold" />
                      <span>
                        {t('ratingEventsLabel', {
                          rating: fmtNum(bid.company.avgRating.toFixed(1)),
                          reviews: fmtNum(bid.company.reviewCount),
                          completed: fmtNum(bid.company.completedEventsCount),
                        })}
                      </span>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0 text-xs">
                    <div className="rounded-lg bg-primary/5 p-3">
                      <CurrencyDisplay
                        amount={bid.proposedAmount}
                        showDecimals={true}
                        className="text-lg font-extrabold text-primary"
                      />
                      <div className="mt-0.5">{renderBudgetDeltaLabel(bid)}</div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                      <span>
                        {t('validUntilLabel', {
                          datetime: formatDhakaDateTime(bid.validUntil, locale),
                        })}
                      </span>
                      <span>
                        {t('lineItemsCount', {
                          count: fmtNum(bid.packageDetails.length),
                        })}
                      </span>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleExpanded(bid.id)}
                      className="min-h-11 w-full justify-between px-3 text-xs font-semibold text-primary"
                    >
                      <span>
                        {isExpanded
                          ? t('toggleDetailsHide')
                          : t('toggleDetailsShow')}
                      </span>
                      {isExpanded ? (
                        <ChevronUpIcon className="size-4" />
                      ) : (
                        <ChevronDownIcon className="size-4" />
                      )}
                    </Button>

                    {isExpanded && renderExpandedDetails(bid)}

                    <div className="space-y-2 border-t border-border pt-3">
                      <p className="font-semibold text-foreground">
                        {t('hostNotesLabel')}
                      </p>
                      <Textarea
                        rows={2}
                        maxLength={HOST_NOTES_MAX_LEN}
                        value={noteVal}
                        onChange={(e) => {
                          setNoteDrafts((prev) => ({
                            ...prev,
                            [bid.id]: e.target.value,
                          }));
                          setSavedIndicatorById((prev) => ({
                            ...prev,
                            [bid.id]: false,
                          }));
                        }}
                        placeholder={t('hostNotesPlaceholder')}
                        className="bg-background text-xs"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleSaveNote(bid.id)}
                          className="min-h-11 gap-1.5 px-4 text-xs font-semibold"
                        >
                          {isPending ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <SaveIcon className="size-3.5" />
                          )}
                          <span>{t('saveNoteButton')}</span>
                        </Button>
                        {isSaved && (
                          <Badge variant="secondary" className="text-[10px]">
                            {t('noteSavedBadge')}
                          </Badge>
                        )}
                      </div>
                    </div>

                    {(canShortlistOrReject ||
                      Boolean(conversationIdByCompanyId?.[bid.company.id])) && (
                      <div className="grid gap-2 border-t border-border pt-3">
                        {conversationIdByCompanyId?.[bid.company.id] && (
                          <OpenChatButton
                            conversationId={
                              conversationIdByCompanyId[bid.company.id]!
                            }
                            testId={`open-chat-mobile-btn-${bid.company.id}`}
                            className="w-full justify-center"
                          />
                        )}
                        {canShortlistOrReject && bid.status === 'submitted' && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => handleDecision(bid.id, 'shortlisted')}
                            className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                          >
                            <CheckIcon className="size-4" />
                            <span>{t('shortlistButton')}</span>
                          </Button>
                        )}
                        {canShortlistOrReject && canMutate && (
                          <Button
                            type="button"
                            disabled={isPending}
                            onClick={() => setAwardTargetBid(bid)}
                            className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                          >
                            <AwardIcon className="size-4" />
                            <span>{t('awardButton')}</span>
                          </Button>
                        )}
                        {canShortlistOrReject && (
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={isPending}
                            onClick={() => handleDecision(bid.id, 'rejected')}
                            className="min-h-11 w-full gap-1.5 text-xs font-semibold"
                          >
                            <XCircleIcon className="size-4" />
                            <span>{t('rejectButton')}</span>
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* Collapsed "Other bids" section */}
      {otherBids.length > 0 && (
        <details
          data-testid="other-bids-section"
          className="rounded-2xl border border-border bg-card p-4 shadow-xs"
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-foreground">
            <span className="flex items-center gap-2">
              <FileTextIcon className="size-4 text-muted-foreground" />
              <span>
                {t('otherBidsTitle', { count: fmtNum(otherBids.length) })}
              </span>
            </span>
            <ChevronDownIcon className="size-4 text-muted-foreground" />
          </summary>

          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {otherBids.map((bid) => (
              <div
                key={bid.id}
                data-testid={`other-bid-row-${bid.id}`}
                className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-foreground">
                      {bid.company.companyName}
                    </span>
                    <BidStatusBadge
                      status={bid.status}
                      validUntil={bid.validUntil}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('validUntilLabel', {
                      datetime: formatDhakaDateTime(bid.validUntil, locale),
                    })}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {conversationIdByCompanyId?.[bid.company.id] && (
                    <OpenChatButton
                      conversationId={conversationIdByCompanyId[bid.company.id]!}
                      testId={`open-chat-other-btn-${bid.company.id}`}
                    />
                  )}
                  <CurrencyDisplay
                    amount={bid.proposedAmount}
                    showDecimals={true}
                    className="text-sm font-bold text-foreground"
                  />
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      <BidCompareDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        bids={selectedBids}
        budgetMin={event.budgetMin}
        budgetMax={event.budgetMax}
        canMutate={canMutate}
        isBusy={isPending}
        onShortlist={(bidId) => handleDecision(bidId, 'shortlisted')}
        onReject={(bidId) => handleDecision(bidId, 'rejected')}
        onAward={(bid) => setAwardTargetBid(bid)}
      />

      <AwardConfirmDialog
        open={Boolean(awardTargetBid)}
        onOpenChange={(open) => {
          if (!open) setAwardTargetBid(null);
        }}
        eventId={event.id}
        eventTitle={event.title}
        eventDate={event.eventDate}
        eventEndDate={event.eventEndDate}
        biddingDeadline={event.biddingDeadline}
        hostHasPhone={hostHasPhone}
        bid={awardTargetBid}
      />
    </div>
  );
}
