'use client';

import { useState } from 'react';
import Image from 'next/image';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { upsertVendorService } from '@/features/vendors/actions';
import type {
  VendorCategoryItem,
  VendorServiceItem,
} from '@/features/vendors/queries';
import {
  createUpsertVendorServiceSchema,
  PRICING_UNITS,
  VENDOR_SERVICE_MAX_INCLUSIONS,
  type UpsertVendorServiceInput,
} from '@/features/vendors/schemas';
import { ImageUploaderWebP } from '@/components/shared/ImageUploaderWebP';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { PricingUnit } from '@/lib/supabase/database.types';
import { PORTFOLIO_MAX_BYTES } from '@/lib/utils/storage-safety';

interface VendorServiceFormProps {
  userId: string;
  categories: VendorCategoryItem[];
  maxImagesPerService: number;
  initialService?: VendorServiceItem | null;
  onSuccess: () => void;
  onServiceLimitReached: () => void;
  onCancel: () => void;
}

export function VendorServiceForm({
  userId,
  categories,
  maxImagesPerService,
  initialService,
  onSuccess,
  onServiceLimitReached,
  onCancel,
}: VendorServiceFormProps) {
  const locale = useLocale();
  const t = useTranslations('vendors.serviceForm');
  const tVal = useTranslations('vendors.validation');
  const tUnits = useTranslations('vendors.pricingUnits');
  const tCommon = useTranslations('common');

  const [newInclusion, setNewInclusion] = useState('');
  const [inclusionError, setInclusionError] = useState<string | null>(null);
  const [imageLimitError, setImageLimitError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = createUpsertVendorServiceSchema({
    categoryRequired: tVal('categoryRequired'),
    titleMin: tVal('titleMin'),
    titleMax: tVal('titleMax'),
    descriptionMin: tVal('descriptionMin'),
    descriptionMax: tVal('descriptionMax'),
    pricingUnitInvalid: tVal('pricingUnitInvalid'),
    basePriceInvalid: tVal('basePriceInvalid'),
    basePriceDecimals: tVal('basePriceDecimals'),
    minOrderQtyInvalid: tVal('minOrderQtyInvalid'),
    maxCapacityInvalid: tVal('maxCapacityInvalid'),
    maxCapacityOrder: tVal('maxCapacityOrder'),
    inclusionsMax: tVal('inclusionsMax'),
    inclusionItemLength: tVal('inclusionItemLength'),
    imageUrlInvalid: tVal('imageUrlInvalid'),
    availabilityDatesMin: tVal('availabilityDatesMin'),
    availabilityDatesMax: tVal('availabilityDatesMax'),
    availabilityDateWindow: tVal('availabilityDateWindow'),
    availabilityStatusInvalid: tVal('availabilityStatusInvalid'),
    availabilityNoteMax: tVal('availabilityNoteMax'),
  });

  const form = useForm<UpsertVendorServiceInput>({
    resolver: zodResolver(schema),
    defaultValues: {
      serviceId: initialService?.id,
      categoryId: initialService?.categoryId ?? categories[0]?.id ?? '',
      title: initialService?.title ?? '',
      description: initialService?.description ?? '',
      pricingUnit: initialService?.pricingUnit ?? 'per_event',
      basePrice: initialService?.basePrice ?? 15000,
      minOrderQty: initialService?.minOrderQty ?? 1,
      maxCapacity: initialService?.maxCapacity ?? null,
      inclusions: initialService?.inclusions ?? [],
      portfolioImages: initialService?.portfolioImages ?? [],
      isActive: initialService?.isActive ?? true,
    },
  });

  const [categoryId, pricingUnit, inclusions, portfolioImages, isActive] =
    useWatch({
      control: form.control,
      name: [
        'categoryId',
        'pricingUnit',
        'inclusions',
        'portfolioImages',
        'isActive',
      ],
    });
  const isSubmitting = form.formState.isSubmitting;

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const isAtImageLimit = portfolioImages.length >= maxImagesPerService;

  function handleAddInclusion() {
    const trimmed = newInclusion.trim();
    if (!trimmed) {
      setInclusionError(tVal('inclusionItemLength'));
      return;
    }
    if (trimmed.length > 200) {
      setInclusionError(tVal('inclusionItemLength'));
      return;
    }
    if (inclusions.length >= VENDOR_SERVICE_MAX_INCLUSIONS) {
      setInclusionError(tVal('inclusionsMax'));
      return;
    }
    setInclusionError(null);
    form.setValue('inclusions', [...inclusions, trimmed], {
      shouldDirty: true,
      shouldValidate: true,
    });
    setNewInclusion('');
  }

  function handleRemoveInclusion(idx: number) {
    setInclusionError(null);
    form.setValue(
      'inclusions',
      inclusions.filter((_, i) => i !== idx),
      { shouldDirty: true, shouldValidate: true }
    );
  }

  function handleImageUploaded(nextUrl: string | null) {
    if (!nextUrl) {
      return;
    }
    if (portfolioImages.length >= maxImagesPerService) {
      setImageLimitError(
        t('imageLimitReached', { max: maxImagesPerService })
      );
      return;
    }
    setImageLimitError(null);
    form.setValue('portfolioImages', [...portfolioImages, nextUrl], {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  function handleRemoveImage(idx: number) {
    setImageLimitError(null);
    form.setValue(
      'portfolioImages',
      portfolioImages.filter((_, i) => i !== idx),
      { shouldDirty: true, shouldValidate: true }
    );
  }

  async function onSubmit(values: UpsertVendorServiceInput) {
    setServerError(null);
    const result = await upsertVendorService(values);

    if (!result.success) {
      if (result.error.code === 'SERVICE_LIMIT_REACHED') {
        if (result.error.subCode === 'SAVED_AS_INACTIVE') {
          toast.warning(result.error.message);
          onSuccess();
        } else {
          setServerError(result.error.message);
        }
        onServiceLimitReached();
        return;
      }

      if (result.error.fieldErrors) {
        for (const [field, msgs] of Object.entries(result.error.fieldErrors)) {
          if (msgs && msgs[0]) {
            form.setError(field as keyof UpsertVendorServiceInput, {
              message: msgs[0],
            });
          }
        }
      }
      setServerError(result.error.message);
      toast.error(result.error.message);
      return;
    }

    toast.success(
      initialService ? t('updatedSuccessToast') : t('createdSuccessToast')
    );
    onSuccess();
  }

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="space-y-5"
      data-testid="vendor-service-form"
    >
      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive sm:text-sm"
        >
          {serverError}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="service-title">{t('titleLabel')}</Label>
          <Input
            id="service-title"
            {...form.register('title')}
            placeholder={t('titlePlaceholder')}
            className="min-h-11"
          />
          {form.formState.errors.title && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.title.message}
            </p>
          )}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="service-category">{t('categoryLabel')}</Label>
          <Select
            value={categoryId || null}
            onValueChange={(val) => {
              if (val) {
                form.setValue('categoryId', val, { shouldValidate: true });
              }
            }}
          >
            <SelectTrigger id="service-category" className="min-h-11 w-full bg-card">
              <SelectValue placeholder={t('categoryPlaceholder')}>
                {selectedCategory
                  ? locale === 'bn'
                    ? selectedCategory.name_bn
                    : selectedCategory.name_en
                  : t('categoryPlaceholder')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {categories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id} className="min-h-10">
                  {locale === 'bn' ? cat.name_bn : cat.name_en}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {form.formState.errors.categoryId && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.categoryId.message}
            </p>
          )}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="service-pricing-unit">{t('pricingUnitLabel')}</Label>
          <Select
            value={pricingUnit}
            onValueChange={(val) => {
              if (val) {
                form.setValue('pricingUnit', val as PricingUnit, {
                  shouldValidate: true,
                });
              }
            }}
          >
            <SelectTrigger
              id="service-pricing-unit"
              className="min-h-11 w-full bg-card"
            >
              <SelectValue>{tUnits(pricingUnit)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {PRICING_UNITS.map((unit) => (
                <SelectItem key={unit} value={unit} className="min-h-10">
                  {tUnits(unit)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {form.formState.errors.pricingUnit && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.pricingUnit.message}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="grid gap-2">
          <Label htmlFor="service-base-price">{t('basePriceLabel')}</Label>
          <Input
            id="service-base-price"
            type="number"
            min="0"
            step="0.01"
            {...form.register('basePrice', { valueAsNumber: true })}
            className="min-h-11 font-mono"
          />
          {form.formState.errors.basePrice && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.basePrice.message}
            </p>
          )}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="service-min-qty">{t('minOrderQtyLabel')}</Label>
          <Input
            id="service-min-qty"
            type="number"
            min="1"
            step="1"
            {...form.register('minOrderQty', { valueAsNumber: true })}
            className="min-h-11 font-mono"
          />
          {form.formState.errors.minOrderQty && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.minOrderQty.message}
            </p>
          )}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="service-max-capacity">{t('maxCapacityLabel')}</Label>
          <Input
            id="service-max-capacity"
            type="number"
            min="1"
            step="1"
            placeholder={t('maxCapacityPlaceholder')}
            {...form.register('maxCapacity', {
              setValueAs: (v: string) =>
                v === '' || v === null || v === undefined ? null : Number(v),
            })}
            className="min-h-11 font-mono"
          />
          {form.formState.errors.maxCapacity && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {form.formState.errors.maxCapacity.message}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="service-description">{t('descriptionLabel')}</Label>
        <Textarea
          id="service-description"
          rows={4}
          {...form.register('description')}
          placeholder={t('descriptionPlaceholder')}
        />
        {form.formState.errors.description && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {form.formState.errors.description.message}
          </p>
        )}
      </div>

      {/* Inclusions Editor */}
      <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="service-new-inclusion">{t('inclusionsLabel')}</Label>
          <Badge variant="outline" className="font-mono text-xs">
            {inclusions.length} / {VENDOR_SERVICE_MAX_INCLUSIONS}
          </Badge>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="service-new-inclusion"
            value={newInclusion}
            onChange={(e) => setNewInclusion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddInclusion();
              }
            }}
            placeholder={t('inclusionPlaceholder')}
            className="min-h-11 flex-1 bg-card"
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleAddInclusion}
            disabled={inclusions.length >= VENDOR_SERVICE_MAX_INCLUSIONS}
            className="min-h-11 gap-1.5 px-4 text-xs font-semibold sm:text-sm"
          >
            <PlusIcon className="size-4" />
            <span>{t('addInclusionCta')}</span>
          </Button>
        </div>

        {inclusionError && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {inclusionError}
          </p>
        )}

        {inclusions.length > 0 && (
          <ul className="space-y-1.5">
            {inclusions.map((item, idx) => (
              <li
                key={`${idx}-${item}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs sm:text-sm"
              >
                <span className="min-w-0 flex-1 break-words">{item}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeInclusionAria', { index: idx + 1 })}
                  onClick={() => handleRemoveInclusion(idx)}
                  className="size-10 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Portfolio Image Grid (reusing ImageUploaderWebP + per-service plan cap) */}
      <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-foreground">
            {t('imagesLabel')}
          </span>
          <Badge
            variant={isAtImageLimit ? 'warning' : 'outline'}
            className="font-mono"
          >
            {t('imagesCounter', {
              used: portfolioImages.length,
              max: maxImagesPerService,
            })}
          </Badge>
        </div>

        {portfolioImages.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {portfolioImages.map((url, idx) => (
              <div
                key={url}
                className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted/40"
              >
                <Image
                  src={url}
                  alt={t('imageAlt', { index: idx + 1 })}
                  fill
                  unoptimized
                  className="object-cover"
                />
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  aria-label={t('removeImageAria', { index: idx + 1 })}
                  onClick={() => handleRemoveImage(idx)}
                  className="absolute top-2 right-2 size-11 rounded-lg bg-card/90 text-destructive shadow-xs hover:bg-card"
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <ImageUploaderWebP
          key={`svc-img-slot-${portfolioImages.length}`}
          userId={userId}
          bucket="portfolio-media"
          maxBytes={PORTFOLIO_MAX_BYTES}
          pathPrefix="portfolio"
          value={null}
          onChange={handleImageUploaded}
          label={t('addImageLabel')}
          helperText={t('imagesHint', { max: maxImagesPerService })}
          previewAlt={t('addImageLabel')}
          variant="avatar"
          disabled={isSubmitting || isAtImageLimit}
          errorMessage={
            imageLimitError ??
            form.formState.errors.portfolioImages?.message ??
            undefined
          }
        />
      </div>

      {/* Publish Switch */}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-3.5">
        <div className="space-y-0.5">
          <Label htmlFor="service-publish-switch" className="text-sm font-semibold">
            {t('publishSwitchLabel')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t('publishSwitchHint')}
          </p>
        </div>
        <Switch
          id="service-publish-switch"
          checked={isActive}
          onCheckedChange={(checked) =>
            form.setValue('isActive', checked, { shouldDirty: true })
          }
        />
      </div>

      <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={isSubmitting}
          className="min-h-11 px-5"
        >
          {tCommon('cancel')}
        </Button>
        <Button
          type="submit"
          disabled={isSubmitting}
          className="min-h-11 gap-2 px-6 font-semibold"
        >
          {isSubmitting && <Loader2Icon className="size-4 animate-spin" />}
          <span>
            {initialService ? t('saveChangesCta') : t('createServiceCta')}
          </span>
        </Button>
      </div>
    </form>
  );
}
