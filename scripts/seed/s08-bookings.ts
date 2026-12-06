import type {
  BookingStatus,
  Json,
  MilestoneStatus,
  TaskStatus,
} from '../../src/lib/supabase/database.types';
import { calculateMilestoneSchedule } from '../../src/lib/utils/currency';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

const EVENT_2_TITLE = 'Gaye Holud Night — Banani, Dhaka';
const EVENT_3_TITLE = 'Corporate Annual Gala & Awards — Agrabad, Chattogram';
const EVENT_5_TITLE = '1st Birthday Celebration — Uttara Sector 7, Dhaka';

interface TaskSpec {
  title: string;
  description: string | null;
  dueOffsetHours: number | null;
  bookingId: string | null;
  assignedToProfileId: string | null;
  isVisibleToHost: boolean;
  status: TaskStatus;
  displayOrder: number;
}

/**
 * Seeds Slice S8 data idempotently using service-role writes:
 * 1. Event 2 (`Gaye Holud Night — Banani, Dhaka`): 8 execution tasks
 *    (6 host-visible, 2 internal-only; 1 linked to Fleet booking).
 * 2. Event 3 (`Corporate Annual Gala & Awards — Agrabad, Chattogram`):
 *    `in_progress` event with Track 1 advance `funded`, 2 vendor bookings
 *    (Nawab `confirmed` + Dhoni `in_delivery` with locked availability dates),
 *    and mixed checklist + vendor-assigned tasks.
 * 3. Event 5 (`1st Birthday Celebration — Uttara Sector 7, Dhaka`):
 *    past `completed` event with `ready_for_completion_at` & `completed_at`,
 *    released milestones, 1 `completed` booking (Chaya), completed checklist
 *    tasks, zero reviews, and idempotent completion counter reconciliation.
 */
