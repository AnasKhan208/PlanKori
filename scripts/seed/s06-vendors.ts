import type { PricingUnit } from '../../src/lib/supabase/database.types';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import type { SeedContext, SeedSliceModule } from './types';

interface VendorServiceSeedSpec {
  vendorEmail: string;
  categorySlug: string;
  title: string;
  description: string;
  pricingUnit: PricingUnit;
  basePrice: number;
  minOrderQty: number;
  maxCapacity: number | null;
  inclusions: string[];
  isActive: boolean;
}

const SEEDED_VENDOR_SERVICES: readonly VendorServiceSeedSpec[] = [
  {
    vendorEmail: 'vendor.nawab@plankori.test',
    categorySlug: 'catering',
    title: 'Royal Old Dhaka Kacchi & Borhani Package',
    description:
      'Authentic Old Dhaka wood-fired mutton kacchi biryani prepared by senior bawarchi chefs with fragrant saffron chinigura rice, shahi borhani, jali kabab, and firni.',
    pricingUnit: 'per_plate',
    basePrice: 750,
    minOrderQty: 150,
    maxCapacity: 2000,
    inclusions: [
      'Mutton Kacchi Biryani (Chinigura rice & saffron)',
      'Chicken Roast & Shahi Jali Kabab',
      'Traditional Old Dhaka Borhani & Firni',
      'Chafing dishes, crockery & uniformed servers',
    ],
    isActive: true,
  },
  {
    vendorEmail: 'vendor.nawab@plankori.test',
    categorySlug: 'decoration-stage',
    title: 'Shahi Floral Biye Stage & Palki',
    description:
      'Grand Bangladeshi Biye and Bou Bhat reception stage crafted with fresh rajnigandha, red roses, crystal chandeliers, cushioned sofa backdrop, and decorated ceremonial palki.',
    pricingUnit: 'per_event',
    basePrice: 85000,
    minOrderQty: 1,
    maxCapacity: 1,
    inclusions: [
      '24-foot custom floral Biye stage & velvet seating',
      'Fresh marigold & rose entrance gate arch',
      'Ceremonial wedding palki with floral accents',
      'Warm ambient uplighting & setup crew',
    ],
    isActive: true,
  },
  {
    vendorEmail: 'vendor.chaya@plankori.test',
    categorySlug: 'photography-cinema',
    title: 'Full Biye + Holud 2-Day Drone & Cinema',
    description:
      'Complete 2-day wedding storytelling covering Gaye Holud and Biye/Reception with 4K mirrorless cinema cameras, stabilized gimbal reels, licensed drone aerials, and fine-art couple portraits.',
    pricingUnit: 'per_event',
    basePrice: 110000,
    minOrderQty: 1,
    maxCapacity: 1,
    inclusions: [
      '2 lead cinematographers + 2 candid photographers',
      '4K aerial drone coverage (venue permitting)',
      '5-minute cinematic highlight film & full documentary cut',
      '500+ color-graded photos & hardcover photobook',
    ],
    isActive: true,
  },
  {
    vendorEmail: 'vendor.chaya@plankori.test',
    categorySlug: 'photography-cinema',
    title: 'Corporate Conference Coverage',
    description:
      'Multi-camera keynote, panel, and networking documentation for corporate AGMs, product launches, and seminars across Dhaka and Chattogram with same-day press stills.',
    pricingUnit: 'per_day',
    basePrice: 35000,
    minOrderQty: 1,
    maxCapacity: 5,
    inclusions: [
      '2 event photographers & 1 cinema videographer',
      '20 same-day edited press release photos',
      'Full HD keynote & speaker audio capture',
    ],
    isActive: true,
  },
  {
    vendorEmail: 'vendor.dhoni@plankori.test',
    categorySlug: 'sound-lighting',
    title: 'Outdoor Concert Line-Array + P3 LED Wall',
    description:
      'High-headroom outdoor concert and cultural fest audio-visual rig featuring dual 18-inch subwoofers, line-array tops, 12x8ft P3 indoor/outdoor LED wall, and DMX truss beams.',
    pricingUnit: 'per_day',
    basePrice: 95000,
    minOrderQty: 1,
    maxCapacity: 2,
    inclusions: [
      'Line-array PA system for up to 1,500 guests',
      '12ft x 8ft high-brightness P3 LED display wall',
      'Digital FOH mixer, wireless mics & stage monitors',
      'On-site audio & LED engineers throughout event',
    ],
    isActive: true,
  },
  {
    vendorEmail: 'vendor.poribohon@plankori.test',
    categorySlug: 'transport-fleet',
    title: 'Vintage Bride Car + 2x Hiace Guest Shuttle',
    description:
      'Punctual wedding transport package featuring a freshly ribbon-decorated classic bridal sedan and two AC Toyota Hiace microbuses with uniformed chauffeurs for family and Borjatri guests.',
    pricingUnit: 'per_day',
    basePrice: 28000,
    minOrderQty: 1,
    maxCapacity: 3,
    inclusions: [
      'Decorated bridal sedan (10-hour Dhaka/Sylhet duty)',
      '2x AC Toyota Hiace guest shuttles (14 seats each)',
      'Fuel, tolls & uniformed experienced drivers',
    ],
    isActive: true,
  },
];

