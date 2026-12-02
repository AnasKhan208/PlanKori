import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireRoleProfile } from '@/features/auth/queries';
import { EventWizardForm } from '@/features/events/components/EventWizardForm';
import {
  getActiveEventCategories,
  getHostEventDetail,
  getHostMonthlyQuotaSummary,
} from '@/features/events/queries';
import { canHostEditEventContent } from '@/lib/constants/state-transitions';
import { createServerSupabase } from '@/lib/supabase/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('events.wizard');
  return { title: `${t('pageTitleCreate')} | PlanKori` };
}

interface HostNewEventPageProps {
  searchParams: Promise<{
    eventId?: string;
  }>;
}

export default async function HostNewEventPage({
  searchParams,
}: HostNewEventPageProps) {
  const session = await requireRoleProfile('host');
  const { eventId } = await searchParams;
  const supabase = await createServerSupabase();

  const [t, categories, quota, profileRes, existingEvent] = await Promise.all([
    getTranslations('events.wizard'),
    getActiveEventCategories(),
    getHostMonthlyQuotaSummary(session.userId),
    supabase
      .from('profiles')
      .select('division, district')
      .eq('id', session.userId)
      .maybeSingle(),
    eventId ? getHostEventDetail(session.userId, eventId) : Promise.resolve(null),
  ]);

  if (eventId && !existingEvent) {
    notFound();
  }

  if (
    existingEvent &&
    (!canHostEditEventContent(existingEvent.status) ||
      (existingEvent.status === 'published' && existingEvent.activeBidsCount > 0))
  ) {
    redirect(`/host/events/${existingEvent.id}`);
  }

  const pageTitle = existingEvent
    ? existingEvent.status === 'published'
      ? t('pageTitleEditPublished')
      : t('pageTitleEditDraft')
    : t('pageTitleCreate');

  const pageSubtitle =
    existingEvent?.status === 'published'
      ? t('pageSubtitleEditPublished')
      : t('pageSubtitleCreate');

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {pageTitle}
        </h1>
        <p className="text-sm text-muted-foreground">{pageSubtitle}</p>
      </div>

      <EventWizardForm
        hostId={session.userId}
        categories={categories}
        quota={quota}
        initialEvent={existingEvent}
        defaultDivision={profileRes.data?.division ?? null}
        defaultDistrict={profileRes.data?.district ?? null}
      />
    </div>
  );
}
