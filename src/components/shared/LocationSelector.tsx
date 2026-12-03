'use client';

import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  BD_DIVISIONS,
  getDistrictLabel,
  getDistrictsByDivision,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface LocationSelectorProps {
  division: string;
  district: string;
  onDivisionChange: (nextDivision: string) => void;
  onDistrictChange: (nextDistrict: string) => void;
  divisionError?: string;
  districtError?: string;
  disabled?: boolean;
  allowAll?: boolean;
  allDivisionsLabel?: string;
  allDistrictsLabel?: string;
}

const ALL_OPTION_SENTINEL = '__ALL__';

export function LocationSelector({
  division,
  district,
  onDivisionChange,
  onDistrictChange,
  divisionError,
  districtError,
  disabled = false,
  allowAll = false,
  allDivisionsLabel,
  allDistrictsLabel,
}: LocationSelectorProps) {
  const locale = useLocale();
  const t = useTranslations('profiles.location');
  const baseId = useId();
  const divisionTriggerId = `${baseId}-division`;
  const districtTriggerId = `${baseId}-district`;

  const availableDistricts = getDistrictsByDivision(division);

  function handleDivisionSelect(nextVal: string | null) {
    const resolved = !nextVal || nextVal === ALL_OPTION_SENTINEL ? '' : nextVal;
    if (resolved !== division) {
      onDivisionChange(resolved);
      onDistrictChange('');
    }
  }

  function handleDistrictSelect(nextVal: string | null) {
    const resolved = !nextVal || nextVal === ALL_OPTION_SENTINEL ? '' : nextVal;
    onDistrictChange(resolved);
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label
          htmlFor={divisionTriggerId}
          className={divisionError ? 'text-destructive' : undefined}
        >
          {t('divisionLabel')}
        </Label>
        <Select
          value={division || (allowAll ? ALL_OPTION_SENTINEL : null)}
          disabled={disabled}
          onValueChange={handleDivisionSelect}
        >
          <SelectTrigger
            id={divisionTriggerId}
            aria-invalid={Boolean(divisionError)}
            className="min-h-11 w-full bg-card"
          >
            <SelectValue placeholder={t('divisionPlaceholder')}>
              {division
                ? getDivisionLabel(division, locale)
                : allowAll
                  ? (allDivisionsLabel ?? t('divisionPlaceholder'))
                  : t('divisionPlaceholder')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowAll && (
              <SelectItem value={ALL_OPTION_SENTINEL} className="min-h-10">
                {allDivisionsLabel ?? t('divisionPlaceholder')}
              </SelectItem>
            )}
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
        {divisionError && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {divisionError}
          </p>
        )}
      </div>

      <div className="grid gap-2">
        <Label
          htmlFor={districtTriggerId}
          className={districtError ? 'text-destructive' : undefined}
        >
          {t('districtLabel')}
        </Label>
        <Select
          value={district || (allowAll && division ? ALL_OPTION_SENTINEL : null)}
          disabled={disabled || !division}
          onValueChange={handleDistrictSelect}
        >
          <SelectTrigger
            id={districtTriggerId}
            aria-invalid={Boolean(districtError)}
            className="min-h-11 w-full bg-card"
          >
            <SelectValue
              placeholder={
                division ? t('districtPlaceholder') : t('selectDivisionFirst')
              }
            >
              {district
                ? getDistrictLabel(district, locale)
                : division
                  ? allowAll
                    ? (allDistrictsLabel ?? t('districtPlaceholder'))
                    : t('districtPlaceholder')
                  : t('selectDivisionFirst')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowAll && division && (
              <SelectItem value={ALL_OPTION_SENTINEL} className="min-h-10">
                {allDistrictsLabel ?? t('districtPlaceholder')}
              </SelectItem>
            )}
            {availableDistricts.map((dist) => (
              <SelectItem
                key={dist.name_en}
                value={dist.name_en}
                className="min-h-10"
              >
                {locale === 'bn' ? dist.name_bn : dist.name_en}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {districtError && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {districtError}
          </p>
        )}
      </div>
    </div>
  );
}
