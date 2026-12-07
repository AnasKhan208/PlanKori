import 'server-only';

export interface SendResendEmailInput {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendResendEmailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Calls the Resend REST API using native `fetch` (no SDK dependency).
 * Never logs email addresses, subjects, bodies, or API keys.
 */
export async function sendResendEmail(
  input: SendResendEmailInput,
  fetchImpl: typeof fetch = fetch
): Promise<SendResendEmailResult> {
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      let errMsg = `HTTP_${response.status}`;
      try {
        const body = (await response.json()) as {
          message?: unknown;
          name?: unknown;
        };
        if (typeof body?.name === 'string' && body.name.trim()) {
          errMsg = `${response.status}:${body.name.trim()}`;
        }
      } catch {
        // Keep status code only
      }
      return { ok: false, error: errMsg.slice(0, 200) };
    }

    const data = (await response.json()) as { id?: unknown };
    return {
      ok: true,
      messageId: typeof data?.id === 'string' ? data.id : undefined,
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : 'NetworkError';
    return { ok: false, error: errName.slice(0, 200) };
  }
}
