import type { User } from '@supabase/supabase-js';
import type {
  DocumentType,
  UserRole,
  VerificationStatus,
} from '../../src/lib/supabase/database.types';
import {
  assertPlankoriTestEmail,
  listAllPlankoriTestUsers,
} from './admin-users';
import { generateSolidPngBuffer } from './png';
import type { SeedContext, SeedSliceModule } from './types';

interface BaseSeedSpec {
  email: string;
  fullName: string;
  phone: string;
  division: string;
  district: string;
}

interface AdminSeedSpec extends BaseSeedSpec {
  kind: 'admin';
}

interface HostSeedSpec extends BaseSeedSpec {
  kind: 'host';
  planCode: 'host_free' | 'host_basic' | 'host_premium';
}

interface CompanySeedSpec extends BaseSeedSpec {
  kind: 'company';
  companyName: string;
  slug: string;
  tagline: string;
  description: string;
  establishedYear: number;
  teamSize: number;
  address: string;
  serviceAreas: string[];
  tradeLicenseNo: string;
  tinNo: string;
  planCode: 'company_free' | 'company_basic' | 'company_premium';
  verificationStatus: 'verified' | 'pending';
  isFeatured: boolean;
  seedPendingDocs?: boolean;
}

interface VendorSeedSpec extends BaseSeedSpec {
  kind: 'vendor';
  businessName: string;
  slug: string;
  primaryCategorySlug: string;
  tagline: string;
  description: string;
  address: string;
  serviceAreas: string[];
  nidOrTradeLicenseNo: string;
  tinNo: string;
  planCode: 'vendor_free' | 'vendor_basic' | 'vendor_premium';
  verificationStatus: 'verified' | 'pending';
  isFeatured: boolean;
}

type AccountSeedSpec =
  | AdminSeedSpec
  | HostSeedSpec
  | CompanySeedSpec
  | VendorSeedSpec;

