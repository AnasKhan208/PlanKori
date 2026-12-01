import {
  Building2Icon,
  CakeIcon,
  CalendarHeartIcon,
  GemIcon,
  GraduationCapIcon,
  HeartHandshakeIcon,
  MusicIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StoreIcon,
  WalletIcon,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default async function LandingPage() {
  const t = await getTranslations('landing');

  const roleTracks = [
    {
      id: 'host',
      icon: CalendarHeartIcon,
      title: t('hostTrackTitle'),
      steps: [
        { title: t('hostStep1Title'), body: t('hostStep1Body') },
        { title: t('hostStep2Title'), body: t('hostStep2Body') },
        { title: t('hostStep3Title'), body: t('hostStep3Body') },
      ],
    },
    {
      id: 'company',
      icon: Building2Icon,
      title: t('companyTrackTitle'),
      steps: [
        { title: t('companyStep1Title'), body: t('companyStep1Body') },
        { title: t('companyStep2Title'), body: t('companyStep2Body') },
        { title: t('companyStep3Title'), body: t('companyStep3Body') },
      ],
    },
    {
      id: 'vendor',
      icon: StoreIcon,
      title: t('vendorTrackTitle'),
      steps: [
        { title: t('vendorStep1Title'), body: t('vendorStep1Body') },
        { title: t('vendorStep2Title'), body: t('vendorStep2Body') },
        { title: t('vendorStep3Title'), body: t('vendorStep3Body') },
      ],
    },
  ];

  const categories = [
    {
      slug: 'biye-reception',
      icon: HeartHandshakeIcon,
      title: t('catBiyeTitle'),
      desc: t('catBiyeDesc'),
    },
    {
      slug: 'gaye-holud',
      icon: SparklesIcon,
      title: t('catHoludTitle'),
      desc: t('catHoludDesc'),
    },
    {
      slug: 'akht-nikah',
      icon: GemIcon,
      title: t('catAkhtTitle'),
      desc: t('catAkhtDesc'),
    },
    {
      slug: 'corporate-conference',
      icon: Building2Icon,
      title: t('catCorpTitle'),
      desc: t('catCorpDesc'),
    },
    {
      slug: 'birthday-anniversary',
      icon: CakeIcon,
      title: t('catBirthdayTitle'),
      desc: t('catBirthdayDesc'),
    },
    {
      slug: 'concert-cultural',
      icon: MusicIcon,
      title: t('catConcertTitle'),
      desc: t('catConcertDesc'),
    },
    {
      slug: 'university-reunion',
      icon: GraduationCapIcon,
      title: t('catReunionTitle'),
      desc: t('catReunionDesc'),
    },
  ];

  return (
    <div className="divide-y divide-border">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-primary/5 via-background to-background px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-5xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-marigold/35 bg-marigold-tint px-3.5 py-1 text-xs font-semibold text-accent-foreground">
            <SparklesIcon className="size-3.5 text-marigold" />
            <span>{t('eyebrow')}</span>
          </span>

          <h1 className="mx-auto mt-5 max-w-3xl text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            {t('heroTitle')}
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            {t('heroSubtitle')}
          </p>

          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link
              href="/register"
              className={cn(
                buttonVariants({ variant: 'default' }),
                'min-h-12 px-6 text-sm font-semibold shadow-xs'
              )}
            >
              {t('primaryCta')}
            </Link>
            <Link
              href="/login"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-12 bg-card px-6 text-sm font-semibold'
              )}
            >
              {t('secondaryCta')}
            </Link>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-2.5 text-xs font-medium text-muted-foreground sm:gap-4">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2">
              <ShieldCheckIcon className="size-4 text-primary" />
              <span>{t('pillVerified')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2">
              <WalletIcon className="size-4 text-primary" />
              <span>{t('pillEscrow')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 font-mono">
              <span className="font-bold text-marigold">৳</span>
              <span className="font-sans">{t('pillBdt')}</span>
            </span>
          </div>
        </div>
      </section>

      {/* How It Works: 3 Steps for Host / Company / Vendor */}
      <section id="how-it-works" className="px-4 py-14 sm:px-6 sm:py-18">
        <div className="mx-auto max-w-6xl">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {t('howTitle')}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t('howSubtitle')}
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            {roleTracks.map((track) => {
              const Icon = track.icon;
              return (
                <Card key={track.id} className="border-border bg-card shadow-xs">
                  <CardHeader className="border-b border-border/70 pb-4">
                    <div className="flex items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Icon className="size-5" />
                      </div>
                      <CardTitle className="text-lg font-bold">
                        {track.title}
                      </CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-4">
                    {track.steps.map((step) => (
                      <div key={step.title} className="space-y-1">
                        <h3 className="text-sm font-semibold text-foreground">
                          {step.title}
                        </h3>
                        <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                          {step.body}
                        </p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* Static Bangladesh Event Categories */}
      <section
        id="event-categories"
        className="bg-muted/35 px-4 py-14 sm:px-6 sm:py-18"
      >
        <div className="mx-auto max-w-6xl">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {t('categoriesTitle')}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t('categoriesSubtitle')}
            </p>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((cat) => {
              const Icon = cat.icon;
              return (
                <Card
                  key={cat.slug}
                  className="border-border bg-card transition-colors hover:border-primary/40"
                >
                  <CardHeader className="space-y-2">
                    <div className="flex size-9 items-center justify-center rounded-lg bg-marigold-tint text-accent-foreground">
                      <Icon className="size-4 text-marigold" />
                    </div>
                    <CardTitle className="text-base font-bold">
                      {cat.title}
                    </CardTitle>
                    <CardDescription className="text-xs leading-relaxed sm:text-sm">
                      {cat.desc}
                    </CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-4xl rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center sm:p-10">
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t('ctaBannerTitle')}
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">
            {t('ctaBannerSubtitle')}
          </p>
          <div className="mt-6 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link
              href="/register"
              className={cn(
                buttonVariants({ variant: 'default' }),
                'min-h-11 px-6 text-sm font-semibold'
              )}
            >
              {t('primaryCta')}
            </Link>
            <Link
              href="/login"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'min-h-11 bg-card px-6 text-sm font-semibold'
              )}
            >
              {t('secondaryCta')}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
