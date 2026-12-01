'use client';

import { CheckIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { BD_DIVISIONS, BD_DIVISION_NAMES } from '@/lib/constants/bd-locations';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface ServiceAreasPickerProps {
  value: string[];
  onChange: (nextAreas: string[]) => void;
  disabled?: boolean;
  errorMessage?: string;
}

export function ServiceAreasPicker({
  value,
  onChange,
  disabled = false,
  errorMessage,
}: ServiceAreasPickerProps) {
  const locale = useLocale();
  const t = useTranslations('profiles.serviceAreas');

  function toggleDivision(divName: string) {
    if (value.includes(divName)) {
      onChange(value.filter((item) => item !== divName));
    } else {
      onChange([...value, divName]);
    }
  }

  const allSelected = value.length === BD_DIVISION_NAMES.length;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label className={errorMessage ? 'text-destructive' : undefined}>
          {t('label')}
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onChange(allSelected ? [] : [...BD_DIVISION_NAMES])
          }
          className="min-h-9 px-2.5 text-xs font-semibold text-primary"
        >
          {allSelected ? t('clearAll') : t('selectAll')}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">{t('hint')}</p>

      <div
        role="group"
        aria-label={t('label')}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {BD_DIVISIONS.map((div) => {
          const isChecked = value.includes(div.name_en);
          return (
            <button
              key={div.name_en}
              type="button"
              role="checkbox"
              aria-checked={isChecked}
              disabled={disabled}
              onClick={() => toggleDivision(div.name_en)}
              className={cn(
                'flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:text-sm',
                isChecked
                  ? 'border-primary bg-primary/10 font-semibold text-primary'
                  : 'border-border bg-card text-foreground hover:bg-muted/60',
                disabled && 'cursor-not-allowed opacity-60'
              )}
            >
              <span className="truncate">
                {locale === 'bn' ? div.name_bn : div.name_en}
              </span>
              {isChecked && <CheckIcon className="size-4 shrink-0" />}
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