export const s08BookingsSeed: SeedSliceModule = {
  id: 's08-bookings',
  description:
    'Seed S8 execution checklists, Event 3 (in_progress) & Event 5 (completed) bookings/milestones',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const hostDhaka = accountsByEmail.get('host.dhaka@plankori.test');
    const hostCorp = accountsByEmail.get('host.corp@plankori.test');
    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const nawabAccount = accountsByEmail.get('vendor.nawab@plankori.test');
    const chayaAccount = accountsByEmail.get('vendor.chaya@plankori.test');
    const dhoniAccount = accountsByEmail.get('vendor.dhoni@plankori.test');
    const fleetAccount = accountsByEmail.get('vendor.poribohon@plankori.test');

    if (
      !hostDhaka ||
      !hostCorp ||
      !utsabAccount ||
      !nawabAccount ||
      !chayaAccount ||
      !dhoniAccount ||
      !fleetAccount
    ) {
      throw new Error('Missing seeded accounts required by s08-bookings');
    }

    const [
      { data: utsabComp },
      eventCatsRes,
      vendorCatsRes,
      vendorsRes,
      { data: event2 },
    ] = await Promise.all([
      admin
        .from('companies')
        .select('id')
        .eq('owner_id', utsabAccount.userId)
        .single(),
      admin
        .from('event_categories')
        .select('id, slug')
        .in('slug', ['corporate-conference', 'birthday-anniversary']),
      admin
        .from('vendor_categories')
        .select('id, slug')
        .in('slug', [
          'catering',
          'photography-cinema',
          'sound-lighting',
          'transport-fleet',
        ]),
      admin
        .from('vendors')
        .select('id, owner_id')
        .in('owner_id', [
          nawabAccount.userId,
          chayaAccount.userId,
          dhoniAccount.userId,
          fleetAccount.userId,
        ]),
      admin
        .from('events')
        .select('id, event_date')
        .eq('host_id', hostDhaka.userId)
        .eq('title', EVENT_2_TITLE)
        .is('deleted_at', null)
        .single(),
    ]);

    if (!utsabComp || !event2) {
      throw new Error('Missing Utsab company or Event 2 for s08-bookings');
    }

    const eventCatBySlug = new Map(
      (eventCatsRes.data ?? []).map((c) => [c.slug, c.id])
    );
    const vendorCatBySlug = new Map(
      (vendorCatsRes.data ?? []).map((c) => [c.slug, c.id])
    );
    const vendorByOwner = new Map(
      (vendorsRes.data ?? []).map((v) => [v.owner_id, v.id])
    );

    const corpCatId = eventCatBySlug.get('corporate-conference');
    const bdayCatId = eventCatBySlug.get('birthday-anniversary');
    const catCatering = vendorCatBySlug.get('catering');
    const catPhoto = vendorCatBySlug.get('photography-cinema');
    const catSound = vendorCatBySlug.get('sound-lighting');
    const nawabVendorId = vendorByOwner.get(nawabAccount.userId);
    const chayaVendorId = vendorByOwner.get(chayaAccount.userId);
    const dhoniVendorId = vendorByOwner.get(dhoniAccount.userId);
    const fleetVendorId = vendorByOwner.get(fleetAccount.userId);

    if (
      !corpCatId ||
      !bdayCatId ||
      !catCatering ||
      !catPhoto ||
      !catSound ||
      !nawabVendorId ||
      !chayaVendorId ||
      !dhoniVendorId ||
      !fleetVendorId
    ) {
      throw new Error('Missing categories or vendor rows required by s08-bookings');
    }

    const { data: servicesData } = await admin
      .from('vendor_services')
      .select('id, vendor_id, category_id')
      .in('vendor_id', [nawabVendorId, chayaVendorId, dhoniVendorId])
      .is('deleted_at', null)
      .order('created_at', { ascending: true });

    const findService = (vendorId: string, categoryId: string): string | null =>
      (servicesData ?? []).find(
        (s) => s.vendor_id === vendorId && s.category_id === categoryId
      )?.id ?? null;

    const now = new Date();
    const todayDhaka = getTodayInDhaka(now);
    const yymmdd = todayDhaka.replaceAll('-', '').slice(2);

    const syncTasks = async (
      eventId: string,
      specs: readonly TaskSpec[]
    ): Promise<void> => {
      const { data: existingTasks } = await admin
        .from('event_tasks')
        .select('id, title')
        .eq('event_id', eventId)
        .eq('company_id', utsabComp.id);

      const byTitle = new Map(
        (existingTasks ?? []).map((t) => [t.title, t.id])
      );

      for (const spec of specs) {
        const dueAt =
          spec.dueOffsetHours !== null
            ? new Date(now.getTime() + spec.dueOffsetHours * 3600_000).toISOString()
            : null;
        const completedAt =
          spec.status === 'done'
            ? new Date(now.getTime() - 2 * 3600_000).toISOString()
            : null;
        const completedBy =
          spec.status === 'done' ? utsabAccount.userId : null;

        const existingId = byTitle.get(spec.title);
        const payload = {
          event_id: eventId,
          company_id: utsabComp.id,
          booking_id: spec.bookingId,
          assigned_to_profile_id: spec.assignedToProfileId,
          title: spec.title,
          description: spec.description,
          due_at: dueAt,
          status: spec.status,
          is_visible_to_host: spec.isVisibleToHost,
          display_order: spec.displayOrder,
          completed_at: completedAt,
          completed_by: completedBy,
        };

        if (existingId) {
          const { error } = await admin
            .from('event_tasks')
            .update(payload)
            .eq('id', existingId);
          if (error) {
            throw new Error(`Failed updating task "${spec.title}": ${error.message}`);
          }
        } else {
          const { error } = await admin.from('event_tasks').insert(payload);
          if (error) {
            throw new Error(`Failed inserting task "${spec.title}": ${error.message}`);
          }
        }
      }
    };

    const ensureCommissionRate = async (ownerUserId: string): Promise<number> => {
      const { data: subRow } = await admin
        .from('subscriptions')
        .select('status, grace_period_end, plan_id')
        .eq('subscriber_id', ownerUserId)
        .in('status', ['trialing', 'active', 'past_due'])
        .limit(1)
        .maybeSingle();

      if (
        subRow &&
        (subRow.status === 'trialing' ||
          subRow.status === 'active' ||
          (subRow.status === 'past_due' &&
            (!subRow.grace_period_end ||
              Date.parse(subRow.grace_period_end) >= Date.now())))
      ) {
        const { data: planRow } = await admin
          .from('subscription_plans')
          .select('commission_rate_pct')
          .eq('id', subRow.plan_id)
          .maybeSingle();
        if (planRow) {
          return Number(planRow.commission_rate_pct);
        }
      }
      return 5;
    };

    const ensureAwardedEvent = async (params: {
      hostId: string;
      categoryId: string;
      title: string;
      description: string;
      eventDate: string;
      startTime: string;
      division: string;
      district: string;
      venueName: string;
      addressLine: string;
      guestCount: number;
      budgetMin: number;
      budgetMax: number;
      agreedTotal: number;
      awardDate: string;
      status: 'in_progress' | 'completed';
      readyForCompletionAt: string | null;
      completedAt: string | null;
      track1Statuses: [MilestoneStatus, MilestoneStatus, MilestoneStatus];
    }): Promise<string> => {
      const deadlineIso =
        dhakaLocalDateTimeToIso(
          addDaysToDhakaDate(params.awardDate, -1),
          '18:00'
        ) ?? now.toISOString();

      let { data: existingEvent } = await admin
        .from('events')
        .select('id')
        .eq('host_id', params.hostId)
        .eq('title', params.title)
        .is('deleted_at', null)
        .maybeSingle();

      if (!existingEvent) {
        const { data: insertedEvt, error: evtErr } = await admin
          .from('events')
          .insert({
            host_id: params.hostId,
            category_id: params.categoryId,
            title: params.title,
            description: params.description,
            event_date: params.eventDate,
            start_time: params.startTime,
            division: params.division,
            district: params.district,
            venue_name: params.venueName,
            address_line: params.addressLine,
            guest_count: params.guestCount,
            budget_min: params.budgetMin,
            budget_max: params.budgetMax,
            bidding_deadline: deadlineIso,
            is_invite_only: false,
            status: 'published',
          })
          .select('id')
          .single();

        if (evtErr || !insertedEvt) {
          throw new Error(
            `Failed creating seeded event "${params.title}": ${evtErr?.message ?? 'unknown'}`
          );
        }
        existingEvent = insertedEvt;
      }

      const eventId = existingEvent.id;

      // Ensure winning bid
      let { data: winBid } = await admin
        .from('bids')
        .select('id')
        .eq('event_id', eventId)
        .eq('company_id', utsabComp.id)
        .maybeSingle();

      if (!winBid) {
        const { data: insBid, error: bidErr } = await admin
          .from('bids')
          .insert({
            event_id: eventId,
            company_id: utsabComp.id,
            proposed_amount: params.agreedTotal,
            cover_letter:
              'Complete end-to-end production with verified Dhaka/Chattogram vendor roster.',
            package_details: [
              {
                title: 'Full Event Management Package',
                description: 'Decor, catering supervision, AV & coordination',
                quantity: 1,
                unit_price: params.agreedTotal,
              },
            ] as unknown as Json,
            proposed_timeline: [
              { title: 'Vendor Mobilization', due_date: params.awardDate, notes: 'Signed' },
            ] as unknown as Json,
            valid_until: getSuggestedBidValidUntilIso(deadlineIso, params.eventDate),
            status: 'accepted',
            accepted_at: now.toISOString(),
          })
          .select('id')
          .single();

        if (bidErr || !insBid) {
          throw new Error(`Failed creating bid for "${params.title}": ${bidErr?.message ?? 'unknown'}`);
        }
        winBid = insBid;
      } else {
        await admin
          .from('bids')
          .update({
            status: 'accepted',
            proposed_amount: params.agreedTotal,
          })
          .eq('id', winBid.id);
      }

      const { error: evtUpdErr } = await admin
        .from('events')
        .update({
          status: params.status,
          event_date: params.eventDate,
          winning_bid_id: winBid.id,
          awarded_company_id: utsabComp.id,
          agreed_total_amount: params.agreedTotal,
          ready_for_completion_at: params.readyForCompletionAt,
          completed_at: params.completedAt,
        })
        .eq('id', eventId);

      if (evtUpdErr) {
        throw new Error(`Failed updating seeded event "${params.title}": ${evtUpdErr.message}`);
      }

      // Sync Track 1 escrow milestones idempotently
      const { data: existingTrack1 } = await admin
        .from('escrow_milestones')
        .select('id, sequence_order, status')
        .eq('event_id', eventId)
        .eq('track', 'host_to_company')
        .order('sequence_order', { ascending: true });

      const compCommission = await ensureCommissionRate(utsabAccount.userId);
      const schedule = calculateMilestoneSchedule({
        totalAmount: params.agreedTotal,
        commissionRatePct: compCommission,
        eventDate: params.eventDate,
        awardDate: params.awardDate,
      });

      if (!existingTrack1 || existingTrack1.length !== 3) {
        await admin
          .from('escrow_milestones')
          .delete()
          .eq('event_id', eventId)
          .eq('track', 'host_to_company');

        const { error: mErr } = await admin.from('escrow_milestones').insert(
          schedule.map((m, idx) => {
            const mStatus = params.track1Statuses[idx] ?? 'pending';
            return {
              track: 'host_to_company' as const,
              event_id: eventId,
              bid_id: winBid.id,
              booking_id: null,
              payer_id: params.hostId,
              payee_id: utsabAccount.userId,
              milestone_type: m.milestoneType,
              title: m.title,
              sequence_order: m.sequenceOrder,
              percentage: m.percentage,
              gross_amount: m.grossAmount,
              commission_rate_pct: m.commissionRatePct,
              commission_amount: m.commissionAmount,
              net_payout_amount: m.netPayoutAmount,
              due_date: m.dueDate,
              status: mStatus,
              funded_at:
                mStatus === 'funded' || mStatus === 'released'
                  ? now.toISOString()
                  : null,
              released_at: mStatus === 'released' ? now.toISOString() : null,
            };
          })
        );
        if (mErr) {
          throw new Error(`Failed inserting Track 1 milestones for "${params.title}": ${mErr.message}`);
        }
      } else {
        for (let idx = 0; idx < existingTrack1.length; idx += 1) {
          const row = existingTrack1[idx]!;
          const targetStatus = params.track1Statuses[idx] ?? 'pending';
          await admin
            .from('escrow_milestones')
            .update({
              status: targetStatus,
              funded_at:
                targetStatus === 'funded' || targetStatus === 'released'
                  ? now.toISOString()
                  : null,
              released_at: targetStatus === 'released' ? now.toISOString() : null,
            })
            .eq('id', row.id);
        }
      }

      return eventId;
    };

    const ensureSeedBooking = async (params: {
      eventId: string;
      vendorId: string;
      vendorOwnerId: string;
      categoryId: string;
      vendorServiceId: string | null;
      rfqTitle: string;
      rfqDescription: string;
      serviceDate: string;
      guestOrUnitCount: number;
      agreedAmount: number;
      deliveryAddress: string;
      bookingReference: string;
      targetStatus: BookingStatus;
      deliveryNote: string | null;
      lockDatesWithConfirmRpc: boolean;
      track2Statuses: [MilestoneStatus, MilestoneStatus, MilestoneStatus];
    }): Promise<string> => {
      let { data: existingRfq } = await admin
        .from('rfqs')
        .select('id')
        .eq('event_id', params.eventId)
        .eq('company_id', utsabComp.id)
        .eq('vendor_id', params.vendorId)
        .eq('category_id', params.categoryId)
        .maybeSingle();

      const deadlineIso = new Date(now.getTime() + 48 * 3600_000).toISOString();
      if (!existingRfq) {
        const { data: insRfq, error: rfqErr } = await admin
          .from('rfqs')
          .insert({
            event_id: params.eventId,
            company_id: utsabComp.id,
            vendor_id: params.vendorId,
            vendor_service_id: params.vendorServiceId,
            category_id: params.categoryId,
            title: params.rfqTitle,
            requirements_description: params.rfqDescription,
            service_date: params.serviceDate,
            guest_or_unit_count: params.guestOrUnitCount,
            target_budget: params.agreedAmount,
            delivery_location: params.deliveryAddress,
            response_deadline: deadlineIso,
            status: 'accepted',
          })
          .select('id')
          .single();

        if (rfqErr || !insRfq) {
          throw new Error(`Failed inserting S8 RFQ "${params.rfqTitle}": ${rfqErr?.message ?? 'unknown'}`);
        }
        existingRfq = insRfq;
      }

      let { data: quoteRow } = await admin
        .from('quotations')
        .select('id')
        .eq('rfq_id', existingRfq.id)
        .maybeSingle();

      if (!quoteRow) {
        const { data: insQ, error: qErr } = await admin
          .from('quotations')
          .insert({
            rfq_id: existingRfq.id,
            vendor_id: params.vendorId,
            quoted_amount: params.agreedAmount,
            line_items: [
              {
                title: params.rfqTitle,
                description: 'Agreed S8 contract scope',
                quantity: 1,
                unit_price: params.agreedAmount,
              },
            ] as unknown as Json,
            inclusions: 'Crew, equipment, setup, and event-hour support.',
            exclusions: 'Extra hours past midnight.',
            terms_and_conditions: 'Handover confirmed via PlanKori delivery flow.',
            revision_number: 1,
            negotiation_history: [
              {
                seq: 1,
                actor: 'vendor',
                action: 'quote',
                amount: params.agreedAmount,
                note: null,
                at: now.toISOString(),
              },
              {
                seq: 2,
                actor: 'company',
                action: 'accept',
                amount: params.agreedAmount,
                note: null,
                at: now.toISOString(),
              },
            ] as unknown as Json,
            valid_until: new Date(now.getTime() + 7 * 24 * 3600_000).toISOString(),
            status: 'accepted',
            accepted_at: now.toISOString(),
          })
          .select('id')
          .single();

        if (qErr || !insQ) {
          throw new Error(`Failed inserting S8 quotation: ${qErr?.message ?? 'unknown'}`);
        }
        quoteRow = insQ;
      }

      const commissionRatePct = await ensureCommissionRate(params.vendorOwnerId);
      let { data: bkgRow } = await admin
        .from('bookings')
        .select('id, status')
        .eq('rfq_id', existingRfq.id)
        .maybeSingle();

      if (!bkgRow) {
        const { data: insBkg, error: bkgErr } = await admin
          .from('bookings')
          .insert({
            booking_reference: params.bookingReference,
            event_id: params.eventId,
            company_id: utsabComp.id,
            vendor_id: params.vendorId,
            rfq_id: existingRfq.id,
            quotation_id: quoteRow.id,
            vendor_service_id: params.vendorServiceId,
            service_date: params.serviceDate,
            service_end_date: null,
            agreed_amount: params.agreedAmount,
            commission_rate_pct: commissionRatePct,
            delivery_address: params.deliveryAddress,
            status: params.lockDatesWithConfirmRpc ? 'pending_advance' : params.targetStatus,
            delivery_note: params.deliveryNote,
            confirmed_at:
              params.targetStatus !== 'pending_advance' ? now.toISOString() : null,
            delivered_at:
              params.targetStatus === 'delivered' ||
              params.targetStatus === 'completed'
                ? new Date(now.getTime() - 24 * 3600_000).toISOString()
                : null,
            completed_at:
              params.targetStatus === 'completed'
                ? new Date(now.getTime() - 12 * 3600_000).toISOString()
                : null,
          })
          .select('id, status')
          .single();

        if (bkgErr || !insBkg) {
          throw new Error(`Failed inserting S8 booking "${params.bookingReference}": ${bkgErr?.message ?? 'unknown'}`);
        }
        bkgRow = insBkg;
      }

      if (params.lockDatesWithConfirmRpc) {
        // Ensure service_date is synced and availability is locked via confirm_booking
        if (bkgRow.status !== 'confirmed' && bkgRow.status !== params.targetStatus) {
          await admin
            .from('bookings')
            .update({ status: 'pending_advance', service_date: params.serviceDate })
            .eq('id', bkgRow.id);
        }
        const { data: existingAvail } = await admin
          .from('vendor_availability')
          .select('id, status, booking_id')
          .eq('vendor_id', params.vendorId)
          .eq('available_date', params.serviceDate)
          .maybeSingle();

        if (!existingAvail || existingAvail.booking_id !== bkgRow.id) {
          await admin
            .from('bookings')
            .update({ status: 'pending_advance', service_date: params.serviceDate })
            .eq('id', bkgRow.id);
          const { error: confErr } = await admin.rpc('confirm_booking', {
            p_booking_id: bkgRow.id,
          });
          if (confErr) {
            throw new Error(
              `confirm_booking failed for "${params.bookingReference}": ${confErr.message}`
            );
          }
        }
      }

      // Apply exact target lifecycle status if beyond confirmed (e.g. in_delivery or completed)
      await admin
        .from('bookings')
        .update({
          service_date: params.serviceDate,
          status: params.targetStatus,
          delivery_note: params.deliveryNote,
          confirmed_at:
            params.targetStatus !== 'pending_advance' ? now.toISOString() : null,
          delivered_at:
            params.targetStatus === 'delivered' || params.targetStatus === 'completed'
              ? new Date(now.getTime() - 24 * 3600_000).toISOString()
              : null,
          completed_at:
            params.targetStatus === 'completed'
              ? new Date(now.getTime() - 12 * 3600_000).toISOString()
              : null,
        })
        .eq('id', bkgRow.id);

      // Sync Track 2 escrow milestones idempotently
      const { data: existingT2 } = await admin
        .from('escrow_milestones')
        .select('id, sequence_order')
        .eq('booking_id', bkgRow.id)
        .eq('track', 'company_to_vendor')
        .order('sequence_order', { ascending: true });

      const schedule = calculateMilestoneSchedule({
        totalAmount: params.agreedAmount,
        commissionRatePct,
        eventDate: params.serviceDate,
        awardDate: todayDhaka,
      });

      if (!existingT2 || existingT2.length !== 3) {
        await admin
          .from('escrow_milestones')
          .delete()
          .eq('booking_id', bkgRow.id)
          .eq('track', 'company_to_vendor');

        const { error: t2Err } = await admin.from('escrow_milestones').insert(
          schedule.map((m, idx) => {
            const st = params.track2Statuses[idx] ?? 'pending';
            return {
              track: 'company_to_vendor' as const,
              event_id: params.eventId,
              bid_id: null,
              booking_id: bkgRow.id,
              payer_id: utsabAccount.userId,
              payee_id: params.vendorOwnerId,
              milestone_type: m.milestoneType,
              title: m.title,
              sequence_order: m.sequenceOrder,
              percentage: m.percentage,
              gross_amount: m.grossAmount,
              commission_rate_pct: m.commissionRatePct,
              commission_amount: m.commissionAmount,
              net_payout_amount: m.netPayoutAmount,
              due_date: m.dueDate,
              status: st,
              funded_at:
                st === 'funded' || st === 'released' ? now.toISOString() : null,
              released_at: st === 'released' ? now.toISOString() : null,
            };
          })
        );
        if (t2Err) {
          throw new Error(`Failed inserting Track 2 milestones: ${t2Err.message}`);
        }
      } else {
        for (let idx = 0; idx < existingT2.length; idx += 1) {
          const row = existingT2[idx]!;
          const st = params.track2Statuses[idx] ?? 'pending';
          await admin
            .from('escrow_milestones')
            .update({
              status: st,
              funded_at:
                st === 'funded' || st === 'released' ? now.toISOString() : null,
              released_at: st === 'released' ? now.toISOString() : null,
            })
            .eq('id', row.id);
        }
      }

      return bkgRow.id;
    };

    // ------------------------------------------------------------------------
    // 1. Event 2: 8 checklist tasks (6 host-visible, 2 internal; 1 Fleet linked)
    // ------------------------------------------------------------------------
    const { data: fleetBooking } = await admin
      .from('bookings')
      .select('id')
      .eq('event_id', event2.id)
      .eq('vendor_id', fleetVendorId)
      .maybeSingle();

    await syncTasks(event2.id, [
      {
        title: 'Lock Banani convention hall layout & marigold backdrop sketch',
        description: 'Finalize stage entrance width and yellow-marigold canopy anchors.',
        dueOffsetHours: 48,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'done',
        displayOrder: 0,
      },
      {
        title: 'Confirm traditional pitha & chotpoti live stall placements',
        description: 'Allocate courtyard corners away from main dhol performance area.',
        dueOffsetHours: 72,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'done',
        displayOrder: 1,
      },
      {
        title: 'Confirm bridal car & 2x Hiace shuttle dispatch schedule',
        description: 'Collect driver uniform checklist and 1 hour early pickup buffer.',
        dueOffsetHours: 96,
        bookingId: fleetBooking?.id ?? null,
        assignedToProfileId: fleetBooking ? fleetAccount.userId : null,
        isVisibleToHost: true,
        status: 'in_progress',
        displayOrder: 2,
      },
      {
        title: 'Finalize Holud family welcome gift hampers (120 packs)',
        description: 'Wrap wooden bangles, alpona ribbons, and floral gajra boxes.',
        dueOffsetHours: 120,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'todo',
        displayOrder: 3,
      },
      {
        title: 'Approve dhol troupe acoustic sound-check slot',
        description: 'Ensure residential noise limits are respected after 22:30.',
        dueOffsetHours: 144,
        bookingId: null,
        assignedToProfileId: null,
        isVisibleToHost: true,
        status: 'todo',
        displayOrder: 4,
      },
      {
        title: 'Host walkthrough at venue gate 4 hours before guests arrive',
        description: 'Inspect stage seating, welcome arch, and guest registration table.',
        dueOffsetHours: 168,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'todo',
        displayOrder: 5,
      },
      {
        title: 'INTERNAL: Negotiate extra 5% agency volume discount on tea stalls',
        description: 'Agency internal margin note — do not expose to event host.',
        dueOffsetHours: 60,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: false,
        status: 'done',
        displayOrder: 6,
      },
      {
        title: 'INTERNAL: Assign junior floor supervisor to backstage props room',
        description: 'Internal staffing roster shift A (15:00 to 23:30).',
        dueOffsetHours: 110,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: false,
        status: 'todo',
        displayOrder: 7,
      },
    ]);

    // ------------------------------------------------------------------------
    // 2. Event 3: Corporate Annual Gala & Awards — Agrabad, Chattogram (`in_progress`)
    // ------------------------------------------------------------------------
    const event3Date = addDaysToDhakaDate(todayDhaka, 25);
    const event3AwardDate = addDaysToDhakaDate(todayDhaka, -3);
    const event3Id = await ensureAwardedEvent({
      hostId: hostCorp.userId,
      categoryId: corpCatId,
      title: EVENT_3_TITLE,
      description:
        'Flagship corporate gala dinner, annual awards ceremony, P3 LED stage presentation, and VIP banquet in Agrabad, Chattogram for 300 executives.',
      eventDate: event3Date,
      startTime: '18:30',
      division: 'Chattogram',
      district: 'Chattogram',
      venueName: 'Radisson Blu Chattogram Bay View',
      addressLine: 'SS Khaled Road, Lalkhan Bazar, Chattogram 4000',
      guestCount: 300,
      budgetMin: 500000,
      budgetMax: 700000,
      agreedTotal: 620000,
      awardDate: event3AwardDate,
      status: 'in_progress',
      readyForCompletionAt: null,
      completedAt: null,
      track1Statuses: ['funded', 'pending', 'pending'],
    });

    const bookingGalaNawabId = await ensureSeedBooking({
      eventId: event3Id,
      vendorId: nawabVendorId,
      vendorOwnerId: nawabAccount.userId,
      categoryId: catCatering,
      vendorServiceId: findService(nawabVendorId, catCatering),
      rfqTitle: '300-Pax Executive Shahi Banquet & Live Kebab Stations',
      rfqDescription:
        'Uniformed buffet service for 300 corporate guests with two VIP plated tables.',
      serviceDate: event3Date,
      guestOrUnitCount: 300,
      agreedAmount: 225000,
      deliveryAddress: 'Radisson Blu Chattogram Bay View, Lalkhan Bazar, Chattogram',
      bookingReference: `BK-${yymmdd}-00002`,
      targetStatus: 'confirmed',
      deliveryNote: null,
      lockDatesWithConfirmRpc: true,
      track2Statuses: ['funded', 'pending', 'pending'],
    });

    const bookingGalaDhoniId = await ensureSeedBooking({
      eventId: event3Id,
      vendorId: dhoniVendorId,
      vendorOwnerId: dhoniAccount.userId,
      categoryId: catSound,
      vendorServiceId: findService(dhoniVendorId, catSound),
      rfqTitle: 'Gala P3 LED Backdrop & Line-Array Stage Rigging',
      rfqDescription:
        'Pre-event rig dispatch and wireless podium mic system for annual awards.',
      serviceDate: todayDhaka,
      guestOrUnitCount: 1,
      agreedAmount: 95000,
      deliveryAddress: 'Service Loading Bay, Radisson Blu Chattogram Bay View',
      bookingReference: `BK-${yymmdd}-00003`,
      targetStatus: 'in_delivery',
      deliveryNote: null,
      lockDatesWithConfirmRpc: true,
      track2Statuses: ['funded', 'funded', 'pending'],
    });

    await syncTasks(event3Id, [
      {
        title: 'Confirm Radisson ballroom floorplan & sponsor branding zones',
        description: 'Approve VIP seating chart and press wall placement.',
        dueOffsetHours: 24,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'done',
        displayOrder: 0,
      },
      {
        title: 'Finalize 300-pax VIP dinner menu & dietary tags',
        description: 'Verify allergen cards for VIP tables and warmers capacity.',
        dueOffsetHours: 96,
        bookingId: bookingGalaNawabId,
        assignedToProfileId: nawabAccount.userId,
        isVisibleToHost: true,
        status: 'in_progress',
        displayOrder: 1,
      },
      {
        title: 'Complete LED wall calibration & award mic check',
        description: 'Upload 16:9 award winner slides and run podium lavalier test.',
        dueOffsetHours: 6,
        bookingId: bookingGalaDhoniId,
        assignedToProfileId: dhoniAccount.userId,
        isVisibleToHost: true,
        status: 'in_progress',
        displayOrder: 2,
      },
      {
        title: 'INTERNAL: Keep 15% contingency buffer in vendor settlement sheet',
        description: 'Agency accounting internal check before milestone 2.',
        dueOffsetHours: 72,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: false,
        status: 'todo',
        displayOrder: 3,
      },
    ]);

    // ------------------------------------------------------------------------
    // 3. Event 5: 1st Birthday Celebration — Uttara Sector 7, Dhaka (`completed`)
    // ------------------------------------------------------------------------
    const event5Date = addDaysToDhakaDate(todayDhaka, -14);
    const event5AwardDate = addDaysToDhakaDate(todayDhaka, -35);
    const readyAtIso = new Date(now.getTime() - 12 * 24 * 3600_000).toISOString();
    const completedAtIso = new Date(now.getTime() - 11 * 24 * 3600_000).toISOString();

    const event5Id = await ensureAwardedEvent({
      hostId: hostDhaka.userId,
      categoryId: bdayCatId,
      title: EVENT_5_TITLE,
      description:
        'Pastel balloon wonderland 1st birthday party in Uttara Sector 7 for 90 family and friends, including cake stage, magic show, and candid photography.',
      eventDate: event5Date,
      startTime: '16:30',
      division: 'Dhaka',
      district: 'Dhaka',
      venueName: 'Uttara Sector 7 Convention Club',
      addressLine: 'House 19, Road 12, Sector 7, Uttara, Dhaka 1230',
      guestCount: 90,
      budgetMin: 80000,
      budgetMax: 120000,
      agreedTotal: 105000,
      awardDate: event5AwardDate,
      status: 'completed',
      readyForCompletionAt: readyAtIso,
      completedAt: completedAtIso,
      track1Statuses: ['released', 'released', 'released'],
    });

    const bookingBdayChayaId = await ensureSeedBooking({
      eventId: event5Id,
      vendorId: chayaVendorId,
      vendorOwnerId: chayaAccount.userId,
      categoryId: catPhoto,
      vendorServiceId: findService(chayaVendorId, catPhoto),
      rfqTitle: 'Birthday Candid Photography & Highlight Reel',
      rfqDescription: '4-hour event coverage with same-week digital gallery.',
      serviceDate: event5Date,
      guestOrUnitCount: 1,
      agreedAmount: 32000,
      deliveryAddress: 'Uttara Sector 7 Convention Club, Uttara, Dhaka 1230',
      bookingReference: `BK-${yymmdd}-00004`,
      targetStatus: 'completed',
      deliveryNote:
        'Delivered full 240-photo edited cloud gallery and 3-minute 1st birthday highlight film.',
      lockDatesWithConfirmRpc: false,
      track2Statuses: ['released', 'released', 'released'],
    });

    await syncTasks(event5Id, [
      {
        title: 'Balloon arch installation & cake table backdrop completed',
        description: 'Safe weighted bases installed inside Uttara hall.',
        dueOffsetHours: -340,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: true,
        status: 'done',
        displayOrder: 0,
      },
      {
        title: 'Deliver edited birthday photo gallery & highlight reel',
        description: 'Cloud gallery shared with agency lead and family sign-off received.',
        dueOffsetHours: -280,
        bookingId: bookingBdayChayaId,
        assignedToProfileId: chayaAccount.userId,
        isVisibleToHost: true,
        status: 'done',
        displayOrder: 1,
      },
      {
        title: 'INTERNAL: Final vendor payout reconciliation',
        description: 'All milestones released cleanly.',
        dueOffsetHours: -260,
        bookingId: null,
        assignedToProfileId: utsabAccount.userId,
        isVisibleToHost: false,
        status: 'done',
        displayOrder: 2,
      },
    ]);

    // Idempotently reconcile completion counters without drifting on re-runs
    const [{ count: utsabCompletedEvents }, { count: chayaCompletedBookings }] =
      await Promise.all([
        admin
          .from('events')
          .select('id', { count: 'exact', head: true })
          .eq('awarded_company_id', utsabComp.id)
          .eq('status', 'completed')
          .is('deleted_at', null),
        admin
          .from('bookings')
          .select('id', { count: 'exact', head: true })
          .eq('vendor_id', chayaVendorId)
          .eq('status', 'completed'),
      ]);

    await Promise.all([
      admin
        .from('companies')
        .update({ completed_events_count: utsabCompletedEvents ?? 1 })
        .eq('id', utsabComp.id),
      admin
        .from('vendors')
        .update({ completed_bookings_count: chayaCompletedBookings ?? 1 })
        .eq('id', chayaVendorId),
    ]);

    console.log(
      'Synced S8 checklist tasks on Event 2, Event 3 (in_progress + 2 bookings), and Event 5 (completed + zero reviews).'
    );
  },
};
