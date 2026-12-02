import type { Json } from '../../src/lib/supabase/database.types';
import {
  addDaysToDhakaDate,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

interface BidSeedSpec {
  eventTitle: string;
  companyEmail: string;
  proposedAmount: number;
  coverLetter: string;
  packageDetails: Array<{
    title: string;
    description: string;
    quantity: number;
    unit_price: number;
  }>;
  proposedTimeline: Array<{
    title: string;
    dueOffsetDaysFromToday: number;
    notes: string;
  }>;
}

const SEEDED_S4_BIDS: readonly BidSeedSpec[] = [
  {
    // Seeded Event 1 (Biye & Reception — Dhanmondi / Sena Malancha, Dhaka; budget 800k–1.2M)
    eventTitle: 'Biye & Reception — Dhanmondi / Sena Malancha, Dhaka',
    companyEmail: 'company.utsab@plankori.test',
    proposedAmount: 985000,
    coverLetter:
      'Utsab Architects BD specializes in luxury Dhaka weddings at Sena Malancha. Our proposal covers full floral mandap architecture, ambient warm chandelier rigging, dedicated hospitality ushers, and seamless vendor coordination from pre-event setup through Bou Bhat wrap-up.',
    packageDetails: [
      {
        title: 'Shahi Floral Stage, Gate & Walkway Decor',
        description:
          'Fresh marigold, tuberose, and imported orchid stage with custom brass props and LED wash.',
        quantity: 1,
        unit_price: 420000,
      },
      {
        title: 'Banquet Hospitality & Guest Management Team',
        description:
          '12 uniformed coordinators, VIP family lounge setup, and dining flow management for 450 guests.',
        quantity: 1,
        unit_price: 290000,
      },
      {
        title: 'Ambient Lighting, Sound & Backup Power',
        description:
          'Warm truss par cans, wireless stage audio, and silent generator backup coordination.',
        quantity: 1,
        unit_price: 275000,
      },
    ],
    proposedTimeline: [
      {
        title: 'Sena Malancha Floorplan & Floral Moodboard Sign-off',
        dueOffsetDaysFromToday: 15,
        notes: 'Confirm stage dimensions and color palette with host family.',
      },
      {
        title: 'Vendor Lock-in & Lighting Rigging Schedule',
        dueOffsetDaysFromToday: 38,
        notes: 'Finalize catering table layout and acoustic check.',
      },
      {
        title: 'Overnight Setup & Event-Day Execution',
        dueOffsetDaysFromToday: 59,
        notes: 'Full crew on site 12 hours before guest arrival.',
      },
    ],
  },
  {
    // Seeded Event 1 second bid (company.shonar)
    eventTitle: 'Biye & Reception — Dhanmondi / Sena Malancha, Dhaka',
    companyEmail: 'company.shonar@plankori.test',
    proposedAmount: 1050000,
    coverLetter:
      'Shonar Bangla Events brings 8+ years of Dhanmondi and Banani wedding production experience. Our end-to-end package delivers regal stage artistry, synchronized dhol welcome, and full vendor logistics with transparent milestone accountability.',
    packageDetails: [
      {
        title: 'Heritage Royal Biye Stage & Photo Booth',
        description:
          'Handcrafted wooden archways, fresh floral canopies, and dedicated couple portrait backdrop.',
        quantity: 1,
        unit_price: 550000,
      },
      {
        title: 'Full Event Production & Guest Logistics',
        description:
          'End-to-end hospitality desk, valet marshals, and vendor cue management for 450 guests.',
        quantity: 1,
        unit_price: 500000,
      },
    ],
    proposedTimeline: [],
  },
  {
    // Seeded Event 6 (University Open-Air Concert — Gazipur; budget 600k–900k)
    eventTitle: 'University Open-Air Concert — Gazipur',
    companyEmail: 'company.utsab@plankori.test',
    proposedAmount: 780000,
    coverLetter:
      'Utsab Architects BD has produced large-scale university fests across Dhaka and Gazipur. Our concert package includes weatherproof truss staging, P3 LED backdrop, high-SPL line-array engineering, and crowd barricade safety management for 1,200 attendees.',
    packageDetails: [
      {
        title: 'Outdoor Truss Stage & P3 LED Backdrop',
        description:
          '40ft weatherproof concert stage with 24x12ft P3 LED wall and stage wings.',
        quantity: 1,
        unit_price: 430000,
      },
      {
        title: 'Line-Array Audio, Crowd Barricades & Artist Hospitality',
        description:
          'Dual 12-box line-array system, Mojo crowd barriers, greenroom tents, and security stewards.',
        quantity: 1,
        unit_price: 350000,
      },
    ],
    proposedTimeline: [
      {
        title: 'Campus Ground Safety & Power Audit',
        dueOffsetDaysFromToday: 25,
        notes: 'Coordinate campus proctor permissions and 3-phase generator placement.',
      },
      {
        title: 'Rigging, Soundcheck & Show Execution',
        dueOffsetDaysFromToday: 59,
        notes: 'Soundcheck completed 4 hours before gates open.',
      },
    ],
  },
];

export const s04BidsSeed: SeedSliceModule = {
  id: 's04-bids',
  description: 'Seed S4 realistic Bangladeshi bids without touching quota counters',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;
    const todayDhaka = getTodayInDhaka();

    let syncedCount = 0;

    for (const spec of SEEDED_S4_BIDS) {
      const account = accountsByEmail.get(spec.companyEmail);
      if (!account) {
        throw new Error(
          `Seeded company account missing from context: ${spec.companyEmail}`
        );
      }

      const { data: companyRow, error: compErr } = await admin
        .from('companies')
        .select('id')
        .eq('owner_id', account.userId)
        .single();

      if (compErr || !companyRow) {
        throw new Error(
          `Company profile missing for ${spec.companyEmail}: ${compErr?.message ?? 'none'}`
        );
      }

      const { data: eventRow, error: evtErr } = await admin
        .from('events')
        .select('id, event_date, bidding_deadline')
        .eq('title', spec.eventTitle)
        .is('deleted_at', null)
        .maybeSingle();

      if (evtErr || !eventRow) {
        throw new Error(
          `Seeded event "${spec.eventTitle}" missing: ${evtErr?.message ?? 'not found'}`
        );
      }

      const validUntil = getSuggestedBidValidUntilIso(
        eventRow.bidding_deadline,
        eventRow.event_date
      );

      const timelinePayload = spec.proposedTimeline.map((tl) => ({
        title: tl.title,
        due_date: addDaysToDhakaDate(todayDhaka, tl.dueOffsetDaysFromToday),
        notes: tl.notes,
      }));

      const { error: upsertErr } = await admin.from('bids').upsert(
        {
          event_id: eventRow.id,
          company_id: companyRow.id,
          proposed_amount: spec.proposedAmount,
          cover_letter: spec.coverLetter,
          package_details: spec.packageDetails as unknown as Json,
          proposed_timeline: timelinePayload as unknown as Json,
          valid_until: validUntil,
          status: 'submitted',
          withdrawn_at: null,
        },
        { onConflict: 'event_id,company_id' }
      );

      if (upsertErr) {
        throw new Error(
          `Failed upserting seeded bid for "${spec.eventTitle}" / ${spec.companyEmail}: ${upsertErr.message}`
        );
      }

      syncedCount += 1;
    }

    console.log(`Synced ${syncedCount} S4 seeded bid(s) (quota untouched).`);
  },
};
