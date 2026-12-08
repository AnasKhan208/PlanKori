import { expect, test } from '@playwright/test';
import { addDaysToDhakaDate, getTodayInDhaka } from '../../src/lib/utils/date';
import {
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedVendor,
  deleteThrowawayTestUsers,
  listVendorAvailabilityWithAdmin,
  listVendorServicesWithAdmin,
  seedVendorAvailabilityWithAdmin,
  seedVendorServiceWithAdmin,
  setVendorVerificationStatusWithAdmin,
} from './fixtures/test-users';

test.describe('S6 Vendor Security, Privilege & Concurrency Suite', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('enforces column-scoped privileges, availability RPC-only writes, private notes isolation, and safe search_public_vendors', async () => {
    const runId = createTestRunId('vsec');
    const todayDhaka = getTodayInDhaka();
    const d1 = addDaysToDhakaDate(todayDhaka, 15);
    const dBooked = addDaysToDhakaDate(todayDhaka, 16);
    const dOut = addDaysToDhakaDate(todayDhaka, 366);

    const [vendA, vendB, hostUser, compUser] = await Promise.all([
      createThrowawayVerifiedVendor({
        email: buildTestEmail('vsec.venda', runId),
        fullName: 'Sec Vendor A',
        businessName: `SecVendorA_${runId}`,
        planCode: 'vendor_free',
        primaryCategorySlug: 'catering',
      }),
      createThrowawayVerifiedVendor({
        email: buildTestEmail('vsec.vendb', runId),
        fullName: 'Sec Vendor B',
        businessName: `SecVendorB_${runId}`,
        planCode: 'vendor_free',
      }),
      createThrowawayTestUser({
        email: buildTestEmail('vsec.host', runId),
        role: 'host',
        fullName: 'Sec Host',
      }),
      createThrowawayTestUser({
        email: buildTestEmail('vsec.comp', runId),
        role: 'company',
        fullName: 'Sec Comp',
        businessName: `SecComp_${runId}`,
      }),
    ]);

    const suspVendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('vsec.susp', runId),
      fullName: 'Sec Susp',
      businessName: `SecSusp_${runId}`,
    });
    await setVendorVerificationStatusWithAdmin(suspVendor.vendorId, 'suspended');

    createdUserIds.push(
      vendA.userId,
      vendB.userId,
      hostUser.userId,
      compUser.userId,
      suspVendor.userId
    );

    const svcA = await seedVendorServiceWithAdmin({
      vendorId: vendA.vendorId,
      title: `Sec Service A ${runId}`,
      isActive: false,
    });
    await seedVendorAvailabilityWithAdmin({
      vendorId: vendA.vendorId,
      availableDate: dBooked,
      status: 'booked',
      note: `SECRET_BOOKED_NOTE_${runId}`,
    });

    const anonClient = createAnonSupabaseTestClient();
    const [
      { client: vendAClient },
      { client: vendBClient },
      { client: hostClient },
      { client: compClient },
      { client: suspClient },
    ] = await Promise.all([
      createUserSupabaseTestClient(vendA.email),
      createUserSupabaseTestClient(vendB.email),
      createUserSupabaseTestClient(hostUser.email),
      createUserSupabaseTestClient(compUser.email),
      createUserSupabaseTestClient(suspVendor.email),
    ]);

    // 1. Direct write blocks on vendor_services (is_active, deleted_at, DELETE) and external portfolio URL
    const [updActiveRes, updDelRes, delSvcRes, extImgRes, otherFolderRes] =
      await Promise.all([
        vendAClient
          .from('vendor_services')
          .update({ is_active: true })
          .eq('id', svcA.id),
        vendAClient
          .from('vendor_services')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', svcA.id),
        vendAClient.from('vendor_services').delete().eq('id', svcA.id),
        vendAClient
          .from('vendor_services')
          .update({
            portfolio_images: [
              `https://evil.com/portfolio-media/${vendA.userId}/x.webp`,
            ],
          })
          .eq('id', svcA.id),
        vendAClient
          .from('vendor_services')
          .update({
            portfolio_images: [`/portfolio-media/${vendB.userId}/x.webp`],
          })
          .eq('id', svcA.id),
      ]);

    expect(updActiveRes.error).not.toBeNull();
    expect(updDelRes.error).not.toBeNull();
    expect(delSvcRes.error).not.toBeNull();
    expect(extImgRes.error).not.toBeNull();
    expect(otherFolderRes.error).not.toBeNull();

    // 2. Direct write blocks on vendor_availability & base-table read isolation
    const [avInsRes, avUpdRes, avDelRes, anonAvSel, hostAvSel, compAvSel, vendBAvSel] =
      await Promise.all([
        vendAClient.from('vendor_availability').insert({
          vendor_id: vendA.vendorId,
          available_date: d1,
          status: 'booked',
        }),
        vendAClient
          .from('vendor_availability')
          .update({ status: 'available' })
          .eq('vendor_id', vendA.vendorId),
        vendAClient
          .from('vendor_availability')
          .delete()
          .eq('vendor_id', vendA.vendorId),
        anonClient
          .from('vendor_availability')
          .select('*')
          .eq('vendor_id', vendA.vendorId),
        hostClient
          .from('vendor_availability')
          .select('*')
          .eq('vendor_id', vendA.vendorId),
        compClient
          .from('vendor_availability')
          .select('*')
          .eq('vendor_id', vendA.vendorId),
        vendBClient
          .from('vendor_availability')
          .select('*')
          .eq('vendor_id', vendA.vendorId),
      ]);

    expect(avInsRes.error).not.toBeNull();
    expect(avUpdRes.error).not.toBeNull();
    expect(avDelRes.error).not.toBeNull();
    expect(anonAvSel.error).not.toBeNull();
    expect(hostAvSel.data ?? []).toHaveLength(0);
    expect(compAvSel.data ?? []).toHaveLength(0);
    expect(vendBAvSel.data ?? []).toHaveLength(0);

    // 3. Vendor A sets tentative note; public_vendor_availability never leaks note or booking_id
    const setTentRes = await vendAClient.rpc('set_vendor_availability', {
      p_dates: [d1],
      p_status: 'tentative',
      p_note: `PRIVATE_CAL_NOTE_${runId}`,
    });
    expect(setTentRes.error).toBeNull();
    expect(setTentRes.data).toBe(1);

    const pubAvRes = await anonClient
      .from('public_vendor_availability')
      .select('*')
      .eq('vendor_id', vendA.vendorId);
    expect(pubAvRes.error).toBeNull();
    expect(JSON.stringify(pubAvRes.data)).not.toContain(`PRIVATE_CAL_NOTE_${runId}`);
    expect(JSON.stringify(pubAvRes.data)).not.toContain('booking_id');

    // 4. Reject booked target, past date, >365 days, booked batch rollback, cross-vendor & suspended RPCs
    const [tgtBooked, pastAv, outAv, batchBooked, crossAct, suspAv, hostAvRpc] =
      await Promise.all([
        vendAClient.rpc('set_vendor_availability', {
          p_dates: [d1],
          p_status: 'booked',
        }),
        vendAClient.rpc('set_vendor_availability', {
          p_dates: [addDaysToDhakaDate(todayDhaka, -1)],
          p_status: 'blocked',
        }),
        vendAClient.rpc('set_vendor_availability', {
          p_dates: [dOut],
          p_status: 'blocked',
        }),
        vendAClient.rpc('set_vendor_availability', {
          p_dates: [d1, dBooked],
          p_status: 'blocked',
          p_note: 'Should fail',
        }),
        vendBClient.rpc('set_vendor_service_active', {
          p_service_id: svcA.id,
          p_active: true,
        }),
        suspClient.rpc('set_vendor_availability', {
          p_dates: [d1],
          p_status: 'blocked',
        }),
        hostClient.rpc('set_vendor_availability', {
          p_dates: [d1],
          p_status: 'blocked',
        }),
      ]);

    expect(tgtBooked.error).not.toBeNull();
    expect(pastAv.error).not.toBeNull();
    expect(outAv.error).not.toBeNull();
    expect(batchBooked.error?.message).toContain('DATE_UNAVAILABLE');
    expect(crossAct.error).not.toBeNull();
    expect(suspAv.error).not.toBeNull();
    expect(hostAvRpc.error).not.toBeNull();

    // Verify d1 stayed 'tentative' after batch failure
    const avRowsAfter = await listVendorAvailabilityWithAdmin(vendA.vendorId);
    expect(avRowsAfter.find((r) => r.available_date === d1)?.status).toBe(
      'tentative'
    );

    // 5. search_public_vendors safe columns & past-date error
    const [pastSearch, safeSearch] = await Promise.all([
      anonClient.rpc('search_public_vendors', {
        p_date: addDaysToDhakaDate(todayDhaka, -1),
      }),
      anonClient.rpc('search_public_vendors', {
        p_q: `SecVendorA_${runId}`,
      }),
    ]);
    expect(pastSearch.error).not.toBeNull();
    expect(safeSearch.error).toBeNull();
    const serialized = JSON.stringify(safeSearch.data ?? []);
    expect(serialized).not.toContain('owner_id');
    expect(serialized).not.toContain('nid_or_trade_license_no');
    expect(serialized).not.toContain('tin_no');
    expect(serialized).not.toContain('address');
  });

  test('CONCURRENCY: parallel set_vendor_service_active on vendor_free allows exactly 3 of 5 and parallel set_vendor_availability settles cleanly', async () => {
    const runId = createTestRunId('vconc');
    const todayDhaka = getTodayInDhaka();
    const d1 = addDaysToDhakaDate(todayDhaka, 20);
    const d2 = addDaysToDhakaDate(todayDhaka, 21);
    const d3 = addDaysToDhakaDate(todayDhaka, 22);

    const vendor = await createThrowawayVerifiedVendor({
      email: buildTestEmail('vconc.vend', runId),
      fullName: `Conc Vendor ${runId}`,
      businessName: `ConcVendor_${runId}`,
      planCode: 'vendor_free',
    });
    createdUserIds.push(vendor.userId);

    const services = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        seedVendorServiceWithAdmin({
          vendorId: vendor.vendorId,
          title: `Concurrent Service #${idx} ${runId}`,
          isActive: false,
        })
      )
    );

    const { client: vendorClient } = await createUserSupabaseTestClient(
      vendor.email
    );

    // 1. Fire all 5 activations in parallel on vendor_free (cap = 3)
    const activationResults = await Promise.all(
      services.map((svc) =>
        vendorClient.rpc('set_vendor_service_active', {
          p_service_id: svc.id,
          p_active: true,
        })
      )
    );

    const successes = activationResults.filter((r) => !r.error);
    const limitErrors = activationResults.filter((r) =>
      r.error?.message.includes('SERVICE_LIMIT_REACHED')
    );

    expect(successes).toHaveLength(3);
    expect(limitErrors).toHaveLength(2);

    const persistedServices = await listVendorServicesWithAdmin(
      vendor.vendorId
    );
    const activeCount = persistedServices.filter((s) => s.is_active).length;
    expect(activeCount).toBe(3);

    // 2. Fire 2 overlapping set_vendor_availability calls in parallel
    const [availRes1, availRes2] = await Promise.all([
      vendorClient.rpc('set_vendor_availability', {
        p_dates: [d1, d2],
        p_status: 'blocked',
        p_note: 'Parallel call 1',
      }),
      vendorClient.rpc('set_vendor_availability', {
        p_dates: [d2, d3],
        p_status: 'tentative',
        p_note: 'Parallel call 2',
      }),
    ]);

    expect(availRes1.error).toBeNull();
    expect(availRes2.error).toBeNull();

    const persistedAvail = await listVendorAvailabilityWithAdmin(
      vendor.vendorId
    );
    expect(persistedAvail.find((r) => r.available_date === d1)?.status).toBe(
      'blocked'
    );
    expect(persistedAvail.find((r) => r.available_date === d3)?.status).toBe(
      'tentative'
    );
    const d2Status = persistedAvail.find((r) => r.available_date === d2)?.status;
    expect(['blocked', 'tentative']).toContain(d2Status);
  });
});
