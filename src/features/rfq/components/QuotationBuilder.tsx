'use client';

import { useMemo, useState } from 'react';
import {
  FileSpreadsheetIcon,
  InfoIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { submitQuotation } from '@/features/rfq/actions';
import { useRfqValidationMessages } from '@/features/rfq/components/useRfqValidationMessages';
import type { VendorQuotationQuotaSummary } from '@/features/rfq/queries';
import {
  createSubmitQuotationSchema,
  RFQ_LINE_ITEMS_MAX,
  type QuotationLineItem,
} from '@/features/rfq/schemas';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import { useRouter } from '@/i18n/navigation';
import { calculateLineItemsTotal, toBengaliDigits } from '@/lib/utils/currency';
import {
  dhakaLocalDateTimeToIso,
  getQuotationValidUntilBounds,
  isoToDhakaDateTimeParts,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface LineItemDraft {
  title: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

interface QuotationBuilderProps {
  rfqId: string;
  rfqTitle: string;
  defaultGuestCount: number;
  quota: VendorQuotationQuotaSummary;
}

export function QuotationBuilder({
  rfqId,
  rfqTitle,
  defaultGuestCount,
}: QuotationBuilderProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('rfq.quotationBuilder');
  const msgs = useRfqValidationMessages();

  const initialBounds = useMemo(() => getQuotationValidUntilBounds(), []);
  const defaultParts = useMemo(
    () =>
      isoToDhakaDateTimeParts(initialBounds.defaultIso) ?? {
        date: '',
        time: '18:00',
      },
    [initialBounds.defaultIso]
  );

  const [items, setItems] = useState<LineItemDraft[]>([
    {
      title: rfqTitle.slice(0, 120),
      description: '',
      quantity: String(Math.max(1, Math.min(10000, defaultGuestCount))),
      unitPrice: '500',
    },
  ]);
  const [inclusions, setInclusions] = useState('');
  const [exclusions, setExclusions] = useState('');
  const [terms, setTerms] = useState('');
  const [validDate, setValidDate] = useState(defaultParts.date);
  const [validTime, setValidTime] = useState(defaultParts.time);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const parsedItemsForSubtotal = useMemo(
    () =>
      items.map((item) => ({
        quantity: Number.parseInt(item.quantity, 10) || 0,
        unit_price: Number.parseFloat(item.unitPrice) || 0,
      })),
    [items]
  );

  const computedTotal = useMemo(
    () => calculateLineItemsTotal(parsedItemsForSubtotal),
    [parsedItemsForSubtotal]
  );

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function addItem() {
    if (items.length >= RFQ_LINE_ITEMS_MAX) return;
    setItems((prev) => [
      ...prev,
      { title: '', description: '', quantity: '1', unitPrice: '0' },
    ]);
  }

  function removeItem(index: number) {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function updateItem(index: number, patch: Partial<LineItemDraft>) {
    setItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorText(null);

    const validUntilIso = dhakaLocalDateTimeToIso(validDate, validTime);
    if (!validUntilIso) {
      setErrorText(msgs.validUntilInvalid);
      return;
    }

    const lineItemsPayload: QuotationLineItem[] = items.map((item) => ({
      title: item.title.trim(),
      description: item.description.trim(),
      quantity: Number(item.quantity),
      unit_price: Number(item.unitPrice),
    }));

    const payload = {
      rfqId,
      quotedAmount: computedTotal,
      lineItems: lineItemsPayload,
      inclusions,
      exclusions,
      termsAndConditions: terms,
      validUntil: validUntilIso,
    };

    const parsed = createSubmitQuotationSchema(msgs).safeParse(payload);
    if (!parsed.success) {
      setErrorText(parsed.error.issues[0]?.message ?? t('validationFailed'));
      return;
    }

    setIsPending(true);
    try {
      const res = await submitQuotation(parsed.data);
      if (!res.success) {
        if (
          res.error.code === 'SUBSCRIPTION_REQUIRED' ||
          res.error.code === 'QUOTA_EXCEEDED'
        ) {
          setUpgradeOpen(true);
        }
        toast.error(res.error.message);
        setErrorText(res.error.message);
        return;
      }
      toast.success(t('submittedToast'));
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <>
      <Card
        data-testid="quotation-builder-card"
        className="border-border bg-card shadow-xs"
      >
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
            <FileSpreadsheetIcon className="size-5 text-primary" />
            <span>{t('title')}</span>
          </CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{t('redactionNotice')}</span>
            </div>

            {/* Line Items Repeater */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-sm font-bold">
                  {t('lineItemsHeading', { count: fmtNum(items.length) })}
                </Label>
                <Button
                  type="button"
                  variant="outline"
                  disabled={items.length >= RFQ_LINE_ITEMS_MAX}
                  onClick={addItem}
                  data-testid="add-line-item-btn"
                  className="min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm"
                >
                  <PlusIcon className="size-4" />
                  <span>{t('addLineItemButton')}</span>
                </Button>
              </div>

              <div className="space-y-3">
                {items.map((item, idx) => {
                  const rowSubtotal = calculateLineItemsTotal([
                    {
                      quantity: Number.parseInt(item.quantity, 10) || 0,
                      unit_price: Number.parseFloat(item.unitPrice) || 0,
                    },
                  ]);
                  return (
                    <div
                      key={idx}
                      data-testid={`quote-line-item-${idx}`}
                      className="space-y-3 rounded-xl border border-border bg-background/60 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-muted-foreground">
                          #{fmtNum(idx + 1)}
                        </span>
                        {items.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removeItem(idx)}
                            className="min-h-10 gap-1 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            <span>{t('removeLineItemButton')}</span>
                          </Button>
                        )}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-12">
                        <div className="space-y-1.5 sm:col-span-6">
                          <Label htmlFor={`item-title-${idx}`}>
                            {t('itemTitleLabel')}
                          </Label>
                          <Input
                            id={`item-title-${idx}`}
                            data-testid={`line-item-title-${idx}`}
                            value={item.title}
                            onChange={(e) =>
                              updateItem(idx, { title: e.target.value })
                            }
                            maxLength={120}
                            placeholder={t('itemTitlePlaceholder')}
                            className="min-h-11"
                          />
                        </div>

                        <div className="space-y-1.5 sm:col-span-3">
                          <Label htmlFor={`item-qty-${idx}`}>
                            {t('itemQtyLabel')}
                          </Label>
                          <Input
                            id={`item-qty-${idx}`}
                            data-testid={`line-item-qty-${idx}`}
                            type="number"
                            min="1"
                            max="10000"
                            step="1"
                            value={item.quantity}
                            onChange={(e) =>
                              updateItem(idx, { quantity: e.target.value })
                            }
                            className="min-h-11 font-mono"
                          />
                        </div>

                        <div className="space-y-1.5 sm:col-span-3">
                          <Label htmlFor={`item-price-${idx}`}>
                            {t('itemUnitPriceLabel')}
                          </Label>
                          <Input
                            id={`item-price-${idx}`}
                            data-testid={`line-item-price-${idx}`}
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.unitPrice}
                            onChange={(e) =>
                              updateItem(idx, { unitPrice: e.target.value })
                            }
                            className="min-h-11 font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
                        <div className="space-y-1.5 sm:col-span-9">
                          <Label htmlFor={`item-desc-${idx}`}>
                            {t('itemDescLabel')}
                          </Label>
                          <Input
                            id={`item-desc-${idx}`}
                            data-testid={`line-item-desc-${idx}`}
                            value={item.description}
                            onChange={(e) =>
                              updateItem(idx, { description: e.target.value })
                            }
                            maxLength={500}
                            placeholder={t('itemDescPlaceholder')}
                            className="min-h-11"
                          />
                        </div>

                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2.5 sm:col-span-3">
                          <span className="text-xs text-muted-foreground">
                            {t('rowSubtotalLabel')}
                          </span>
                          <CurrencyDisplay
                            amount={rowSubtotal}
                            showDecimals={true}
                            className="text-sm font-bold text-foreground"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Read-Only Computed Total */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 p-4">
              <div>
                <p className="text-sm font-bold text-foreground">
                  {t('computedTotalLabel')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('computedTotalHint')}
                </p>
              </div>
              <CurrencyDisplay
                amount={computedTotal}
                showDecimals={true}
                data-testid="computed-quotation-total"
                className="text-xl font-extrabold text-primary"
              />
            </div>

            {/* Inclusions, Exclusions, Terms */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="quote-inclusions">{t('inclusionsLabel')}</Label>
                <Textarea
                  id="quote-inclusions"
                  data-testid="quote-inclusions-input"
                  value={inclusions}
                  onChange={(e) => setInclusions(e.target.value)}
                  maxLength={2000}
                  rows={3}
                  placeholder={t('inclusionsPlaceholder')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="quote-exclusions">{t('exclusionsLabel')}</Label>
                <Textarea
                  id="quote-exclusions"
                  data-testid="quote-exclusions-input"
                  value={exclusions}
                  onChange={(e) => setExclusions(e.target.value)}
                  maxLength={2000}
                  rows={3}
                  placeholder={t('exclusionsPlaceholder')}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="quote-terms">{t('termsLabel')}</Label>
              <Textarea
                id="quote-terms"
                data-testid="quote-terms-input"
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                maxLength={3000}
                rows={3}
                placeholder={t('termsPlaceholder')}
              />
            </div>

            {/* Valid Until (Asia/Dhaka) */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="quote-valid-date">
                  {t('validUntilDateLabel')}
                </Label>
                <Input
                  id="quote-valid-date"
                  type="date"
                  value={validDate}
                  onChange={(e) => setValidDate(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="quote-valid-time">
                  {t('validUntilTimeLabel')}
                </Label>
                <Input
                  id="quote-valid-time"
                  type="time"
                  value={validTime}
                  onChange={(e) => setValidTime(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
            </div>

            {errorText && (
              <p className="text-xs font-medium text-destructive">{errorText}</p>
            )}

            <Button
              type="submit"
              disabled={isPending}
              data-testid="submit-quotation-btn"
              className="min-h-11 w-full gap-1.5 px-6 font-semibold sm:w-auto"
            >
              {isPending && <Loader2Icon className="size-4 animate-spin" />}
              <span>{t('submitButton')}</span>
            </Button>
          </form>
        </CardContent>
      </Card>

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="vendor"
        reason="vendorQuote"
      />
    </>
  );
}
