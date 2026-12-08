'use client';

import { CreditCardIcon, Loader2Icon, SmartphoneIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CheckoutGateway } from '@/lib/payments/helpers';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface GatewayButtonProps {
  gateway: CheckoutGateway;
  loading?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onClick: () => void;
  className?: string;
  'data-testid'?: string;
}

export function GatewayButton({
  gateway,
  loading = false,
  disabled = false,
  selected = false,
  onClick,
  className,
  'data-testid': testId,
}: GatewayButtonProps) {
  const t = useTranslations('payments.gateways');
  const isBkash = gateway === 'bkash';

  return (
    <Button
      type="button"
      variant={selected ? 'default' : 'outline'}
      disabled={disabled || loading}
      onClick={onClick}
      data-testid={testId ?? `gateway-btn-${gateway}`}
      className={cn(
        'min-h-11 w-full justify-between gap-3 px-4 py-3 text-left font-semibold',
        selected && 'ring-2 ring-primary/30',
        className
      )}
    >
      <span className="flex items-center gap-2.5">
        {loading ? (
          <Loader2Icon className="size-4 shrink-0 animate-spin" />
        ) : isBkash ? (
          <SmartphoneIcon className="size-4 shrink-0 text-pink-600" />
        ) : (
          <CreditCardIcon className="size-4 shrink-0 text-primary" />
        )}
        <span className="flex flex-col">
          <span className="text-sm font-bold leading-tight">
            {t(`${gateway}.name`)}
          </span>
          <span className="text-[11px] font-normal text-muted-foreground">
            {t(`${gateway}.subtitle`)}
          </span>
        </span>
      </span>
      <span className="text-xs font-semibold text-primary">
        {loading ? t('redirecting') : t('select')}
      </span>
    </Button>
  );
}
