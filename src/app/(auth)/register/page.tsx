import { redirect } from 'next/navigation';
import { RegisterForm } from '@/features/auth/components/RegisterForm';
import { getOptionalSessionProfile } from '@/features/auth/queries';
import { getDashboardPathForRole } from '@/lib/utils/auth-routing';

export default async function RegisterPage() {
  const session = await getOptionalSessionProfile();
  if (session) {
    redirect(getDashboardPathForRole(session.role));
  }

  return <RegisterForm />;
}
