'use client';

import { useMemo, useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import { updateHostProfile } from '@/features/profiles/actions';
import { useProfileValidationMessages } from '@/features/profiles/components/useProfileValidationMessages';
import type { ProfileRow } from '@/features/profiles/queries';
import { createUpdateHostProfileSchema } from '@/features/profiles/schemas';
import { useRouter } from '@/i18n/navigation';
import { AVATARS_MAX_BYTES } from '@/lib/utils/storage-safety';
import { ImageUploaderWebP } from '@/components/shared/ImageUploaderWebP';
import { LocationSelector } from '@/components/shared/LocationSelector';
import { Button } from '@/components/ui/button';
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

interface HostProfileFormProps {
  profile: ProfileRow;
  roleLabel: string;
}

export function HostProfileForm({ profile, roleLabel }: HostProfileFormProps) {
  const t = useTranslations('profiles.hostForm');
  const validationMsgs = useProfileValidationMessages();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = useMemo(
    () => createUpdateHostProfileSchema(validationMsgs),
    [validationMsgs]
  );

  type FormInput = z.input<typeof schema>;
  type FormOutput = z.output<typeof schema>;

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: profile.full_name,
      phone: profile.phone ?? '',
      division: profile.division ?? '',
      district: profile.district ?? '',
      avatarUrl: profile.avatar_url ?? '',
    },
  });

  const watchedDivision = useWatch({ control: form.control, name: 'division' });
  const watchedDistrict = useWatch({ control: form.control, name: 'district' });
  const watchedAvatarUrl = useWatch({
    control: form.control,
    name: 'avatarUrl',
  });

  function onSubmit(values: FormOutput) {
    setServerError(null);

    startTransition(async () => {
      const result = await updateHostProfile(values);

      if (!result.success) {
        if (result.error.fieldErrors) {
          for (const [field, messages] of Object.entries(
            result.error.fieldErrors
          )) {
            const first = messages[0];
            if (
              first &&
              (field === 'fullName' ||
                field === 'phone' ||
                field === 'division' ||
                field === 'district' ||
                field === 'avatarUrl')
            ) {
              form.setError(field, { message: first });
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

        <ImageUploaderWebP
          userId={profile.id}
          bucket="avatars"
          maxBytes={AVATARS_MAX_BYTES}
          pathPrefix="avatar"
          value={watchedAvatarUrl || null}
          onChange={(nextUrl) =>
            form.setValue('avatarUrl', nextUrl ?? '', { shouldValidate: true })
          }
          label={t('avatarLabel')}
          helperText={t('avatarHint')}
          previewAlt={profile.full_name}
          variant="avatar"
          disabled={isPending}
          errorMessage={form.formState.errors.avatarUrl?.message}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="fullName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('fullNameLabel')}</FormLabel>
                <FormControl>
                  <Input
                    type="text"
                    autoComplete="name"
                    placeholder={t('fullNamePlaceholder')}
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
            name="phone"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('phoneLabel')}</FormLabel>
                <FormControl>
                  <Input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="01712345678"
                    className="min-h-11 font-mono"
                    {...field}
                  />
                </FormControl>
                <FormDescription>{t('phoneHint')}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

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

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="host-readonly-email">{t('emailLabel')}</Label>
            <Input
              id="host-readonly-email"
              value={profile.email}
              readOnly
              disabled
              className="min-h-11 bg-muted/50"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="host-readonly-role">{t('roleLabel')}</Label>
            <Input
              id="host-readonly-role"
              value={roleLabel}
              readOnly
              disabled
              className="min-h-11 bg-muted/50"
            />
          </div>
        </div>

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
