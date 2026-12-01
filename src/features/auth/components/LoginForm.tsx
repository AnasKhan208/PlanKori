'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { MailWarningIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  loginUser,
  resendVerificationEmail,
} from '@/features/auth/actions';
import {
  loginSchema,
  type LoginInput,
} from '@/features/auth/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';

interface LoginFormProps {
  nextPath?: string;
  initialNotice?: 'callback_failed' | 'account_inactive';
}

export function LoginForm({ nextPath, initialNotice }: LoginFormProps) {
  const t = useTranslations('auth.login');
  const tErrors = useTranslations('auth.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isResending, startResendTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(() => {
    if (initialNotice === 'callback_failed') {
      return tErrors('callbackFailed');
    }
    if (initialNotice === 'account_inactive') {
      return tErrors('accountInactive');
    }
    return null;
  });
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
      next: nextPath ?? '',
    },
  });

  function onSubmit(values: LoginInput) {
    setServerError(null);
    setResendMessage(null);
    setUnconfirmedEmail(null);

    startTransition(async () => {
      const result = await loginUser({
        ...values,
        next: nextPath,
      });

      if (!result.success) {
        if (result.error.code === 'VERIFICATION_REQUIRED') {
          setUnconfirmedEmail(values.email);
          return;
        }

        if (result.error.fieldErrors) {
          for (const [field, messages] of Object.entries(
            result.error.fieldErrors
          )) {
            const firstMsg = messages[0];
            if (firstMsg && (field === 'email' || field === 'password')) {
              form.setError(field, { message: firstMsg });
            }
          }
        }
        setServerError(result.error.message);
        return;
      }

      router.push(result.data.redirectTo);
      router.refresh();
    });
  }

  function handleResendVerification() {
    if (!unconfirmedEmail) {
      return;
    }

    startResendTransition(async () => {
      const result = await resendVerificationEmail({
        email: unconfirmedEmail,
      });

      if (!result.success) {
        toast.error(result.error.message);
        return;
      }

      setResendMessage(t('resendSent'));
      toast.success(t('resendSent'));
    });
  }

  return (
    <Card className="w-full max-w-md border-border shadow-sm">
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

        {unconfirmedEmail && (
          <div
            role="alert"
            className="space-y-3 rounded-lg border border-marigold/40 bg-marigold-tint/70 p-4 text-sm text-accent-foreground"
          >
            <div className="flex items-start gap-2.5">
              <MailWarningIcon className="mt-0.5 size-5 shrink-0 text-marigold" />
              <div className="space-y-1">
                <p className="font-semibold">{t('verifyTitle')}</p>
                <p className="text-xs leading-relaxed">{t('verifyBody')}</p>
              </div>
            </div>
            {resendMessage ? (
              <p className="rounded-md bg-card/80 px-3 py-2 text-xs font-medium text-primary">
                {resendMessage}
              </p>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={isResending}
                onClick={handleResendVerification}
                className="min-h-11 w-full bg-card"
              >
                {isResending ? t('resendingButton') : t('resendButton')}
              </Button>
            )}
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

            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel>{t('passwordLabel')}</FormLabel>
                    <Link
                      href="/forgot-password"
                      className="inline-flex min-h-9 items-center text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm px-1"
                    >
                      {t('forgotPasswordLink')}
                    </Link>
                  </div>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="current-password"
                      placeholder={t('passwordPlaceholder')}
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

      <CardFooter className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border bg-muted/30 py-3.5 text-sm">
        <span className="text-muted-foreground">{t('noAccount')}</span>
        <Link
          href="/register"
          className="inline-flex min-h-11 items-center px-1 font-semibold text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none rounded-sm"
        >
          {t('registerLink')}
        </Link>
      </CardFooter>
    </Card>
  );
}
