import {
  assertCliSeedExecutionAllowed,
  createSeedAdminClient,
} from './env';
import { resetAllPlankoriTestData } from './reset';
import { s01s02AccountsProfilesSeed } from './s01-s02-accounts-profiles';
import { s03EventsSeed } from './s03-events';
import { s04BidsSeed } from './s04-bids';
import { s05InvitesAwardSeed } from './s05-invites-award';
import { s06VendorsSeed } from './s06-vendors';
import { s07RfqsSeed } from './s07-rfqs';
import { s08BookingsSeed } from './s08-bookings';
import { s09ChatSeed } from './s09-chat';
import { s10SubscriptionsSeed } from './s10-subscriptions';
import { s11aPaymentsSeed } from './s11a-payments';
import { s11bReleaseSeed } from './s11b-release';
import { s11cCancellationsSeed } from './s11c-cancellations';
import type { SeedContext, SeedSliceModule } from './types';

/**
 * Ordered registry of slice seed modules.
 * Future slices append their own idempotent seed module here
 * (e.g. `s06VendorServicesSeed`).
 */
export const SEED_MODULES: readonly SeedSliceModule[] = [
  s01s02AccountsProfilesSeed,
  s03EventsSeed,
  s04BidsSeed,
  s05InvitesAwardSeed,
  s06VendorsSeed,
  s07RfqsSeed,
  s08BookingsSeed,
  s09ChatSeed,
  s10SubscriptionsSeed,
  s11aPaymentsSeed,
  s11bReleaseSeed,
  s11cCancellationsSeed,
];

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0];

  if (command !== 'seed' && command !== 'reset') {
    console.error(
      'Usage: tsx scripts/seed/index.ts <seed|reset> --yes (with ALLOW_DEV_SEED=true)'
    );
    process.exit(1);
  }

  const env = assertCliSeedExecutionAllowed(rawArgs.slice(1));
  const admin = createSeedAdminClient(env);

  if (command === 'reset') {
    await resetAllPlankoriTestData(admin);
    return;
  }

  const ctx: SeedContext = {
    admin,
    env,
    accountsByEmail: new Map(),
  };

  for (const mod of SEED_MODULES) {
    console.log(`Running seed module [${mod.id}]: ${mod.description}...`);
    await mod.run(ctx);
  }

  console.log('Seed completed successfully.');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : 'Unknown seed failure';
  console.error(`Seed error: ${message}`);
  process.exit(1);
});
