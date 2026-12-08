import { ArrowRightIcon, HelpCircleIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getOptionalSessionProfile } from '@/features/auth/queries';
import { CommissionExplainer } from '@/features/subscriptions/components/CommissionExplainer';
import { PricingCards } from '@/features/subscriptions/components/PricingCards';
import { getPublicPricingData } from '@/features/subscriptions/queries';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default async function PricingPage() {
  const [session, pricing] = await Promise.all([
    getOptionalSessionProfile(),
    getPublicPricingData(),
  ]);
  const t = await getTranslations('pricing');

  const faqKeys = ['q1', 'q2', 'q3', 'q4'] as const;

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:px-6 sm:py-14">
      <section className="mx-auto max-w-3xl space-y-3 text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
          {t('pageTitle')}
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('pageSubtitle')}
        </p>
      </section>

      <PricingCards
        plans={pricing.plans}
        companyCommissionPct={pricing.commission.companyPct}
        vendorCommissionPct={pricing.commission.vendorPct}
        isAuthenticated={Boolean(session)}
      />

      <CommissionExplainer
        companyPct={pricing.commission.companyPct}
        vendorPct={pricing.commission.vendorPct}
        minPct={pricing.commission.minPct}
        maxPct={pricing.commission.maxPct}
      />

      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <HelpCircleIcon className="size-5 text-primary" />
          <h2 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
            {t('faq.title')}
          </h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {faqKeys.map((key) => (
            <Card key={key} className="border-border bg-card shadow-xs">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold text-foreground sm:text-base">
                  {t(`faq.${key}.question`)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {t(`faq.${key}.answer`)}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center sm:p-8">
        <h2 className="text-lg font-extrabold text-foreground sm:text-xl">
          {t('cta.title')}
        </h2>
        <p className="mx-auto mt-1.5 max-w-xl text-xs text-muted-foreground sm:text-sm">
          {t('cta.subtitle')}
        </p>
        <div className="mt-5 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <Link
            href={session ? '/settings/subscription' : '/register'}
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 gap-1.5 px-6 text-sm font-semibold'
            )}
          >
            <span>
              {session ? t('cta.manageSubscription') : t('cta.createAccount')}
            </span>
            <ArrowRightIcon className="size-4" />
          </Link>
        </div>
      </section>
    </div>
  );
}
