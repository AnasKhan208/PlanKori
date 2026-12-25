import { whitelistGatewayPayload } from '../../src/lib/payments/helpers';
import type {
  Json,
  PaymentGateway,
  PaymentPurpose,
} from '../../src/lib/supabase/database.types';
import type { SeedContext, SeedSliceModule } from './types';

const PAID_SEED_ACCOUNTS: ReadonlyArray<{
  email: string;
  planCode: 'host_monthly' | 'company_pro' | 'vendor_pro';
  gateway: PaymentGateway;
}> = [
  { email: 'host.corp@plankori.test', planCode: 'host_monthly', gateway: 'sslcommerz' },
  { email: 'company.utsab@plankori.test', planCode: 'company_pro', gateway: 'sslcommerz' },
  { email: 'company.shonar@plankori.test', planCode: 'company_pro', gateway: 'bkash' },
  { email: 'vendor.nawab@plankori.test', planCode: 'vendor_pro', gateway: 'sslcommerz' },
  { email: 'vendor.chaya@plankori.test', planCode: 'vendor_pro', gateway: 'bkash' },
  { email: 'vendor.dhoni@plankori.test', planCode: 'vendor_pro', gateway: 'bkash' },
];

const SEEDED_EVENT_TITLES = [
  'Corporate Annual Gala & Awards — Agrabad, Chattogram',
  '1st Birthday Celebration — Uttara Sector 7, Dhaka',
] as const;

function hexKeyFromId(id: string): string {
  return id.replace(/-/g, '').slice(0, 14).toUpperCase();
}

function buildSeedRawPayload(params: {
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
 * Seeds Slice S11a historical payments idempotently:
 * 1. Links existing S8 funded/released escrow_milestones (Event 3 & Event 5)
 *    to succeeded payments with clearly fake SEED references and whitelisted payloads.
 * 2. Seeds historical subscription payment rows for S10 active paid accounts.
 */
export const s11aPaymentsSeed: SeedSliceModule = {
  id: 's11a-payments',
  description:
    'Seed S11a historical milestone and subscription payment records linked to S8/S10 data',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    // 1. Seed payments for already-funded/released milestones on Event 3 & Event 5
    const { data: events, error: evtErr } = await admin
      .from('events')
      .select('id, title')
      .in('title', [...SEEDED_EVENT_TITLES]);

    if (evtErr) {
      throw new Error(`s11a-payments failed loading seeded events: ${evtErr.message}`);
    }

    const eventIds = (events ?? []).map((e) => e.id);
    if (eventIds.length > 0) {
      const { data: milestones, error: msErr } = await admin
        .from('escrow_milestones')
        .select(
          'id, track, sequence_order, payer_id, payee_id, gross_amount, status, funded_at, funded_payment_id'
        )
        .in('event_id', eventIds)
        .in('status', ['funded', 'release_requested', 'released'])
        .order('sequence_order', { ascending: true });

      if (msErr) {
        throw new Error(`s11a-payments failed loading milestones: ${msErr.message}`);
      }

      for (const ms of milestones ?? []) {
        const key = hexKeyFromId(ms.id);
        const paymentRef = `PKP-SEED-M-${key}`;
        const gateway: PaymentGateway =
          ms.track === 'host_to_company' || ms.sequence_order === 1
            ? 'sslcommerz'
            : 'bkash';
        const trxId = `SEED-TRX-${key}`;
        const valId = gateway === 'sslcommerz' ? `SEED-VAL-${key}` : null;
        const paidAt = ms.funded_at ?? new Date().toISOString();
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
              gateway_raw_payload: buildSeedRawPayload({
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
            `s11a-payments failed upserting milestone payment ${paymentRef}: ${payErr?.message ?? 'none'}`
          );
        }

        if (ms.funded_payment_id !== paymentRow.id) {
          const { error: linkErr } = await admin
            .from('escrow_milestones')
            .update({ funded_payment_id: paymentRow.id })
            .eq('id', ms.id);
          if (linkErr) {
            throw new Error(
              `s11a-payments failed linking milestone ${ms.id}: ${linkErr.message}`
            );
          }
        }
      }
    }

    // 2. Seed historical subscription payments for active S10 paid accounts
    const { data: plans, error: planErr } = await admin
      .from('subscription_plans')
      .select('id, code, price_monthly_bdt')
      .in('code', ['host_monthly', 'company_pro', 'vendor_pro']);

    if (planErr || !plans) {
      throw new Error(`s11a-payments failed loading plans: ${planErr?.message ?? 'none'}`);
    }
    const planByCode = new Map(plans.map((p) => [p.code, p]));

    for (const target of PAID_SEED_ACCOUNTS) {
      const acc = accountsByEmail.get(target.email);
      const plan = planByCode.get(target.planCode);
      if (!acc || !plan) continue;

      const { data: subRow } = await admin
        .from('subscriptions')
        .select('id, current_period_start')
        .eq('subscriber_id', acc.userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!subRow) continue;

      const key = hexKeyFromId(acc.userId);
      const paymentRef = `PKP-SEED-S-${key}`;
      const trxId = `SEED-SUB-${key}`;
      const valId = target.gateway === 'sslcommerz' ? `SEED-SVL-${key}` : null;
      const paidAt = subRow.current_period_start ?? new Date().toISOString();
      const amount = Number(plan.price_monthly_bdt);

      const { error: subPayErr } = await admin.from('payments').upsert(
        {
          payment_reference: paymentRef,
          payer_id: acc.userId,
          payee_id: null,
          purpose: 'subscription',
          gateway: target.gateway,
          subscription_id: subRow.id,
          milestone_id: null,
          amount,
          currency: 'BDT',
          status: 'succeeded',
          gateway_session_key: null,
          gateway_trx_id: trxId,
          gateway_val_id: valId,
          gateway_raw_payload: buildSeedRawPayload({
            gateway: target.gateway,
            paymentReference: paymentRef,
            trxId,
            valId,
            amount,
            paidAt,
          }),
          metadata: {
            direction: 'in',
            seeded: true,
            plan_code: target.planCode,
            billing_cycle: 'monthly',
          },
          paid_at: paidAt,
          failure_reason: null,
        },
        { onConflict: 'payment_reference' }
      );

      if (subPayErr) {
        throw new Error(
          `s11a-payments failed upserting subscription payment for ${target.email}: ${subPayErr.message}`
        );
      }
    }
  },
};
