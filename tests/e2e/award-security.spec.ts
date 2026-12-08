import { expect, test } from '@playwright/test';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  getSuggestedBidValidUntilIso,
  getTodayInDhaka,
} from '../../src/lib/utils/date';
import {
  createAnonSupabaseTestClient,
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
  readBidByIdWithAdmin,
  readEventByIdWithAdmin,
  readInvitationsForEventWithAdmin,
  readMilestonesForEventWithAdmin,
  seedEventInvitationWithAdmin,
  setUserPhoneWithAdmin,
  type ThrowawayVerifiedCompany,
} from './fixtures/test-users';

test.describe('S5 Invitation, Host Notes & Award Security + Concurrency Suite', () => {
  const createdUserIds: string[] = [];

  test.afterAll(async () => {
    await deleteThrowawayTestUsers({ userIds: createdUserIds });
  });

  test('enforces SELECT-only grants on event_invitations & escrow_milestones and isolates host_notes & host RPCs', async () => {
    const runId = createTestRunId('awsec');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 45);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;
    const validUntilIso = getSuggestedBidValidUntilIso(deadlineIso, eventDate);

    const [hostOwner, otherHost] = await Promise.all([
      createThrowawayTestUser({
        email: buildTestEmail('awsec.host1', runId),
        role: 'host',
        fullName: `Sec Host 1 ${runId}`,
        planCode: 'host_monthly',
      }),
      createThrowawayTestUser({
        email: buildTestEmail('awsec.host2', runId),
        role: 'host',
        fullName: `Sec Host 2 ${runId}`,
        planCode: 'host_monthly',
      }),
    ]);
    await setUserPhoneWithAdmin(hostOwner.userId, '+8801711000111');
    await setUserPhoneWithAdmin(otherHost.userId, '+8801711000222');

    const [compA, compB] = await createThrowawayVerifiedCompanies([
      {
        email: buildTestEmail('awsec.compa', runId),
        fullName: 'Sec Comp A',
        businessName: `SecCompA_${runId}`,
        planCode: 'company_pro',
      },
      {
        email: buildTestEmail('awsec.compb', runId),
        fullName: 'Sec Comp B',
        businessName: `SecCompB_${runId}`,
        planCode: 'company_pro',
      },
    ]);
    createdUserIds.push(
      hostOwner.userId,
      otherHost.userId,
      compA!.userId,
      compB!.userId
    );

    const catId = await getFirstActiveEventCategoryIdWithAdmin();
    const event = await publishEventForTestHostWithAdmin({
      hostId: hostOwner.userId,
      categoryId: catId,
      title: `Security Target Event ${runId}`,
      eventDate,
      biddingDeadline: deadlineIso,
    });

    const anonClient = createAnonSupabaseTestClient();
    const [{ client: hostClient }, { client: otherHostClient }, { client: compAClient }, { client: compBClient }] =
      await Promise.all([
        createUserSupabaseTestClient(hostOwner.email),
        createUserSupabaseTestClient(otherHost.email),
        createUserSupabaseTestClient(compA!.email),
        createUserSupabaseTestClient(compB!.email),
      ]);

    // Host invites compA; compA submits bid; Host saves secret host_notes; Host awards
    const invRes = await hostClient.rpc('invite_company_to_event', {
      p_event_id: event.id,
      p_company_id: compA!.companyId,
      p_message: 'Private security invite',
    });
    expect(invRes.error).toBeNull();

    const bidRes = await submitBidViaCompanyClient(compAClient, {
      eventId: event.id,
      proposedAmount: 300000,
      validUntilIso,
    });
    expect(bidRes.error).toBeNull();
    const bidId = bidRes.data as string;

    const secretNote = `SECRET_NEGOTIATION_FLOOR_${runId}`;
    const noteSaveRes = await hostClient.rpc('save_bid_host_notes', {
      p_bid_id: bidId,
      p_notes: secretNote,
    });
    expect(noteSaveRes.error).toBeNull();

    // Direct REST writes on event_invitations & escrow_milestones must fail for authenticated & anon
    const [invInsComp, invUpdHost, milInsComp, milUpdHost, milDelAdminAttempt, anonInv] =
      await Promise.all([
        compAClient.from('event_invitations').insert({
          event_id: event.id,
          company_id: compB!.companyId,
          invited_by: hostOwner.userId,
        }),
        hostClient
          .from('event_invitations')
          .update({ status: 'declined' })
          .eq('event_id', event.id),
        compAClient.from('escrow_milestones').insert({
          track: 'host_to_company',
          event_id: event.id,
          bid_id: bidId,
          payer_id: hostOwner.userId,
          payee_id: compA!.userId,
          milestone_type: 'advance',
          sequence_order: 1,
          title: 'Spoof',
          percentage: 30,
          gross_amount: 1000,
          commission_rate_pct: 0,
          commission_amount: 0,
          net_payout_amount: 1000,
          due_date: eventDate,
        }),
        hostClient
          .from('escrow_milestones')
          .update({ status: 'released' })
          .eq('event_id', event.id),
        compBClient
          .from('escrow_milestones')
          .delete()
          .eq('event_id', event.id),
        anonClient.from('event_invitations').select('id').limit(1),
      ]);

    expect(invInsComp.error).not.toBeNull();
    expect(invUpdHost.error).not.toBeNull();
    expect(milInsComp.error).not.toBeNull();
    expect(milUpdHost.error).not.toBeNull();
    expect(milDelAdminAttempt.error).not.toBeNull();
    expect(anonInv.error).not.toBeNull();

    // Company & non-owner cannot read bids.host_notes directly or via RPCs
    const [directNotesComp, saveNotesComp, getNotesComp, getNotesOtherHost, inviteOtherHost, slOtherHost, awardOtherHost] =
      await Promise.all([
        compAClient.from('bids').select('id, host_notes').eq('id', bidId),
        compAClient.rpc('save_bid_host_notes', {
          p_bid_id: bidId,
          p_notes: 'hack',
        }),
        compAClient.rpc('get_event_bid_notes', { p_event_id: event.id }),
        otherHostClient.rpc('get_event_bid_notes', { p_event_id: event.id }),
        otherHostClient.rpc('invite_company_to_event', {
          p_event_id: event.id,
          p_company_id: compB!.companyId,
          p_message: null,
        }),
        otherHostClient.rpc('shortlist_or_reject_bid', {
          p_bid_id: bidId,
          p_decision: 'shortlisted',
        }),
        otherHostClient.rpc('award_event_to_bid', {
          p_event_id: event.id,
          p_bid_id: bidId,
        }),
      ]);

    expect(directNotesComp.error).not.toBeNull();
    expect(saveNotesComp.error).not.toBeNull();
    expect(getNotesComp.error).not.toBeNull();
    expect(getNotesOtherHost.error).not.toBeNull();
    expect(inviteOtherHost.error).not.toBeNull();
    expect(slOtherHost.error).not.toBeNull();
    expect(awardOtherHost.error).not.toBeNull();
  });

  test('CONCURRENCY: parallel award_event_to_bid allows exactly 1 winner; parallel invites by host_free enforce cap 10; parallel award vs withdraw is mutually exclusive', async () => {
    const runId = createTestRunId('awconc');
    const todayDhaka = getTodayInDhaka();
    const eventDate = addDaysToDhakaDate(todayDhaka, 40);
    const deadlineIso = dhakaLocalDateTimeToIso(
      addDaysToDhakaDate(todayDhaka, 20),
      '18:00'
    )!;
    const validUntilIso = getSuggestedBidValidUntilIso(deadlineIso, eventDate);

    const [hostFree, hostBasic] = await Promise.all([
      createThrowawayTestUser({
        email: buildTestEmail('conc.hostfree', runId),
        role: 'host',
        fullName: `Conc Free ${runId}`,
        planCode: 'host_free',
      }),
      createThrowawayTestUser({
        email: buildTestEmail('conc.hostbasic', runId),
        role: 'host',
        fullName: `Conc Monthly ${runId}`,
        planCode: 'host_monthly',
      }),
    ]);
    await setUserPhoneWithAdmin(hostFree.userId, '+8801711000333');
    await setUserPhoneWithAdmin(hostBasic.userId, '+8801711000444');

    const preCompanies: ThrowawayVerifiedCompany[] =
      await createThrowawayVerifiedCompanies(
        [1, 2, 3, 4, 5, 6, 7].map((n) => ({
          email: buildTestEmail(`conc.preco${n}`, runId),
          fullName: `Conc Pre Co ${n}`,
          businessName: `ConcPreCo_${runId}_${n}`,
        }))
      );

    const companies: ThrowawayVerifiedCompany[] =
      await createThrowawayVerifiedCompanies(
        [1, 2, 3, 4, 5].map((n) => ({
          email: buildTestEmail(`conc.comp${n}`, runId),
          fullName: `Conc Comp ${n}`,
          businessName: `ConcCo_${runId}_${n}`,
          planCode: 'company_pro',
        }))
      );

    createdUserIds.push(
      hostFree.userId,
      hostBasic.userId,
      ...preCompanies.map((c) => c.userId),
      ...companies.map((c) => c.userId)
    );

    const catId = await getFirstActiveEventCategoryIdWithAdmin();
    const [evtParallelAward, evtParallelInvite, evtRaceWithdraw] =
      await Promise.all([
        publishEventForTestHostWithAdmin({
          hostId: hostBasic.userId,
          categoryId: catId,
          title: `Parallel Award Event ${runId}`,
          eventDate,
          biddingDeadline: deadlineIso,
        }),
        publishEventForTestHostWithAdmin({
          hostId: hostFree.userId,
          categoryId: catId,
          title: `Parallel Invite Event ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 42),
          biddingDeadline: deadlineIso,
        }),
        publishEventForTestHostWithAdmin({
          hostId: hostBasic.userId,
          categoryId: catId,
          title: `Race Award vs Withdraw Event ${runId}`,
          eventDate: addDaysToDhakaDate(todayDhaka, 44),
          biddingDeadline: deadlineIso,
        }),
      ]);

    const [{ client: hostFreeClient }, { client: hostBasicClient }, { client: c1Client }, { client: c2Client }] =
      await Promise.all([
        createUserSupabaseTestClient(hostFree.email),
        createUserSupabaseTestClient(hostBasic.email),
        createUserSupabaseTestClient(companies[0]!.email),
        createUserSupabaseTestClient(companies[1]!.email),
      ]);

    // Case 1: Two parallel award_event_to_bid calls on two bids of same event
    const [b1Res, b2Res, raceBidRes] = await Promise.all([
      submitBidViaCompanyClient(c1Client, {
        eventId: evtParallelAward.id,
        proposedAmount: 310000,
        validUntilIso,
      }),
      submitBidViaCompanyClient(c2Client, {
        eventId: evtParallelAward.id,
        proposedAmount: 340000,
        validUntilIso,
      }),
      submitBidViaCompanyClient(c1Client, {
        eventId: evtRaceWithdraw.id,
        proposedAmount: 290000,
        validUntilIso,
      }),
    ]);

    const bid1Id = b1Res.data as string;
    const bid2Id = b2Res.data as string;
    const raceBidId = raceBidRes.data as string;

    const [award1, award2] = await Promise.all([
      hostBasicClient.rpc('award_event_to_bid', {
        p_event_id: evtParallelAward.id,
        p_bid_id: bid1Id,
      }),
      hostBasicClient.rpc('award_event_to_bid', {
        p_event_id: evtParallelAward.id,
        p_bid_id: bid2Id,
      }),
    ]);

    const awardOkCount = [award1, award2].filter((r) => !r.error).length;
    const awardFailCount = [award1, award2].filter((r) => Boolean(r.error)).length;
    expect(awardOkCount).toBe(1);
    expect(awardFailCount).toBe(1);

    const [awardedEventRow, milestones1, finalBid1, finalBid2] =
      await Promise.all([
        readEventByIdWithAdmin(evtParallelAward.id),
        readMilestonesForEventWithAdmin(evtParallelAward.id),
        readBidByIdWithAdmin(bid1Id),
        readBidByIdWithAdmin(bid2Id),
      ]);
    expect(awardedEventRow?.status).toBe('awarded');
    expect(milestones1).toHaveLength(3);
    expect([finalBid1?.status, finalBid2?.status].sort()).toEqual([
      'accepted',
      'rejected',
    ]);

    await Promise.all(
      preCompanies.map((c) =>
        seedEventInvitationWithAdmin({
          eventId: evtParallelInvite.id,
          companyId: c.companyId,
          hostId: hostFree.userId,
        })
      )
    );

    // Case 2: Five parallel invite_company_to_event calls after 7 pre-invites (cap 10 -> 3 ok, 2 rejected)
    const inviteResults = await Promise.all(
      companies.map((c) =>
        hostFreeClient.rpc('invite_company_to_event', {
          p_event_id: evtParallelInvite.id,
          p_company_id: c.companyId,
          p_message: null,
        })
      )
    );
    const invOk = inviteResults.filter((r) => !r.error);
    const invLimitErr = inviteResults.filter((r) =>
      (r.error?.message ?? '').includes('INVITE_LIMIT_REACHED')
    );
    expect(invOk).toHaveLength(3);
    expect(invLimitErr).toHaveLength(2);
    const storedInvs = await readInvitationsForEventWithAdmin(
      evtParallelInvite.id
    );
    expect(storedInvs).toHaveLength(10);

    // Case 3: Parallel award_event_to_bid racing withdraw_bid on same bid
    const [raceAward, raceWithdraw] = await Promise.all([
      hostBasicClient.rpc('award_event_to_bid', {
        p_event_id: evtRaceWithdraw.id,
        p_bid_id: raceBidId,
      }),
      c1Client.rpc('withdraw_bid', { p_bid_id: raceBidId }),
    ]);

    const raceAwardOk = !raceAward.error;
    const raceWithdrawOk = !raceWithdraw.error;
    expect(raceAwardOk !== raceWithdrawOk).toBe(true);

    const [raceEventAfter, raceBidAfter, raceMilestones] = await Promise.all([
      readEventByIdWithAdmin(evtRaceWithdraw.id),
      readBidByIdWithAdmin(raceBidId),
      readMilestonesForEventWithAdmin(evtRaceWithdraw.id),
    ]);

    if (raceAwardOk) {
      expect(raceEventAfter?.status).toBe('awarded');
      expect(raceBidAfter?.status).toBe('accepted');
      expect(raceMilestones).toHaveLength(3);
    } else {
      expect(raceEventAfter?.status).toBe('published');
      expect(raceBidAfter?.status).toBe('withdrawn');
      expect(raceMilestones).toHaveLength(0);
    }
  });
});
