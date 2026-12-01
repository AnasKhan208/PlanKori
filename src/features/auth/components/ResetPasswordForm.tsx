'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { resetPassword } from '@/features/auth/actions';
import {
  resetPasswordSchema,
  type ResetPasswordInput,
} from '@/features/auth/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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

export function ResetPasswordForm() {
  const t = useTranslations('auth.resetPassword');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      password: '',
      confirmPassword: '',
    },
  });

  function onSubmit(values: ResetPasswordInput) {
    setServerError(null);

    startTransition(async () => {
      const result = await resetPassword(values);

      if (!result.success) {
        if (result.error.fieldErrors) {
          for (const [field, messages] of Object.entries(
            result.error.fieldErrors
          )) {
            const firstMsg = messages[0];
            if (
              firstMsg &&
              (field === 'password' || field === 'confirmPassword')
            ) {
              form.setError(field, { message: firstMsg });
            }
          }
        }
        setServerError(result.error.message);
        return;
      }

      toast.success(t('successToast'));
      router.push(result.data.redirectTo);
      router.refresh();
    });
  }

  return (
    <Card className="w-full max-w-md border-border shadow-sm">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {t('title')}
        </CardTitle>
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

            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('confirmPasswordLabel')}</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder={t('confirmPasswordPlaceholder')}
                      className="min-h-11"
                      {...field}
                    />
                  </FormControl>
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

      <CardFooter className="justify-center border-t border-border bg-muted/30 py-3.5 text-sm">
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center px-2 font-semibold text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
        >
          {t('backToLogin')}
        </Link>
      </CardFooter>
    </Card>
  );
}
