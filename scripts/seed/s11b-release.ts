import { whitelistGatewayPayload } from '../../src/lib/payments/helpers';
import { getTodayInDhaka } from '../../src/lib/utils/date';
import type {
  Json,
  PaymentGateway,
  PaymentPurpose,
} from '../../src/lib/supabase/database.types';
import type { SeedContext, SeedSliceModule } from './types';

const SEEDED_EVENT_TITLES = [
  'Corporate Annual Gala & Awards — Agrabad, Chattogram',
  '1st Birthday Celebration — Uttara Sector 7, Dhaka',
] as const;

function hexKeyFromId(id: string): string {
  return id.replace(/-/g, '').slice(0, 14).toUpperCase();
}

function buildSeedInboundPayload(params: {
  gateway: PaymentGateway;
  paymentReference: string;
  trxId: string;
  valId: string | null;
  amount: number;
  paidAt: string;
}): Json {
  if (params.gateway === 'sslcommerz') {
    return whitelistGatewayPayload('sslcommerz', {
      tran_id: params.paymentReference,
      val_id: params.valId ?? `SEED-VAL-${params.trxId}`,
      status: 'VALID',
      amount: params.amount.toFixed(2),
      currency: 'BDT',
      bank_tran_id: params.trxId,
      tran_date: params.paidAt,
      risk_level: '0',
      store_amount: (params.amount * 0.98).toFixed(2),
    }) as Json;
  }

  return whitelistGatewayPayload('bkash', {
    paymentID: `SEED-PAY-${params.trxId}`,
    trxID: params.trxId,
    transactionStatus: 'Completed',
    amount: params.amount.toFixed(2),
    currency: 'BDT',
    merchantInvoiceNumber: params.paymentReference,
    paymentExecuteTime: params.paidAt,
  }) as Json;
}

/**
 * Seeds Slice S11b release requests, approvals, sandbox payouts & ledger linkage idempotently:
 * - Event 3 (Corporate Annual Gala — future +25d):
 *   - Track 1 ms1 (advance): released + sandbox payout payment linked (payout_payment_id).
 *   - Track 1 ms2 (milestone): funded + release_requested with auto_approve_after = NULL (before event date).
 *   - Booking 2 (Dhoni Sound, service_date = todayDhaka): delivered, all 3 Track 2 milestones funded;
 *     ms1 released + payout payment linked; ms2 funded; ms3 (final) release_requested WITH
 *     auto_approve_after = release_requested_at + 72 hours.
 * - Event 5 (1st Birthday Celebration — completed):
 *   - All Track 1 & Track 2 milestones (released) have funded_payment_id + deterministic
 *     payout payment rows + payout_payment_id linked cleanly.
 * - Backfills metadata.direction = 'in' | 'out' and reconciles completion counters.
 */
