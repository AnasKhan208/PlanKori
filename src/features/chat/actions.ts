'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import type { z } from 'zod';
import {
  getConversationMessages,
  type ChatMessageItem,
} from '@/features/chat/queries';
import {
  createSendChatMessageSchema,
  getChatAttachmentUrlSchema,
  loadOlderMessagesSchema,
  markConversationReadSchema,
  type ChatValidationMessages,
} from '@/features/chat/schemas';
import { createServerSupabase } from '@/lib/supabase/server';
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from '@/lib/utils/action-result';
import { enforceUserRateLimit } from '@/lib/utils/rate-limit';
import {
  isOwnedChatAttachmentPath,
  parseChatAttachmentPath,
  validateChatAttachmentMetadata,
} from '@/lib/utils/storage-safety';

const SEND_MSG_RATE_LIMIT_MAX = 30;
const SEND_MSG_WINDOW_SEC = 60;
const UPLOAD_RATE_LIMIT_MAX = 20;
const MARK_READ_RATE_LIMIT_MAX = 120;
const HOUR_WINDOW_SEC = 3600;

function extractFieldErrors(
  issues: z.core.$ZodIssue[]
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || 'form';
    const existing = fieldErrors[key];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[key] = [issue.message];
    }
  }
  return fieldErrors;
}

async function loadChatValidationMessages(): Promise<ChatValidationMessages> {
  const t = await getTranslations('chat.validation');
  return {
    conversationInvalid: t('conversationInvalid'),
    bodyOrAttachmentRequired: t('bodyOrAttachmentRequired'),
    bodyMax: t('bodyMax'),
    attachmentPathInvalid: t('attachmentPathInvalid'),
    attachmentNameMax: t('attachmentNameMax'),
  };
}

async function getAuthenticatedActiveUser(): Promise<
  | {
      ok: true;
      userId: string;
      supabase: Awaited<ReturnType<typeof createServerSupabase>>;
    }
  | { ok: false; code: 'UNAUTHENTICATED' | 'FORBIDDEN' }
> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.deleted_at !== null) {
    return { ok: false, code: 'FORBIDDEN' };
  }

  return { ok: true, userId: profile.id, supabase };
}

async function fetchChatAttachmentMetadata(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  folderPath: string,
  fileName: string,
  normalizedPath: string
): Promise<{ sizeBytes: number; mimeType: string } | null> {
  const { data: infoData, error: infoError } = await supabase.storage
    .from('chat-attachments')
    .info(normalizedPath);

  if (!infoError && infoData) {
    const infoSize =
      typeof infoData.size === 'number'
        ? infoData.size
        : typeof infoData.metadata?.size === 'number'
          ? infoData.metadata.size
          : undefined;
    const infoMime =
      typeof infoData.contentType === 'string' && infoData.contentType
        ? infoData.contentType
        : typeof infoData.metadata?.mimetype === 'string'
          ? infoData.metadata.mimetype
          : undefined;

    if (typeof infoSize === 'number' && typeof infoMime === 'string') {
      return { sizeBytes: infoSize, mimeType: infoMime };
    }
  }

  const { data: listed, error: listError } = await supabase.storage
    .from('chat-attachments')
    .list(folderPath, { limit: 25, search: fileName });

  if (listError || !listed) {
    return null;
  }

  const exactFile = listed.find(
    (entry) => entry.id !== null && entry.name === fileName
  );
  if (
    !exactFile ||
    !exactFile.metadata ||
    typeof exactFile.metadata.size !== 'number' ||
    typeof exactFile.metadata.mimetype !== 'string'
  ) {
    return null;
  }

  return {
    sizeBytes: exactFile.metadata.size,
    mimeType: exactFile.metadata.mimetype,
  };
}

