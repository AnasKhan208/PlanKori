import { NextResponse, type NextRequest } from 'next/server';
import { getServerEnv } from '@/env';
import { verifyBearerSecret } from '@/lib/email/cron-auth';
import { dispatchPendingEmails } from '@/lib/email/dispatcher';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const env = getServerEnv();
  const authHeader = request.headers.get('authorization');

  if (!verifyBearerSecret(authHeader, env.CRON_SECRET)) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const result = await dispatchPendingEmails({ limit: 10 });

  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