export const s06VendorsSeed: SeedSliceModule = {
  id: 's06-vendors',
  description:
    'Seed S6 Bangladeshi vendor service packages and availability rows',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, accountsByEmail } = ctx;

    const { data: categories, error: catErr } = await admin
      .from('vendor_categories')
      .select('id, slug')
      .eq('is_active', true);

    if (catErr) {
      throw new Error(`Failed loading vendor_categories: ${catErr.message}`);
    }

    const catBySlug = new Map((categories ?? []).map((c) => [c.slug, c.id]));

    const vendorEmails = Array.from(
      new Set(SEEDED_VENDOR_SERVICES.map((s) => s.vendorEmail))
    );
    const vendorIdByEmail = new Map<string, string>();

    for (const email of vendorEmails) {
      const account = accountsByEmail.get(email);
      if (!account) {
        throw new Error(`Missing seeded vendor account ${email}`);
      }
      const { data: vendorRow, error: vendErr } = await admin
        .from('vendors')
        .select('id')
        .eq('owner_id', account.userId)
        .single();
      if (vendErr || !vendorRow) {
        throw new Error(
          `Missing vendors row for ${email}: ${vendErr?.message ?? 'none'}`
        );
      }
      vendorIdByEmail.set(email, vendorRow.id);
    }

    for (const spec of SEEDED_VENDOR_SERVICES) {
      const vendorId = vendorIdByEmail.get(spec.vendorEmail)!;
      const categoryId = catBySlug.get(spec.categorySlug);
      if (!categoryId) {
        throw new Error(`Vendor category "${spec.categorySlug}" missing`);
      }

      const { data: existing } = await admin
        .from('vendor_services')
        .select('id')
        .eq('vendor_id', vendorId)
        .eq('title', spec.title)
        .is('deleted_at', null)
        .maybeSingle();

      if (existing) {
        const { error: updErr } = await admin
          .from('vendor_services')
          .update({
            category_id: categoryId,
            description: spec.description,
            pricing_unit: spec.pricingUnit,
            base_price: spec.basePrice,
            min_order_qty: spec.minOrderQty,
            max_capacity: spec.maxCapacity,
            inclusions: spec.inclusions,
            is_active: spec.isActive,
          })
          .eq('id', existing.id);

        if (updErr) {
          throw new Error(
            `Failed updating vendor service "${spec.title}": ${updErr.message}`
          );
        }
      } else {
        const { error: insErr } = await admin.from('vendor_services').insert({
          vendor_id: vendorId,
          category_id: categoryId,
          title: spec.title,
          description: spec.description,
          pricing_unit: spec.pricingUnit,
          base_price: spec.basePrice,
          min_order_qty: spec.minOrderQty,
          max_capacity: spec.maxCapacity,
          inclusions: spec.inclusions,
          portfolio_images: [],
          is_active: spec.isActive,
        });

        if (insErr) {
          throw new Error(
            `Failed inserting vendor service "${spec.title}": ${insErr.message}`
          );
        }
      }
    }

    // Seed relative availability rows (+70 blocked, +71 tentative, +72 booked without booking_id) for Nawab & Chaya
    const todayDhaka = getTodayInDhaka();
    const d70 = addDaysToDhakaDate(todayDhaka, 70);
    const d71 = addDaysToDhakaDate(todayDhaka, 71);
    const d72 = addDaysToDhakaDate(todayDhaka, 72);

    const nawabId = vendorIdByEmail.get('vendor.nawab@plankori.test')!;
    const chayaId = vendorIdByEmail.get('vendor.chaya@plankori.test')!;

    const availRows = [
      {
        vendor_id: nawabId,
        available_date: d70,
        status: 'blocked' as const,
        booking_id: null,
        note: 'Seeded kitchen maintenance & annual bawarchi rest day',
      },
      {
        vendor_id: nawabId,
        available_date: d71,
        status: 'tentative' as const,
        booking_id: null,
        note: 'Seeded tentative hold for Chittagong Club banquet',
      },
      {
        vendor_id: nawabId,
        available_date: d72,
        status: 'booked' as const,
        booking_id: null,
        note: 'Seeded confirmed reservation lock',
      },
      {
        vendor_id: chayaId,
        available_date: d70,
        status: 'blocked' as const,
        booking_id: null,
        note: 'Seeded studio equipment calibration',
      },
      {
        vendor_id: chayaId,
        available_date: d71,
        status: 'tentative' as const,
        booking_id: null,
        note: 'Seeded tentative Holud shoot inquiry',
      },
      {
        vendor_id: chayaId,
        available_date: d72,
        status: 'booked' as const,
        booking_id: null,
        note: 'Seeded confirmed wedding cinema booking',
      },
    ];

    const { error: availErr } = await admin
      .from('vendor_availability')
      .upsert(availRows, { onConflict: 'vendor_id,available_date' });

    if (availErr) {
      throw new Error(
        `Failed seeding S6 vendor availability: ${availErr.message}`
      );
    }

    console.log(
      `Synced ${SEEDED_VENDOR_SERVICES.length} S6 vendor services and availability (+70/+71/+72) for Nawab & Chaya.`
    );
  },
};
