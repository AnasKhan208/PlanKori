'use client';

import { useMemo, useState } from 'react';
import {
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { reviseQuotation } from '@/features/rfq/actions';
import { useRfqValidationMessages } from '@/features/rfq/components/useRfqValidationMessages';
import {
  createReviseQuotationSchema,
  RFQ_LINE_ITEMS_MAX,
  type QuotationLineItem,
} from '@/features/rfq/schemas';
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

interface ReviseQuotationFormProps {
  quotationId: string;
  initialLineItems: readonly QuotationLineItem[];
  currentRevision: number;
}

export function ReviseQuotationForm({
  quotationId,
  initialLineItems,
  currentRevision,
}: ReviseQuotationFormProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('rfq.reviseForm');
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

  const [items, setItems] = useState<LineItemDraft[]>(() =>
    initialLineItems.length > 0
      ? initialLineItems.map((it) => ({
          title: it.title,
          description: it.description,
          quantity: String(it.quantity),
          unitPrice: String(it.unit_price),
        }))
      : [{ title: '', description: '', quantity: '1', unitPrice: '0' }]
  );
  const [note, setNote] = useState('');
  const [validDate, setValidDate] = useState(defaultParts.date);
  const [validTime, setValidTime] = useState(defaultParts.time);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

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

    const parsed = createReviseQuotationSchema(msgs).safeParse({
      quotationId,
      revisedAmount: computedTotal,
      lineItems: lineItemsPayload,
      note,
      validUntil: validUntilIso,
    });

    if (!parsed.success) {
      setErrorText(parsed.error.issues[0]?.message ?? t('validationFailed'));
      return;
    }

    setIsPending(true);
    try {
      const res = await reviseQuotation(parsed.data);
      if (!res.success) {
        toast.error(res.error.message);
        setErrorText(res.error.message);
        return;
      }
      toast.success(
        t('revisedToast', { rev: fmtNum(res.data.revisionNumber) })
      );
      setNote('');
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card
      data-testid="revise-quotation-card"
      className="border-primary/30 bg-card shadow-xs"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <RefreshCwIcon className="size-4 text-primary" />
          <span>
            {t('title', { nextRev: fmtNum(currentRevision + 1) })}
          </span>
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-sm font-bold">
              {t('lineItemsHeading', { count: fmtNum(items.length) })}
            </Label>
            <Button
              type="button"
              variant="outline"
              disabled={items.length >= RFQ_LINE_ITEMS_MAX}
              onClick={addItem}
              className="min-h-11 gap-1.5 px-3 text-xs font-semibold"
            >
              <PlusIcon className="size-4" />
              <span>{t('addLineItemButton')}</span>
            </Button>
          </div>

          <div className="space-y-3">
            {items.map((item, idx) => (
              <div
                key={idx}
                className="space-y-2.5 rounded-xl border border-border bg-background/60 p-3.5"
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
                      className="min-h-10 gap-1 px-2.5 text-xs text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                      <span>{t('removeLineItemButton')}</span>
                    </Button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-6">
                    <Label htmlFor={`rev-title-${idx}`}>
                      {t('itemTitleLabel')}
                    </Label>
                    <Input
                      id={`rev-title-${idx}`}
                      data-testid={`revise-item-title-${idx}`}
                      value={item.title}
                      onChange={(e) =>
                        updateItem(idx, { title: e.target.value })
                      }
                      maxLength={120}
                      className="min-h-11"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor={`rev-qty-${idx}`}>{t('itemQtyLabel')}</Label>
                    <Input
                      id={`rev-qty-${idx}`}
                      data-testid={`revise-item-qty-${idx}`}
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
                    <Label htmlFor={`rev-price-${idx}`}>
                      {t('itemUnitPriceLabel')}
                    </Label>
                    <Input
                      id={`rev-price-${idx}`}
                      data-testid={`revise-item-price-${idx}`}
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
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
            <span className="text-sm font-bold text-foreground">
              {t('computedTotalLabel')}
            </span>
            <CurrencyDisplay
              amount={computedTotal}
              showDecimals={true}
              data-testid="computed-revise-total"
              className="text-lg font-extrabold text-primary"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="revise-note">{t('noteLabel')}</Label>
            <Textarea
              id="revise-note"
              data-testid="revise-note-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={t('notePlaceholder')}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rev-valid-date">{t('validUntilDateLabel')}</Label>
              <Input
                id="rev-valid-date"
                type="date"
                value={validDate}
                onChange={(e) => setValidDate(e.target.value)}
                className="min-h-11 font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rev-valid-time">{t('validUntilTimeLabel')}</Label>
              <Input
                id="rev-valid-time"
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
            data-testid="submit-revise-quotation-btn"
            className="min-h-11 w-full gap-1.5 px-6 font-semibold sm:w-auto"
          >
            {isPending && <Loader2Icon className="size-4 animate-spin" />}
            <span>{t('submitButton')}</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
