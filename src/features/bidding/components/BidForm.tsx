'use client';

import { useState, useTransition } from 'react';
import {
  InfoIcon,
  Loader2Icon,
  PlusIcon,
  SendIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { submitBid, updateBid } from '@/features/bidding/actions';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import { useBidValidationMessages } from '@/features/bidding/components/useBidValidationMessages';
import type {
  CompanyBidItem,
  CompanyQuotaSummary,
} from '@/features/bidding/queries';
import {
  BID_PACKAGE_MAX_ITEMS,
  BID_TIMELINE_MAX_ITEMS,
  computePackageSubtotal,
  createSubmitBidSchema,
  createUpdateBidSchema,
  roundBdt,
} from '@/features/bidding/schemas';
import { useRouter } from '@/i18n/navigation';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  isoToDhakaDateTimeParts,
} from '@/lib/utils/date';
import { redactContactInfo } from '@/lib/utils/sanitize';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface LineItemDraft {
  id: string;
  title: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

interface TimelineDraft {
  id: string;
  title: string;
  dueDate: string;
  notes: string;
}

interface BidFormProps {
  mode: 'create' | 'edit';
  eventId: string;
  eventDate: string;
  biddingDeadline: string;
  budgetMin: number;
  budgetMax: number;
  quota: CompanyQuotaSummary;
  initialBid?: CompanyBidItem | null;
  onCancelEdit?: () => void;
  onSaved?: () => void;
}

function makeDraftKey(prefix: string, idx: number): string {
  return `${prefix}-${idx}-${Math.random().toString(36).slice(2, 8)}`;
}

export function BidForm({
  mode,
  eventId,
  eventDate,
  biddingDeadline,
  budgetMin,
  budgetMax,
  initialBid,
  onCancelEdit,
  onSaved,
}: BidFormProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bidding.form');
  const validationMsgs = useBidValidationMessages();

  const [isPending, startTransition] = useTransition();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const initialPackageItems: LineItemDraft[] =
    initialBid && initialBid.packageDetails.length > 0
      ? initialBid.packageDetails.map((item, idx) => ({
          id: makeDraftKey('pkg', idx),
          title: item.title,
          description: item.description,
          quantity: String(item.quantity),
          unitPrice: String(item.unit_price),
        }))
      : [
          {
            id: 'pkg-0',
            title: '',
            description: '',
            quantity: '1',
            unitPrice: String(budgetMin > 0 ? budgetMin : 100000),
          },
        ];

  const initialTimelineItems: TimelineDraft[] =
    initialBid && initialBid.proposedTimeline.length > 0
      ? initialBid.proposedTimeline.map((item, idx) => ({
          id: makeDraftKey('tl', idx),
          title: item.title,
          dueDate: item.due_date ?? '',
          notes: item.notes,
        }))
      : [];

  const defaultValidUntilIso =
    initialBid?.validUntil ??
    getSuggestedBidValidUntilIso(biddingDeadline, eventDate);
  const validUntilParts = isoToDhakaDateTimeParts(defaultValidUntilIso);

  const [packageItems, setPackageItems] =
    useState<LineItemDraft[]>(initialPackageItems);
  const [timelineItems, setTimelineItems] =
    useState<TimelineDraft[]>(initialTimelineItems);
  const [proposedAmount, setProposedAmount] = useState<string>(() => {
    if (initialBid) return String(initialBid.proposedAmount);
    return String(budgetMin > 0 ? budgetMin : 100000);
  });
  const [amountManuallyEdited, setAmountManuallyEdited] = useState<boolean>(
    () => {
      if (!initialBid) return false;
      const sub = computePackageSubtotal(initialBid.packageDetails);
      return Math.abs(sub - initialBid.proposedAmount) > 0.01;
    }
  );
  const [coverLetter, setCoverLetter] = useState<string>(
    initialBid?.coverLetter ?? ''
  );
  const [validUntilDate, setValidUntilDate] = useState<string>(
    validUntilParts?.date ?? eventDate
  );
  const [validUntilTime, setValidUntilTime] = useState<string>(
    validUntilParts?.time ?? '18:00'
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const numericPackageItems = packageItems.map((row) => ({
    quantity: Number(row.quantity) || 0,
    unit_price: Number(row.unitPrice) || 0,
  }));
  const packageSubtotal = computePackageSubtotal(numericPackageItems);
  const parsedProposedAmount = Number(proposedAmount);
  const amountDiffersFromSubtotal =
    Number.isFinite(parsedProposedAmount) &&
    Math.abs(roundBdt(parsedProposedAmount) - packageSubtotal) > 0.01;

  const hasContactInfoDetected =
    redactContactInfo(coverLetter).wasRedacted ||
    packageItems.some(
      (i) =>
        redactContactInfo(i.title).wasRedacted ||
        redactContactInfo(i.description).wasRedacted
    ) ||
    timelineItems.some(
      (i) =>
        redactContactInfo(i.title).wasRedacted ||
        redactContactInfo(i.notes).wasRedacted
    );

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function syncSubtotalToProposedAmount(nextItems: LineItemDraft[]) {
    if (!amountManuallyEdited) {
      const nextSub = computePackageSubtotal(
        nextItems.map((row) => ({
          quantity: Number(row.quantity) || 0,
          unit_price: Number(row.unitPrice) || 0,
        }))
      );
      if (nextSub > 0) {
        setProposedAmount(String(nextSub));
      }
    }
  }

  function handlePackageItemChange(
    id: string,
    field: keyof Omit<LineItemDraft, 'id'>,
    value: string
  ) {
    const next = packageItems.map((item) =>
      item.id === id ? { ...item, [field]: value } : item
    );
    setPackageItems(next);
    if (field === 'quantity' || field === 'unitPrice') {
      syncSubtotalToProposedAmount(next);
    }
  }

  function handleAddPackageItem() {
    if (packageItems.length >= BID_PACKAGE_MAX_ITEMS) return;
    const next = [
      ...packageItems,
      {
        id: makeDraftKey('pkg', packageItems.length),
        title: '',
        description: '',
        quantity: '1',
        unitPrice: '0',
      },
    ];
    setPackageItems(next);
  }

  function handleRemovePackageItem(id: string) {
    if (packageItems.length <= 1) return;
    const next = packageItems.filter((item) => item.id !== id);
    setPackageItems(next);
    syncSubtotalToProposedAmount(next);
  }

  function handleAddTimelineItem() {
    if (timelineItems.length >= BID_TIMELINE_MAX_ITEMS) return;
    setTimelineItems([
      ...timelineItems,
      {
        id: makeDraftKey('tl', timelineItems.length),
        title: '',
        dueDate: '',
        notes: '',
      },
    ]);
  }

  function handleTimelineChange(
    id: string,
    field: keyof Omit<TimelineDraft, 'id'>,
    value: string
  ) {
    setTimelineItems(
      timelineItems.map((item) =>
        item.id === id ? { ...item, [field]: value } : item
      )
    );
  }

  function handleRemoveTimelineItem(id: string) {
    setTimelineItems(timelineItems.filter((item) => item.id !== id));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const validUntilIso =
      dhakaLocalDateTimeToIso(validUntilDate, validUntilTime) ?? '';

    const rawPayload = {
      proposedAmount: proposedAmount.trim(),
      coverLetter,
      packageDetails: packageItems.map((item) => ({
        title: item.title,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unitPrice,
      })),
      proposedTimeline: timelineItems.map((item) => ({
        title: item.title,
        due_date: item.dueDate || null,
        notes: item.notes,
      })),
      validUntil: validUntilIso,
    };

    const bounds = { biddingDeadline, eventDate };

    if (mode === 'edit' && initialBid) {
      const parsed = createUpdateBidSchema(validationMsgs, bounds).safeParse({
        ...rawPayload,
        bidId: initialBid.id,
      });

      if (!parsed.success) {
        const errs: Record<string, string[]> = {};
        for (const issue of parsed.error.issues) {
          const key = issue.path.map(String).join('.') || 'form';
          errs[key] = [...(errs[key] ?? []), issue.message];
        }
        setFieldErrors(errs);
        setFormError(parsed.error.issues[0]?.message ?? t('validationSummary'));
        return;
      }

      startTransition(async () => {
        const res = await updateBid({
          bidId: initialBid.id,
          proposedAmount: parsed.data.proposedAmount,
          coverLetter: parsed.data.coverLetter,
          packageDetails: parsed.data.packageDetails,
          proposedTimeline: parsed.data.proposedTimeline,
          validUntil: parsed.data.validUntil,
        });

        if (!res.success) {
          setFormError(res.error.message);
          if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
          toast.error(res.error.message);
          return;
        }

        toast.success(t('updatedToast'));
        onSaved?.();
        router.refresh();
      });
      return;
    }

    const parsed = createSubmitBidSchema(validationMsgs, bounds).safeParse({
      ...rawPayload,
      eventId,
    });

    if (!parsed.success) {
      const errs: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.map(String).join('.') || 'form';
        errs[key] = [...(errs[key] ?? []), issue.message];
      }
      setFieldErrors(errs);
      setFormError(parsed.error.issues[0]?.message ?? t('validationSummary'));
      return;
    }

    startTransition(async () => {
      const res = await submitBid({
        eventId,
        proposedAmount: parsed.data.proposedAmount,
        coverLetter: parsed.data.coverLetter,
        packageDetails: parsed.data.packageDetails,
        proposedTimeline: parsed.data.proposedTimeline,
        validUntil: parsed.data.validUntil,
      });

      if (!res.success) {
        if (
          res.error.code === 'SUBSCRIPTION_REQUIRED' ||
          res.error.code === 'QUOTA_EXCEEDED'
        ) {
          setUpgradeOpen(true);
        }
        setFormError(res.error.message);
        if (res.error.fieldErrors) setFieldErrors(res.error.fieldErrors);
        toast.error(res.error.message);
        return;
      }

      toast.success(t('submittedToast'));
      onSaved?.();
      router.refresh();
    });
  }

  return (
    <>
      <Card data-testid="bid-form-card" className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1.5">
          <CardTitle className="text-lg font-extrabold text-foreground sm:text-xl">
            {mode === 'edit' ? t('editTitle') : t('createTitle')}
          </CardTitle>
          <CardDescription>
            {t('subtitle', {
              range: `${fmtNum(budgetMin)} – ${fmtNum(budgetMax)}`,
            })}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-6">
            <Alert>
              <ShieldAlertIcon className="size-4 text-marigold" />
              <AlertTitle>{t('antiCircumventionTitle')}</AlertTitle>
              <AlertDescription>{t('antiCircumventionBody')}</AlertDescription>
            </Alert>

            {hasContactInfoDetected && (
              <Alert variant="destructive" data-testid="redaction-preview-warning">
                <InfoIcon className="size-4" />
                <AlertDescription>{t('contactDetectedPreview')}</AlertDescription>
              </Alert>
            )}

            {/* Package Line Items */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-foreground">
                    {t('packageSectionTitle')}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {t('packageSectionHint')}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    isPending || packageItems.length >= BID_PACKAGE_MAX_ITEMS
                  }
                  onClick={handleAddPackageItem}
                  className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold"
                >
                  <PlusIcon className="size-4" />
                  <span>{t('addLineItemButton')}</span>
                </Button>
              </div>

              <div className="space-y-3">
                {packageItems.map((item, idx) => {
                  const rowTotal = roundBdt(
                    (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)
                  );
                  const titleErr = fieldErrors[`packageDetails.${idx}.title`]?.[0];
                  const qtyErr =
                    fieldErrors[`packageDetails.${idx}.quantity`]?.[0];
                  const priceErr =
                    fieldErrors[`packageDetails.${idx}.unit_price`]?.[0];

                  return (
                    <div
                      key={item.id}
                      data-testid={`package-item-row-${idx}`}
                      className="space-y-3 rounded-xl border border-border bg-background/60 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-muted-foreground">
                          {t('lineItemLabel', { number: fmtNum(idx + 1) })}
                        </span>
                        {packageItems.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={isPending}
                            onClick={() => handleRemovePackageItem(item.id)}
                            aria-label={t('removeLineItemAria', {
                              number: fmtNum(idx + 1),
                            })}
                            className="min-h-11 gap-1 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2Icon className="size-4" />
                            <span>{t('removeButton')}</span>
                          </Button>
                        )}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="grid gap-1.5 sm:col-span-2">
                          <Label htmlFor={`pkg-title-${idx}`}>
                            {t('itemTitleLabel')}
                          </Label>
                          <Input
                            id={`pkg-title-${idx}`}
                            value={item.title}
                            onChange={(e) =>
                              handlePackageItemChange(
                                item.id,
                                'title',
                                e.target.value
                              )
                            }
                            placeholder={t('itemTitlePlaceholder')}
                            disabled={isPending}
                            aria-invalid={Boolean(titleErr)}
                            className="min-h-11 bg-card"
                          />
                          {titleErr && (
                            <p className="text-xs font-medium text-destructive">
                              {titleErr}
                            </p>
                          )}
                        </div>

                        <div className="grid gap-1.5 sm:col-span-2">
                          <Label htmlFor={`pkg-desc-${idx}`}>
                            {t('itemDescLabel')}
                          </Label>
                          <Input
                            id={`pkg-desc-${idx}`}
                            value={item.description}
                            onChange={(e) =>
                              handlePackageItemChange(
                                item.id,
                                'description',
                                e.target.value
                              )
                            }
                            placeholder={t('itemDescPlaceholder')}
                            disabled={isPending}
                            className="min-h-11 bg-card"
                          />
                        </div>

                        <div className="grid gap-1.5">
                          <Label htmlFor={`pkg-qty-${idx}`}>
                            {t('itemQtyLabel')}
                          </Label>
                          <Input
                            id={`pkg-qty-${idx}`}
                            type="number"
                            min={1}
                            max={10000}
                            step={1}
                            value={item.quantity}
                            onChange={(e) =>
                              handlePackageItemChange(
                                item.id,
                                'quantity',
                                e.target.value
                              )
                            }
                            disabled={isPending}
                            aria-invalid={Boolean(qtyErr)}
                            className="min-h-11 bg-card font-mono"
                          />
                          {qtyErr && (
                            <p className="text-xs font-medium text-destructive">
                              {qtyErr}
                            </p>
                          )}
                        </div>

                        <div className="grid gap-1.5">
                          <Label htmlFor={`pkg-price-${idx}`}>
                            {t('itemUnitPriceLabel')}
                          </Label>
                          <Input
                            id={`pkg-price-${idx}`}
                            type="number"
                            min={0}
                            step="0.01"
                            value={item.unitPrice}
                            onChange={(e) =>
                              handlePackageItemChange(
                                item.id,
                                'unitPrice',
                                e.target.value
                              )
                            }
                            disabled={isPending}
                            aria-invalid={Boolean(priceErr)}
                            className="min-h-11 bg-card font-mono"
                          />
                          {priceErr && (
                            <p className="text-xs font-medium text-destructive">
                              {priceErr}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
                        <span>{t('lineTotalLabel')}:</span>
                        <CurrencyDisplay
                          amount={rowTotal}
                          className="font-bold text-foreground"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
                <span className="text-xs font-semibold text-foreground sm:text-sm">
                  {t('packageSubtotalLabel')}
                </span>
                <CurrencyDisplay
                  amount={packageSubtotal}
                  className="text-base font-extrabold text-primary"
                />
              </div>
            </div>

            {/* Proposed Total Amount */}
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="bid-proposed-amount">
                  {t('proposedAmountLabel')}
                </Label>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t('hostBudgetHint')}:</span>
                  <CurrencyDisplay minAmount={budgetMin} maxAmount={budgetMax} />
                </div>
              </div>
              <Input
                id="bid-proposed-amount"
                type="number"
                min={1}
                step="0.01"
                value={proposedAmount}
                onChange={(e) => {
                  setAmountManuallyEdited(true);
                  setProposedAmount(e.target.value);
                }}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.proposedAmount)}
                className="min-h-11 bg-background font-mono text-base font-bold"
              />
              {fieldErrors.proposedAmount?.[0] && (
                <p className="text-xs font-medium text-destructive">
                  {fieldErrors.proposedAmount[0]}
                </p>
              )}
              {amountDiffersFromSubtotal && (
                <p className="text-xs font-medium text-marigold">
                  {t('subtotalDifferenceHint')}
                </p>
              )}
            </div>

            {/* Cover Letter */}
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="bid-cover-letter">{t('coverLetterLabel')}</Label>
                <span className="font-mono text-xs text-muted-foreground">
                  {fmtNum(coverLetter.trim().length)} / {fmtNum(3000)}
                </span>
              </div>
              <Textarea
                id="bid-cover-letter"
                rows={5}
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                placeholder={t('coverLetterPlaceholder')}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.coverLetter)}
                className="bg-background"
              />
              {fieldErrors.coverLetter?.[0] && (
                <p className="text-xs font-medium text-destructive">
                  {fieldErrors.coverLetter[0]}
                </p>
              )}
            </div>

            {/* Proposed Timeline (Optional 0-15) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-foreground">
                    {t('timelineSectionTitle')}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {t('timelineSectionHint')}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    isPending || timelineItems.length >= BID_TIMELINE_MAX_ITEMS
                  }
                  onClick={handleAddTimelineItem}
                  className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold"
                >
                  <PlusIcon className="size-4" />
                  <span>{t('addTimelineButton')}</span>
                </Button>
              </div>

              {timelineItems.map((item, idx) => (
                <div
                  key={item.id}
                  className="space-y-3 rounded-xl border border-border bg-background/60 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-muted-foreground">
                      {t('timelineItemLabel', { number: fmtNum(idx + 1) })}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={isPending}
                      onClick={() => handleRemoveTimelineItem(item.id)}
                      className="min-h-11 gap-1 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2Icon className="size-4" />
                      <span>{t('removeButton')}</span>
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor={`tl-title-${idx}`}>
                        {t('timelineTitleLabel')}
                      </Label>
                      <Input
                        id={`tl-title-${idx}`}
                        value={item.title}
                        onChange={(e) =>
                          handleTimelineChange(item.id, 'title', e.target.value)
                        }
                        placeholder={t('timelineTitlePlaceholder')}
                        disabled={isPending}
                        className="min-h-11 bg-card"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor={`tl-date-${idx}`}>
                        {t('timelineDueDateLabel')}
                      </Label>
                      <Input
                        id={`tl-date-${idx}`}
                        type="date"
                        value={item.dueDate}
                        onChange={(e) =>
                          handleTimelineChange(item.id, 'dueDate', e.target.value)
                        }
                        disabled={isPending}
                        className="min-h-11 bg-card"
                      />
                    </div>
                    <div className="grid gap-1.5 sm:col-span-2">
                      <Label htmlFor={`tl-notes-${idx}`}>
                        {t('timelineNotesLabel')}
                      </Label>
                      <Input
                        id={`tl-notes-${idx}`}
                        value={item.notes}
                        onChange={(e) =>
                          handleTimelineChange(item.id, 'notes', e.target.value)
                        }
                        placeholder={t('timelineNotesPlaceholder')}
                        disabled={isPending}
                        className="min-h-11 bg-card"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Valid Until (Asia/Dhaka) */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="bid-valid-until-date">
                  {t('validUntilDateLabel')}
                </Label>
                <Input
                  id="bid-valid-until-date"
                  type="date"
                  value={validUntilDate}
                  onChange={(e) => setValidUntilDate(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.validUntil)}
                  className="min-h-11 bg-background"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bid-valid-until-time">
                  {t('validUntilTimeLabel')}
                </Label>
                <Input
                  id="bid-valid-until-time"
                  type="time"
                  value={validUntilTime}
                  onChange={(e) => setValidUntilTime(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.validUntil)}
                  className="min-h-11 bg-background"
                />
              </div>
              {fieldErrors.validUntil?.[0] && (
                <p className="text-xs font-medium text-destructive sm:col-span-2">
                  {fieldErrors.validUntil[0]}
                </p>
              )}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {t('validUntilHint')}
              </p>
            </div>

            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border bg-muted/20 p-4">
            {mode === 'edit' && onCancelEdit && (
              <Button
                type="button"
                variant="outline"
                disabled={isPending}
                onClick={onCancelEdit}
                className="min-h-11 px-4 text-sm font-semibold"
              >
                {t('cancelEditButton')}
              </Button>
            )}
            <Button
              type="submit"
              disabled={isPending}
              className="min-h-11 w-full gap-2 px-5 text-sm font-semibold sm:w-auto"
            >
              {isPending ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <SendIcon className="size-4" />
              )}
              <span>
                {mode === 'edit' ? t('saveChangesButton') : t('submitBidButton')}
              </span>
            </Button>
          </CardFooter>
        </form>
      </Card>

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="company"
        reason="companyBid"
      />
    </>
  );
}
