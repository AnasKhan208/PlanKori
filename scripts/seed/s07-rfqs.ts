import type { Json } from '../../src/lib/supabase/database.types';
import {
  calculateLineItemsTotal,
  calculateMilestoneSchedule,
} from '../../src/lib/utils/currency';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

const EVENT_2_TITLE = 'Gaye Holud Night — Banani, Dhaka';

/**
 * Seeds Slice S7 data idempotently on Event 2 (`Gaye Holud Night — Banani, Dhaka`,
 * awarded to `company.utsab` in S5) via service role, leaving monthly quotas untouched:
 * 1. Nawab Catering (`catering`) -> `quoted` with submitted 3-item quotation.
 * 2. Chaya Chobi (`photography-cinema`) -> `negotiating` at revision 2 (`revised_by_vendor`).
 * 3. Dhoni Pro Sound & LED (`sound-lighting`) -> `sent` awaiting quotation.
 * 4. Royal Wedding Fleet BD (`transport-fleet`) -> `accepted` with `pending_advance` booking
 *    and 3 Track 2 `company_to_vendor` `escrow_milestones`.
 */
export const s07RfqsSeed: SeedSliceModule = {
  id: 's07-rfqs',
  description:
    'Seed S7 company-to-vendor RFQs, quotations, negotiation, booking & Track 2 milestones on Event 2',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const hostDhaka = accountsByEmail.get('host.dhaka@plankori.test');
    const utsabAccount = accountsByEmail.get('company.utsab@plankori.test');
    const nawabAccount = accountsByEmail.get('vendor.nawab@plankori.test');
    const chayaAccount = accountsByEmail.get('vendor.chaya@plankori.test');
    const dhoniAccount = accountsByEmail.get('vendor.dhoni@plankori.test');
    const fleetAccount = accountsByEmail.get('vendor.poribohon@plankori.test');

    if (
      !hostDhaka ||
      !utsabAccount ||
      !nawabAccount ||
      !chayaAccount ||
      !dhoniAccount ||
      !fleetAccount
    ) {
      throw new Error('Missing seeded accounts required by s07-rfqs');
    }

    const [{ data: utsabComp }, { data: event2 }, categoriesRes, vendorsRes] =
      await Promise.all([
        admin
          .from('companies')
          .select('id')
          .eq('owner_id', utsabAccount.userId)
          .single(),
        admin
          .from('events')
          .select('id, event_date, venue_name, address_line, district, division, guest_count')
          .eq('host_id', hostDhaka.userId)
          .eq('title', EVENT_2_TITLE)
          .is('deleted_at', null)
          .single(),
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
      ]);

    if (!utsabComp || !event2) {
      throw new Error(
        `Missing Event 2 "${EVENT_2_TITLE}" or company.utsab for s07-rfqs`
      );
    }

    const catBySlug = new Map(
      (categoriesRes.data ?? []).map((c) => [c.slug, c.id])
    );
    const vendorByOwner = new Map(
      (vendorsRes.data ?? []).map((v) => [v.owner_id, v.id])
    );

    const nawabVendorId = vendorByOwner.get(nawabAccount.userId);
    const chayaVendorId = vendorByOwner.get(chayaAccount.userId);
    const dhoniVendorId = vendorByOwner.get(dhoniAccount.userId);
    const fleetVendorId = vendorByOwner.get(fleetAccount.userId);

    const catCatering = catBySlug.get('catering');
    const catPhoto = catBySlug.get('photography-cinema');
    const catSound = catBySlug.get('sound-lighting');
    const catTransport = catBySlug.get('transport-fleet');

    if (
      !nawabVendorId ||
      !chayaVendorId ||
      !dhoniVendorId ||
      !fleetVendorId ||
      !catCatering ||
      !catPhoto ||
      !catSound ||
      !catTransport
    ) {
      throw new Error('Missing seeded vendor IDs or categories for s07-rfqs');
    }

    const { data: servicesData } = await admin
      .from('vendor_services')
      .select('id, vendor_id, category_id')
      .in('vendor_id', [
        nawabVendorId,
        chayaVendorId,
        dhoniVendorId,
        fleetVendorId,
      ])
      .eq('is_active', true)
      .is('deleted_at', null);

    const findService = (vendorId: string, categoryId: string): string | null =>
      (servicesData ?? []).find(
        (s) => s.vendor_id === vendorId && s.category_id === categoryId
      )?.id ?? null;

    const todayDhaka = getTodayInDhaka();
    const now = new Date();
    const in48hIso = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString();
    const in72hIso = new Date(now.getTime() + 72 * 60 * 60 * 1000).toISOString();
    const in7dIso = new Date(
      now.getTime() + 7 * 24 * 60 * 60 * 1000
    ).toISOString();
    const setupDate = addDaysToDhakaDate(event2.event_date, -1);
    const safeLocationHint = [
      event2.venue_name,
      event2.district,
      event2.division,
    ]
      .filter(Boolean)
      .join(', ');
    const exactDeliveryAddress =
      event2.address_line?.trim() || safeLocationHint || 'Banani, Dhaka';

    async function ensureRfq(input: {
      vendorId: string;
      categoryId: string;
      vendorServiceId: string | null;
      title: string;
      requirementsDescription: string;
      serviceDate: string;
      guestOrUnitCount: number;
      targetBudget: number | null;
      deliveryLocation: string;
      responseDeadline: string;
      status: 'sent' | 'quoted' | 'negotiating' | 'accepted';
    }): Promise<string> {
      const { data: existing } = await admin
        .from('rfqs')
        .select('id')
        .eq('event_id', event2!.id)
        .eq('vendor_id', input.vendorId)
        .eq('category_id', input.categoryId)
        .in('status', ['sent', 'quoted', 'negotiating', 'accepted'])
        .maybeSingle();

      if (existing) {
        return existing.id;
      }

      const { data: inserted, error } = await admin
        .from('rfqs')
        .insert({
          event_id: event2!.id,
          company_id: utsabComp!.id,
          vendor_id: input.vendorId,
          vendor_service_id: input.vendorServiceId,
          category_id: input.categoryId,
          title: input.title,
          requirements_description: input.requirementsDescription,
          service_date: input.serviceDate,
          guest_or_unit_count: input.guestOrUnitCount,
          target_budget: input.targetBudget,
          delivery_location: input.deliveryLocation,
          response_deadline: input.responseDeadline,
          status: input.status,
        })
        .select('id')
        .single();

      if (error || !inserted) {
        throw new Error(
          `Failed seeding RFQ "${input.title}": ${error?.message ?? 'unknown'}`
        );
      }
      return inserted.id;
    }

    // ------------------------------------------------------------------------
    // 1. Nawab Catering -> `quoted` with submitted quotation (3 line items)
    // ------------------------------------------------------------------------
    const nawabRfqId = await ensureRfq({
      vendorId: nawabVendorId,
      categoryId: catCatering,
      vendorServiceId: findService(nawabVendorId, catCatering),
      title: 'Gaye Holud Pitha, Live Chotpoti & Dinner Buffet (250 Guests)',
      requirementsDescription:
        'Authentic Old Dhaka evening snacks (fuchka, chotpoti, winter pitha counter) followed by traditional buffet dinner for 250 guests with uniformed service staff.',
      serviceDate: event2.event_date,
      guestOrUnitCount: 250,
      targetBudget: 195000,
      deliveryLocation: safeLocationHint,
      responseDeadline: in72hIso,
      status: 'quoted',
    });

    const nawabItems = [
      {
        title: 'Old Dhaka Tehari & Mutton Rezala Buffet (250 plates)',
        description: 'Served hot in brass-trim chafing dishes',
        quantity: 250,
        unit_price: 620,
      },
      {
        title: 'Live Fuchka, Chotpoti & Winter Pitha Station',
        description: 'Dedicated 2 chefs with traditional toppings',
        quantity: 1,
        unit_price: 22500,
      },
      {
        title: 'Crockery, Service Crew (10 Waiters) & Tea Counter',
        description: 'Full banquet table service and cleanup',
        quantity: 1,
        unit_price: 17500,
      },
    ];
    const nawabTotal = calculateLineItemsTotal(nawabItems);

    const { data: existingNawabQ } = await admin
      .from('quotations')
      .select('id')
      .eq('rfq_id', nawabRfqId)
      .maybeSingle();

    if (!existingNawabQ) {
      const { error } = await admin.from('quotations').insert({
        rfq_id: nawabRfqId,
        vendor_id: nawabVendorId,
        quoted_amount: nawabTotal,
        line_items: nawabItems as unknown as Json,
        inclusions:
          'Bone-china crockery, cutlery, linen buffet skirting, and 10 uniformed stewards.',
        exclusions: 'Venue kitchen gas cylinders and extra meals beyond 250 plates.',
        terms_and_conditions:
          '30% advance, 40% mid-milestone, and 30% final release via PlanKori Track 2 escrow.',
        revision_number: 1,
        negotiation_history: [
          {
            seq: 1,
            actor: 'vendor',
            action: 'quote',
            amount: nawabTotal,
            note: null,
            at: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
          },
        ] as unknown as Json,
        valid_until: in7dIso,
        status: 'submitted',
      });
      if (error) {
        throw new Error(`Failed seeding Nawab quotation: ${error.message}`);
      }
    }

    // ------------------------------------------------------------------------
    // 2. Chaya Chobi -> `negotiating` at revision 2 (`revised_by_vendor`)
    // ------------------------------------------------------------------------
    const chayaRfqId = await ensureRfq({
      vendorId: chayaVendorId,
      categoryId: catPhoto,
      vendorServiceId: findService(chayaVendorId, catPhoto),
      title: 'Gaye Holud Cinema Film, Candid Stills & Same-Day Reel',
      requirementsDescription:
        'Full evening Gaye Holud cinematography + candid photography with gimbal coverage, studio portrait lighting, and vertical social highlight reel.',
      serviceDate: event2.event_date,
      guestOrUnitCount: 250,
      targetBudget: 55000,
      deliveryLocation: safeLocationHint,
      responseDeadline: in72hIso,
      status: 'negotiating',
    });

    const chayaRevItems = [
      {
        title: 'Lead Cinematographer + 2 Candid Photographers',
        description: '7-hour full Holud ceremony & dhol performance capture',
        quantity: 1,
        unit_price: 42000,
      },
      {
        title: '4K Highlight Reel + Color-Graded Gallery',
        description: '350 edited stills & 4-minute cinematic film',
        quantity: 1,
        unit_price: 16000,
      },
    ];
    const chayaRevTotal = calculateLineItemsTotal(chayaRevItems);

    const { data: existingChayaQ } = await admin
      .from('quotations')
      .select('id')
      .eq('rfq_id', chayaRfqId)
      .maybeSingle();

    if (!existingChayaQ) {
      const { error } = await admin.from('quotations').insert({
        rfq_id: chayaRfqId,
        vendor_id: chayaVendorId,
        quoted_amount: chayaRevTotal,
        line_items: chayaRevItems as unknown as Json,
        inclusions: 'Backup camera bodies, wireless lapel audio & softbox portrait rig.',
        exclusions: 'Aerial drone (CAA clearance required if outdoor roof used).',
        terms_and_conditions:
          'Online sneak-peek gallery within 72 hours; final edit within 14 working days.',
        revision_number: 2,
        negotiation_history: [
          {
            seq: 1,
            actor: 'vendor',
            action: 'quote',
            amount: 65000,
            note: null,
            at: new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString(),
          },
          {
            seq: 2,
            actor: 'company',
            action: 'counter',
            amount: 54000,
            note: 'Our client kept single-night Holud budget around 55k BDT; can we trim raw drone hours?',
            at: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
          },
          {
            seq: 3,
            actor: 'vendor',
            action: 'revise',
            amount: chayaRevTotal,
            note: 'Removed drone add-on and trimmed to 58,000 BDT with full 4K cinema reel included.',
            at: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
          },
        ] as unknown as Json,
        valid_until: in7dIso,
        status: 'revised_by_vendor',
      });
      if (error) {
        throw new Error(`Failed seeding Chaya quotation: ${error.message}`);
      }
    }

    // ------------------------------------------------------------------------
    // 3. Dhoni Pro Sound & LED -> `sent` (awaiting quotation)
    // ------------------------------------------------------------------------
    await ensureRfq({
      vendorId: dhoniVendorId,
      categoryId: catSound,
      vendorServiceId: findService(dhoniVendorId, catSound),
      title: 'Holud Acoustic PA, Warm Canopy Lighting & Rig Setup',
      requirementsDescription:
        'Day-before canopy warm-wash rigging, 4 wireless handheld mics for family performances, and balanced indoor PA without courtyard echo.',
      serviceDate: setupDate >= todayDhaka ? setupDate : event2.event_date,
      guestOrUnitCount: 250,
      targetBudget: 45000,
      deliveryLocation: safeLocationHint,
      responseDeadline: in48hIso,
      status: 'sent',
    });

    // ------------------------------------------------------------------------
    // 4. Royal Wedding Fleet BD -> `accepted` + `pending_advance` booking + 3 Track 2 milestones
    // ------------------------------------------------------------------------
    const fleetRfqId = await ensureRfq({
      vendorId: fleetVendorId,
      categoryId: catTransport,
      vendorServiceId: findService(fleetVendorId, catTransport),
      title: 'Bridal Car + 2x AC Hiace Guest Shuttle for Holud',
      requirementsDescription:
        'Punctual Dhaka shuttle service for bride/groom family pickup and evening drop-off from Banani residence to convention venue.',
      serviceDate: event2.event_date,
      guestOrUnitCount: 3,
      targetBudget: 28000,
      deliveryLocation: safeLocationHint,
      responseDeadline: in72hIso,
      status: 'accepted',
    });

    const fleetItems = [
      {
        title: 'Decorated Bridal Sedan (10-hr Dhaka Duty)',
        description: 'Fresh floral ribbon trim with chauffeur',
        quantity: 1,
        unit_price: 12000,
      },
      {
        title: 'AC Toyota Hiace Guest Shuttle (14-seater)',
        description: 'Fuel and Dhaka inner-city tolls included',
        quantity: 2,
        unit_price: 8000,
      },
    ];
    const fleetTotal = calculateLineItemsTotal(fleetItems);

    let { data: fleetQuote } = await admin
      .from('quotations')
      .select('id')
      .eq('rfq_id', fleetRfqId)
      .maybeSingle();

    if (!fleetQuote) {
      const { data: insertedQuote, error: qErr } = await admin
        .from('quotations')
        .insert({
          rfq_id: fleetRfqId,
          vendor_id: fleetVendorId,
          quoted_amount: fleetTotal,
          line_items: fleetItems as unknown as Json,
          inclusions: 'Fuel, tolls, AC throughout event waiting hours, and uniformed drivers.',
          exclusions: 'Highway trips outside Dhaka Metro.',
          terms_and_conditions: 'Confirmed dispatch 24 hours before pickup.',
          revision_number: 1,
          negotiation_history: [
            {
              seq: 1,
              actor: 'vendor',
              action: 'quote',
              amount: fleetTotal,
              note: null,
              at: new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString(),
            },
            {
              seq: 2,
              actor: 'company',
              action: 'accept',
              amount: fleetTotal,
              note: null,
              at: new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
            },
          ] as unknown as Json,
          valid_until: in7dIso,
          status: 'accepted',
          accepted_at: new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
        })
        .select('id')
        .single();

      if (qErr || !insertedQuote) {
        throw new Error(`Failed seeding Fleet quotation: ${qErr?.message ?? 'unknown'}`);
      }
      fleetQuote = insertedQuote;
    }

    // Resolve vendor commission snapshot from current subscription plan (with past_due grace & vendor_free fallback)
    const { data: subRow } = await admin
      .from('subscriptions')
      .select('status, grace_period_end, plan_id')
      .eq('subscriber_id', fleetAccount.userId)
      .in('status', ['trialing', 'active', 'past_due'])
      .limit(1)
      .maybeSingle();

    let commissionRatePct = 5;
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
        commissionRatePct = Number(planRow.commission_rate_pct);
      }
    }

    let { data: bookingRow } = await admin
      .from('bookings')
      .select('id, booking_reference')
      .eq('rfq_id', fleetRfqId)
      .maybeSingle();

    if (!bookingRow) {
      const yymmdd = todayDhaka.replaceAll('-', '').slice(2);
      const bookingRef = `BK-${yymmdd}-00001`;
      const { data: insertedBkg, error: bkgErr } = await admin
        .from('bookings')
        .insert({
          booking_reference: bookingRef,
          event_id: event2.id,
          company_id: utsabComp.id,
          vendor_id: fleetVendorId,
          rfq_id: fleetRfqId,
          quotation_id: fleetQuote.id,
          vendor_service_id: findService(fleetVendorId, catTransport),
          service_date: event2.event_date,
          service_end_date: null,
          agreed_amount: fleetTotal,
          commission_rate_pct: commissionRatePct,
          delivery_address: exactDeliveryAddress,
          special_instructions: null,
          status: 'pending_advance',
        })
        .select('id, booking_reference')
        .single();

      if (bkgErr || !insertedBkg) {
        throw new Error(`Failed seeding Fleet booking: ${bkgErr?.message ?? 'unknown'}`);
      }
      bookingRow = insertedBkg;
    }

    const { data: existingMilestones } = await admin
      .from('escrow_milestones')
      .select('id, sequence_order')
      .eq('booking_id', bookingRow.id)
      .eq('track', 'company_to_vendor')
      .order('sequence_order', { ascending: true });

    if (!existingMilestones || existingMilestones.length !== 3) {
      await admin
        .from('escrow_milestones')
        .delete()
        .eq('booking_id', bookingRow.id)
        .eq('track', 'company_to_vendor');

      const schedule = calculateMilestoneSchedule({
        totalAmount: fleetTotal,
        commissionRatePct,
        eventDate: event2.event_date,
        awardDate: todayDhaka,
      });

      const { error: milErr } = await admin.from('escrow_milestones').insert(
        schedule.map((m) => ({
          track: 'company_to_vendor' as const,
          event_id: event2.id,
          bid_id: null,
          booking_id: bookingRow.id,
          payer_id: utsabAccount.userId,
          payee_id: fleetAccount.userId,
          milestone_type: m.milestoneType,
          title: m.title,
          sequence_order: m.sequenceOrder,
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
          `Failed seeding Fleet Track 2 escrow milestones: ${milErr.message}`
        );
      }
    }

    console.log(
      `Synced S7 RFQs (quoted/negotiating/sent/accepted), booking (${bookingRow.booking_reference}) & 3 Track 2 milestones on "${EVENT_2_TITLE}".`
    );
  },
};
