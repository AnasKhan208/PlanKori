'use client';

import { useMemo, useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { WandSparklesIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import { updateVendorProfile } from '@/features/profiles/actions';
import { ServiceAreasPicker } from '@/features/profiles/components/ServiceAreasPicker';
import { useProfileValidationMessages } from '@/features/profiles/components/useProfileValidationMessages';
import type {
  VendorCategoryRow,
  VendorRow,
} from '@/features/profiles/queries';
import {
  createUpdateVendorProfileSchema,
  suggestSlugFromName,
} from '@/features/profiles/schemas';
import { useRouter } from '@/i18n/navigation';
import {
  AVATARS_MAX_BYTES,
  PORTFOLIO_MAX_BYTES,
} from '@/lib/utils/storage-safety';
import { ImageUploaderWebP } from '@/components/shared/ImageUploaderWebP';
import { LocationSelector } from '@/components/shared/LocationSelector';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

interface VendorProfileFormProps {
  vendor: VendorRow;
  categories: VendorCategoryRow[];
  userId: string;
}

export function VendorProfileForm({
  vendor,
  categories,
  userId,
}: VendorProfileFormProps) {
  const locale = useLocale();
  const t = useTranslations('profiles.vendorForm');
  const validationMsgs = useProfileValidationMessages();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = useMemo(
    () => createUpdateVendorProfileSchema(validationMsgs),
    [validationMsgs]
  );

  type FormInput = z.input<typeof schema>;
  type FormOutput = z.output<typeof schema>;

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      businessName: vendor.business_name,
      slug: vendor.slug,
      primaryCategoryId: vendor.primary_category_id ?? '',
      tagline: vendor.tagline ?? '',
      description: vendor.description ?? '',
      division: vendor.division ?? '',
      district: vendor.district ?? '',
      address: vendor.address ?? '',
      serviceAreas:
        vendor.service_areas.length > 0
          ? vendor.service_areas
          : vendor.division
            ? [vendor.division]
            : [],
      nidOrTradeLicenseNo: vendor.nid_or_trade_license_no ?? '',
      tinNo: vendor.tin_no ?? '',
      logoUrl: vendor.logo_url ?? '',
      coverUrl: vendor.cover_url ?? '',
    },
  });

  const watchedName = useWatch({ control: form.control, name: 'businessName' });
  const watchedSlug = useWatch({ control: form.control, name: 'slug' });
  const watchedCategoryId = useWatch({
    control: form.control,
    name: 'primaryCategoryId',
  });
  const watchedDivision = useWatch({ control: form.control, name: 'division' });
  const watchedDistrict = useWatch({ control: form.control, name: 'district' });
  const watchedServiceAreas = useWatch({
    control: form.control,
    name: 'serviceAreas',
  });
  const watchedLogoUrl = useWatch({ control: form.control, name: 'logoUrl' });
  const watchedCoverUrl = useWatch({ control: form.control, name: 'coverUrl' });

  const selectedCategory = categories.find((c) => c.id === watchedCategoryId);

  function handleSuggestSlug() {
    const suggested = suggestSlugFromName(watchedName || '', 'vendor');
    form.setValue('slug', suggested, { shouldValidate: true });
  }

  function onSubmit(values: FormOutput) {
    setServerError(null);

    startTransition(async () => {
      const result = await updateVendorProfile(values);

      if (!result.success) {
        if (result.error.fieldErrors) {
          for (const [field, messages] of Object.entries(
            result.error.fieldErrors
          )) {
            const first = messages[0];
            if (first && field in form.getValues()) {
              form.setError(field as keyof FormInput, { message: first });
            }
          }
        }
        setServerError(result.error.message);
        return;
      }

      toast.success(t('savedToast'));
      router.refresh();
    });
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-6"
        noValidate
      >
        {serverError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive"
          >
            {serverError}
          </div>
        )}

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('brandSectionTitle')}
            </CardTitle>
            <CardDescription>{t('brandSectionDesc')}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="grid gap-6 md:grid-cols-2">
              <ImageUploaderWebP
                userId={userId}
                bucket="avatars"
                maxBytes={AVATARS_MAX_BYTES}
                pathPrefix="logo"
                value={watchedLogoUrl || null}
                onChange={(nextUrl) =>
                  form.setValue('logoUrl', nextUrl ?? '', {
                    shouldValidate: true,
                  })
                }
                label={t('logoLabel')}
                helperText={t('logoHint')}
                previewAlt={vendor.business_name}
                variant="avatar"
                disabled={isPending}
                errorMessage={form.formState.errors.logoUrl?.message}
              />

              <ImageUploaderWebP
                userId={userId}
                bucket="portfolio-media"
                maxBytes={PORTFOLIO_MAX_BYTES}
                pathPrefix="cover"
                value={watchedCoverUrl || null}
                onChange={(nextUrl) =>
                  form.setValue('coverUrl', nextUrl ?? '', {
                    shouldValidate: true,
                  })
                }
                label={t('coverLabel')}
                helperText={t('coverHint')}
                previewAlt={vendor.business_name}
                variant="banner"
                disabled={isPending}
                errorMessage={form.formState.errors.coverUrl?.message}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="businessName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('businessNameLabel')}</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        placeholder={t('businessNamePlaceholder')}
                        className="min-h-11"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="slug"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between gap-2">
                      <FormLabel>{t('slugLabel')}</FormLabel>
                      <button
                        type="button"
                        onClick={handleSuggestSlug}
                        className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <WandSparklesIcon className="size-3.5" />
                        <span>{t('suggestSlugButton')}</span>
                      </button>
                    </div>
                    <FormControl>
                      <Input
                        type="text"
                        placeholder="nawab-catering-bd"
                        className="min-h-11 font-mono text-sm"
                        {...field}
                      />
                    </FormControl>
                    <FormDescription className="font-mono text-[11px]">
                      /vendors/{watchedSlug || '...'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid gap-2">
              <Label
                htmlFor="vendor-primary-category"
                className={
                  form.formState.errors.primaryCategoryId
                    ? 'text-destructive'
                    : undefined
                }
              >
                {t('categoryLabel')}
              </Label>
              <Select
                value={watchedCategoryId || null}
                disabled={isPending}
                onValueChange={(nextVal) =>
                  form.setValue('primaryCategoryId', nextVal ?? '', {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger
                  id="vendor-primary-category"
                  aria-invalid={Boolean(
                    form.formState.errors.primaryCategoryId
                  )}
                  className="min-h-11 w-full bg-card"
                >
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
                    <SelectItem
                      key={cat.id}
                      value={cat.id}
                      className="min-h-10"
                    >
                      {locale === 'bn' ? cat.name_bn : cat.name_en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.formState.errors.primaryCategoryId && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {form.formState.errors.primaryCategoryId.message}
                </p>
              )}
            </div>

            <FormField
              control={form.control}
              name="tagline"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('taglineLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      placeholder={t('taglinePlaceholder')}
                      className="min-h-11"
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('descriptionLabel')}</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={5}
                      placeholder={t('descriptionPlaceholder')}
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('locationSectionTitle')}
            </CardTitle>
            <CardDescription>{t('locationSectionDesc')}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            <LocationSelector
              division={watchedDivision ?? ''}
              district={watchedDistrict ?? ''}
              onDivisionChange={(nextDiv) =>
                form.setValue('division', nextDiv, { shouldValidate: true })
              }
              onDistrictChange={(nextDist) =>
                form.setValue('district', nextDist, { shouldValidate: true })
              }
              divisionError={form.formState.errors.division?.message}
              districtError={form.formState.errors.district?.message}
              disabled={isPending}
            />

            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('addressLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      placeholder={t('addressPlaceholder')}
                      className="min-h-11"
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FormDescription>{t('addressPrivateHint')}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <ServiceAreasPicker
              value={watchedServiceAreas ?? []}
              onChange={(areas) =>
                form.setValue('serviceAreas', areas, { shouldValidate: true })
              }
              disabled={isPending}
              errorMessage={form.formState.errors.serviceAreas?.message}
            />
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('complianceSectionTitle')}
            </CardTitle>
            <CardDescription>{t('complianceSectionDesc')}</CardDescription>
          </CardHeader>

          <CardContent className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="nidOrTradeLicenseNo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('nidOrTradeLicenseLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      placeholder="1990123456789"
                      className="min-h-11 font-mono"
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="tinNo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('tinLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      placeholder="123456789012"
                      className="min-h-11 font-mono"
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={isPending}
            className="min-h-11 w-full px-6 text-sm font-semibold sm:w-auto"
          >
            {isPending ? t('savingButton') : t('saveButton')}
          </Button>
        </div>
      </form>
    </Form>
  );
}
