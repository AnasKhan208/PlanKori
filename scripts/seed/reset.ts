import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../src/lib/supabase/database.types';
import {
  deletePlankoriTestUsers,
  listAllPlankoriTestUsers,
  PLANKORI_TEST_EMAIL_SUFFIX,
} from './admin-users';

export async function resetAllPlankoriTestData(
  admin: SupabaseClient<Database>
): Promise<void> {
  const testUsers = await listAllPlankoriTestUsers(admin);

  if (testUsers.length === 0) {
    console.log(
      `Reset complete: 0 *${PLANKORI_TEST_EMAIL_SUFFIX} accounts found (already clean).`
    );
    return;
  }

  const result = await deletePlankoriTestUsers(admin, {
    userIds: testUsers.map((u) => u.id),
  });

  console.log(
    `Reset complete: deleted ${result.deletedEmails.length} *${PLANKORI_TEST_EMAIL_SUFFIX} account(s) and ${result.removedStorageObjects} storage object(s).`
  );
  for (const email of result.deletedEmails) {
    console.log(` - ${email}`);
  }
}