function mapChatRpcError<T>(
  errorMessage: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'chat.errors'>>>
): ActionResult<T> {
  if (errorMessage.includes('RATE_LIMITED')) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }
  if (errorMessage.includes('UNAUTHENTICATED')) {
    return actionError('UNAUTHENTICATED', tErr('unauthenticated'));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }
  if (errorMessage.includes('INVALID_STATE_TRANSITION')) {
    return actionError('INVALID_STATE_TRANSITION', tErr('threadLocked'));
  }
  if (errorMessage.includes('VALIDATION_ERROR')) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }
  return actionError('INTERNAL_ERROR', tErr('internalError'));
}

export async function sendChatMessage(
  rawInput: unknown
): Promise<ActionResult<{ message: ChatMessageItem }>> {
  const tErr = await getTranslations('chat.errors');
  const validationMsgs = await loadChatValidationMessages();

  const caller = await getAuthenticatedActiveUser();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = createSendChatMessageSchema(validationMsgs).safeParse(rawInput);
  if (!parsed.success) {
    return actionError(
      'VALIDATION_ERROR',
      tErr('validationError'),
      extractFieldErrors(parsed.error.issues)
    );
  }

  const withinMsgLimit = await enforceUserRateLimit({
    scope: 'msg-action',
    userId: caller.userId,
    maxRequests: SEND_MSG_RATE_LIMIT_MAX,
    windowSeconds: SEND_MSG_WINDOW_SEC,
  });

  if (!withinMsgLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  let normalizedAttachmentPath: string | null = null;
  if (parsed.data.attachmentPath) {
    const withinUploadLimit = await enforceUserRateLimit({
      scope: 'upload',
      userId: caller.userId,
      maxRequests: UPLOAD_RATE_LIMIT_MAX,
      windowSeconds: HOUR_WINDOW_SEC,
    });

    if (!withinUploadLimit) {
      return actionError('RATE_LIMITED', tErr('uploadRateLimited'));
    }

    if (
      !isOwnedChatAttachmentPath(
        parsed.data.attachmentPath,
        parsed.data.conversationId,
        caller.userId
      )
    ) {
      return actionError('FORBIDDEN', tErr('invalidAttachmentPath'));
    }

    const parsedPath = parseChatAttachmentPath(parsed.data.attachmentPath);
    if (!parsedPath) {
      return actionError('VALIDATION_ERROR', tErr('invalidAttachmentPath'));
    }

    const meta = await fetchChatAttachmentMetadata(
      caller.supabase,
      `${parsedPath.conversationId}/${parsedPath.senderId}`,
      parsedPath.fileName,
      parsedPath.normalizedPath
    );

    if (!meta) {
      return actionError('VALIDATION_ERROR', tErr('attachmentMissing'));
    }

    const metaCheck = validateChatAttachmentMetadata(meta);
    if (!metaCheck.valid) {
      return actionError('VALIDATION_ERROR', tErr('attachmentInvalid'));
    }

    normalizedAttachmentPath = parsedPath.normalizedPath;
  }

  try {
    const { data, error } = await caller.supabase.rpc('send_chat_message', {
      p_conversation_id: parsed.data.conversationId,
      p_body: parsed.data.body,
      p_attachment_path: normalizedAttachmentPath,
      p_attachment_name: parsed.data.attachmentName,
    });

    if (error || !data || data.length === 0) {
      return mapChatRpcError(error?.message ?? '', tErr);
    }

    const row = data[0]!;
    revalidatePath('/messages');
    revalidatePath(`/messages/${parsed.data.conversationId}`);

    return actionSuccess({
      message: {
        id: row.id,
        conversationId: row.conversation_id,
        senderId: row.sender_id,
        body: row.body,
        attachmentPath: row.attachment_path,
        attachmentName: row.attachment_name,
        isSystemMessage: row.is_system_message,
        isRedacted: row.is_redacted,
        systemKey: null,
        systemParams: null,
        createdAt: row.created_at,
      },
    });
  } catch (err) {
    console.error('[chat:sendChatMessage] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function markConversationRead(
  rawInput: unknown
): Promise<ActionResult<{ readAt: string }>> {
  const tErr = await getTranslations('chat.errors');

  const caller = await getAuthenticatedActiveUser();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = markConversationReadSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'mark-read',
    userId: caller.userId,
    maxRequests: MARK_READ_RATE_LIMIT_MAX,
    windowSeconds: HOUR_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('rateLimited'));
  }

  try {
    const { data, error } = await caller.supabase.rpc('mark_conversation_read', {
      p_conversation_id: parsed.data.conversationId,
    });

    if (error || !data) {
      return mapChatRpcError(error?.message ?? '', tErr);
    }

    revalidatePath('/messages');
    revalidatePath('/notifications');

    return actionSuccess({ readAt: data });
  } catch (err) {
    console.error('[chat:markConversationRead] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}

export async function loadOlderMessagesAction(
  rawInput: unknown
): Promise<
  ActionResult<{
    messages: ChatMessageItem[];
    hasMore: boolean;
    oldestCursor: string | null;
  }>
> {
  const tErr = await getTranslations('chat.errors');

  const caller = await getAuthenticatedActiveUser();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = loadOlderMessagesSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('validationError'));
  }

  const { data: isParticipant } = await caller.supabase.rpc(
    'is_conversation_participant',
    { p_conversation_id: parsed.data.conversationId }
  );

  if (!isParticipant) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const page = await getConversationMessages(parsed.data.conversationId, {
    beforeCreatedAt: parsed.data.beforeCreatedAt,
  });

  return actionSuccess(page);
}

/**
 * Creates a 300-second signed URL for a `chat-attachments` object using the
 * authenticated participant's own Supabase client (D10). Never logs URLs or paths.
 */
export async function getChatAttachmentUrl(
  rawInput: unknown
): Promise<ActionResult<{ signedUrl: string }>> {
  const tErr = await getTranslations('chat.errors');

  const caller = await getAuthenticatedActiveUser();
  if (!caller.ok) {
    return actionError(
      caller.code,
      caller.code === 'UNAUTHENTICATED'
        ? tErr('unauthenticated')
        : tErr('forbidden')
    );
  }

  const parsed = getChatAttachmentUrlSchema.safeParse(rawInput);
  if (!parsed.success) {
    return actionError('VALIDATION_ERROR', tErr('invalidAttachmentPath'));
  }

  const parsedPath = parseChatAttachmentPath(parsed.data.filePath);
  if (
    !parsedPath ||
    parsedPath.conversationId !== parsed.data.conversationId.toLowerCase()
  ) {
    return actionError('FORBIDDEN', tErr('forbidden'));
  }

  const withinLimit = await enforceUserRateLimit({
    scope: 'upload',
    userId: caller.userId,
    maxRequests: UPLOAD_RATE_LIMIT_MAX,
    windowSeconds: HOUR_WINDOW_SEC,
  });

  if (!withinLimit) {
    return actionError('RATE_LIMITED', tErr('uploadRateLimited'));
  }

  try {
    const { data: msgRow } = await caller.supabase
      .from('messages')
      .select('id')
      .eq('conversation_id', parsed.data.conversationId)
      .eq('attachment_path', parsedPath.normalizedPath)
      .limit(1)
      .maybeSingle();

    if (!msgRow) {
      return actionError('NOT_FOUND', tErr('attachmentMissing'));
    }

    const { data, error } = await caller.supabase.storage
      .from('chat-attachments')
      .createSignedUrl(parsedPath.normalizedPath, 300);

    if (error || !data?.signedUrl) {
      return actionError('NOT_FOUND', tErr('attachmentMissing'));
    }

    return actionSuccess({ signedUrl: data.signedUrl });
  } catch (err) {
    console.error('[chat:getChatAttachmentUrl] unexpected failure', {
      name: err instanceof Error ? err.name : 'UnknownError',
    });
    return actionError('INTERNAL_ERROR', tErr('internalError'));
  }
}
