'use client';

import { useState } from 'react';
import Image from 'next/image';
import {
  ArchiveIcon,
  CheckCircle2Icon,
  Edit3Icon,
  Loader2Icon,
  PackageIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { VendorServiceItem } from '@/features/vendors/queries';
import { toBengaliDigits } from '@/lib/utils/currency';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';

interface VendorServiceCardProps {
  service: VendorServiceItem;
  isBusy?: boolean;
  onEdit: (service: VendorServiceItem) => void;
  onToggleActive: (service: VendorServiceItem, nextActive: boolean) => void;
  onArchive: (service: VendorServiceItem) => void;
}

export function VendorServiceCard({
  service,
  isBusy = false,
  onEdit,
  onToggleActive,
  onArchive,
}: VendorServiceCardProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.serviceCard');
  const tUnits = useTranslations('vendors.pricingUnits');
  const tCommon = useTranslations('common');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  return (
    <>
      <Card
        data-testid={`vendor-service-card-${service.id}`}
        className="flex h-full flex-col border-border bg-card shadow-xs"
      >
        <CardHeader className="space-y-2.5 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">
                {locale === 'bn'
                  ? service.categoryNameBn
                  : service.categoryNameEn}
              </Badge>
              <Badge variant={service.isActive ? 'success' : 'secondary'}>
                {service.isActive ? t('activeBadge') : t('inactiveBadge')}
              </Badge>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {service.isActive ? t('publishedLabel') : t('pausedLabel')}
              </span>
              <Switch
                aria-label={t('toggleActiveAria', { title: service.title })}
                checked={service.isActive}
                disabled={isBusy}
                onCheckedChange={(checked) => onToggleActive(service, checked)}
              />
            </div>
          </div>

          <CardTitle className="text-base font-bold text-foreground sm:text-lg">
            {service.title}
          </CardTitle>

          <div className="flex flex-wrap items-baseline gap-1.5">
            <CurrencyDisplay
              amount={service.basePrice}
              className="text-lg font-extrabold text-primary"
            />
            <span className="text-xs font-medium text-muted-foreground">
              / {tUnits(service.pricingUnit)}
            </span>
          </div>
        </CardHeader>

        <CardContent className="flex-1 space-y-3 pt-0">
          <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {service.description}
          </p>

          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <span className="rounded-md bg-muted/60 px-2.5 py-1 font-medium">
              {t('minOrderText', { qty: fmtNum(service.minOrderQty) })}
            </span>
            {service.maxCapacity !== null && (
              <span className="rounded-md bg-muted/60 px-2.5 py-1 font-medium">
                {t('maxCapacityText', { qty: fmtNum(service.maxCapacity) })}
              </span>
            )}
          </div>

          {service.inclusions.length > 0 && (
            <ul className="space-y-1">
              {service.inclusions.slice(0, 4).map((inc, idx) => (
                <li
                  key={`${idx}-${inc}`}
                  className="flex items-start gap-1.5 text-xs text-foreground/85"
                >
                  <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  <span className="line-clamp-1">{inc}</span>
                </li>
              ))}
              {service.inclusions.length > 4 && (
                <li className="text-xs font-medium text-muted-foreground">
                  {t('moreInclusions', {
                    count: fmtNum(service.inclusions.length - 4),
                  })}
                </li>
              )}
            </ul>
          )}

          {service.portfolioImages.length > 0 ? (
            <div className="grid grid-cols-4 gap-2 pt-1">
              {service.portfolioImages.slice(0, 4).map((imgUrl, idx) => (
                <div
                  key={imgUrl}
                  className="relative aspect-square overflow-hidden rounded-lg border border-border bg-muted/40"
                >
                  <Image
                    src={imgUrl}
                    alt={`${service.title} ${idx + 1}`}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
              <PackageIcon className="size-4 shrink-0" />
              <span>{t('noImagesLabel')}</span>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-3">
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onEdit(service)}
            className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Edit3Icon className="size-4" />
            <span>{t('editCta')}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            disabled={isBusy}
            onClick={() => setConfirmOpen(true)}
            className="min-h-11 gap-1.5 px-3.5 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive sm:text-sm"
          >
            {isBusy ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <ArchiveIcon className="size-4" />
            )}
            <span>{t('archiveCta')}</span>
          </Button>
        </CardFooter>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('archiveConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('archiveConfirmBody', { title: service.title })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <DialogClose
              render={
                <Button type="button" variant="outline" className="min-h-11" />
              }
            >
              {tCommon('cancel')}
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              onClick={() => {
                setConfirmOpen(false);
                onArchive(service);
              }}
            >
              {t('archiveConfirmButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
