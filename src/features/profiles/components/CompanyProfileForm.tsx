'use client';

import { useMemo, useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ExternalLinkIcon, WandSparklesIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import { updateCompanyProfile } from '@/features/profiles/actions';
import { PortfolioGalleryField } from '@/features/profiles/components/PortfolioGalleryField';
import { ServiceAreasPicker } from '@/features/profiles/components/ServiceAreasPicker';
import { useProfileValidationMessages } from '@/features/profiles/components/useProfileValidationMessages';
import type { CompanyRow } from '@/features/profiles/queries';
import {
  createUpdateCompanyProfileSchema,
  suggestSlugFromName,
} from '@/features/profiles/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import {
  AVATARS_MAX_BYTES,
  PORTFOLIO_MAX_BYTES,
} from '@/lib/utils/storage-safety';
import { ImageUploaderWebP } from '@/components/shared/ImageUploaderWebP';
import { LocationSelector } from '@/components/shared/LocationSelector';
import { Button, buttonVariants } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface CompanyProfileFormProps {
  company: CompanyRow;
  userId: string;
  maxPortfolioImages: number;
}

export function CompanyProfileForm({
  company,
  userId,
  maxPortfolioImages,
}: CompanyProfileFormProps) {
  const t = useTranslations('profiles.companyForm');
  const validationMsgs = useProfileValidationMessages();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = useMemo(
    () => createUpdateCompanyProfileSchema(validationMsgs),
    [validationMsgs]
  );

  type FormInput = z.input<typeof schema>;
  type FormOutput = z.output<typeof schema>;

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      companyName: company.company_name,
      slug: company.slug,
      tagline: company.tagline ?? '',
      description: company.description ?? '',
      establishedYear:
        company.established_year !== null
          ? String(company.established_year)
          : '',
      teamSize: company.team_size !== null ? String(company.team_size) : '',
      division: company.division ?? '',
      district: company.district ?? '',
      address: company.address ?? '',
      serviceAreas:
        company.service_areas.length > 0
          ? company.service_areas
          : company.division
            ? [company.division]
            : [],
      tradeLicenseNo: company.trade_license_no ?? '',
      tinNo: company.tin_no ?? '',
      logoUrl: company.logo_url ?? '',
      coverUrl: company.cover_url ?? '',
      portfolioImages: company.portfolio_images ?? [],
    },
  });

  const watchedName = useWatch({ control: form.control, name: 'companyName' });
  const watchedSlug = useWatch({ control: form.control, name: 'slug' });
  const watchedDivision = useWatch({ control: form.control, name: 'division' });
  const watchedDistrict = useWatch({ control: form.control, name: 'district' });
  const watchedServiceAreas = useWatch({
    control: form.control,
    name: 'serviceAreas',
  });
  const watchedLogoUrl = useWatch({ control: form.control, name: 'logoUrl' });
  const watchedCoverUrl = useWatch({ control: form.control, name: 'coverUrl' });
  const watchedPortfolioImages = useWatch({
    control: form.control,
    name: 'portfolioImages',
  });

  function handleSuggestSlug() {
    const suggested = suggestSlugFromName(watchedName || '', 'company');
    form.setValue('slug', suggested, { shouldValidate: true });
  }

  function onSubmit(values: FormOutput) {
    setServerError(null);

    startTransition(async () => {
      const result = await updateCompanyProfile(values);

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

        {/* Section 1: Brand Identity & Public Slug */}
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base font-bold sm:text-lg">
                {t('brandSectionTitle')}
              </CardTitle>
              {company.verification_status === 'verified' && watchedSlug && (
                <Link
                  href={`/companies/${watchedSlug}`}
                  className={cn(
                    buttonVariants({ variant: 'outline', size: 'sm' }),
                    'min-h-9 gap-1.5 text-xs font-semibold'
                  )}
                >
                  <span>{t('viewPublicPage')}</span>
                  <ExternalLinkIcon className="size-3.5" />
                </Link>
              )}
            </div>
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
                previewAlt={company.company_name}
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
                previewAlt={company.company_name}
                variant="banner"
                disabled={isPending}
                errorMessage={form.formState.errors.coverUrl?.message}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="companyName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('companyNameLabel')}</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        placeholder={t('companyNamePlaceholder')}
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
                        placeholder="utsab-architects-bd"
                        className="min-h-11 font-mono text-sm"
                        {...field}
                      />
                    </FormControl>
                    <FormDescription className="font-mono text-[11px]">
                      /companies/{watchedSlug || '...'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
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

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="establishedYear"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('establishedYearLabel')}</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        placeholder="2018"
                        className="min-h-11 font-mono"
                        name={field.name}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        value={
                          field.value === null || field.value === undefined
                            ? ''
                            : String(field.value)
                        }
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="teamSize"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('teamSizeLabel')}</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        placeholder="25"
                        className="min-h-11 font-mono"
                        name={field.name}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        value={
                          field.value === null || field.value === undefined
                            ? ''
                            : String(field.value)
                        }
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Geography & Service Coverage */}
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

        {/* Section 3: Private Registration & Tax Identifiers */}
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
              name="tradeLicenseNo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('tradeLicenseLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      placeholder="TRAD/DNCC/000000/2026"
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

        {/* Section 4: Portfolio Gallery */}
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('portfolioSectionTitle')}
            </CardTitle>
            <CardDescription>{t('portfolioSectionDesc')}</CardDescription>
          </CardHeader>

          <CardContent>
            <PortfolioGalleryField
              userId={userId}
              value={watchedPortfolioImages ?? []}
              onChange={(urls) =>
                form.setValue('portfolioImages', urls, { shouldValidate: true })
              }
              maxImages={maxPortfolioImages}
              disabled={isPending}
              errorMessage={form.formState.errors.portfolioImages?.message}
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
