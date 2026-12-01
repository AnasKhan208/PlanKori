import { redirect } from 'next/navigation';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { getOptionalSessionProfile } from '@/features/auth/queries';
import {
  getDashboardPathForRole,
  sanitizeRedirectPath,
} from '@/lib/utils/auth-routing';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const session = await getOptionalSessionProfile();
  if (session) {
    redirect(getDashboardPathForRole(session.role));
  }

  const resolvedParams = await searchParams;
  const safeNext = sanitizeRedirectPath(resolvedParams.next, '');
  const initialNotice =
    resolvedParams.error === 'callback_failed' ||
    resolvedParams.error === 'account_inactive'
      ? resolvedParams.error
      : undefined;

  return (
    <LoginForm
      nextPath={safeNext || undefined}
      initialNotice={initialNotice}
    />
  );
}
