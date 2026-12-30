import {
  calculateMilestoneCancellationSplit,
  calculateMilestoneSchedule,
} from '../../src/lib/utils/currency';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import { whitelistGatewayPayload } from '../../src/lib/payments/helpers';
import type { Json } from '../../src/lib/supabase/database.types';
import type { SeedContext, SeedSliceModule } from './types';

const SEED_CANCELLED_EVENT_TITLE =
  'Summer Brand Launch Showcase — Banani, Dhaka (Seed Cancelled)';
const SEED_CANCELLED_BOOKING_REF = 'PK-BKG-S11C-SEED';

/**
 * Seeds Slice S11c cancellation, refund, retention payout, and strike sample data idempotently:
 * - Ensures `platform_settings.refund_mode = 'sandbox_auto'`.
 * - Seeds 1 host-cancelled awarded event (20 days out -> 50% advance refund tier) with:
 *   - Track 1 advance milestone funded & refunded (50% refund + 50% retained payout with commission)
 *   - Track 1 mid/final pending milestones cancelled
 *   - 1 cascaded cancelled confirmed vendor booking (company payer tier on service_date = today + 20d -> 50%)
 * - Seeds 1 vendor-cancelled confirmed booking (100% refund to company, 1 recorded strike for
 *   vendor.dhoni@plankori.test so admin_strike_review has data with < 3 strikes).
 */