export const SEEDED_ACCOUNT_SPECS: readonly AccountSeedSpec[] = [
  {
    kind: 'admin',
    email: 'admin@plankori.test',
    fullName: 'Nusrat Jahan',
    phone: '01711000001',
    division: 'Dhaka',
    district: 'Dhaka',
  },
  {
    kind: 'host',
    email: 'host.dhaka@plankori.test',
    fullName: 'Farhana Rahman',
    phone: '01711223344',
    division: 'Dhaka',
    district: 'Dhaka',
    planCode: 'host_free',
  },
  {
    kind: 'host',
    email: 'host.corp@plankori.test',
    fullName: 'Grameen Tech Events Team',
    phone: '01811223344',
    division: 'Chattogram',
    district: 'Chattogram',
    planCode: 'host_premium',
  },
  {
    kind: 'company',
    email: 'company.utsab@plankori.test',
    fullName: 'Utsab Architects BD',
    companyName: 'Utsab Architects BD',
    slug: 'utsab-architects-bd',
    phone: '01712000101',
    division: 'Dhaka',
    district: 'Dhaka',
    address: 'House 14, Road 11, Banani, Dhaka 1213',
    tagline:
      'Bespoke Biye, Gaye Holud & Corporate Event Architects in Banani, Dhaka',
    description:
      'Full-service Bangladeshi wedding and corporate gala production team specializing in custom floral stages, guest hospitality, and multi-day Biye & Bou Bhat coordination.',
    establishedYear: 2016,
    teamSize: 28,
    serviceAreas: ['Dhaka', 'Chattogram', 'Sylhet'],
    tradeLicenseNo: 'TRAD/DNCC/104582/2025',
    tinNo: '482910374651',
    planCode: 'company_basic',
    verificationStatus: 'verified',
    isFeatured: false,
  },
  {
    kind: 'company',
    email: 'company.shonar@plankori.test',
    fullName: 'Shonar Bangla Events',
    companyName: 'Shonar Bangla Events',
    slug: 'shonar-bangla-events',
    phone: '01712000102',
    division: 'Dhaka',
    district: 'Gazipur',
    address: 'Joydebpur Road, Chowrasta, Gazipur',
    tagline:
      'Traditional Holud, Reception & Campus Cultural Planners in Gazipur & Dhaka',
    description:
      'Trusted event management agency serving families, universities, and industrial groups across Gazipur, Uttara, and greater Dhaka Division.',
    establishedYear: 2019,
    teamSize: 14,
    serviceAreas: ['Dhaka', 'Mymensingh', 'Rajshahi'],
    tradeLicenseNo: 'TRAD/GCC/209341/2025',
    tinNo: '593028471625',
    planCode: 'company_free',
    verificationStatus: 'verified',
    isFeatured: false,
  },
  {
    kind: 'company',
    email: 'company.pending@plankori.test',
    fullName: 'Sylhet Royal Planners',
    companyName: 'Sylhet Royal Planners',
    slug: 'sylhet-royal-planners',
    phone: '01712000103',
    division: 'Sylhet',
    district: 'Sylhet',
    address: 'Zindabazar Main Road, Sylhet 3100',
    tagline: 'Destination Tea-Garden Retreats & Sylheti Biye Specialists',
    description:
      'Boutique Sylhet event planning studio curating tea-estate retreats in Sreemangal and traditional Sylheti weddings.',
    establishedYear: 2021,
    teamSize: 10,
    serviceAreas: ['Sylhet', 'Dhaka'],
    tradeLicenseNo: 'TRAD/SCC/338120/2025',
    tinNo: '610492837465',
    planCode: 'company_free',
    verificationStatus: 'pending',
    isFeatured: false,
    seedPendingDocs: true,
  },
  {
    kind: 'vendor',
    email: 'vendor.nawab@plankori.test',
    fullName: 'Nawab Catering & Shahi Decor',
    businessName: 'Nawab Catering & Shahi Decor',
    slug: 'nawab-catering-shahi-decor',
    primaryCategorySlug: 'catering',
    phone: '01813000201',
    division: 'Chattogram',
    district: 'Chattogram',
    address: 'Agrabad Commercial Area, Chattogram',
    tagline:
      'Authentic Old Dhaka Kacchi, Mezbani & Shahi Banquet Catering (150–2,000 Guests)',
    description:
      'Master bawarchi team and banquet hospitality crew delivering traditional Kacchi Biryani, Borhani, and Chattogram Mezbani feasts.',
    serviceAreas: ['Chattogram', 'Dhaka'],
    nidOrTradeLicenseNo: 'TRAD/CCC/774210/2025',
    tinNo: '719283746510',
    planCode: 'vendor_basic',
    verificationStatus: 'verified',
    isFeatured: false,
  },
  {
    kind: 'vendor',
    email: 'vendor.chaya@plankori.test',
    fullName: 'Chaya Chobi Wedding Films',
    businessName: 'Chaya Chobi Wedding Films',
    slug: 'chaya-chobi-wedding-films',
    primaryCategorySlug: 'photography-cinema',
    phone: '01713000202',
    division: 'Dhaka',
    district: 'Dhaka',
    address: 'Block C, Section 10, Mirpur, Dhaka 1216',
    tagline:
      '4K Cinematic Biye Storytelling, Drone Coverage & Corporate Event Media',
    description:
      'Award-winning Dhaka wedding cinematography and candid photography studio covering Akht, Holud, Biye, and corporate conferences nationwide.',
    serviceAreas: ['Dhaka', 'Chattogram', 'Sylhet', 'Rajshahi'],
    nidOrTradeLicenseNo: '1991269482716',
    tinNo: '820394857612',
    planCode: 'vendor_premium',
    verificationStatus: 'verified',
    isFeatured: true,
  },
  {
    kind: 'vendor',
    email: 'vendor.dhoni@plankori.test',
    fullName: 'Dhoni Pro Sound & LED',
    businessName: 'Dhoni Pro Sound & LED',
    slug: 'dhoni-pro-sound-led',
    primaryCategorySlug: 'sound-lighting',
    phone: '01913000203',
    division: 'Dhaka',
    district: 'Dhaka',
    address: 'Tejgaon Industrial Area, Dhaka 1208',
    tagline: 'Outdoor Concert Line-Array Audio, P3 LED Walls & Truss Rigging',
    description:
      'Professional live sound reinforcement, architectural stage lighting, and indoor/outdoor P3 LED display walls for concerts, AGMs, and receptions.',
    serviceAreas: ['Dhaka', 'Khulna', 'Rajshahi'],
    nidOrTradeLicenseNo: 'TRAD/DNCC/882190/2025',
    tinNo: '931405968723',
    planCode: 'vendor_free',
    verificationStatus: 'verified',
    isFeatured: false,
  },
  {
    kind: 'vendor',
    email: 'vendor.poribohon@plankori.test',
    fullName: 'Royal Wedding Fleet BD',
    businessName: 'Royal Wedding Fleet BD',
    slug: 'royal-wedding-fleet-bd',
    primaryCategorySlug: 'transport-fleet',
    phone: '01613000204',
    division: 'Sylhet',
    district: 'Sylhet',
    address: 'Amberkhana Point, Sylhet 3100',
    tagline: 'Floral Bridal Sedans, Vintage Cars & AC Hiace/Coaster Guest Shuttles',
    description:
      'Dedicated event transport fleet providing decorated bridal cars, VIP executive sedans, and punctual AC guest shuttles across Sylhet and Dhaka.',
    serviceAreas: ['Sylhet', 'Dhaka'],
    nidOrTradeLicenseNo: '1988919623410',
    tinNo: '342516079834',
    planCode: 'vendor_free',
    verificationStatus: 'verified',
    isFeatured: false,
  },
] as const;

