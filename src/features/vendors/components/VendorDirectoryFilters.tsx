'use client';

import { useState, useTransition } from 'react';
import { SearchIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { VendorCategoryItem } from '@/features/vendors/queries';
import {
  PRICING_UNITS,
  VENDOR_DIRECTORY_SORTS,
  type ParsedVendorDirectorySearchParams,
  type VendorDirectorySort,
} from '@/features/vendors/schemas';
import { useRouter } from '@/i18n/navigation';
import { LocationSelector } from '@/components/shared/LocationSelector';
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
import type { PricingUnit } from '@/lib/supabase/database.types';

interface VendorDirectoryFiltersProps {
  initialFilters: ParsedVendorDirectorySearchParams;
  categories: VendorCategoryItem[];
  minDate: string;
  maxDate: string;
  onApplyFilters?: (filters: {
    q: string;
    category: string;
    division: string;
    district: string;
    priceMin: string;
    priceMax: string;
    pricingUnit: string;
    minRating: string;
    date: string;
    sort: VendorDirectorySort;
  }) => void;
  onResetFilters?: () => void;
  externalPending?: boolean;
}

const ALL_SENTINEL = '__ALL__';

export function VendorDirectoryFilters({
  initialFilters,
  categories,
  minDate,
  maxDate,
  onApplyFilters,
  onResetFilters,
  externalPending = false,
}: VendorDirectoryFiltersProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('vendorsDirectory.filters');
  const tUnits = useTranslations('vendors.pricingUnits');
  const [isPendingTransition, startTransition] = useTransition();
  const isPending = isPendingTransition || externalPending;

  const [q, setQ] = useState(initialFilters.q);
  const [category, setCategory] = useState(initialFilters.category);
  const [division, setDivision] = useState(initialFilters.division);
  const [district, setDistrict] = useState(initialFilters.district);
  const [priceMin, setPriceMin] = useState(
    initialFilters.priceMin !== null ? String(initialFilters.priceMin) : ''
  );
  const [priceMax, setPriceMax] = useState(
    initialFilters.priceMax !== null ? String(initialFilters.priceMax) : ''
  );
  const [pricingUnit, setPricingUnit] = useState<string>(
    initialFilters.pricingUnit ?? ''
  );
  const [minRating, setMinRating] = useState(
    initialFilters.minRating !== null ? String(initialFilters.minRating) : ''
  );
  const [date, setDate] = useState(initialFilters.date);
  const [sort, setSort] = useState<VendorDirectorySort>(initialFilters.sort);

  const selectedCategory = categories.find((c) => c.slug === category);

  function pushFilters(override?: Partial<{
    q: string;
    category: string;
    division: string;
    district: string;
    priceMin: string;
    priceMax: string;
    pricingUnit: string;
    minRating: string;
    date: string;
    sort: VendorDirectorySort;
  }>) {
    const state = {
      q,
      category,
      division,
      district,
      priceMin,
      priceMax,
      pricingUnit,
      minRating,
      date,
      sort,
      ...override,
    };

    if (onApplyFilters) {
      onApplyFilters({
        q: state.q.trim(),
        category: state.category,
        division: state.division,
        district: state.district,
        priceMin: state.priceMin.trim(),
        priceMax: state.priceMax.trim(),
        pricingUnit: state.pricingUnit,
        minRating: state.minRating,
        date: state.date,
        sort: state.sort,
      });
      return;
    }

    const sp = new URLSearchParams();
    if (state.q.trim()) sp.set('q', state.q.trim());
    if (state.category) sp.set('category', state.category);
    if (state.division) sp.set('division', state.division);
    if (state.district) sp.set('district', state.district);
    if (state.priceMin.trim()) sp.set('priceMin', state.priceMin.trim());
    if (state.priceMax.trim()) sp.set('priceMax', state.priceMax.trim());
    if (state.pricingUnit) sp.set('pricingUnit', state.pricingUnit);
    if (state.minRating) sp.set('minRating', state.minRating);
    if (state.date) sp.set('date', state.date);
    if (state.sort && state.sort !== 'relevance') sp.set('sort', state.sort);

    const qs = sp.toString();
    startTransition(() => {
      router.push(qs ? `/vendors?${qs}` : '/vendors');
    });
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    pushFilters();
  }

  function handleReset() {
    setQ('');
    setCategory('');
    setDivision('');
    setDistrict('');
    setPriceMin('');
    setPriceMax('');
    setPricingUnit('');
    setMinRating('');
    setDate('');
    setSort('relevance');
    if (onResetFilters) {
      onResetFilters();
      return;
    }
    startTransition(() => {
      router.push('/vendors');
    });
  }

  const hasActiveFilters = Boolean(
    q.trim() ||
      category ||
      division ||
      district ||
      priceMin.trim() ||
      priceMax.trim() ||
      pricingUnit ||
      minRating ||
      date ||
      sort !== 'relevance'
  );

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5"
      data-testid="vendor-directory-filters"
    >
      <div className="grid gap-3.5 md:grid-cols-12">
        <div className="grid gap-1.5 md:col-span-4">
          <Label htmlFor="vendors-filter-q">{t('searchLabel')}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="vendors-filter-q"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="min-h-11 pl-9"
            />
          </div>
        </div>

        <div className="grid gap-1.5 md:col-span-4">
          <Label htmlFor="vendors-filter-category">{t('categoryLabel')}</Label>
          <Select
            value={category || ALL_SENTINEL}
            disabled={isPending}
            onValueChange={(val) => {
              const next = !val || val === ALL_SENTINEL ? '' : val;
              setCategory(next);
            }}
          >
            <SelectTrigger
              id="vendors-filter-category"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>
                {selectedCategory
                  ? locale === 'bn'
                    ? selectedCategory.name_bn
                    : selectedCategory.name_en
                  : t('allCategoriesOption')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SENTINEL} className="min-h-10">
                {t('allCategoriesOption')}
              </SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat.slug} value={cat.slug} className="min-h-10">
                  {locale === 'bn' ? cat.name_bn : cat.name_en}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5 md:col-span-4">
          <Label htmlFor="vendors-filter-date">{t('dateLabel')}</Label>
          <Input
            id="vendors-filter-date"
            type="date"
            min={minDate}
            max={maxDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-11 font-mono"
          />
        </div>
      </div>

      <div className="grid gap-3.5 md:grid-cols-12">
        <div className="md:col-span-6">
          <LocationSelector
            division={division}
            district={district}
            onDivisionChange={(nextDiv) => {
              setDivision(nextDiv);
              if (!nextDiv) setDistrict('');
            }}
            onDistrictChange={setDistrict}
            allowAll={true}
            allDivisionsLabel={t('allDivisionsOption')}
            allDistrictsLabel={t('allDistrictsOption')}
            disabled={isPending}
          />
        </div>

        <div className="grid gap-1.5 sm:grid-cols-2 md:col-span-3">
          <div className="grid gap-1.5">
            <Label htmlFor="vendors-filter-price-min">{t('priceMinLabel')}</Label>
            <Input
              id="vendors-filter-price-min"
              type="number"
              min="0"
              step="100"
              value={priceMin}
              onChange={(e) => setPriceMin(e.target.value)}
              placeholder="0"
              className="min-h-11 font-mono"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="vendors-filter-price-max">{t('priceMaxLabel')}</Label>
            <Input
              id="vendors-filter-price-max"
              type="number"
              min="0"
              step="100"
              value={priceMax}
              onChange={(e) => setPriceMax(e.target.value)}
              placeholder="500000"
              className="min-h-11 font-mono"
            />
          </div>
        </div>

        <div className="grid gap-1.5 md:col-span-3">
          <Label htmlFor="vendors-filter-unit">{t('pricingUnitLabel')}</Label>
          <Select
            value={pricingUnit || ALL_SENTINEL}
            disabled={isPending}
            onValueChange={(val) => {
              const next = !val || val === ALL_SENTINEL ? '' : val;
              setPricingUnit(next);
            }}
          >
            <SelectTrigger
              id="vendors-filter-unit"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>
                {pricingUnit
                  ? tUnits(pricingUnit as PricingUnit)
                  : t('allUnitsOption')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SENTINEL} className="min-h-10">
                {t('allUnitsOption')}
              </SelectItem>
              {PRICING_UNITS.map((unit) => (
                <SelectItem key={unit} value={unit} className="min-h-10">
                  {tUnits(unit)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-3.5 md:grid-cols-12 md:items-end">
        <div className="grid gap-1.5 md:col-span-3">
          <Label htmlFor="vendors-filter-rating">{t('minRatingLabel')}</Label>
          <Select
            value={minRating || ALL_SENTINEL}
            disabled={isPending}
            onValueChange={(val) => {
              const next = !val || val === ALL_SENTINEL ? '' : val;
              setMinRating(next);
            }}
          >
            <SelectTrigger
              id="vendors-filter-rating"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>
                {minRating
                  ? t('ratingAtLeast', { rating: minRating })
                  : t('anyRatingOption')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SENTINEL} className="min-h-10">
                {t('anyRatingOption')}
              </SelectItem>
              <SelectItem value="3" className="min-h-10">
                {t('ratingAtLeast', { rating: '3.0' })}
              </SelectItem>
              <SelectItem value="4" className="min-h-10">
                {t('ratingAtLeast', { rating: '4.0' })}
              </SelectItem>
              <SelectItem value="4.5" className="min-h-10">
                {t('ratingAtLeast', { rating: '4.5' })}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5 md:col-span-3">
          <Label htmlFor="vendors-filter-sort">{t('sortLabel')}</Label>
          <Select
            value={sort}
            disabled={isPending}
            onValueChange={(val) => {
              const nextSort: VendorDirectorySort =
                val === 'rating' || val === 'price_asc' ? val : 'relevance';
              setSort(nextSort);
              pushFilters({ sort: nextSort });
            }}
          >
            <SelectTrigger
              id="vendors-filter-sort"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>{t(`sortOptions.${sort}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {VENDOR_DIRECTORY_SORTS.map((opt) => (
                <SelectItem key={opt} value={opt} className="min-h-10">
                  {t(`sortOptions.${opt}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 md:col-span-6 md:justify-end">
          {hasActiveFilters && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={handleReset}
              className="min-h-11 gap-1.5 px-4 text-sm font-semibold"
            >
              <XIcon className="size-4" />
              <span>{t('resetButton')}</span>
            </Button>
          )}
          <Button
            type="submit"
            disabled={isPending}
            className="min-h-11 flex-1 px-6 text-sm font-semibold sm:flex-none"
          >
            {t('applyButton')}
          </Button>
        </div>
      </div>
    </form>
  );
}
