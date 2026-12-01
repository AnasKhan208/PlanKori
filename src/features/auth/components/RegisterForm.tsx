'use client';

import { useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2Icon,
  CalendarHeartIcon,
  CheckCircle2Icon,
  MailCheckIcon,
  StoreIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { registerUser } from '@/features/auth/actions';
import {
  PUBLIC_SIGNUP_ROLES,
  registerSchema,
  type PublicSignupRole,
  type RegisterInput,
} from '@/features/auth/schemas';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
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
import { cn } from '@/lib/utils';

const ROLE_ICONS: Record<PublicSignupRole, typeof CalendarHeartIcon> = {
  host: CalendarHeartIcon,
  company: Building2Icon,
  vendor: StoreIcon,
};

export function RegisterForm() {
  const t = useTranslations('auth.register');
  const tRoles = useTranslations('roles');
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [completedState, setCompletedState] = useState<{
    requiresEmailConfirm: boolean;
  } | null>(null);

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: '',
      email: '',
      password: '',
      role: 'host',
      businessName: '',
    },
  });

  const selectedRole = useWatch({
    control: form.control,
    name: 'role',
  });

  function onSubmit(values: RegisterInput) {
    setServerError(null);

    startTransition(async () => {
      const result = await registerUser(values);

      if (!result.success) {
        if (result.error.fieldErrors) {
          for (const [field, messages] of Object.entries(
            result.error.fieldErrors
          )) {
            const firstMsg = messages[0];
            if (
              firstMsg &&
              (field === 'fullName' ||
                field === 'email' ||
                field === 'password' ||
                field === 'role' ||
                field === 'businessName')
            ) {
              form.setError(field, { message: firstMsg });
            }
          }
        }
        setServerError(result.error.message);
        return;
      }

      setCompletedState({
        requiresEmailConfirm: result.data.requiresEmailConfirm,
      });
    });
  }

  if (completedState) {
    const isConfirmRequired = completedState.requiresEmailConfirm;
    return (
      <Card className="w-full max-w-lg border-border shadow-sm">
        <CardHeader className="items-center space-y-3 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            {isConfirmRequired ? (
              <MailCheckIcon className="size-6" />
            ) : (
              <CheckCircle2Icon className="size-6" />
            )}
          </div>
          <h1
            data-slot="card-title"
            className="font-heading text-xl leading-snug font-bold sm:text-2xl"
          >
            {isConfirmRequired ? t('confirmOnTitle') : t('confirmOffTitle')}
          </h1>
          <CardDescription className="max-w-md text-sm leading-relaxed">
            {isConfirmRequired ? t('confirmOnBody') : t('confirmOffBody')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 w-full text-sm font-semibold'
            )}
          >
            {t('goToLogin')}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-lg border-border shadow-sm">
      <CardHeader className="space-y-1.5">
        <h1
          data-slot="card-title"
          className="font-heading text-xl leading-snug font-bold tracking-tight text-foreground sm:text-2xl"
        >
          {t('title')}
        </h1>
        <CardDescription className="text-sm text-muted-foreground">
          {t('subtitle')}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {serverError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive"
          >
            {serverError}
          </div>
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('roleLabel')}</FormLabel>
                  <div
                    role="radiogroup"
                    aria-label={t('roleLabel')}
                    className="grid gap-2.5"
                  >
                    {PUBLIC_SIGNUP_ROLES.map((roleOption) => {
                      const Icon = ROLE_ICONS[roleOption];
                      const isSelected = field.value === roleOption;
                      return (
                        <button
                          key={roleOption}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => field.onChange(roleOption)}
                          className={cn(
                            'flex min-h-14 w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                            isSelected
                              ? 'border-primary bg-primary/5 ring-1 ring-primary'
                              : 'border-border bg-card hover:bg-muted/50'
                          )}
                        >
                          <div
                            className={cn(
                              'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
                              isSelected
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            <Icon className="size-4" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-sm font-semibold text-foreground">
                              {tRoles(`${roleOption}.label`)}
                            </p>
                            <p className="text-xs leading-snug text-muted-foreground">
                              {tRoles(`${roleOption}.shortDesc`)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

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

            {(selectedRole === 'company' || selectedRole === 'vendor') && (
              <FormField
                control={form.control}
                name="businessName"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between gap-2">
                      <FormLabel>
                        {selectedRole === 'company'
                          ? t('businessNameCompanyLabel')
                          : t('businessNameVendorLabel')}
                      </FormLabel>
                      <span className="text-xs text-muted-foreground">
                        ({t('optionalTag')})
                      </span>
                    </div>
                    <FormControl>
                      <Input
                        type="text"
                        autoComplete="organization"
                        placeholder={
                          selectedRole === 'company'
                            ? t('businessNameCompanyPlaceholder')
                            : t('businessNameVendorPlaceholder')
                        }
                        className="min-h-11"
                        {...field}
                        value={field.value ?? ''}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('emailLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      placeholder={t('emailPlaceholder')}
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
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('passwordLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder={t('passwordPlaceholder')}
                      className="min-h-11"
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>{t('passwordHint')}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button
              type="submit"
              disabled={isPending}
              className="min-h-11 w-full text-sm font-semibold"
            >
              {isPending ? t('submittingButton') : t('submitButton')}
            </Button>
          </form>
        </Form>
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border bg-muted/30 py-3.5 text-sm">
        <span className="text-muted-foreground">{t('haveAccount')}</span>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center px-1 font-semibold text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
        >
          {t('loginLink')}
        </Link>
      </CardFooter>
    </Card>
  );
}
