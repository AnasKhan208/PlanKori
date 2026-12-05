import type { Json } from '../../src/lib/supabase/database.types';
import { calculateMilestoneSchedule } from '../../src/lib/utils/currency';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

const EVENT_4_TITLE = 'Tea-Garden Executive Retreat — Sreemangal, Sylhet';
const EVENT_2_TITLE = 'Gaye Holud Night — Banani, Dhaka';

/**
 * Seeds Slice S5 data idempotently using service-role writes (quotas untouched):
 * 1. Direct invitations on seeded Event 4 (invite-only) so `company.utsab` has a
 *    pending invitation and `company.shonar` has a viewed invitation.
 * 2. Awarded Event 2 (`Gaye Holud Night — Banani, Dhaka`) owned by `host.dhaka`,
 *    awarded to `company.utsab` for 3,00,000 BDT with `company.shonar` rejected
 *    and the canonical 3 Track 1 `escrow_milestones` schedule.
 */
export const s05InvitesAwardSeed: SeedSliceModule = {
  id: 's05-invites-award',
  description:
    'Seed S5 direct invitations (Event 4) and awarded Event 2 with Track 1 milestones',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const hostDhaka = accountsByEmail.get('host.dhaka@plankori.test');
    const hostCorp = accountsByEmail.get('host.corp@plankori.test');
    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const shonarAccount = accountsByEmail.get('company.shonar@plankori.test');

    if (!hostDhaka || !hostCorp || !utsabAccount || !shonarAccount) {
      throw new Error(
        'Missing seeded host/company accounts required by s05-invites-award'
      );
    }

    const [{ data: utsabComp, error: utsabErr }, { data: shonarComp, error: shonarErr }] =
      await Promise.all([
        admin
          .from('companies')
          .select('id')
          .eq('owner_id', utsabAccount.userId)
          .single(),
        admin
          .from('companies')
          .select('id')
          .eq('owner_id', shonarAccount.userId)
          .single(),
      ]);

    if (utsabErr || !utsabComp || shonarErr || !shonarComp) {
      throw new Error('Missing seeded company rows for s05-invites-award');
    }

    // ------------------------------------------------------------------------
    // 1. Direct invitations on seeded Event 4 (invite-only corporate retreat)
    // ------------------------------------------------------------------------
    const { data: event4, error: evt4Err } = await admin
      .from('events')
      .select('id')
      .eq('host_id', hostCorp.userId)
      .eq('title', EVENT_4_TITLE)
      .is('deleted_at', null)
      .maybeSingle();

    if (evt4Err || !event4) {
      throw new Error(
        `Seeded Event 4 "${EVENT_4_TITLE}" missing: ${evt4Err?.message ?? 'not found'}`
      );
    }

    const nowIso = new Date().toISOString();
    const { error: invErr } = await admin.from('event_invitations').upsert(
      [
        {
          event_id: event4.id,
          company_id: utsabComp.id,
          invited_by: hostCorp.userId,
          status: 'pending',
          message:
            'We would love Utsab Architects BD to submit a tailored Executive Retreat proposal for our Sreemangal leadership offsite.',
          responded_at: null,
          decline_reason: null,
        },
        {
          event_id: event4.id,
          company_id: shonarComp.id,
          invited_by: hostCorp.userId,
          status: 'viewed',
          message:
            'Inviting Shonar Bangla Events to propose full AV and gala dinner logistics for Sreemangal.',
          responded_at: null,
          decline_reason: null,
        },
      ],
      { onConflict: 'event_id,company_id' }
    );

    if (invErr) {
      throw new Error(`Failed seeding Event 4 invitations: ${invErr.message}`);
    }

    // ------------------------------------------------------------------------
    // 2. Seeded Event 2 (Awarded Gaye Holud Night + 3 Track 1 milestones)
    // ------------------------------------------------------------------------
    const { data: gayeHoludCat, error: catErr } = await admin
      .from('event_categories')
      .select('id')
      .eq('slug', 'gaye-holud')
      .maybeSingle();

    if (catErr || !gayeHoludCat) {
      throw new Error(
        `Category "gaye-holud" missing: ${catErr?.message ?? 'not found'}`
      );
    }

    const todayDhaka = getTodayInDhaka();
    const event2Date = addDaysToDhakaDate(todayDhaka, 30);
    const event2DeadlineDate = addDaysToDhakaDate(todayDhaka, 10);
    const event2Deadline = dhakaLocalDateTimeToIso(event2DeadlineDate, '23:59');
    if (!event2Deadline) {
      throw new Error('Failed computing Event 2 bidding deadline');
    }

    const { data: existingEvt2 } = await admin
      .from('events')
      .select('id, event_date, bidding_deadline')
      .eq('host_id', hostDhaka.userId)
      .eq('title', EVENT_2_TITLE)
      .is('deleted_at', null)
      .maybeSingle();

    let event2Id = existingEvt2?.id ?? null;

    if (!event2Id) {
      const { data: insertedEvt2, error: insEvt2Err } = await admin
        .from('events')
        .insert({
          host_id: hostDhaka.userId,
          category_id: gayeHoludCat.id,
          title: EVENT_2_TITLE,
          description:
            'Vibrant Banani lakeside Gaye Holud evening for 250 family members and close friends featuring marigold canopy decor, brass stage, dhol performance, and traditional Bengali pitha stations.',
          event_date: event2Date,
          start_time: '18:00',
          division: 'Dhaka',
          district: 'Dhaka',
          venue_name: 'Banani Society Garden Lawn',
          address_line: 'Road 11, Block F, Banani, Dhaka 1213',
          guest_count: 250,
          budget_min: 250000,
          budget_max: 350000,
          bidding_deadline: event2Deadline,
          is_invite_only: false,
          status: 'bidding_closed',
        })
        .select('id')
        .single();

      if (insEvt2Err || !insertedEvt2) {
        throw new Error(
          `Failed creating seeded Event 2: ${insEvt2Err?.message ?? 'unknown'}`
        );
      }
      event2Id = insertedEvt2.id;
    }

    const targetEventDate = existingEvt2?.event_date ?? event2Date;
    const targetDeadline = existingEvt2?.bidding_deadline ?? event2Deadline;
    const validUntil = getSuggestedBidValidUntilIso(
      targetDeadline,
      targetEventDate
    );

    const agreedTotal = 300000;

    // Upsert accepted bid (company.utsab) and rejected bid (company.shonar)
    const { data: utsabBid, error: utsabBidErr } = await admin
      .from('bids')
      .upsert(
        {
          event_id: event2Id,
          company_id: utsabComp.id,
          proposed_amount: agreedTotal,
          cover_letter:
            'Utsab Architects BD will craft a bespoke golden marigold and banana-leaf Gaye Holud courtyard in Banani with live dhol welcome, cushioned chowki seating for 250 guests, and coordinated pitha & cha stalls.',
          package_details: [
            {
              title: 'Marigold Chowki Stage & Canopy Decor',
              description: 'Fresh marigold garlands, floral jhula & lighting',
              quantity: 1,
              unit_price: 165000,
            },
            {
              title: 'Guest Seating, Dhol & Sound System',
              description: 'Lounge bolsters, acoustic PA & dhol troupe',
              quantity: 1,
              unit_price: 135000,
            },
          ] as unknown as Json,
          proposed_timeline: [
            {
              title: 'Color Palette & Pitha Menu Lock-in',
              due_date: addDaysToDhakaDate(todayDhaka, 5),
              notes: 'Confirm marigold shades and acoustic setup.',
            },
          ] as unknown as Json,
          valid_until: validUntil,
          status: 'accepted',
          accepted_at: nowIso,
          withdrawn_at: null,
        },
        { onConflict: 'event_id,company_id' }
      )
      .select('id')
      .single();

    if (utsabBidErr || !utsabBid) {
      throw new Error(
        `Failed upserting Event 2 winning bid: ${utsabBidErr?.message ?? 'unknown'}`
      );
    }

    const { error: shonarBidErr } = await admin.from('bids').upsert(
      {
        event_id: event2Id,
        company_id: shonarComp.id,
        proposed_amount: 335000,
        cover_letter:
          'Shonar Bangla Events presents an elevated Heritage Holud production with custom cane pavilions, ambient fairy-light canopies, and dedicated family hospitality coordinators in Banani.',
        package_details: [
          {
            title: 'Cane Pavilion Holud Stage & Fairy Canopy',
            description: 'Bespoke rustic cane backdrop & floral accents',
            quantity: 1,
            unit_price: 210000,
          },
          {
            title: 'Hospitality Crew & Entertainment Logistics',
            description: 'Stage sound, dhol artists, and family desk',
            quantity: 1,
            unit_price: 125000,
          },
        ] as unknown as Json,
        proposed_timeline: [] as unknown as Json,
        valid_until: validUntil,
        status: 'rejected',
        accepted_at: null,
        withdrawn_at: null,
      },
      { onConflict: 'event_id,company_id' }
    );

    if (shonarBidErr) {
      throw new Error(
        `Failed upserting Event 2 competing bid: ${shonarBidErr.message}`
      );
    }

    // Ensure Event 2 is marked awarded pointing to utsabBid
    const { error: updEvt2Err } = await admin
      .from('events')
      .update({
        status: 'awarded',
        winning_bid_id: utsabBid.id,
        awarded_company_id: utsabComp.id,
        agreed_total_amount: agreedTotal,
      })
      .eq('id', event2Id);

    if (updEvt2Err) {
      throw new Error(
        `Failed updating Event 2 awarded fields: ${updEvt2Err.message}`
      );
    }

    // Look up awarded company's current commission_rate_pct (mirrors award_event_to_bid)
    const { data: subRow } = await admin
      .from('subscriptions')
      .select('status, grace_period_end, subscription_plans!subscriptions_plan_id_fkey(commission_rate_pct)')
      .eq('subscriber_id', utsabAccount.userId)
      .in('status', ['trialing', 'active', 'past_due'])
      .maybeSingle();

    let commissionRatePct = 5.0;
    const planRel = subRow?.subscription_plans;
    const subPct =
      planRel && !Array.isArray(planRel) ? planRel.commission_rate_pct : null;
    if (
      subPct !== null &&
      subPct !== undefined &&
      (subRow?.status !== 'past_due' ||
        !subRow.grace_period_end ||
        Date.parse(subRow.grace_period_end) >= Date.now())
    ) {
      commissionRatePct = Number(subPct);
    } else {
      const { data: freePlan } = await admin
        .from('subscription_plans')
        .select('commission_rate_pct')
        .eq('code', 'company_free')
        .maybeSingle();
      if (freePlan) {
        commissionRatePct = Number(freePlan.commission_rate_pct);
      }
    }

    const { data: existingMilestones } = await admin
      .from('escrow_milestones')
      .select('id, bid_id, sequence_order')
      .eq('event_id', event2Id)
      .eq('track', 'host_to_company')
      .order('sequence_order', { ascending: true });

    const hasExact3 =
      existingMilestones &&
      existingMilestones.length === 3 &&
      existingMilestones.every((m) => m.bid_id === utsabBid.id);

    if (!hasExact3) {
      await admin
        .from('escrow_milestones')
        .delete()
        .eq('event_id', event2Id)
        .eq('track', 'host_to_company');

      const schedule = calculateMilestoneSchedule({
        totalAmount: agreedTotal,
        commissionRatePct,
        eventDate: targetEventDate,
        eventEndDate: null,
        awardDate: todayDhaka,
      });

      const { error: milErr } = await admin.from('escrow_milestones').insert(
        schedule.map((m) => ({
          track: 'host_to_company' as const,
          event_id: event2Id,
          bid_id: utsabBid.id,
          booking_id: null,
          payer_id: hostDhaka.userId,
          payee_id: utsabAccount.userId,
          milestone_type: m.milestoneType,
          sequence_order: m.sequenceOrder,
          title: m.title,
          percentage: m.percentage,
          gross_amount: m.grossAmount,
          commission_rate_pct: m.commissionRatePct,
          commission_amount: m.commissionAmount,
          net_payout_amount: m.netPayoutAmount,
          due_date: m.dueDate,
          status: 'pending' as const,
        }))
      );

      if (milErr) {
        throw new Error(
          `Failed inserting Event 2 escrow milestones: ${milErr.message}`
        );
      }
    }

    console.log(
      'Synced S5 invitations on Event 4 and awarded Event 2 with 3 Track 1 milestones.'
    );
  },
};
