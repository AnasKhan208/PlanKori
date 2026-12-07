'use client';

import { useRef, useState } from 'react';
import {
  Loader2Icon,
  LockIcon,
  PaperclipIcon,
  SendIcon,
  XIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { sendChatMessage } from '@/features/chat/actions';
import type { ChatMessageItem } from '@/features/chat/queries';
import {
  CHAT_ATTACHMENT_NAME_MAX_LEN,
  CHAT_MESSAGE_MAX_LEN,
} from '@/features/chat/schemas';
import { createBrowserClient } from '@/lib/supabase/client';
import {
  compressImageToWebP,
  isSupportedSourceImageMime,
} from '@/lib/utils/image-webp';
import {
  CHAT_ATTACHMENT_ALLOWED_MIME_TYPES,
  CHAT_ATTACHMENT_MAX_BYTES,
} from '@/lib/utils/storage-safety';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface MessageComposerProps {
  conversationId: string;
  currentUserId: string;
  isLocked: boolean;
  onMessageSent: (message: ChatMessageItem) => void;
}

interface PendingAttachment {
  file: File;
  displayName: string;
}

function sanitizeDisplayFileName(rawName: string): string {
  const cleaned = rawName.trim().slice(0, CHAT_ATTACHMENT_NAME_MAX_LEN);
  return cleaned || 'attachment';
}

export function MessageComposer({
  conversationId,
  currentUserId,
  isLocked,
  onMessageSent,
}: MessageComposerProps) {
  const t = useTranslations('chat.thread');
  const tVal = useTranslations('chat.validation');
  const tErr = useTranslations('chat.errors');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<PendingAttachment | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  if (isLocked) {
    return (
      <Alert data-testid="thread-locked-banner" variant="default">
        <LockIcon className="size-4 text-muted-foreground" />
        <AlertTitle className="text-xs font-bold sm:text-sm">
          {t('threadLockedTitle')}
        </AlertTitle>
        <AlertDescription className="text-xs text-muted-foreground">
          {t('threadLockedBody')}
        </AlertDescription>
      </Alert>
    );
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setInlineError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isAllowedMime = (
      CHAT_ATTACHMENT_ALLOWED_MIME_TYPES as readonly string[]
    ).includes(file.type);

    if (!isAllowedMime) {
      const msg = tVal('invalidFileType');
      setInlineError(msg);
      toast.error(msg);
      return;
    }

    if (file.type === 'application/pdf') {
      if (file.size <= 0 || file.size > CHAT_ATTACHMENT_MAX_BYTES) {
        const msg = tVal('fileTooLarge');
        setInlineError(msg);
        toast.error(msg);
        return;
      }
      setAttachment({
        file,
        displayName: sanitizeDisplayFileName(file.name),
      });
      return;
    }

    if (isSupportedSourceImageMime(file.type)) {
      if (file.size > CHAT_ATTACHMENT_MAX_BYTES * 3) {
        // Guard against enormous raw uploads before canvas decode
        const msg = tVal('fileTooLarge');
        setInlineError(msg);
        toast.error(msg);
        return;
      }
      try {
        const compressed = await compressImageToWebP(file, {
          maxBytes: CHAT_ATTACHMENT_MAX_BYTES,
        });
        setAttachment({
          file: compressed.file,
          displayName: sanitizeDisplayFileName(compressed.file.name),
        });
      } catch {
        const msg = tVal('fileTooLarge');
        setInlineError(msg);
        toast.error(msg);
      }
    }
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (isSending) return;
    setInlineError(null);

    const trimmed = body.trim();
    if (!attachment && trimmed.length === 0) {
      setInlineError(tVal('bodyOrAttachmentRequired'));
      return;
    }

    if (trimmed.length > CHAT_MESSAGE_MAX_LEN) {
      setInlineError(tVal('bodyMax'));
      return;
    }

    setIsSending(true);
    try {
      let uploadedPath: string | null = null;
      let attachmentName: string | null = null;

      if (attachment) {
        const ext =
          attachment.file.type === 'application/pdf' ? 'pdf' : 'webp';
        const objectPath = `${conversationId.toLowerCase()}/${currentUserId.toLowerCase()}/${crypto.randomUUID()}.${ext}`;
        const supabase = createBrowserClient();

        const { error: uploadError } = await supabase.storage
          .from('chat-attachments')
          .upload(objectPath, attachment.file, {
            contentType: attachment.file.type,
            upsert: false,
          });

        if (uploadError) {
          const msg = tErr('attachmentInvalid');
          setInlineError(msg);
          toast.error(msg);
          return;
        }

        uploadedPath = objectPath;
        attachmentName = attachment.displayName;
      }

      const result = await sendChatMessage({
        conversationId,
        body: trimmed,
        attachmentPath: uploadedPath,
        attachmentName,
      });

      if (!result.success) {
        setInlineError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      setBody('');
      setAttachment(null);
      onMessageSent(result.data.message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-2 rounded-2xl border border-border bg-card p-3 shadow-xs sm:p-4"
    >
      {attachment && (
        <div
          data-testid="pending-attachment-chip"
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5 text-xs"
        >
          <span className="truncate font-medium text-foreground">
            {attachment.displayName}
          </span>
          <button
            type="button"
            onClick={() => setAttachment(null)}
            aria-label={t('removeAttachment')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      )}

      {inlineError && (
        <p
          role="alert"
          data-testid="chat-composer-error"
          className="text-xs font-medium text-destructive"
        >
          {inlineError}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1">
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={t('composerPlaceholder')}
            maxLength={CHAT_MESSAGE_MAX_LEN}
            rows={2}
            disabled={isSending}
            data-testid="chat-message-input"
            className="min-h-14 resize-none text-sm"
          />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>{t('attachmentHelp')}</span>
            <span className="font-mono">
              {body.length}/{CHAT_MESSAGE_MAX_LEN}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/webp,image/jpeg,image/png,application/pdf"
            onChange={handleFileSelect}
            data-testid="chat-attachment-input"
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            aria-label={t('attachButton')}
            data-testid="chat-attach-btn"
            className="min-h-11 min-w-11 px-3"
          >
            <PaperclipIcon className="size-4" />
          </Button>

          <Button
            type="submit"
            disabled={isSending}
            data-testid="chat-send-btn"
            className="min-h-11 flex-1 gap-1.5 px-4 font-semibold sm:flex-none"
          >
            {isSending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <SendIcon className="size-4" />
            )}
            <span>{isSending ? t('sendingButton') : t('sendButton')}</span>
          </Button>
        </div>
      </div>
    </form>
  );
}
