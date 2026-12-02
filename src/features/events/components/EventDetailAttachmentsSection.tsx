'use client';

import { useState } from 'react';
import Image from 'next/image';
import {
  ExternalLinkIcon,
  FileImageIcon,
  FileTextIcon,
  Loader2Icon,
  Trash2Icon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { removeEventAttachment } from '@/features/events/actions';
import type { EventAttachmentWithSignedUrl } from '@/features/events/queries';
import { useRouter } from '@/i18n/navigation';
import { formatBytes } from '@/lib/utils/image-webp';
import { Button } from '@/components/ui/button';

interface EventDetailAttachmentsSectionProps {
  eventId: string;
  canModify: boolean;
  attachments: EventAttachmentWithSignedUrl[];
}

export function EventDetailAttachmentsSection({
  eventId,
  canModify,
  attachments,
}: EventDetailAttachmentsSectionProps) {
  const router = useRouter();
  const t = useTranslations('events.attachments');
  const [removingId, setRemovingId] = useState<string | null>(null);

  if (attachments.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t('noAttachmentsYet')}</p>
    );
  }

  async function handleRemove(attId: string) {
    setRemovingId(attId);
    try {
      const res = await removeEventAttachment({
        eventId,
        attachmentId: attId,
      });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('removedToast'));
      router.refresh();
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {attachments.map((att) => {
        const isImage = att.mimeType.startsWith('image/');
        const isRemoving = removingId === att.id;

        return (
          <div
            key={att.id}
            className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5"
          >
            {isImage && att.signedUrl ? (
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border bg-muted">
                <Image
                  src={att.signedUrl}
                  alt={att.fileName}
                  fill
                  unoptimized
                  className="object-cover"
                />
              </div>
            ) : (
              <div className="flex h-28 items-center justify-center rounded-lg border border-border bg-muted/40 text-primary">
                {isImage ? (
                  <FileImageIcon className="size-8" />
                ) : (
                  <FileTextIcon className="size-8" />
                )}
              </div>
            )}

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {att.fileName}
                </p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatBytes(att.fileSizeBytes)} · {att.mimeType}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {att.signedUrl && (
                <a
                  href={att.signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-primary transition-colors hover:bg-muted"
                >
                  <ExternalLinkIcon className="size-4" />
                  <span>{t('previewButton')}</span>
                </a>
              )}

              {canModify && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isRemoving}
                  onClick={() => handleRemove(att.id)}
                  className="min-h-11 gap-1.5 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  {isRemoving ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <Trash2Icon className="size-4" />
                  )}
                  <span>{t('removeButton')}</span>
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
