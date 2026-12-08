import type { EventStatus } from '../../src/lib/supabase/database.types';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

interface EventSeedSpec {
  hostEmail: string;
  categorySlug: string;
  title: string;
  description: string;
  eventOffsetDays: number;
  deadlineOffsetDays: number;
  startTime: string | null;
  division: string;
  district: string;
  venueName: string;
  addressLine: string;
  guestCount: number;
  budgetMin: number;
  budgetMax: number;
  isInviteOnly: boolean;
  status: EventStatus;
}

/**
 * Seeds the S3 events from docs/13 §4.2 that require no later-slice data
 * (events 1, 4, and 6 as `published`, plus 1 `draft`), using service-role
 * inserts so monthly quota counters remain untouched.
 */
export const SEEDED_S3_EVENTS: readonly EventSeedSpec[] = [
  {
    hostEmail: 'host.dhaka@plankori.test',
    categorySlug: 'biye-reception',
    title: 'Biye & Reception — Dhanmondi / Sena Malancha, Dhaka',
    description:
      'Full Bangladeshi Biye and Bou Bhat reception in Dhaka for 450 guests. Seeking an experienced agency for floral stage architecture, guest welcome hospitality, lighting, and banquet coordination.',
    eventOffsetDays: 60,
    deadlineOffsetDays: 30,
    startTime: '19:00',
    division: 'Dhaka',
    district: 'Dhaka',
    venueName: 'Sena Malancha Convention Hall',
    addressLine: 'House 28, Road 9/A, Dhanmondi, Dhaka 1209',
    guestCount: 450,
    budgetMin: 800000,
    budgetMax: 1200000,
    isInviteOnly: false,
    status: 'published',
  },
  {
    hostEmail: 'host.corp@plankori.test',
    categorySlug: 'corporate-conference',
    title: 'Tea-Garden Executive Retreat — Sreemangal, Sylhet',
    description:
      'Two-day corporate leadership retreat in Sreemangal for 120 executives. Requires AV setup, team-building outdoor stage, transport shuttle coordination, and private gala dinner production.',
    eventOffsetDays: 60,
    deadlineOffsetDays: 30,
    startTime: '09:30',
    division: 'Sylhet',
    district: 'Moulvibazar',
    venueName: 'Grand Sultan Tea Resort & Golf',
    addressLine: 'Radhanagar, Sreemangal, Moulvibazar 3210',
    guestCount: 120,
    budgetMin: 300000,
    budgetMax: 450000,
    isInviteOnly: true,
    status: 'published',
  },
  {
    hostEmail: 'host.corp@plankori.test',
    categorySlug: 'concert-cultural',
    title: 'University Open-Air Concert — Gazipur',
    description:
      'Large-scale campus cultural festival and open-air live concert in Gazipur for 1,200 attendees. Needs line-array audio, P3 LED wall, truss stage lighting, security barricades, and artist hospitality.',
    eventOffsetDays: 60,
    deadlineOffsetDays: 30,
    startTime: '16:00',
    division: 'Dhaka',
    district: 'Gazipur',
    venueName: 'Gazipur Central University Open Ground',
    addressLine: 'Board Bazar Campus Ground, Gazipur 1704',
    guestCount: 1200,
    budgetMin: 600000,
    budgetMax: 900000,
    isInviteOnly: false,
    status: 'published',
  },
  {
    hostEmail: 'host.dhaka@plankori.test',
    categorySlug: 'gaye-holud',
    title: 'Gaye Holud & Mehendi Evening — Dhanmondi, Dhaka',
    description:
      'Traditional marigold Gaye Holud and Mehendi evening for 200 family and friends. Draft brief to finalize floral theme, dhol troupe, and traditional pitha/chotpoti stalls.',
    eventOffsetDays: 65,
    deadlineOffsetDays: 32,
    startTime: '17:30',
    division: 'Dhaka',
    district: 'Dhaka',
    venueName: 'Dhanmondi Lake Amphitheatre Lawn',
    addressLine: 'Road 8/A, Dhanmondi, Dhaka 1209',
    guestCount: 200,
    budgetMin: 200000,
    budgetMax: 300000,
    isInviteOnly: false,
    status: 'draft',
  },
];

export const s03EventsSeed: SeedSliceModule = {
  id: 's03-events',
  description: 'Seed S3 published and draft Bangladeshi events without touching quota',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const { data: categories, error: catErr } = await admin
      .from('event_categories')
      .select('id, slug')
      .eq('is_active', true);

    if (catErr || !categories || categories.length === 0) {
      throw new Error(
        `Failed to load event_categories (apply 0003_s03_events.sql first): ${catErr?.message ?? 'empty'}`
      );
    }

    const catIdBySlug = new Map(categories.map((c) => [c.slug, c.id]));
    const todayDhaka = getTodayInDhaka();

    let syncedCount = 0;

    for (const spec of SEEDED_S3_EVENTS) {
      const host = accountsByEmail.get(spec.hostEmail);
      if (!host) {
        throw new Error(`Seeded host account missing from context: ${spec.hostEmail}`);
      }

      const categoryId = catIdBySlug.get(spec.categorySlug);
      if (!categoryId) {
        throw new Error(`Event category slug not found: ${spec.categorySlug}`);
      }

      const eventDate = addDaysToDhakaDate(todayDhaka, spec.eventOffsetDays);
      const deadlineDate = addDaysToDhakaDate(
        todayDhaka,
        spec.deadlineOffsetDays
      );
      const biddingDeadline = dhakaLocalDateTimeToIso(deadlineDate, '18:00');
      if (!biddingDeadline) {
        throw new Error(`Failed to build Dhaka bidding deadline for ${spec.title}`);
      }

      const { data: existing } = await admin
        .from('events')
        .select('id')
        .eq('host_id', host.userId)
        .eq('title', spec.title)
        .maybeSingle();

      const payload = {
        host_id: host.userId,
        category_id: categoryId,
        title: spec.title,
        description: spec.description,
        event_date: eventDate,
        event_end_date: null,
        start_time: spec.startTime,
        division: spec.division,
        district: spec.district,
        venue_name: spec.venueName,
        address_line: spec.addressLine,
        guest_count: spec.guestCount,
        budget_min: spec.budgetMin,
        budget_max: spec.budgetMax,
        bidding_deadline: biddingDeadline,
        is_invite_only: spec.isInviteOnly,
        status: spec.status,
        published_at: spec.status === 'draft' ? null : new Date().toISOString(),
        deleted_at: null,
      };

      if (existing) {
        const { error: updErr } = await admin
          .from('events')
          .update(payload)
          .eq('id', existing.id);
        if (updErr) {
          throw new Error(
            `Failed updating seeded event "${spec.title}": ${updErr.message}`
          );
        }
      } else {
        const { error: insErr } = await admin.from('events').insert(payload);
        if (insErr) {
          throw new Error(
            `Failed inserting seeded event "${spec.title}": ${insErr.message}`
          );
        }
      }

      syncedCount += 1;
    }

    console.log(`Synced ${syncedCount} S3 seeded event(s) (quota untouched).`);
  },
};
