import { expect, test } from '@playwright/test';
import { calculateMilestoneSchedule } from '../../src/lib/utils/currency';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  createUserSupabaseTestClient,
  submitBidViaCompanyClient,
} from './fixtures/supabase-client';
import {
  buildTestEmail,
  createTestRunId,
  createThrowawayTestUser,
  createThrowawayVerifiedCompanies,
  deleteThrowawayTestUsers,
  getFirstActiveEventCategoryIdWithAdmin,
  publishEventForTestHostWithAdmin,
  readMilestonesForEventWithAdmin,
  setUserPhoneWithAdmin,
  type ThrowawayTestUser,
  type ThrowawayVerifiedCompany,
} from './fixtures/test-users';
import { attachThrowawaySessionCookies } from './helpers/browser-session';

test.describe('S5 Bid Comparison, Host Notes, Shortlist/Reject & Atomic Award', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('host compares bids, saves private notes, shortlists/rejects, hits phone gate then awards atomically with 3-milestone schedule', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const isMobile = testInfo.project.name === 'mobile-chrome';
    const runId = createTestRunId(`comp-${testInfo.project.name}`);
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 30);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 14),
      '18:00'
    )!;
    const validUntilIso = getSuggestedBidValidUntilIso(deadlineIso, eventDate);

    // Host starts WITHOUT phone number to test PHONE_REQUIRED award gate
    const hostUser: ThrowawayTestUser = await createThrowawayTestUser({
      email: buildTestEmail('comp.host', runId),
      role: 'host',
      fullName: `Compare Host ${runId}`,
      planCode: 'host_monthly',
    });
    createdUserIds.push(hostUser.userId);
    await setUserPhoneWithAdmin(hostUser.userId, null);

    const [compWinner, compRunnerUp, compRejected]: ThrowawayVerifiedCompany[] =
      await createThrowawayVerifiedCompanies([
        {
          email: buildTestEmail('comp.win', runId),
          fullName: 'Winner Agency Rep',
          businessName: `WinnerEvents_${runId}`,
          planCode: 'company_pro', // 3.00% platform commission
        },
        {
          email: buildTestEmail('comp.run', runId),
          fullName: 'RunnerUp Agency Rep',
          businessName: `RunnerUpEvents_${runId}`,
          planCode: 'company_pro',
        },
        {
          email: buildTestEmail('comp.rej', runId),
          fullName: 'Rejected Agency Rep',
          businessName: `RejectTargetCo_${runId}`,
          planCode: 'company_pro',
        },
      ]);
    createdUserIds.push(
      compWinner!.userId,
      compRunnerUp!.userId,
      compRejected!.userId
    );

    const catId = await getFirstActiveEventCategoryIdWithAdmin();
    const eventTitle = `Grand Banani Reception ${runId}`;
    const event = await publishEventForTestHostWithAdmin({
      hostId: hostUser.userId,
      categoryId: catId,
      title: eventTitle,
      eventDate,
      biddingDeadline: deadlineIso,
      division: 'Dhaka',
      district: 'Dhaka',
      budgetMin: 300000,
      budgetMax: 500000,
      isInviteOnly: false,
    });

    // Submit 3 bids via authenticated company clients (300k, 400k, 450k)
    const [winClient, runClient, rejClient] = await Promise.all([
      createUserSupabaseTestClient(compWinner!.email),
      createUserSupabaseTestClient(compRunnerUp!.email),
      createUserSupabaseTestClient(compRejected!.email),
    ]);

    const [winBidRes, runBidRes, rejBidRes] = await Promise.all([
      submitBidViaCompanyClient(winClient.client, {
        eventId: event.id,
        proposedAmount: 350000,
        validUntilIso,
      }),
      submitBidViaCompanyClient(runClient.client, {
        eventId: event.id,
        proposedAmount: 420000,
        validUntilIso,
      }),
      submitBidViaCompanyClient(rejClient.client, {
        eventId: event.id,
        proposedAmount: 480000,
        validUntilIso,
      }),
    ]);

    expect(winBidRes.error).toBeNull();
    expect(runBidRes.error).toBeNull();
    expect(rejBidRes.error).toBeNull();

    const winBidId = winBidRes.data as string;
    const runBidId = runBidRes.data as string;
    const rejBidId = rejBidRes.data as string;

    const getBidContainer = (
      page: import('@playwright/test').Page,
      bidId: string
    ) =>
      page.getByTestId(
        isMobile ? `bid-mobile-card-${bidId}` : `bid-row-${bidId}`
      );

    const hostCtx = await browser.newContext();
    const winCtx = await browser.newContext();
    const runCtx = await browser.newContext();

    await Promise.all([
      attachThrowawaySessionCookies(hostCtx, hostUser.email),
      attachThrowawaySessionCookies(winCtx, compWinner!.email),
      attachThrowawaySessionCookies(runCtx, compRunnerUp!.email),
    ]);

    const hostPage = await hostCtx.newPage();
    const winPage = await winCtx.newPage();
    const runPage = await runCtx.newPage();

    try {
      // 1) Host sees event in Dashboard Decision Queue and navigates to /bids
      await hostPage.goto('/host/dashboard');
      await expect(hostPage.getByTestId('host-decision-queue')).toBeVisible();
      await hostPage
        .getByTestId('host-decision-queue')
        .getByRole('link', { name: /Compare Bids/i })
        .first()
        .click();

      await hostPage.waitForURL(`**/host/events/${event.id}/bids`);
      await expect(
        hostPage.getByTestId('host-phone-required-prompt')
      ).toBeVisible();

      const winCard = getBidContainer(hostPage, winBidId);
      const runCard = getBidContainer(hostPage, runBidId);
      const rejCard = getBidContainer(hostPage, rejBidId);

      // 2) Save private host note on winning candidate and verify reload persistence
      const noteText = `Strong decor reference; confirm generator backup ${runId}`;
      await winCard.getByRole('textbox').fill(noteText);
      await winCard.getByRole('button', { name: 'Save Note' }).click();
      await expect(hostPage.getByText('Private note saved.')).toBeVisible();

      await hostPage.reload();
      await expect(getBidContainer(hostPage, winBidId).getByRole('textbox')).toHaveValue(
        noteText
      );

      // 3) Shortlist winner bid & reject 3rd bid (moves into other-bids-section)
      await getBidContainer(hostPage, winBidId)
        .getByRole('button', { name: 'Shortlist' })
        .click();
      await expect(hostPage.getByText('Bid shortlisted.')).toBeVisible();
      await expect(getBidContainer(hostPage, winBidId)).toContainText(
        'Shortlisted'
      );

      await rejCard.getByRole('button', { name: 'Reject' }).click();
      await expect(hostPage.getByText('Bid rejected.')).toBeVisible();
      await expect(hostPage.getByTestId('other-bids-section')).toBeVisible();
      await hostPage
        .getByTestId('other-bids-section')
        .locator('summary')
        .click();
      await expect(
        hostPage.getByTestId(`other-bid-row-${rejBidId}`)
      ).toBeVisible();

      // 4) Select remaining 2 active bids and open side-by-side comparison drawer
      await winCard.getByRole('checkbox').check();
      await runCard.getByRole('checkbox').check();
      await hostPage.getByTestId('compare-selected-btn').click();
      await expect(hostPage.getByTestId('bid-compare-drawer')).toBeVisible();
      await expect(
        hostPage.getByTestId(`compare-drawer-col-${winBidId}`)
      ).toBeVisible();
      await expect(
        hostPage.getByTestId(`compare-drawer-col-${runBidId}`)
      ).toBeVisible();
      await hostPage.keyboard.press('Escape');

      // 5) Opening Award Dialog without host phone blocks confirm button
      await winCard.getByRole('button', { name: 'Award Event' }).click();
      await expect(hostPage.getByTestId('award-confirm-dialog')).toBeVisible();
      await expect(
        hostPage.getByTestId('award-dialog-phone-required')
      ).toBeVisible();
      await expect(
        hostPage.getByTestId('confirm-award-btn')
      ).toBeDisabled();
      await hostPage.keyboard.press('Escape');

      // 6) Add host phone, reload, confirm award, verify redirect + read-only 3 milestones
      await setUserPhoneWithAdmin(hostUser.userId, '+8801711000999');
      await hostPage.reload();

      await expect(
        hostPage.getByTestId('host-phone-required-prompt')
      ).toHaveCount(0);

      await getBidContainer(hostPage, winBidId)
        .getByRole('button', { name: 'Award Event' })
        .click();
      await expect(hostPage.getByTestId('award-confirm-dialog')).toBeVisible();
      await expect(
        hostPage.getByTestId('award-early-deadline-warning')
      ).toBeVisible();
      await expect(hostPage.getByTestId('confirm-award-btn')).toBeEnabled();
      await hostPage.getByTestId('confirm-award-btn').click();

      await hostPage.waitForURL(`**/host/events/${event.id}`);
      await expect(hostPage.getByText(`WinnerEvents_${runId}`)).toBeVisible();
      await expect(
        hostPage.getByTestId('milestone-schedule-host')
      ).toBeVisible();
      await expect(hostPage.getByTestId('milestone-step-1')).toBeVisible();
      await expect(hostPage.getByTestId('milestone-step-2')).toBeVisible();
      await expect(hostPage.getByTestId('milestone-step-3')).toBeVisible();
      await expect(hostPage.getByText(/arrives in Slice S11/i)).toHaveCount(0);
      await expect(
        hostPage.getByTestId('host-escrow-protection-banner')
      ).toBeVisible();
      await expect(hostPage.getByTestId('pay-milestone-btn-1')).toBeEnabled();
      await expect(
        hostPage.getByTestId('pay-milestone-disabled-2')
      ).toBeDisabled();

      // Verify DB milestones match calculateMilestoneSchedule(350000, 3.00%)
      const dbMilestones = await readMilestonesForEventWithAdmin(event.id);
      const expected = calculateMilestoneSchedule({
        totalAmount: 350000,
        commissionRatePct: 3,
        eventDate,
        awardDate: todayDhaka,
      });
      expect(dbMilestones).toHaveLength(3);
      dbMilestones.forEach((m, idx) => {
        expect(m.sequence_order).toBe(expected[idx]!.sequenceOrder);
        expect(Number(m.gross_amount)).toBe(expected[idx]!.grossAmount);
        expect(Number(m.commission_rate_pct)).toBe(3);
        expect(Number(m.commission_amount)).toBe(
          expected[idx]!.commissionAmount
        );
        expect(Number(m.net_payout_amount)).toBe(
          expected[idx]!.netPayoutAmount
        );
        expect(m.due_date).toBe(expected[idx]!.dueDate);
      });

      // 7) Winning company sees Awarded badge + net payout stepper on /company/bids
      await winPage.goto('/company/bids');
      const winnerTrackerCard = winPage
        .getByTestId('company-bid-card')
        .filter({ hasText: eventTitle });
      await expect(
        winnerTrackerCard.getByTestId('bid-awarded-badge')
      ).toBeVisible();
      await expect(
        winnerTrackerCard.getByTestId('milestone-schedule-company')
      ).toBeVisible();

      // 8) Runner-up sees Not selected badge
      await runPage.goto('/company/bids');
      const runnerTrackerCard = runPage
        .getByTestId('company-bid-card')
        .filter({ hasText: eventTitle });
      await expect(
        runnerTrackerCard.getByTestId('bid-not-selected-badge')
      ).toBeVisible();
    } finally {
      await Promise.all([hostCtx.close(), winCtx.close(), runCtx.close()]);
    }
  });
});
