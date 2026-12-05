'use client';

import { useState } from 'react';
import { ArrowLeftRightIcon, Loader2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { counterQuotation } from '@/features/rfq/actions';
import { useRfqValidationMessages } from '@/features/rfq/components/useRfqValidationMessages';
import { createCounterQuotationSchema } from '@/features/rfq/schemas';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface CounterOfferFormProps {
  quotationId: string;
  currentAmount: number;
}

export function CounterOfferForm({
  quotationId,
  currentAmount,
}: CounterOfferFormProps) {
  const router = useRouter();
  const t = useTranslations('rfq.counterForm');
  const msgs = useRfqValidationMessages();

  const [counterAmount, setCounterAmount] = useState(
    String(Math.max(1, Math.round(currentAmount * 0.9)))
  );
  const [note, setNote] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldError(null);

    const parsed = createCounterQuotationSchema(msgs).safeParse({
      quotationId,
      counterAmount,
      note,
    });

    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? t('invalidInput'));
      return;
    }

    setIsPending(true);
    try {
      const res = await counterQuotation(parsed.data);
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('sentToast'));
      setNote('');
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card
      data-testid="counter-offer-card"
      className="border-border bg-card shadow-xs"
    >
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-bold">
          <ArrowLeftRightIcon className="size-4 text-primary" />
          <span>{t('title')}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="counter-amount">{t('amountLabel')}</Label>
            <Input
              id="counter-amount"
              data-testid="counter-amount-input"
              type="number"
              min="1"
              step="0.01"
              value={counterAmount}
              onChange={(e) => setCounterAmount(e.target.value)}
              className="min-h-11 font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="counter-note">{t('noteLabel')}</Label>
            <Textarea
              id="counter-note"
              data-testid="counter-note-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={t('notePlaceholder')}
            />
            <p className="text-[11px] text-muted-foreground">
              {t('redactionHint')}
            </p>
          </div>

          {fieldError && (
            <p className="text-xs font-medium text-destructive">{fieldError}</p>
          )}

          <Button
            type="submit"
            disabled={isPending}
            data-testid="submit-counter-btn"
            className="min-h-11 w-full gap-1.5 px-5 font-semibold sm:w-auto"
          >
            {isPending && <Loader2Icon className="size-4 animate-spin" />}
            <span>{t('submitButton')}</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
