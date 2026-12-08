import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAuthenticatedProfile } from '@/features/auth/queries';
import { PaymentResultView } from '@/features/payments/components/PaymentResultView';
import { getPaymentResultByReference } from '@/features/payments/queries';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payments.result');
  return { title: t('metaTitle') };
}

interface PaymentResultPageProps {
  searchParams: Promise<{ ref?: string }>;
}

export default async function PaymentResultPage({
  searchParams,
}: PaymentResultPageProps) {
  const session = await requireAuthenticatedProfile();
  const sp = await searchParams;
  const ref = sp.ref?.trim() ?? '';

  if (!ref) {
    notFound();
  }

  const result = await getPaymentResultByReference(session.userId, ref);
  if (!result) {
    notFound();
  }

  return (
    <div className="py-4">
      <PaymentResultView
        key={`${result.paymentReference}:${result.status}`}
        initialResult={result}
      />
    </div>
  );
}
