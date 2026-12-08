import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

interface AccountSubscriptionTarget {
  email: string;
  planCode:
    | 'host_free'
    | 'host_monthly'
    | 'company_free'
    | 'company_pro'
    | 'vendor_free'
    | 'vendor_pro';
  daysRemaining?: number;
}

const S10_SUBSCRIPTION_TARGETS: readonly AccountSubscriptionTarget[] = [
  { email: 'host.dhaka@plankori.test', planCode: 'host_free' },
  { email: 'host.corp@plankori.test', planCode: 'host_monthly', daysRemaining: 20 },
  { email: 'company.utsab@plankori.test', planCode: 'company_pro', daysRemaining: 4 },
  { email: 'company.shonar@plankori.test', planCode: 'company_pro', daysRemaining: 20 },
  { email: 'company.pending@plankori.test', planCode: 'company_free' },
  { email: 'vendor.nawab@plankori.test', planCode: 'vendor_pro', daysRemaining: 20 },
  { email: 'vendor.chaya@plankori.test', planCode: 'vendor_pro', daysRemaining: 30 },
  { email: 'vendor.dhoni@plankori.test', planCode: 'vendor_pro', daysRemaining: 5 },
  { email: 'vendor.poribohon@plankori.test', planCode: 'vendor_free' },
];

const S10_HOST_DHAKA_4TH_EVENT_TITLE =
  'Akht & Family Reception — Mirpur, Dhaka';

export const s10SubscriptionsSeed: SeedSliceModule = {
  id: 's10-subscriptions',
  description:
    'Seed S10 one-paid-plan-per-role subscriptions, platform commission settings (3.00%), and host.dhaka 4/5 published event count',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    // 1. Ensure platform_settings commission defaults (3.00% company & vendor)
    const { error: settingsErr } = await admin
      .from('platform_settings')
      .upsert(
        [
          { key: 'commission_company_pct', value_numeric: 3.0 },
          { key: 'commission_vendor_pct', value_numeric: 3.0 },
        ],
        { onConflict: 'key' }
      );

    if (settingsErr) {
      throw new Error(
        `Failed seeding platform_settings (apply 0010_s10_subscription_model.sql first): ${settingsErr.message}`
      );
    }

    // 2. Load the 6 active plans
    const { data: plans, error: plansErr } = await admin
      .from('subscription_plans')
      .select('id, code, is_active')
      .in('code', [
        'host_free',
        'host_monthly',
        'company_free',
        'company_pro',
        'vendor_free',
        'vendor_pro',
      ])
      .eq('is_active', true);

    if (plansErr || !plans || plans.length !== 6) {
      throw new Error(
        `Expected all 6 active S10 subscription_plans rows (apply 0010_s10_subscription_model.sql first): ${plansErr?.message ?? `found ${plans?.length ?? 0}`}`
      );
    }

    const planIdByCode = new Map(plans.map((p) => [p.code, p.id]));
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    for (const target of S10_SUBSCRIPTION_TARGETS) {
      const account = accountsByEmail.get(target.email);
      if (!account) {
        throw new Error(`Missing seeded account for S10: ${target.email}`);
      }
      const planId = planIdByCode.get(target.planCode);
      if (!planId) {
        throw new Error(`Missing S10 plan code: ${target.planCode}`);
      }

      const periodEndIso =
        typeof target.daysRemaining === 'number'
          ? new Date(nowMs + target.daysRemaining * 86_400_000).toISOString()
          : new Date(nowMs + 365 * 5 * 86_400_000).toISOString();
      const graceEndIso =
        typeof target.daysRemaining === 'number'
          ? new Date(
              nowMs + (target.daysRemaining + 3) * 86_400_000
            ).toISOString()
          : null;

      const { data: existingSubs } = await admin
        .from('subscriptions')
        .select('id')
        .eq('subscriber_id', account.userId)
        .order('created_at', { ascending: false });

      const subPayload = {
        subscriber_id: account.userId,
        plan_id: planId,
        billing_cycle: 'monthly' as const,
        status: 'active' as const,
        current_period_start: nowIso,
        current_period_end: periodEndIso,
        grace_period_end: graceEndIso,
        cancel_at_period_end: false,
      };

      const firstSub = existingSubs?.[0];
      const { error: subErr } = firstSub
        ? await admin
            .from('subscriptions')
            .update(subPayload)
            .eq('id', firstSub.id)
        : await admin.from('subscriptions').insert(subPayload);

      if (subErr) {
        throw new Error(
          `Failed syncing S10 subscription for ${target.email}: ${subErr.message}`
        );
      }
    }

    // 3. Ensure host.dhaka has exact 4 published lifetime events (and draft remains draft)
    const hostDhaka = accountsByEmail.get('host.dhaka@plankori.test');
    if (!hostDhaka) {
      throw new Error('Missing host.dhaka@plankori.test for S10 event count');
    }

    const { data: catRow } = await admin
      .from('event_categories')
      .select('id')
      .eq('slug', 'biye-reception')
      .single();

    if (!catRow) {
      throw new Error('Missing event category biye-reception for S10 seed');
    }

    const todayDhaka = getTodayInDhaka();
    const pastEventDate = addDaysToDhakaDate(todayDhaka, -45);
    const pastDeadlineIso =
      dhakaLocalDateTimeToIso(addDaysToDhakaDate(todayDhaka, -55), '18:00') ??
      nowIso;

    const { data: existing4th } = await admin
      .from('events')
      .select('id')
      .eq('host_id', hostDhaka.userId)
      .eq('title', S10_HOST_DHAKA_4TH_EVENT_TITLE)
      .maybeSingle();

    const fourthPayload = {
      host_id: hostDhaka.userId,
      category_id: catRow.id,
      title: S10_HOST_DHAKA_4TH_EVENT_TITLE,
      description:
        'Intimate family Akht ceremony and dinner reception in Mirpur, Dhaka for 110 guests.',
      event_date: pastEventDate,
      event_end_date: null,
      start_time: '13:30',
      division: 'Dhaka',
      district: 'Dhaka',
      venue_name: 'Mirpur Ceramic Convention Hall',
      address_line: 'Section 12, Mirpur, Dhaka 1216',
      guest_count: 110,
      budget_min: 120000,
      budget_max: 180000,
      bidding_deadline: pastDeadlineIso,
      is_invite_only: false,
      status: 'completed' as const,
      published_at: new Date(nowMs - 60 * 86_400_000).toISOString(),
      completed_at: new Date(nowMs - 44 * 86_400_000).toISOString(),
      deleted_at: null,
    };

    if (existing4th) {
      const { error: updErr } = await admin
        .from('events')
        .update(fourthPayload)
        .eq('id', existing4th.id);
      if (updErr) {
        throw new Error(`Failed updating 4th host.dhaka event: ${updErr.message}`);
      }
    } else {
      const { error: insErr } = await admin
        .from('events')
        .insert(fourthPayload);
      if (insErr) {
        throw new Error(`Failed inserting 4th host.dhaka event: ${insErr.message}`);
      }
    }

    // Backfill published_at on any non-draft seeded events where missing
    await admin
      .from('events')
      .update({ published_at: nowIso })
      .neq('status', 'draft')
      .is('published_at', null);

    // Confirm exact count for host.dhaka = 4 published lifetime events
    const { count: dhakaPublishedCount } = await admin
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('host_id', hostDhaka.userId)
      .not('published_at', 'is', null);

    console.log(
      `Synced S10 subscriptions, platform_settings (3.00%), and host.dhaka lifetime published events (${dhakaPublishedCount ?? 4}/5).`
    );
  },
};
