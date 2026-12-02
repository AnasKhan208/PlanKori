'use client';

import { useState } from 'react';
import { SearchIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { EventCategoryOption } from '@/features/bidding/queries';
import {
  JOB_BOARD_SORT_OPTIONS,
  type JobBoardSort,
  type ParsedJobBoardFilters,
} from '@/features/bidding/schemas';
import { useRouter } from '@/i18n/navigation';
import { LocationSelector } from '@/components/shared/LocationSelector';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface JobFiltersProps {
  initialFilters: ParsedJobBoardFilters;
  categories: EventCategoryOption[];
}

export function JobFilters({ initialFilters, categories }: JobFiltersProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bidding.filters');

  const [q, setQ] = useState(initialFilters.q);
  const [category, setCategory] = useState(initialFilters.category);
  const [division, setDivision] = useState(initialFilters.division);
  const [district, setDistrict] = useState(initialFilters.district);
  const [budgetMin, setBudgetMin] = useState(
    initialFilters.budgetMin !== null ? String(initialFilters.budgetMin) : ''
  );
  const [budgetMax, setBudgetMax] = useState(
    initialFilters.budgetMax !== null ? String(initialFilters.budgetMax) : ''
  );
  const [guestsMin, setGuestsMin] = useState(
    initialFilters.guestsMin !== null ? String(initialFilters.guestsMin) : ''
  );
  const [guestsMax, setGuestsMax] = useState(
    initialFilters.guestsMax !== null ? String(initialFilters.guestsMax) : ''
  );
  const [dateFrom, setDateFrom] = useState(initialFilters.dateFrom);
  const [dateTo, setDateTo] = useState(initialFilters.dateTo);
  const [sort, setSort] = useState<JobBoardSort>(initialFilters.sort);

  const selectedCategory = categories.find(
    (c) => c.id === category || c.slug === category
  );

  function pushFilters(overrides?: { sort?: JobBoardSort }) {
    const sp = new URLSearchParams();
    if (initialFilters.tab === 'invited') sp.set('tab', 'invited');
    if (q.trim()) sp.set('q', q.trim());
    if (category) sp.set('category', category);
    if (division) sp.set('division', division);
    if (district) sp.set('district', district);
    if (budgetMin.trim()) sp.set('budgetMin', budgetMin.trim());
    if (budgetMax.trim()) sp.set('budgetMax', budgetMax.trim());
    if (guestsMin.trim()) sp.set('guestsMin', guestsMin.trim());
    if (guestsMax.trim()) sp.set('guestsMax', guestsMax.trim());
    if (dateFrom) sp.set('dateFrom', dateFrom);
    if (dateTo) sp.set('dateTo', dateTo);
    const activeSort = overrides?.sort ?? sort;
    if (activeSort !== 'newest') sp.set('sort', activeSort);

    const qs = sp.toString();
    router.push(qs ? `/company/jobs?${qs}` : '/company/jobs');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    pushFilters();
  }

  function handleClear() {
    setQ('');
    setCategory('');
    setDivision('');
    setDistrict('');
    setBudgetMin('');
    setBudgetMax('');
    setGuestsMin('');
    setGuestsMax('');
    setDateFrom('');
    setDateTo('');
    setSort('newest');
    router.push(
      initialFilters.tab === 'invited' ? '/company/jobs?tab=invited' : '/company/jobs'
    );
  }

  const hasActiveFilters = Boolean(
    initialFilters.q ||
      initialFilters.category ||
      initialFilters.division ||
      initialFilters.district ||
      initialFilters.budgetMin !== null ||
      initialFilters.budgetMax !== null ||
      initialFilters.guestsMin !== null ||
      initialFilters.guestsMax !== null ||
      initialFilters.dateFrom ||
      initialFilters.dateTo ||
      initialFilters.sort !== 'newest'
  );

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardContent className="p-4 sm:p-5">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="job-filter-q">{t('keywordLabel')}</Label>
              <Input
                id="job-filter-q"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('keywordPlaceholder')}
                className="min-h-11 bg-background"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-category">{t('categoryLabel')}</Label>
              <Select
                value={selectedCategory?.slug ?? 'all'}
                onValueChange={(val) =>
                  setCategory(!val || val === 'all' ? '' : val)
                }
              >
                <SelectTrigger
                  id="job-filter-category"
                  className="min-h-11 w-full bg-background"
                >
                  <SelectValue placeholder={t('allCategories')}>
                    {selectedCategory
                      ? locale === 'bn'
                        ? selectedCategory.nameBn
                        : selectedCategory.nameEn
                      : t('allCategories')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="min-h-10">
                    {t('allCategories')}
                  </SelectItem>
                  {categories.map((cat) => (
                    <SelectItem
                      key={cat.id}
                      value={cat.slug}
                      className="min-h-10"
                    >
                      {locale === 'bn' ? cat.nameBn : cat.nameEn}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-sort">{t('sortLabel')}</Label>
              <Select
                value={sort}
                onValueChange={(val) => {
                  const nextSort = (val as JobBoardSort | null) ?? 'newest';
                  if (JOB_BOARD_SORT_OPTIONS.includes(nextSort)) {
                    setSort(nextSort);
                  }
                }}
              >
                <SelectTrigger
                  id="job-filter-sort"
                  className="min-h-11 w-full bg-background"
                >
                  <SelectValue>{t(`sortOptions.${sort}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {JOB_BOARD_SORT_OPTIONS.map((opt) => (
                    <SelectItem key={opt} value={opt} className="min-h-10">
                      {t(`sortOptions.${opt}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">
                {t('locationHeading')}
              </span>
              {division && (
                <button
                  type="button"
                  onClick={() => {
                    setDivision('');
                    setDistrict('');
                  }}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  {t('clearLocation')}
                </button>
              )}
            </div>
            <LocationSelector
              division={division}
              district={district}
              onDivisionChange={setDivision}
              onDistrictChange={setDistrict}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="grid gap-2">
              <Label htmlFor="job-filter-budget-min">{t('budgetMinLabel')}</Label>
              <Input
                id="job-filter-budget-min"
                type="number"
                min={0}
                step="1000"
                value={budgetMin}
                onChange={(e) => setBudgetMin(e.target.value)}
                placeholder="100000"
                className="min-h-11 bg-background font-mono"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-budget-max">{t('budgetMaxLabel')}</Label>
              <Input
                id="job-filter-budget-max"
                type="number"
                min={0}
                step="1000"
                value={budgetMax}
                onChange={(e) => setBudgetMax(e.target.value)}
                placeholder="1500000"
                className="min-h-11 bg-background font-mono"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-guests-min">{t('guestsMinLabel')}</Label>
              <Input
                id="job-filter-guests-min"
                type="number"
                min={1}
                step="10"
                value={guestsMin}
                onChange={(e) => setGuestsMin(e.target.value)}
                placeholder="50"
                className="min-h-11 bg-background font-mono"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-guests-max">{t('guestsMaxLabel')}</Label>
              <Input
                id="job-filter-guests-max"
                type="number"
                min={1}
                step="10"
                value={guestsMax}
                onChange={(e) => setGuestsMax(e.target.value)}
                placeholder="2000"
                className="min-h-11 bg-background font-mono"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-date-from">{t('dateFromLabel')}</Label>
              <Input
                id="job-filter-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="min-h-11 bg-background"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="job-filter-date-to">{t('dateToLabel')}</Label>
              <Input
                id="job-filter-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="min-h-11 bg-background"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="submit"
              className="min-h-11 w-full gap-2 px-5 text-sm font-semibold sm:w-auto"
            >
              <SearchIcon className="size-4" />
              <span>{t('applyButton')}</span>
            </Button>

            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                onClick={handleClear}
                className="min-h-11 w-full gap-1.5 px-4 text-sm font-semibold sm:w-auto"
              >
                <XIcon className="size-4" />
                <span>{t('resetButton')}</span>
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