export const s11cCancellationsSeed: SeedSliceModule = {
  id: 's11c-cancellations',
  description:
    'Seed S11c cancelled awarded event (50% tier + cascade), vendor-cancelled booking with 1 strike, and refund_mode setting',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;
    const now = new Date();
    const nowIso = now.toISOString();
    const todayDhaka = getTodayInDhaka(now);
    const targetDate = addDaysToDhakaDate(todayDhaka, 20);

    const hostAccount = accountsByEmail.get('host.corp@plankori.test');
    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const dhoniAccount = accountsByEmail.get('vendor.dhoni@plankori.test');

    if (!hostAccount || !utsabAccount || !dhoniAccount) {
      throw new Error('Missing seeded accounts required by s11c-cancellations');
    }

    // Ensure platform refund_mode defaults to sandbox_auto
    const { error: modeErr } = await admin.from('platform_settings').upsert(
      {
        key: 'refund_mode',
        value_numeric: null,
        value_text: 'sandbox_auto',
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );
    if (modeErr) {
      throw new Error(`Failed to upsert refund_mode: ${modeErr.message}`);
    }

    // Resolve company, vendor & categories
    const [compRes, vendRes, evtCatRes, vCatRes] = await Promise.all([
      admin
        .from('companies')
        .select('id')
        .eq('owner_id', utsabAccount.userId)
        .single(),
      admin
        .from('vendors')
        .select('id')
        .eq('owner_id', dhoniAccount.userId)
        .single(),
      admin
        .from('event_categories')
        .select('id')
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .limit(1)
        .single(),
      admin
        .from('vendor_categories')
        .select('id')
        .eq('slug', 'sound-lighting')
        .single(),
    ]);

    if (!compRes.data || !vendRes.data || !evtCatRes.data || !vCatRes.data) {
      throw new Error(
        'Missing company/vendor/categories required by s11c-cancellations'
      );
    }

    const companyId = compRes.data.id;
    const vendorId = vendRes.data.id;
    const eventCategoryId = evtCatRes.data.id;
    const vendorCategoryId = vCatRes.data.id;

    // 1. Check idempotency for cancelled awarded event (clean up partial row if prior run aborted before bid)
    let { data: existingEvent } = await admin
      .from('events')
      .select('id, winning_bid_id')
      .eq('host_id', hostAccount.userId)
      .eq('title', SEED_CANCELLED_EVENT_TITLE)
      .maybeSingle();

    if (existingEvent && !existingEvent.winning_bid_id) {
      await admin.from('events').delete().eq('id', existingEvent.id);
      existingEvent = null;
    }

    if (!existingEvent) {
      const eventTotal = 200_000;
      const t1Rate = 3.0;
      const t1Schedule = calculateMilestoneSchedule({
        totalAmount: eventTotal,
        eventDate: targetDate,
        commissionRatePct: t1Rate,
      });

      const biddingDeadline = new Date(
        now.getTime() - 5 * 24 * 60 * 60 * 1000
      ).toISOString();

      const { data: insertedEvent, error: evtErr } = await admin
        .from('events')
        .insert({
          host_id: hostAccount.userId,
          category_id: eventCategoryId,
          title: SEED_CANCELLED_EVENT_TITLE,
          description:
            'Seeded cancelled awarded event demonstrating 50% payer advance refund, retention payout, and cascaded vendor booking cancellation.',
          event_date: targetDate,
          division: 'Dhaka',
          district: 'Dhaka',
          venue_name: 'Banani Convention Hall',
          guest_count: 150,
          budget_min: 180_000,
          budget_max: 240_000,
          bidding_deadline: biddingDeadline,
          status: 'cancelled',
          agreed_total_amount: eventTotal,
          cancelled_by: hostAccount.userId,
          cancelled_at: nowIso,
          cancellation_reason:
            'Seeded corporate schedule postponement (20 days prior — 50% tier).',
        })
        .select('id')
        .single();

      if (evtErr || !insertedEvent) {
        throw new Error(
          `Failed to seed cancelled event: ${evtErr?.message ?? 'unknown'}`
        );
      }

      const eventId = insertedEvent.id;

      // Bid
      const { data: bid, error: bidErr } = await admin
        .from('bids')
        .insert({
          event_id: eventId,
          company_id: companyId,
          proposed_amount: eventTotal,
          cover_letter:
            'Seeded accepted bid for S11c cancellation sample demonstrating 50% tier advance refund, retained commission payout, and cascaded booking cancellation.',
          package_details: t1Schedule.map((m) => ({
            title: m.title,
            description: `${m.milestoneType} (${m.percentage}%)`,
            amount: m.grossAmount,
          })) as Json,
          proposed_timeline: [] as Json,
          valid_until: new Date(
            now.getTime() + 10 * 24 * 60 * 60 * 1000
          ).toISOString(),
          status: 'accepted',
        })
        .select('id')
        .single();

      if (bidErr || !bid) {
        throw new Error(`Failed to seed S11c bid: ${bidErr?.message ?? 'unknown'}`);
      }

      await admin
        .from('events')
        .update({ winning_bid_id: bid.id, awarded_company_id: companyId })
        .eq('id', eventId);

      // Track 1 milestones using shared math
      const adv = t1Schedule[0]!;
      const advSplit = calculateMilestoneCancellationSplit({
        grossAmount: adv.grossAmount,
        commissionRatePct: t1Rate,
        daysBefore: 20,
        isAdvance: true,
        isPayerCancel: true,
      });

      const { data: t1Ms1, error: ms1Err } = await admin
        .from('escrow_milestones')
        .insert({
          track: 'host_to_company',
          event_id: eventId,
          bid_id: bid.id,
          payer_id: hostAccount.userId,
          payee_id: utsabAccount.userId,
          milestone_type: adv.milestoneType,
          title: adv.title,
          sequence_order: adv.sequenceOrder,
          percentage: adv.percentage,
          gross_amount: adv.grossAmount,
          commission_rate_pct: t1Rate,
          commission_amount: adv.commissionAmount,
          net_payout_amount: adv.netPayoutAmount,
          due_date: adv.dueDate,
          status: 'refunded',
          funded_at: nowIso,
          refunded_amount: advSplit.refundedAmount,
          retained_amount: advSplit.retainedAmount,
          retained_commission_amount: advSplit.retainedCommissionAmount,
          retained_net_payout_amount: advSplit.retainedNetPayoutAmount,
          cancelled_at: nowIso,
          cancellation_ref: eventId,
        })
        .select('id')
        .single();

      if (ms1Err || !t1Ms1) {
        throw new Error(`Failed to seed S11c Track 1 ms1: ${ms1Err?.message ?? 'unknown'}`);
      }

      // Remaining Track 1 milestones cancelled (never funded)
      for (const m of t1Schedule.slice(1)) {
        await admin.from('escrow_milestones').insert({
          track: 'host_to_company',
          event_id: eventId,
          bid_id: bid.id,
          payer_id: hostAccount.userId,
          payee_id: utsabAccount.userId,
          milestone_type: m.milestoneType,
          title: m.title,
          sequence_order: m.sequenceOrder,
          percentage: m.percentage,
          gross_amount: m.grossAmount,
          commission_rate_pct: t1Rate,
          commission_amount: m.commissionAmount,
          net_payout_amount: m.netPayoutAmount,
          due_date: m.dueDate,
          status: 'cancelled',
          cancelled_at: nowIso,
          cancellation_ref: eventId,
        });
      }

      // Original inbound payment (partially refunded -> status stays succeeded)
      const origRef = 'PK-SEED-S11C-T1-ADV';
      const { data: origPay, error: origErr } = await admin
        .from('payments')
        .insert({
          payment_reference: origRef,
          payer_id: hostAccount.userId,
          payee_id: utsabAccount.userId,
          purpose: 'host_escrow',
          gateway: 'sslcommerz',
          milestone_id: t1Ms1.id,
          amount: adv.grossAmount,
          currency: 'BDT',
          status: 'succeeded',
          gateway_trx_id: 'SEEDS11CTRX001',
          gateway_raw_payload: whitelistGatewayPayload('sslcommerz', {
            tran_id: origRef,
            val_id: 'SEED-VAL-S11C-001',
            status: 'VALID',
            amount: adv.grossAmount.toFixed(2),
            currency: 'BDT',
            bank_tran_id: 'SEEDS11CTRX001',
          }) as Json,
          metadata: { direction: 'in', seed: 's11c' },
          paid_at: nowIso,
        })
        .select('id')
        .single();

      if (origErr || !origPay) {
        throw new Error(`Failed to seed S11c original payment: ${origErr?.message ?? 'unknown'}`);
      }

      await admin
        .from('escrow_milestones')
        .update({ funded_payment_id: origPay.id })
        .eq('id', t1Ms1.id);

      // Refund payment row (50% tier)
      await admin.from('payments').insert({
        payment_reference: 'PK-RF-S11C-SEED-T1',
        payer_id: hostAccount.userId,
        payee_id: null,
        purpose: 'refund',
        gateway: 'manual_bank',
        milestone_id: t1Ms1.id,
        amount: advSplit.refundedAmount,
        currency: 'BDT',
        status: 'succeeded',
        gateway_trx_id: 'SBX-RF-S11C-001',
        metadata: {
          direction: 'out',
          kind: 'cancellation',
          mode: 'sandbox_simulated',
          original_payment_id: origPay.id,
          original_payment_reference: origRef,
          target_type: 'event',
          target_id: eventId,
          refund_pct: advSplit.refundPct,
        },
        paid_at: nowIso,
      });

      // Retention payout row (50% retained minus 3% commission)
      const { data: retPay } = await admin
        .from('payments')
        .insert({
          payment_reference: 'PK-PO-S11C-SEED-T1',
          payer_id: utsabAccount.userId,
          payee_id: null,
          purpose: 'payout',
          gateway: 'manual_bank',
          milestone_id: t1Ms1.id,
          amount: advSplit.retainedNetPayoutAmount,
          currency: 'BDT',
          status: 'succeeded',
          gateway_trx_id: 'SBX-PO-S11C-001',
          metadata: {
            direction: 'out',
            kind: 'cancellation_fee',
            mode: 'sandbox_simulated',
            gross_amount: advSplit.retainedAmount,
            commission_amount: advSplit.retainedCommissionAmount,
            net_payout_amount: advSplit.retainedNetPayoutAmount,
          },
          paid_at: nowIso,
        })
        .select('id')
        .single();

      if (retPay) {
        await admin
          .from('escrow_milestones')
          .update({ payout_payment_id: retPay.id })
          .eq('id', t1Ms1.id);
      }

      // Cascaded cancelled booking under the cancelled event
      const { data: rfq } = await admin
        .from('rfqs')
        .insert({
          event_id: eventId,
          company_id: companyId,
          vendor_id: vendorId,
          category_id: vendorCategoryId,
          title: 'Seeded S11c Cascaded Sound Package',
          requirements_description:
            'Sound setup cascaded cancelled when parent event was cancelled.',
          service_date: targetDate,
          guest_or_unit_count: 150,
          target_budget: 60_000,
          delivery_location: 'Banani, Dhaka',
          response_deadline: new Date(
            now.getTime() + 2 * 24 * 60 * 60 * 1000
          ).toISOString(),
          status: 'accepted',
        })
        .select('id')
        .single();

      if (rfq) {
        const { data: quote } = await admin
          .from('quotations')
          .insert({
            rfq_id: rfq.id,
            vendor_id: vendorId,
            quoted_amount: 60_000,
            line_items: [
              { title: 'Sound System', quantity: 1, unit_price: 60_000 },
            ] as Json,
            valid_until: new Date(
              now.getTime() + 7 * 24 * 60 * 60 * 1000
            ).toISOString(),
            status: 'accepted',
            accepted_at: nowIso,
          })
          .select('id')
          .single();

        if (quote) {
          await admin.from('bookings').insert({
            booking_reference: 'PK-BKG-S11C-CASC',
            event_id: eventId,
            company_id: companyId,
            vendor_id: vendorId,
            rfq_id: rfq.id,
            quotation_id: quote.id,
            service_date: targetDate,
            agreed_amount: 60_000,
            commission_rate_pct: 4.0,
            delivery_address: 'Banani Convention Hall, Dhaka',
            status: 'cancelled',
            cancelled_by: hostAccount.userId,
            cancelled_at: nowIso,
            cancellation_reason: 'Event was cancelled by the host.',
          });
        }
      }
    }

    // 2. Vendor-cancelled confirmed booking with 1 strike (< 3)
    const { data: existingBk } = await admin
      .from('bookings')
      .select('id')
      .eq('booking_reference', SEED_CANCELLED_BOOKING_REF)
      .maybeSingle();

    if (!existingBk) {
      // Find any seeded awarded/completed/cancelled event owned by host.corp
      const { data: hostEvt } = await admin
        .from('events')
        .select('id')
        .eq('host_id', hostAccount.userId)
        .eq('title', SEED_CANCELLED_EVENT_TITLE)
        .maybeSingle();

      if (hostEvt) {
        const { data: rfq2 } = await admin
          .from('rfqs')
          .insert({
            event_id: hostEvt.id,
            company_id: companyId,
            vendor_id: vendorId,
            category_id: vendorCategoryId,
            title: 'Seeded S11c Vendor-Cancelled Audio Rig',
            requirements_description:
              'Seeded confirmed booking cancelled by vendor with 1 strike recorded.',
            service_date: targetDate,
            guest_or_unit_count: 100,
            target_budget: 40_000,
            delivery_location: 'Banani, Dhaka',
            response_deadline: new Date(
              now.getTime() + 2 * 24 * 60 * 60 * 1000
            ).toISOString(),
            status: 'accepted',
          })
          .select('id')
          .single();

        if (rfq2) {
          const { data: q2 } = await admin
            .from('quotations')
            .insert({
              rfq_id: rfq2.id,
              vendor_id: vendorId,
              quoted_amount: 40_000,
              line_items: [
                { title: 'Audio Rig', quantity: 1, unit_price: 40_000 },
              ] as Json,
              valid_until: new Date(
                now.getTime() + 7 * 24 * 60 * 60 * 1000
              ).toISOString(),
              status: 'accepted',
              accepted_at: nowIso,
            })
            .select('id')
            .single();

          if (q2) {
            const { data: bk2 } = await admin
              .from('bookings')
              .insert({
                booking_reference: SEED_CANCELLED_BOOKING_REF,
                event_id: hostEvt.id,
                company_id: companyId,
                vendor_id: vendorId,
                rfq_id: rfq2.id,
                quotation_id: q2.id,
                service_date: targetDate,
                agreed_amount: 40_000,
                commission_rate_pct: 4.0,
                delivery_address: 'Banani Convention Hall, Dhaka',
                status: 'cancelled',
                confirmed_at: nowIso,
                cancelled_by: dhoniAccount.userId,
                cancelled_at: nowIso,
                cancellation_reason:
                  'Seeded vendor cancellation sample for strike review view.',
              })
              .select('id')
              .single();

            if (bk2) {
              const t2Sched = calculateMilestoneSchedule({
                totalAmount: 40_000,
                eventDate: targetDate,
                commissionRatePct: 4.0,
              });
              const adv2 = t2Sched[0]!;
              const adv2Split = calculateMilestoneCancellationSplit({
                grossAmount: adv2.grossAmount,
                commissionRatePct: 4.0,
                daysBefore: 20,
                isAdvance: true,
                isPayerCancel: false,
              });

              const { data: t2Ms1 } = await admin
                .from('escrow_milestones')
                .insert({
                  track: 'company_to_vendor',
                  event_id: hostEvt.id,
                  booking_id: bk2.id,
                  payer_id: utsabAccount.userId,
                  payee_id: dhoniAccount.userId,
                  milestone_type: adv2.milestoneType,
                  title: adv2.title,
                  sequence_order: adv2.sequenceOrder,
                  percentage: adv2.percentage,
                  gross_amount: adv2.grossAmount,
                  commission_rate_pct: 4.0,
                  commission_amount: adv2.commissionAmount,
                  net_payout_amount: adv2.netPayoutAmount,
                  due_date: adv2.dueDate,
                  status: 'refunded',
                  funded_at: nowIso,
                  refunded_amount: adv2Split.refundedAmount,
                  retained_amount: 0,
                  retained_commission_amount: 0,
                  retained_net_payout_amount: 0,
                  cancelled_at: nowIso,
                  cancellation_ref: bk2.id,
                })
                .select('id')
                .single();

              if (t2Ms1) {
                const origRef2 = 'PK-SEED-S11C-T2-ADV';
                const { data: origPay2 } = await admin
                  .from('payments')
                  .insert({
                    payment_reference: origRef2,
                    payer_id: utsabAccount.userId,
                    payee_id: dhoniAccount.userId,
                    purpose: 'vendor_escrow',
                    gateway: 'bkash',
                    milestone_id: t2Ms1.id,
                    amount: adv2.grossAmount,
                    currency: 'BDT',
                    status: 'refunded',
                    gateway_trx_id: 'SEEDS11CTRX002',
                    metadata: { direction: 'in', seed: 's11c' },
                    paid_at: nowIso,
                  })
                  .select('id')
                  .single();

                if (origPay2) {
                  await admin
                    .from('escrow_milestones')
                    .update({ funded_payment_id: origPay2.id })
                    .eq('id', t2Ms1.id);

                  await admin.from('payments').insert({
                    payment_reference: 'PK-RF-S11C-SEED-T2',
                    payer_id: utsabAccount.userId,
                    payee_id: null,
                    purpose: 'refund',
                    gateway: 'manual_bank',
                    milestone_id: t2Ms1.id,
                    amount: adv2Split.refundedAmount,
                    currency: 'BDT',
                    status: 'succeeded',
                    gateway_trx_id: 'SBX-RF-S11C-002',
                    metadata: {
                      direction: 'out',
                      kind: 'cancellation',
                      mode: 'sandbox_simulated',
                      original_payment_id: origPay2.id,
                      original_payment_reference: origRef2,
                      target_type: 'booking',
                      target_id: bk2.id,
                      refund_pct: 100,
                    },
                    paid_at: nowIso,
                  });
                }
              }

              await admin.from('provider_strikes').insert({
                provider_type: 'vendor',
                provider_id: vendorId,
                owner_profile_id: dhoniAccount.userId,
                source: 'booking_cancellation',
                booking_id: bk2.id,
                event_id: hostEvt.id,
                reason:
                  'Seeded vendor cancellation of a confirmed booking (1 strike sample).',
              });
            }
          }
        }
      }
    }

    console.log(
      'Seed [s11c-cancellations]: refund_mode=sandbox_auto, cancelled event (50% tier + cascade), and vendor-cancelled booking (1 strike) ready.'
    );
  },
};
