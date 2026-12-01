'use client';

import { useState, useTransition } from 'react';
import { SearchIcon, XIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { CompanyDirectorySort } from '@/features/profiles/queries';
import { useRouter } from '@/i18n/navigation';
import { BD_DIVISIONS, getDivisionLabel } from '@/lib/constants/bd-locations';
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

interface CompanyDirectoryFiltersProps {
  initialQuery: string;
  initialDivision: string;
  initialSort: CompanyDirectorySort;
}

const ALL_DIVISIONS_SENTINEL = '__ALL__';

export function CompanyDirectoryFilters({
  initialQuery,
  initialDivision,
  initialSort,
}: CompanyDirectoryFiltersProps) {
  const locale = useLocale();
  const t = useTranslations('companiesDirectory.filters');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [query, setQuery] = useState(initialQuery);
  const [division, setDivision] = useState(initialDivision);
  const [sort, setSort] = useState<CompanyDirectorySort>(initialSort);

  function pushFilters(next: {
    q: string;
    division: string;
    sort: CompanyDirectorySort;
  }) {
    const search = new URLSearchParams();
    const trimmedQ = next.q.trim();
    if (trimmedQ) {
      search.set('q', trimmedQ);
    }
    if (next.division) {
      search.set('division', next.division);
    }
    if (next.sort && next.sort !== 'featured') {
      search.set('sort', next.sort);
    }

    const qs = search.toString();
    startTransition(() => {
      router.push(qs ? `/companies?${qs}` : '/companies');
    });
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    pushFilters({ q: query, division, sort });
  }

  function handleReset() {
    setQuery('');
    setDivision('');
    setSort('featured');
    startTransition(() => {
      router.push('/companies');
    });
  }

  const hasActiveFilters =
    Boolean(query.trim()) || Boolean(division) || sort !== 'featured';

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5"
    >
      <div className="grid gap-3.5 md:grid-cols-12 md:items-end">
        <div className="grid gap-1.5 md:col-span-5">
          <Label htmlFor="companies-search-q">{t('searchLabel')}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="companies-search-q"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="min-h-11 pl-9"
            />
          </div>
        </div>

        <div className="grid gap-1.5 md:col-span-3">
          <Label htmlFor="companies-filter-division">
            {t('divisionLabel')}
          </Label>
          <Select
            value={division || ALL_DIVISIONS_SENTINEL}
            disabled={isPending}
            onValueChange={(val) => {
              const resolved =
                !val || val === ALL_DIVISIONS_SENTINEL ? '' : val;
              setDivision(resolved);
              pushFilters({ q: query, division: resolved, sort });
            }}
          >
            <SelectTrigger
              id="companies-filter-division"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>
                {division
                  ? getDivisionLabel(division, locale)
                  : t('allDivisionsOption')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_DIVISIONS_SENTINEL} className="min-h-10">
                {t('allDivisionsOption')}
              </SelectItem>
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
        </div>

        <div className="grid gap-1.5 md:col-span-2">
          <Label htmlFor="companies-filter-sort">{t('sortLabel')}</Label>
          <Select
            value={sort}
            disabled={isPending}
            onValueChange={(val) => {
              const nextSort: CompanyDirectorySort =
                val === 'rating' || val === 'events' ? val : 'featured';
              setSort(nextSort);
              pushFilters({ q: query, division, sort: nextSort });
            }}
          >
            <SelectTrigger
              id="companies-filter-sort"
              className="min-h-11 w-full bg-background"
            >
              <SelectValue>
                {sort === 'rating'
                  ? t('sortRating')
                  : sort === 'events'
                    ? t('sortEvents')
                    : t('sortFeatured')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="featured" className="min-h-10">
                {t('sortFeatured')}
              </SelectItem>
              <SelectItem value="rating" className="min-h-10">
                {t('sortRating')}
              </SelectItem>
              <SelectItem value="events" className="min-h-10">
                {t('sortEvents')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 md:col-span-2">
          <Button
            type="submit"
            disabled={isPending}
            className="min-h-11 flex-1 text-sm font-semibold"
          >
            {t('applyButton')}
          </Button>
          {hasActiveFilters && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t('resetButton')}
              disabled={isPending}
              onClick={handleReset}
              className="size-11 shrink-0"
            >
              <XIcon className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
