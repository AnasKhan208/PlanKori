import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { ReceiptView } from '@/features/payments/components/ReceiptView';
import { getReceiptById } from '@/features/payments/queries';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payments.receipt');
  return { title: t('metaTitle') };
}

interface PaymentReceiptPageProps {
  params: Promise<{ paymentId: string }>;
}

export default async function PaymentReceiptPage({
  params,
}: PaymentReceiptPageProps) {
  const [{ paymentId }, session] = await Promise.all([
    params,
    requireAuthenticatedProfile(),
  ]);

  const receipt = await getReceiptById(paymentId);
  if (!receipt) {
    notFound();
  }

  const backHref =
    session.role === 'host'
      ? '/host/payments'
      : session.role === 'company'
        ? '/company/payments'
        : session.role === 'vendor'
          ? '/vendor/payments'
          : '/admin/dashboard';

  return (
    <div className="py-4 print:py-0">
      <ReceiptView receipt={receipt} backHref={backHref} />
    </div>
  );
}
