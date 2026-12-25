import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface LedgerTotalCardItem {
  key: string;
  label: string;
  amount: number;
  hint?: string;
  tone?: 'default' | 'primary' | 'warning';
}

interface LedgerTotalsCardsProps {
  items: readonly LedgerTotalCardItem[];
}

export function LedgerTotalsCards({ items }: LedgerTotalsCardsProps) {
  return (
    <div
      data-testid="ledger-totals-cards"
      className={cn(
        'grid grid-cols-1 gap-4 sm:grid-cols-2',
        items.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
      )}
    >
      {items.map((item) => (
        <Card
          key={item.key}
          data-testid={`ledger-total-${item.key}`}
          className="border-border bg-card shadow-xs"
        >
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold">
              {item.label}
            </CardDescription>
            <CardTitle
              className={cn(
                'text-xl font-extrabold sm:text-2xl',
                item.tone === 'primary'
                  ? 'text-primary'
                  : item.tone === 'warning'
                    ? 'text-amber-700'
                    : 'text-foreground'
              )}
            >
              <CurrencyDisplay amount={item.amount} showDecimals={true} />
            </CardTitle>
          </CardHeader>
          {item.hint && (
            <CardContent className="pt-0 text-xs text-muted-foreground">
              {item.hint}
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}