export const s11bReleaseSeed: SeedSliceModule = {
  id: 's11b-release',
  description:
    'Seed S11b release requests, sandbox payouts, auto-approval countdown sample, and receipt ledger links',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;
    const now = new Date();
    const todayDhaka = getTodayInDhaka(now);

    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const chayaAccount = accountsByEmail.get('vendor.chaya@plankori.test');
    const dhoniAccount = accountsByEmail.get('vendor.dhoni@plankori.test');
    const hostCorp = accountsByEmail.get('host.corp@plankori.test');

    if (!utsabAccount || !chayaAccount || !dhoniAccount || !hostCorp) {
      throw new Error('Missing seeded accounts required by s11b-release');
    }

    // Ensure platform payout_mode defaults to sandbox_auto
    const { error: modeErr } = await admin.from('platform_settings').upsert(
      {
        key: 'payout_mode',
        value_numeric: null,
        value_text: 'sandbox_auto',
        updated_at: now.toISOString(),
      },
      { onConflict: 'key' }
    );
    if (modeErr) {
      throw new Error(
        `s11b-release requires migration 0012 applied (platform_settings payout_mode): ${modeErr.message}`
      );
    }

    const { data: events, error: evtErr } = await admin
      .from('events')
      .select('id, title, status')
      .in('title', [...SEEDED_EVENT_TITLES]);

    if (evtErr) {
      throw new Error(`s11b-release failed loading seeded events: ${evtErr.message}`);
    }

    const event3 = (events ?? []).find((e) => e.title === SEEDED_EVENT_TITLES[0]);
    const event5 = (events ?? []).find((e) => e.title === SEEDED_EVENT_TITLES[1]);

    if (!event3 || !event5) {
      throw new Error('s11b-release requires Event 3 and Event 5 from s08-bookings');
    }

    const { data: utsabComp } = await admin
      .from('companies')
      .select('id')
      .eq('owner_id', utsabAccount.userId)
      .single();

    const [{ data: dhoniVendor }, { data: chayaVendor }] = await Promise.all([
      admin.from('vendors').select('id').eq('owner_id', dhoniAccount.userId).single(),
      admin.from('vendors').select('id').eq('owner_id', chayaAccount.userId).single(),
    ]);

    if (!utsabComp || !dhoniVendor || !chayaVendor) {
      throw new Error('Missing company or vendor rows required by s11b-release');
    }

    // Helper: idempotently ensure inbound funding payment row & funded_payment_id
    const ensureInboundPaymentForMilestone = async (ms: {
      id: string;
      track: 'host_to_company' | 'company_to_vendor';
      sequence_order: number;
      payer_id: string;
      payee_id: string;
      gross_amount: number;
      funded_at: string | null;
      funded_payment_id: string | null;
      event_id: string;
      booking_id: string | null;
    }): Promise<string> => {
      const key = hexKeyFromId(ms.id);
      const paymentRef = `PKP-SEED-M-${key}`;
      const gateway: PaymentGateway =
        ms.track === 'host_to_company' || ms.sequence_order === 1
          ? 'sslcommerz'
          : 'bkash';
      const trxId = `SEED-TRX-${key}`;
      const valId = gateway === 'sslcommerz' ? `SEED-VAL-${key}` : null;
      const paidAt = ms.funded_at ?? now.toISOString();
      const purpose: PaymentPurpose =
        ms.track === 'host_to_company' ? 'host_escrow' : 'vendor_escrow';

      const { data: paymentRow, error: payErr } = await admin
        .from('payments')
        .upsert(
          {
            payment_reference: paymentRef,
            payer_id: ms.payer_id,
            payee_id: ms.payee_id,
            purpose,
            gateway,
            subscription_id: null,
            milestone_id: ms.id,
            amount: ms.gross_amount,
            currency: 'BDT',
            status: 'succeeded',
            gateway_session_key: null,
            gateway_trx_id: trxId,
            gateway_val_id: valId,
            gateway_raw_payload: buildSeedInboundPayload({
              gateway,
              paymentReference: paymentRef,
              trxId,
              valId,
              amount: Number(ms.gross_amount),
              paidAt,
            }),
            metadata: {
              direction: 'in',
              seeded: true,
              track: ms.track,
              sequence_order: ms.sequence_order,
              event_id: ms.event_id,
              booking_id: ms.booking_id,
            },
            paid_at: paidAt,
            failure_reason: null,
          },
          { onConflict: 'payment_reference' }
        )
        .select('id')
        .single();

      if (payErr || !paymentRow) {
        throw new Error(
          `s11b-release failed ensuring inbound payment ${paymentRef}: ${payErr?.message ?? 'none'}`
        );
      }

      return paymentRow.id;
    };

    // Helper: idempotently ensure payout payment row (D2 convention: payer_id = beneficiary, payee_id = NULL)
    const ensurePayoutPaymentForMilestone = async (ms: {
      id: string;
      track: 'host_to_company' | 'company_to_vendor';
      milestone_type: 'advance' | 'milestone' | 'final';
      sequence_order: number;
      title: string;
      payee_id: string;
      gross_amount: number;
      commission_rate_pct: number;
      commission_amount: number;
      net_payout_amount: number;
      released_at: string | null;
      event_id: string;
      booking_id: string | null;
    }): Promise<string> => {
      const key = hexKeyFromId(ms.id);
      const paymentRef = `PKP-SEED-PO-${key}`;
      const paidAt = ms.released_at ?? now.toISOString();

      // Check existing payout row by milestone_id first to respect idx_payments_milestone_payout_unique
      const { data: existingByMilestone } = await admin
        .from('payments')
        .select('id')
        .eq('milestone_id', ms.id)
        .eq('purpose', 'payout')
        .maybeSingle();

      if (existingByMilestone?.id) {
        const { error: updPayErr } = await admin
          .from('payments')
          .update({
            payer_id: ms.payee_id,
            payee_id: null,
            amount: ms.net_payout_amount,
            status: 'succeeded',
            paid_at: paidAt,
            metadata: {
              direction: 'out',
              mode: 'sandbox_simulated',
              seeded: true,
              track: ms.track,
              milestone_type: ms.milestone_type,
              sequence_order: ms.sequence_order,
              milestone_title: ms.title,
              event_id: ms.event_id,
              booking_id: ms.booking_id,
              gross_amount: ms.gross_amount,
              commission_rate_pct: ms.commission_rate_pct,
              commission_amount: ms.commission_amount,
              net_payout_amount: ms.net_payout_amount,
            },
          })
          .eq('id', existingByMilestone.id);

        if (updPayErr) {
          throw new Error(
            `s11b-release failed updating payout payment ${existingByMilestone.id}: ${updPayErr.message}`
          );
        }

        return existingByMilestone.id;
      }

      const { data: inserted, error: poErr } = await admin
        .from('payments')
        .upsert(
          {
            payment_reference: paymentRef,
            payer_id: ms.payee_id,
            payee_id: null,
            purpose: 'payout',
            gateway: 'manual_bank',
            subscription_id: null,
            milestone_id: ms.id,
            amount: ms.net_payout_amount,
            currency: 'BDT',
            status: 'succeeded',
            gateway_session_key: null,
            gateway_trx_id: null,
            gateway_val_id: null,
            gateway_raw_payload: {},
            metadata: {
              direction: 'out',
              mode: 'sandbox_simulated',
              seeded: true,
              track: ms.track,
              milestone_type: ms.milestone_type,
              sequence_order: ms.sequence_order,
              milestone_title: ms.title,
              event_id: ms.event_id,
              booking_id: ms.booking_id,
              gross_amount: ms.gross_amount,
              commission_rate_pct: ms.commission_rate_pct,
              commission_amount: ms.commission_amount,
              net_payout_amount: ms.net_payout_amount,
            },
            paid_at: paidAt,
            failure_reason: null,
          },
          { onConflict: 'payment_reference' }
        )
        .select('id')
        .single();

      if (poErr || !inserted) {
        throw new Error(
          `s11b-release failed upserting payout payment ${paymentRef}: ${poErr?.message ?? 'none'}`
        );
      }

      return inserted.id;
    };

    // ------------------------------------------------------------------------
    // 1. Event 3 Track 1 milestones:
    //    - ms1 (advance): released + sandbox payout linked
    //    - ms2 (milestone): funded + release_requested (auto_approve_after NULL because event is +25d)
    // ------------------------------------------------------------------------
    const { data: e3T1Rows, error: e3T1Err } = await admin
      .from('escrow_milestones')
      .select('*')
      .eq('event_id', event3.id)
      .eq('track', 'host_to_company')
      .order('sequence_order', { ascending: true });

    if (e3T1Err || !e3T1Rows || e3T1Rows.length < 3) {
      throw new Error(`s11b-release missing Event 3 Track 1 milestones: ${e3T1Err?.message ?? 'count'}`);
    }

    const e3Ms1 = e3T1Rows[0]!;
    const e3Ms2 = e3T1Rows[1]!;

    const e3Ms1FundedAt = e3Ms1.funded_at ?? new Date(now.getTime() - 48 * 3600_000).toISOString();
    const e3Ms1ReqAt = new Date(now.getTime() - 42 * 3600_000).toISOString();
    const e3Ms1AppAt = new Date(now.getTime() - 36 * 3600_000).toISOString();
    const e3Ms1FundedPayId = await ensureInboundPaymentForMilestone({
      ...e3Ms1,
      funded_at: e3Ms1FundedAt,
    });
    const e3Ms1PayoutId = await ensurePayoutPaymentForMilestone({
      ...e3Ms1,
      released_at: e3Ms1AppAt,
    });

    const { error: e3Ms1UpdErr } = await admin
      .from('escrow_milestones')
      .update({
        status: 'released',
        funded_at: e3Ms1FundedAt,
        funded_payment_id: e3Ms1FundedPayId,
        release_requested_at: e3Ms1ReqAt,
        release_requested_by: utsabAccount.userId,
        release_note: 'Advance milestone mobilization confirmed with client kick-off brief.',
        auto_approve_after: null,
        approved_at: e3Ms1AppAt,
        approved_by: hostCorp.userId,
        auto_approved: false,
        released_at: e3Ms1AppAt,
        payout_payment_id: e3Ms1PayoutId,
      })
      .eq('id', e3Ms1.id);
    if (e3Ms1UpdErr) {
      throw new Error(`s11b-release failed updating Event 3 ms1: ${e3Ms1UpdErr.message}`);
    }

    const e3Ms2FundedAt = e3Ms2.funded_at ?? new Date(now.getTime() - 18 * 3600_000).toISOString();
    const e3Ms2ReqAt = new Date(now.getTime() - 6 * 3600_000).toISOString();
    const e3Ms2FundedPayId = await ensureInboundPaymentForMilestone({
      ...e3Ms2,
      funded_at: e3Ms2FundedAt,
    });

    const { error: e3Ms2UpdErr } = await admin
      .from('escrow_milestones')
      .update({
        status: 'release_requested',
        funded_at: e3Ms2FundedAt,
        funded_payment_id: e3Ms2FundedPayId,
        release_requested_at: e3Ms2ReqAt,
        release_requested_by: utsabAccount.userId,
        release_note: 'Stage rigging, Radisson banquet floorplan, and supplier lock-ins completed.',
        auto_approve_after: null,
        approved_at: null,
        approved_by: null,
        auto_approved: false,
        released_at: null,
        payout_payment_id: null,
      })
      .eq('id', e3Ms2.id);
    if (e3Ms2UpdErr) {
      throw new Error(`s11b-release failed updating Event 3 ms2: ${e3Ms2UpdErr.message}`);
    }

    // ------------------------------------------------------------------------
    // 2. Event 3 Booking 2 (Dhoni Sound):
    //    - Delivered today (service_date = todayDhaka)
    //    - All 3 Track 2 milestones funded; ms1 released, ms2 funded,
    //      ms3 (final) release_requested WITH 72h auto_approve_after countdown
    // ------------------------------------------------------------------------
    const { data: dhoniBooking, error: dbErr } = await admin
      .from('bookings')
      .select('id, status, service_date')
      .eq('event_id', event3.id)
      .eq('vendor_id', dhoniVendor.id)
      .single();

    if (dbErr || !dhoniBooking) {
      throw new Error(`s11b-release missing Dhoni Sound booking on Event 3: ${dbErr?.message ?? 'none'}`);
    }

    await admin
      .from('bookings')
      .update({
        service_date: todayDhaka,
        status: 'delivered',
        delivered_at: new Date(now.getTime() - 8 * 3600_000).toISOString(),
        delivery_note: 'P3 LED wall, truss rigging, and line-array sound system handed over at bay.',
        completed_at: null,
      })
      .eq('id', dhoniBooking.id);

    const { data: dT2Rows, error: dT2Err } = await admin
      .from('escrow_milestones')
      .select('*')
      .eq('booking_id', dhoniBooking.id)
      .eq('track', 'company_to_vendor')
      .order('sequence_order', { ascending: true });

    if (dT2Err || !dT2Rows || dT2Rows.length < 3) {
      throw new Error(`s11b-release missing Dhoni Track 2 milestones: ${dT2Err?.message ?? 'count'}`);
    }

    const dMs1 = dT2Rows[0]!;
    const dMs2 = dT2Rows[1]!;
    const dMs3 = dT2Rows[2]!;

    const dMs1FundedAt = dMs1.funded_at ?? new Date(now.getTime() - 36 * 3600_000).toISOString();
    const dMs1ReqAt = new Date(now.getTime() - 30 * 3600_000).toISOString();
    const dMs1RelAt = new Date(now.getTime() - 24 * 3600_000).toISOString();
    const dMs1FundedPayId = await ensureInboundPaymentForMilestone({
      ...dMs1,
      funded_at: dMs1FundedAt,
    });
    const dMs1PayoutId = await ensurePayoutPaymentForMilestone({
      ...dMs1,
      released_at: dMs1RelAt,
    });

    await admin
      .from('escrow_milestones')
      .update({
        status: 'released',
        funded_at: dMs1FundedAt,
        funded_payment_id: dMs1FundedPayId,
        release_requested_at: dMs1ReqAt,
        release_requested_by: dhoniAccount.userId,
        release_note: 'Crew booked and LED wall modules reserved for Agrabad dispatch.',
        auto_approve_after: null,
        approved_at: dMs1RelAt,
        approved_by: utsabAccount.userId,
        auto_approved: false,
        released_at: dMs1RelAt,
        payout_payment_id: dMs1PayoutId,
      })
      .eq('id', dMs1.id);

    const dMs2FundedAt = dMs2.funded_at ?? new Date(now.getTime() - 16 * 3600_000).toISOString();
    const dMs2FundedPayId = await ensureInboundPaymentForMilestone({
      ...dMs2,
      funded_at: dMs2FundedAt,
    });
    await admin
      .from('escrow_milestones')
      .update({
        status: 'funded',
        funded_at: dMs2FundedAt,
        funded_payment_id: dMs2FundedPayId,
        release_requested_at: null,
        release_requested_by: null,
        release_note: null,
        auto_approve_after: null,
        approved_at: null,
        approved_by: null,
        auto_approved: false,
        released_at: null,
        payout_payment_id: null,
      })
      .eq('id', dMs2.id);

    const dMs3FundedAt = new Date(now.getTime() - 10 * 3600_000).toISOString();
    const dMs3ReqAt = new Date(now.getTime() - 4 * 3600_000).toISOString();
    const dMs3AutoAt = new Date(new Date(dMs3ReqAt).getTime() + 72 * 3600_000).toISOString();
    const dMs3FundedPayId = await ensureInboundPaymentForMilestone({
      ...dMs3,
      funded_at: dMs3FundedAt,
    });
    const { error: dMs3UpdErr } = await admin
      .from('escrow_milestones')
      .update({
        status: 'release_requested',
        funded_at: dMs3FundedAt,
        funded_payment_id: dMs3FundedPayId,
        release_requested_at: dMs3ReqAt,
        release_requested_by: dhoniAccount.userId,
        release_note: 'Full stage audio-visual rig delivered and soundcheck signed off.',
        auto_approve_after: dMs3AutoAt,
        approved_at: null,
        approved_by: null,
        auto_approved: false,
        released_at: null,
        payout_payment_id: null,
      })
      .eq('id', dMs3.id);
    if (dMs3UpdErr) {
      throw new Error(`s11b-release failed updating Dhoni ms3: ${dMs3UpdErr.message}`);
    }

    // ------------------------------------------------------------------------
    // 3. Event 5 (completed): ensure all released milestones have inbound + payout rows linked
    // ------------------------------------------------------------------------
    const { data: e5Milestones, error: e5Err } = await admin
      .from('escrow_milestones')
      .select('*')
      .eq('event_id', event5.id)
      .eq('status', 'released')
      .order('sequence_order', { ascending: true });

    if (e5Err) {
      throw new Error(`s11b-release failed loading Event 5 milestones: ${e5Err.message}`);
    }

    for (const ms of e5Milestones ?? []) {
      const fundedAt = ms.funded_at ?? new Date(now.getTime() - 15 * 24 * 3600_000).toISOString();
      const reqAt = ms.release_requested_at ?? new Date(now.getTime() - 13 * 24 * 3600_000).toISOString();
      const relAt = ms.released_at ?? new Date(now.getTime() - 11 * 24 * 3600_000).toISOString();
      const fundedPayId = await ensureInboundPaymentForMilestone({
        ...ms,
        funded_at: fundedAt,
      });
      const payoutPayId = await ensurePayoutPaymentForMilestone({
        ...ms,
        released_at: relAt,
      });

      const { error: e5UpdErr } = await admin
        .from('escrow_milestones')
        .update({
          funded_at: fundedAt,
          funded_payment_id: fundedPayId,
          release_requested_at: reqAt,
          release_requested_by: ms.payee_id,
          auto_approve_after: null,
          approved_at: ms.approved_at ?? relAt,
          approved_by: ms.approved_by ?? ms.payer_id,
          auto_approved: false,
          released_at: relAt,
          payout_payment_id: payoutPayId,
        })
        .eq('id', ms.id);
      if (e5UpdErr) {
        throw new Error(`s11b-release failed updating Event 5 milestone ${ms.id}: ${e5UpdErr.message}`);
      }
    }

    // Reconcile completion counters cleanly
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
          .eq('vendor_id', chayaVendor.id)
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
        .eq('id', chayaVendor.id),
    ]);

    console.log(
      'Synced S11b release requests, sandbox payouts, 72h auto-approval sample, and receipt ledger links.'
    );
  },
};
