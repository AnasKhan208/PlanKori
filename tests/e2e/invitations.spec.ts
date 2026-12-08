import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import { CONTACT_REDACTION_PLACEHOLDER } from '../../src/lib/utils/sanitize';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedCompanies,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  publishEventForTestHostWithAdmin,
  readInvitationsForEventWithAdmin,
  seedEventInvitationWithAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S5 Direct Invitations, Quota Enforcement, View/Decline & Invite-Only Visibility', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('host_free invites 10 verified companies (with contact redaction) and hits INVITE_LIMIT_REACHED modal on the 11th', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const runId = createTestRunId(`invlim-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 55);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;

    const hostFree: ThrowawayTestUser = await createThrowawayTestUser({
      email: buildTestEmail('inv.hostfree', runId),
      role: 'host',
      fullName: `Free Host ${runId}`,
      planCode: 'host_free',
    });
    createdUserIds.push(hostFree.userId);

    const preInvited = await createThrowawayVerifiedCompanies(
      [1, 2, 3, 4, 5, 6, 7].map((n) => ({
        email: buildTestEmail(`inv.precomp${n}`, runId),
        fullName: `Pre Comp Rep ${n}`,
        businessName: `PreInviteCo_${runId}_${n}`,
      }))
    );
    createdUserIds.push(...preInvited.map((c) => c.userId));

    const companies: ThrowawayVerifiedCompany[] =
      await createThrowawayVerifiedCompanies(
        [1, 2, 3, 4].map((n) => ({
          email: buildTestEmail(`inv.freecomp${n}`, runId),
          fullName: `Free Comp Rep ${n}`,
          businessName: `InviteCapCo_${runId}_${n}`,
        }))
      );
    createdUserIds.push(...companies.map((c) => c.userId));

    const catId = await getFirstActiveEventCategoryIdWithAdmin();
    const event = await publishEventForTestHostWithAdmin({
      hostId: hostFree.userId,
      categoryId: catId,
      title: `Invite Limit Reception ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
      division: 'Dhaka',
      district: 'Dhaka',
      isInviteOnly: false,
    });

    await Promise.all(
      preInvited.map((c) =>
        seedEventInvitationWithAdmin({
          eventId: event.id,
          companyId: c.companyId,
          hostId: hostFree.userId,
        })
      )
    );

    const hostCtx = await browser.newContext();
    await attachThrowawaySessionCookies(hostCtx, hostFree.email);
    const hostPage = await hostCtx.newPage();

    try {
      await hostPage.goto(`/host/events/${event.id}`);
      await expect(
        hostPage.getByTestId('host-invitations-section')
      ).toBeVisible();
      await expect(
        hostPage.getByText(/3 of 10 invite\(s\) remaining/i)
      ).toBeVisible();

      await hostPage.getByTestId('open-invite-picker-btn').click();
      await expect(hostPage.getByTestId('invite-company-sheet')).toBeVisible();
      await expect(
        hostPage.getByTestId('invite-remaining-banner')
      ).toContainText('3 of 10');

      const searchInput = hostPage.getByTestId('invite-search-input');
      const searchBtn = hostPage.getByTestId('invite-search-btn');

      // Invite 1st company with PII in message -> verify DB redaction
      await hostPage
        .getByTestId('invite-message-input')
        .fill(
          'Urgent Dhanmondi wedding inquiry. Call 01711223344 or email host@agency.bd'
        );
      await searchInput.fill(`InviteCapCo_${runId}_1`);
      await searchBtn.click();
      const row1 = hostPage
        .getByTestId('invite-company-row')
        .filter({ hasText: `InviteCapCo_${runId}_1` });
      await expect(row1).toBeVisible();
      await row1.getByTestId('invite-send-btn').click();
      await expect(row1.getByTestId('invite-already-badge')).toBeVisible();

      // Invite 2nd and 3rd companies
      for (const idx of [2, 3]) {
        await hostPage.getByTestId('invite-message-input').fill('');
        await searchInput.fill(`InviteCapCo_${runId}_${idx}`);
        await searchBtn.click();
        const row = hostPage
          .getByTestId('invite-company-row')
          .filter({ hasText: `InviteCapCo_${runId}_${idx}` });
        await expect(row).toBeVisible();
        await row.getByTestId('invite-send-btn').click();
        await expect(row.getByTestId('invite-already-badge')).toBeVisible();
      }

      await expect(
        hostPage.getByTestId('invite-remaining-banner')
      ).toContainText('0 of 10');

      // 11th invite hits INVITE_LIMIT_REACHED and opens SubscriptionRequiredDialog
      await searchInput.fill(`InviteCapCo_${runId}_4`);
      await searchBtn.click();
      const row4 = hostPage
        .getByTestId('invite-company-row')
        .filter({ hasText: `InviteCapCo_${runId}_4` });
      await expect(row4).toBeVisible();
      await row4.getByTestId('invite-send-btn').click();
      await expect(
        hostPage.getByTestId('subscription-required-dialog')
      ).toBeVisible();

      const invitations = await readInvitationsForEventWithAdmin(event.id);
      expect(invitations).toHaveLength(10);
      const firstInv = invitations.find(
        (i) => i.company_id === companies[0]!.companyId
      );
      expect(firstInv?.message).toContain(CONTACT_REDACTION_PLACEHOLDER);
      expect(firstInv?.message).not.toContain('01711223344');
      expect(firstInv?.message).not.toContain('host@agency.bd');
    } finally {
      await hostCtx.close();
    }
  });

  test('invite-only event visibility, pending->viewed->responded lifecycle, decline reason redaction, and uninvited 404', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const runId = createTestRunId(`invflow-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 50);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;

    const hostBasic: ThrowawayTestUser = await createThrowawayTestUser({
      email: buildTestEmail('inv.hostbasic', runId),
      role: 'host',
      fullName: `Monthly Host ${runId}`,
      planCode: 'host_monthly',
    });
    createdUserIds.push(hostBasic.userId);

    const [compBid, compDecline, compUninvited] =
      await createThrowawayVerifiedCompanies([
        {
          email: buildTestEmail('inv.compbid', runId),
          fullName: 'Invited Bidder Rep',
          businessName: `InvitedBidder_${runId}`,
          planCode: 'company_pro',
        },
        {
          email: buildTestEmail('inv.compdec', runId),
          fullName: 'Invited Decliner Rep',
          businessName: `InvitedDecliner_${runId}`,
          planCode: 'company_pro',
        },
        {
          email: buildTestEmail('inv.compuninv', runId),
          fullName: 'Uninvited Rep',
          businessName: `UninvitedCo_${runId}`,
          planCode: 'company_pro',
        },
      ]);
    createdUserIds.push(compBid!.userId, compDecline!.userId, compUninvited!.userId);

    const catId = await getFirstActiveEventCategoryIdWithAdmin();
    const inviteOnlyTitle = `Private Sylhet Retreat ${runId}`;
    const event = await publishEventForTestHostWithAdmin({
      hostId: hostBasic.userId,
      categoryId: catId,
      title: inviteOnlyTitle,
      eventDate,
      biddingDeadline: deadlineIso,
      division: 'Sylhet',
      district: 'Sylhet',
      budgetMin: 300000,
      budgetMax: 500000,
      isInviteOnly: true,
    });

    const hostCtx = await browser.newContext();
    const uninvCtx = await browser.newContext();
    const bidCompCtx = await browser.newContext();
    const declCompCtx = await browser.newContext();

    await Promise.all([
      attachThrowawaySessionCookies(hostCtx, hostBasic.email),
      attachThrowawaySessionCookies(uninvCtx, compUninvited!.email),
      attachThrowawaySessionCookies(bidCompCtx, compBid!.email),
      attachThrowawaySessionCookies(declCompCtx, compDecline!.email),
    ]);

    const hostPage = await hostCtx.newPage();
    const uninvPage = await uninvCtx.newPage();
    const bidCompPage = await bidCompCtx.newPage();
    const declCompPage = await declCompCtx.newPage();

    try {
      // 1) Host invites compBid and compDecline via InviteCompanySheet
      await hostPage.goto(`/host/events/${event.id}`);
      await hostPage.getByTestId('open-invite-picker-btn').click();
      await expect(hostPage.getByTestId('invite-company-sheet')).toBeVisible();

      const searchInput = hostPage.getByTestId('invite-search-input');
      const searchBtn = hostPage.getByTestId('invite-search-btn');

      for (const biz of [`InvitedBidder_${runId}`, `InvitedDecliner_${runId}`]) {
        await hostPage
          .getByTestId('invite-message-input')
          .fill('Private corporate invitation for Sylhet event.');
        await searchInput.fill(biz);
        await searchBtn.click();
        const row = hostPage
          .getByTestId('invite-company-row')
          .filter({ hasText: biz });
        await expect(row).toBeVisible();
        await row.getByTestId('invite-send-btn').click();
        await expect(row.getByTestId('invite-already-badge')).toBeVisible();
      }

      // Close sheet via Escape & verify host sees both rows
      await hostPage.keyboard.press('Escape');
      await expect(hostPage.getByTestId('host-invitation-row')).toHaveCount(2);

      // 2) Uninvited company gets 404 on direct URL and sees nothing on ?tab=invited
      await uninvPage.goto('/company/jobs?tab=invited');
      await expect(uninvPage.getByText(inviteOnlyTitle)).toHaveCount(0);
      await uninvPage.goto(`/company/jobs/${event.id}`);
      await expect(uninvPage.getByText('Page not found')).toBeVisible();

      // 3) Invited bidder sees event on Invited tab, opening marks `viewed`, bidding marks `responded`
      await bidCompPage.goto('/company/jobs?tab=invited');
      await expect(bidCompPage.getByText(inviteOnlyTitle)).toBeVisible();
      await expect(bidCompPage.getByTestId('job-invited-badge')).toBeVisible();

      await bidCompPage
        .getByTestId('company-job-card')
        .filter({ hasText: inviteOnlyTitle })
        .getByRole('link', { name: /View Brief/i })
        .click();

      await bidCompPage.waitForURL(`**/company/jobs/${event.id}`, {
        timeout: 30_000,
      });
      await expect(
        bidCompPage.getByTestId('company-invitation-banner')
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        bidCompPage.getByText('Private corporate invitation for Sylhet event.')
      ).toBeVisible();

      let invRows = await readInvitationsForEventWithAdmin(event.id);
      expect(
        invRows.find((r) => r.company_id === compBid!.companyId)?.status
      ).toBe('viewed');

      await bidCompPage.locator('#pkg-title-0').fill('Executive Retreat Full AV');
      await bidCompPage.locator('#pkg-qty-0').fill('1');
      await bidCompPage.locator('#pkg-price-0').fill('390000');
      await bidCompPage
        .locator('#bid-cover-letter')
        .fill(
          'Complete Sylhet corporate retreat management with stage production, sound, breakout sessions, and gala dinner logistics.'
        );
      await bidCompPage.getByRole('button', { name: 'Submit Bid' }).click();
      await expect(
        bidCompPage.getByTestId('bid-summary-card')
      ).toBeVisible({ timeout: 30_000 });

      invRows = await readInvitationsForEventWithAdmin(event.id);
      expect(
        invRows.find((r) => r.company_id === compBid!.companyId)?.status
      ).toBe('responded');

      // 4) Invited decliner declines with PII in reason -> hides bid form, redacts reason, reload becomes 404
      await declCompPage.goto(`/company/jobs/${event.id}`);
      await expect(
        declCompPage.getByTestId('company-invitation-banner')
      ).toBeVisible();
      await declCompPage.getByTestId('open-decline-invite-btn').click();
      await expect(
        declCompPage.getByTestId('decline-invite-dialog')
      ).toBeVisible();
      await declCompPage
        .getByTestId('decline-reason-input')
        .fill('Booked that weekend; call +8801811223344 for later dates');
      await declCompPage.getByTestId('confirm-decline-invite-btn').click();

      await expect(
        declCompPage.getByTestId('invitation-declined-banner')
      ).toBeVisible();
      await expect(declCompPage.getByTestId('bid-form-card')).toHaveCount(0);

      invRows = await readInvitationsForEventWithAdmin(event.id);
      const declRow = invRows.find((r) => r.company_id === compDecline!.companyId);
      expect(declRow?.status).toBe('declined');
      expect(declRow?.decline_reason).toContain(CONTACT_REDACTION_PLACEHOLDER);
      expect(declRow?.decline_reason).not.toContain('1811223344');

      // Reload -> invite-only declined event is now hidden (404)
      await declCompPage.reload();
      await expect(declCompPage.getByText('Page not found')).toBeVisible();
    } finally {
      await Promise.all([
        hostCtx.close(),
        uninvCtx.close(),
        bidCompCtx.close(),
        declCompCtx.close(),
      ]);
    }
  });
});
