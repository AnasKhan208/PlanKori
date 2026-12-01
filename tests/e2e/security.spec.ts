import { expect, test } from '@playwright/test';
import { generateSolidPngBuffer } from '../../scripts/seed/png';
import {
  createAnonSupabaseTestClient,
  createUserSupabaseTestClient,
  getPublicSupabaseTestConfig,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  deleteThrowawayTestUsers,
  readCompanyByOwnerWithAdmin,
  seedCompanyVerificationDocWithAdmin,
  type ThrowawayTestUser,
} from './fixtures/test-users';

const FORBIDDEN_PUBLIC_COLUMNS = [
  'owner_id',
  'address',
  'trade_license_no',
  'tin_no',
  'nid_or_trade_license_no',
  'rejection_reason',
] as const;

test.describe('S1 + S2 API & RLS Negative Security Suite', () => {
  const createdUserIds: string[] = [];
  let companyOwnerA: ThrowawayTestUser;
  let companyAId = '';
  let companyADocPath = '';
  let secondUserB: ThrowawayTestUser;
  let hostUser: ThrowawayTestUser;

  test.beforeAll(async ({}, workerInfo) => {
    const runId = createTestRunId(`sec-${workerInfo.project.name}`);

    companyOwnerA = await createThrowawayTestUser({
      email: buildTestEmail('sec.compa', runId),
      role: 'company',
      fullName: 'Security Company A',
      businessName: `Sec Company A ${runId}`,
    });
    createdUserIds.push(companyOwnerA.userId);

    secondUserB = await createThrowawayTestUser({
      email: buildTestEmail('sec.compb', runId),
      role: 'company',
      fullName: 'Security Company B',
      businessName: `Sec Company B ${runId}`,
    });
    createdUserIds.push(secondUserB.userId);

    hostUser = await createThrowawayTestUser({
      email: buildTestEmail('sec.host', runId),
      role: 'host',
      fullName: 'Security Host User',
    });
    createdUserIds.push(hostUser.userId);

    const compA = await readCompanyByOwnerWithAdmin(companyOwnerA.userId);
    if (!compA) {
      throw new Error('Expected stub company row for Security Company A');
    }
    companyAId = compA.id;

    const seededDoc = await seedCompanyVerificationDocWithAdmin({
      ownerId: companyOwnerA.userId,
      companyId: companyAId,
      docType: 'nid_front',
      fileName: 'private-nid-front.png',
      content: generateSolidPngBuffer(64, 64, [20, 83, 45]),
      mimeType: 'image/png',
    });
    companyADocPath = seededDoc.filePath;
  });

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('anonymous SELECT of trade_license_no or tin_no from base companies returns no rows or is denied', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();

    const response = await fetch(
      `${supabaseUrl}/rest/v1/companies?select=id,trade_license_no,tin_no`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
      }
    );

    if (response.ok) {
      const rows = (await response.json()) as unknown[];
      expect(Array.isArray(rows)).toBe(true);
      expect(rows).toHaveLength(0);
    } else {
      expect([401, 403]).toContain(response.status);
    }
  });

  test('anonymous SELECT from public_companies and public_vendors works and exposes zero sensitive KYC/PII columns', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const anonHeaders = {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`,
    };

    const [compRes, vendRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/public_companies?select=*&limit=10`, {
        headers: anonHeaders,
      }),
      fetch(`${supabaseUrl}/rest/v1/public_vendors?select=*&limit=10`, {
        headers: anonHeaders,
      }),
    ]);

    expect(compRes.status).toBe(200);
    expect(vendRes.status).toBe(200);

    const compRows = (await compRes.json()) as Array<Record<string, unknown>>;
    const vendRows = (await vendRes.json()) as Array<Record<string, unknown>>;

    // Seeded verified companies and vendors must be returned
    expect(compRows.length).toBeGreaterThan(0);
    expect(vendRows.length).toBeGreaterThan(0);

    for (const row of [...compRows, ...vendRows]) {
      for (const forbiddenCol of FORBIDDEN_PUBLIC_COLUMNS) {
        expect(row).not.toHaveProperty(forbiddenCol);
      }
    }

    // Requesting a sensitive column explicitly on the public views must be rejected by PostgREST
    const leakProbe = await fetch(
      `${supabaseUrl}/rest/v1/public_companies?select=trade_license_no`,
      { headers: anonHeaders }
    );
    expect(leakProbe.ok).toBe(false);
  });

  test("second user cannot SELECT another user's verification_documents rows", async () => {
    const { client: userBClient } = await createUserSupabaseTestClient(
      secondUserB.email
    );

    const { data, error } = await userBClient
      .from('verification_documents')
      .select('*')
      .eq('owner_id', companyOwnerA.userId);

    expect(error).toBeNull();
    expect(data ?? []).toHaveLength(0);
  });

  test("second user cannot download another user's object from verification-docs", async () => {
    const { client: userBClient } = await createUserSupabaseTestClient(
      secondUserB.email
    );

    const { data: downloaded, error: downloadError } = await userBClient.storage
      .from('verification-docs')
      .download(companyADocPath);

    expect(downloaded).toBeNull();
    expect(downloadError).not.toBeNull();

    const { data: signed, error: signError } = await userBClient.storage
      .from('verification-docs')
      .createSignedUrl(companyADocPath, 60);

    expect(signed).toBeNull();
    expect(signError).not.toBeNull();
  });

  test('non-admin cannot call admin_review_verification RPC', async () => {
    const { client: userBClient } = await createUserSupabaseTestClient(
      secondUserB.email
    );

    const { data, error } = await userBClient.rpc('admin_review_verification', {
      p_target_type: 'company',
      p_target_id: companyAId,
      p_decision: 'verified',
      p_reason: null,
    });

    expect(data).toBeNull();
    expect(error).not.toBeNull();
    expect(error?.message ?? '').toMatch(/FORBIDDEN|Admin privileges/i);
  });

  test('non-admin owner cannot update own verification_status, is_featured, or avg_rating via direct PostgREST PATCH', async () => {
    const { supabaseUrl, supabaseAnonKey } = getPublicSupabaseTestConfig();
    const { accessToken } = await createUserSupabaseTestClient(
      companyOwnerA.email
    );

    const patchPayloads: Array<Record<string, unknown>> = [
      { verification_status: 'verified' },
      { is_featured: true },
      { avg_rating: 4.95 },
    ];

    for (const payload of patchPayloads) {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/companies?id=eq.${companyAId}`,
        {
          method: 'PATCH',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify(payload),
        }
      );

      expect(res.ok).toBe(false);
    }

    const afterAttempt = await readCompanyByOwnerWithAdmin(
      companyOwnerA.userId
    );
    expect(afterAttempt?.verification_status).toBe('unsubmitted');
    expect(afterAttempt?.is_featured).toBe(false);
    expect(Number(afterAttempt?.avg_rating)).toBe(0);
  });

  test('anonymous caller cannot execute check_rate_limit RPC', async () => {
    const anonClient = createAnonSupabaseTestClient();
    const { data, error } = await anonClient.rpc('check_rate_limit', {
      p_key: 'e2e:anon:probe',
      p_max_requests: 5,
      p_window_seconds: 60,
    });

    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });

  test('host cannot upload to portfolio-media bucket', async () => {
    const { client: hostClient, userId } = await createUserSupabaseTestClient(
      hostUser.email
    );
    const pngBytes = generateSolidPngBuffer(48, 48, [180, 83, 9]);

    const { data, error } = await hostClient.storage
      .from('portfolio-media')
      .upload(`${userId.toLowerCase()}/forbidden-host.png`, pngBytes, {
        contentType: 'image/png',
        upsert: false,
      });

    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });
});
