'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { MailCheckIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { requestPasswordReset } from '@/features/auth/actions';
import {
  forgotPasswordSchema,
  type ForgotPasswordInput,
} from '@/features/auth/schemas';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export function ForgotPasswordForm() {
  const t = useTranslations('auth.forgotPassword');
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSent, setIsSent] = useState(false);

  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: '',
    },
  });

  function onSubmit(values: ForgotPasswordInput) {
    setServerError(null);

    startTransition(async () => {
      const result = await requestPasswordReset(values);

      if (!result.success) {
        if (result.error.fieldErrors?.email?.[0]) {
          form.setError('email', { message: result.error.fieldErrors.email[0] });
        }
        setServerError(result.error.message);
        return;
      }

      setIsSent(true);
    });
  }

  if (isSent) {
    return (
      <Card className="w-full max-w-md border-border shadow-sm">
        <CardHeader className="items-center space-y-3 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <MailCheckIcon className="size-6" />
          </div>
          <CardTitle className="text-xl font-bold sm:text-2xl">
            {t('sentTitle')}
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed">
            {t('sentBody')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'min-h-11 w-full text-sm font-semibold'
            )}
          >
            {t('backToLogin')}
          </Link>
        </CardContent>
      </Card>
    );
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