const PENDING_COMPANY_DOC_TYPES: readonly DocumentType[] = [
  'nid_front',
  'nid_back',
  'trade_license',
];

function printCreatedAccountsTable(
  rows: ReadonlyArray<{ email: string; role: UserRole }>
): void {
  const emailWidth = Math.max(
    'Email'.length,
    ...rows.map((r) => r.email.length)
  );
  const roleWidth = Math.max('Role'.length, ...rows.map((r) => r.role.length));
  const divider = `${'-'.repeat(emailWidth + 2)}+${'-'.repeat(roleWidth + 2)}`;

  console.log('\nSeeded Accounts (S1 + S2):');
  console.log(` ${'Email'.padEnd(emailWidth)} | ${'Role'.padEnd(roleWidth)} `);
  console.log(divider);
  for (const row of rows) {
    console.log(
      ` ${row.email.padEnd(emailWidth)} | ${row.role.padEnd(roleWidth)} `
    );
  }
  console.log('');
}

export const s01s02AccountsProfilesSeed: SeedSliceModule = {
  id: 's01-s02-accounts-profiles',
  description: 'Seed S1+S2 accounts, subscriptions, profiles, and pending KYC docs',
  async run(ctx: SeedContext): Promise<void> {
    const { admin, env } = ctx;

    // 1. Load plan IDs and vendor category IDs
    const [plansRes, categoriesRes, existingUsers] = await Promise.all([
      admin
        .from('subscription_plans')
        .select('id, code')
        .eq('is_active', true),
      admin
        .from('vendor_categories')
        .select('id, slug')
        .eq('is_active', true),
      listAllPlankoriTestUsers(admin),
    ]);

    if (plansRes.error) {
      throw new Error(
        `Failed to load subscription_plans: ${plansRes.error.message}`
      );
    }
    if (categoriesRes.error) {
      throw new Error(
        `Failed to load vendor_categories: ${categoriesRes.error.message}`
      );
    }

    const planIdByCode = new Map<string, string>(
      (plansRes.data ?? []).map((p) => [p.code, p.id])
    );
    const categoryIdBySlug = new Map<string, string>(
      (categoriesRes.data ?? []).map((c) => [c.slug, c.id])
    );
    const existingByEmail = new Map<string, User>(
      existingUsers.map((u) => [(u.email ?? '').trim().toLowerCase(), u])
    );

    let adminUserId: string | null = null;
    const summaryRows: Array<{ email: string; role: UserRole }> = [];

    // 2. Ensure each auth user exists (admin first so verified_by can reference adminUserId)
    for (const spec of SEEDED_ACCOUNT_SPECS) {
      const safeEmail = assertPlankoriTestEmail(spec.email);
      const signupRole: 'host' | 'company' | 'vendor' =
        spec.kind === 'admin' ? 'host' : spec.kind;

      const userMetadata: Record<string, string> = {
        role: signupRole,
        full_name: spec.fullName,
        preferred_locale: 'en',
      };
      if (spec.kind === 'company') {
        userMetadata.business_name = spec.companyName;
      } else if (spec.kind === 'vendor') {
        userMetadata.business_name = spec.businessName;
      }

      const existing = existingByEmail.get(safeEmail);
      let userId: string;

      if (existing) {
        userId = existing.id;
        const { error: updateAuthErr } = await admin.auth.admin.updateUserById(
          userId,
          {
            password: env.seedUserPassword,
            email_confirm: true,
            user_metadata: userMetadata,
          }
        );
        if (updateAuthErr) {
          throw new Error(
            `Failed to sync auth user ${safeEmail}: ${updateAuthErr.message}`
          );
        }
      } else {
        const { data: created, error: createAuthErr } =
          await admin.auth.admin.createUser({
            email: safeEmail,
            password: env.seedUserPassword,
            email_confirm: true,
            user_metadata: userMetadata,
          });
        if (createAuthErr || !created.user) {
          throw new Error(
            `Failed to create auth user ${safeEmail}: ${createAuthErr?.message ?? 'unknown'}`
          );
        }
        userId = created.user.id;
      }

      const targetRole: UserRole = spec.kind;

      // 3. Complete public.profiles row
      const { error: profileErr } = await admin
        .from('profiles')
        .update({
          role: targetRole,
          full_name: spec.fullName,
          phone: spec.phone,
          division: spec.division,
          district: spec.district,
          preferred_locale: 'en',
          is_active: true,
          deleted_at: null,
        })
        .eq('id', userId);

      if (profileErr) {
        throw new Error(
          `Failed to update profile for ${safeEmail}: ${profileErr.message}`
        );
      }

      if (spec.kind === 'admin') {
        adminUserId = userId;
        // Admin accounts do not hold a marketplace role subscription
        await admin.from('subscriptions').delete().eq('subscriber_id', userId);
      } else {
        const targetPlanId = planIdByCode.get(spec.planCode);
        if (!targetPlanId) {
          throw new Error(`Subscription plan code "${spec.planCode}" not found in DB.`);
        }

        const nowIso = new Date().toISOString();
        const farFutureIso = new Date(
          Date.now() + 1000 * 60 * 60 * 24 * 365 * 5
        ).toISOString();

        const { data: activeSub } = await admin
          .from('subscriptions')
          .select('id')
          .eq('subscriber_id', userId)
          .in('status', ['trialing', 'active', 'past_due'])
          .maybeSingle();

        if (activeSub) {
          const { error: subErr } = await admin
            .from('subscriptions')
            .update({
              plan_id: targetPlanId,
              billing_cycle: 'monthly',
              status: 'active',
              current_period_start: nowIso,
              current_period_end: farFutureIso,
            })
            .eq('id', activeSub.id);
          if (subErr) {
            throw new Error(
              `Failed to switch plan for ${safeEmail}: ${subErr.message}`
            );
          }
        } else {
          const { error: insertSubErr } = await admin
            .from('subscriptions')
            .insert({
              subscriber_id: userId,
              plan_id: targetPlanId,
              billing_cycle: 'monthly',
              status: 'active',
              current_period_start: nowIso,
              current_period_end: farFutureIso,
            });
          if (insertSubErr) {
            throw new Error(
              `Failed to insert subscription for ${safeEmail}: ${insertSubErr.message}`
            );
          }
        }
      }

      if (!adminUserId) {
        throw new Error('Expected admin@plankori.test to be provisioned first.');
      }

      // 4. Complete company or vendor details
      if (spec.kind === 'company') {
        const verifiedNow =
          spec.verificationStatus === 'verified'
            ? new Date().toISOString()
            : null;
        const verifiedBy =
          spec.verificationStatus === 'verified' ? adminUserId : null;

        // Ensure 1:1 stub exists even if re-seeding an older account
        await admin
          .from('companies')
          .upsert(
            {
              owner_id: userId,
              company_name: spec.companyName,
              slug: spec.slug,
              tagline: spec.tagline,
              description: spec.description,
              established_year: spec.establishedYear,
              team_size: spec.teamSize,
              division: spec.division,
              district: spec.district,
              address: spec.address,
              service_areas: spec.serviceAreas,
              trade_license_no: spec.tradeLicenseNo,
              tin_no: spec.tinNo,
              verification_status: spec.verificationStatus as VerificationStatus,
              verified_at: verifiedNow,
              verified_by: verifiedBy,
              rejection_reason: null,
              is_featured: spec.isFeatured,
              deleted_at: null,
            },
            { onConflict: 'owner_id' }
          );

        const { data: compRow, error: compFetchErr } = await admin
          .from('companies')
          .select('id')
          .eq('owner_id', userId)
          .single();

        if (compFetchErr || !compRow) {
          throw new Error(
            `Failed to verify company row for ${safeEmail}: ${compFetchErr?.message ?? 'missing'}`
          );
        }

        // Upload 3 tiny generated placeholder PNGs for company.pending@plankori.test
        if (spec.seedPendingDocs) {
          const colors: Readonly<
            Record<string, readonly [number, number, number]>
          > = {
            nid_front: [15, 118, 110],
            nid_back: [30, 64, 175],
            trade_license: [180, 83, 9],
          };

          for (const docType of PENDING_COMPANY_DOC_TYPES) {
            const rgb = colors[docType] ?? [15, 118, 110];
            const pngBytes = generateSolidPngBuffer(96, 64, rgb);
            const fileName = `seed-${docType}.png`;
            const filePath = `${userId.toLowerCase()}/${fileName}`;

            const { error: uploadErr } = await admin.storage
              .from('verification-docs')
              .upload(filePath, pngBytes, {
                contentType: 'image/png',
                upsert: true,
              });

            if (uploadErr) {
              throw new Error(
                `Failed uploading ${docType} for ${safeEmail}: ${uploadErr.message}`
              );
            }

            const { data: existingDoc } = await admin
              .from('verification_documents')
              .select('id')
              .eq('company_id', compRow.id)
              .eq('doc_type', docType)
              .eq('file_path', filePath)
              .maybeSingle();

            if (existingDoc) {
              await admin
                .from('verification_documents')
                .update({
                  status: 'pending',
                  reviewed_by: null,
                  reviewed_at: null,
                  rejection_reason: null,
                  file_size_bytes: pngBytes.byteLength,
                  mime_type: 'image/png',
                })
                .eq('id', existingDoc.id);
            } else {
              const { error: docInsertErr } = await admin
                .from('verification_documents')
                .insert({
                  owner_id: userId,
                  company_id: compRow.id,
                  doc_type: docType,
                  file_path: filePath,
                  file_name: fileName,
                  mime_type: 'image/png',
                  file_size_bytes: pngBytes.byteLength,
                  status: 'pending',
                });

              if (docInsertErr) {
                throw new Error(
                  `Failed inserting verification_documents (${docType}) for ${safeEmail}: ${docInsertErr.message}`
                );
              }
            }
          }
        }
      } else if (spec.kind === 'vendor') {
        const categoryId = categoryIdBySlug.get(spec.primaryCategorySlug);
        if (!categoryId) {
          throw new Error(
            `Vendor category slug "${spec.primaryCategorySlug}" not found in DB.`
          );
        }

        const verifiedNow =
          spec.verificationStatus === 'verified'
            ? new Date().toISOString()
            : null;
        const verifiedBy =
          spec.verificationStatus === 'verified' ? adminUserId : null;

        const { error: vendErr } = await admin.from('vendors').upsert(
          {
            owner_id: userId,
            business_name: spec.businessName,
            slug: spec.slug,
            primary_category_id: categoryId,
            tagline: spec.tagline,
            description: spec.description,
            division: spec.division,
            district: spec.district,
            address: spec.address,
            service_areas: spec.serviceAreas,
            nid_or_trade_license_no: spec.nidOrTradeLicenseNo,
            tin_no: spec.tinNo,
            verification_status: spec.verificationStatus as VerificationStatus,
            verified_at: verifiedNow,
            verified_by: verifiedBy,
            rejection_reason: null,
            is_featured: spec.isFeatured,
            deleted_at: null,
          },
          { onConflict: 'owner_id' }
        );

        if (vendErr) {
          throw new Error(
            `Failed to upsert vendor for ${safeEmail}: ${vendErr.message}`
          );
        }
      }

      ctx.accountsByEmail.set(safeEmail, {
        userId,
        email: safeEmail,
        role: targetRole,
        fullName: spec.fullName,
        planCode: spec.kind === 'admin' ? null : spec.planCode,
      });

      summaryRows.push({ email: safeEmail, role: targetRole });
    }

    printCreatedAccountsTable(summaryRows);
  },
};
