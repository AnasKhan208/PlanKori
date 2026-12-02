'use client';

import { useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  ExternalLinkIcon,
  FileImageIcon,
  FileTextIcon,
  Loader2Icon,
  Trash2Icon,
  UploadCloudIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  addEventAttachment,
  removeEventAttachment,
} from '@/features/events/actions';
import { getPrivateDocumentSignedUrl } from '@/features/profiles/actions';
import { createBrowserClient } from '@/lib/supabase/client';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  compressImageToWebP,
  formatBytes,
  isSupportedSourceImageMime,
  WebPCompressionError,
} from '@/lib/utils/image-webp';
import {
  EVENT_ATTACHMENT_ALLOWED_MIME_TYPES,
  EVENT_ATTACHMENT_MAX_BYTES,
  EVENT_ATTACHMENT_MAX_COUNT,
} from '@/lib/utils/storage-safety';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

export interface UploadedAttachmentItem {
  id: string;
  eventId: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  signedUrl?: string | null;
  compressionSummary?: string;
}

interface EventAttachmentsUploaderProps {
  hostId: string;
  eventId: string | null;
  attachments: UploadedAttachmentItem[];
  onAttachmentsChange: (next: UploadedAttachmentItem[]) => void;
  disabled?: boolean;
}

const emptySubscribe = () => () => {};

export function EventAttachmentsUploader({
  hostId,
  eventId,
  attachments,
  onAttachmentsChange,
  disabled = false,
}: EventAttachmentsUploaderProps) {
  const locale = useLocale();
  const t = useTranslations('events.attachments');
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingLabel, setUploadingLabel] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  async function processFiles(files: File[]) {
    if (!eventId) {
      setErrorMessage(t('saveDraftFirst'));
      return;
    }

    if (files.length === 0) {
      return;
    }

    setErrorMessage(null);

    if (attachments.length >= EVENT_ATTACHMENT_MAX_COUNT) {
      const msg = t('maxCountError', {
        max: fmtNum(EVENT_ATTACHMENT_MAX_COUNT),
      });
      setErrorMessage(msg);
      toast.error(msg);
      return;
    }

    let currentList = [...attachments];
    const supabase = createBrowserClient();

    for (const file of files) {
      if (currentList.length >= EVENT_ATTACHMENT_MAX_COUNT) {
        const msg = t('maxCountError', {
          max: fmtNum(EVENT_ATTACHMENT_MAX_COUNT),
        });
        setErrorMessage(msg);
        toast.error(msg);
        break;
      }

      if (
        !(EVENT_ATTACHMENT_ALLOWED_MIME_TYPES as readonly string[]).includes(
          file.type
        )
      ) {
        const msg = t('invalidMimeError');
        setErrorMessage(msg);
        toast.error(msg);
        continue;
      }

      setUploadingLabel(file.name);
      setUploadProgress(20);

      try {
        let uploadBlob: Blob | File = file;
        let uploadMime = file.type;
        let ext = 'pdf';
        let compressionSummary: string | undefined;

        if (isSupportedSourceImageMime(file.type)) {
          setUploadProgress(40);
          const compressed = await compressImageToWebP(file, {
            maxBytes: EVENT_ATTACHMENT_MAX_BYTES,
          });
          uploadBlob = compressed.file;
          uploadMime = 'image/webp';
          ext = 'webp';
          compressionSummary = t('compressedStats', {
            original: formatBytes(compressed.originalBytes),
            compressed: formatBytes(compressed.compressedBytes),
            dimensions: `${compressed.width}×${compressed.height}`,
          });
        } else {
          if (file.size <= 0 || file.size > EVENT_ATTACHMENT_MAX_BYTES) {
            const msg = t('fileTooLargeError');
            setErrorMessage(msg);
            toast.error(msg);
            continue;
          }
        }

        setUploadProgress(65);
        const objectPath = `${hostId.toLowerCase()}/${eventId.toLowerCase()}/${crypto.randomUUID()}.${ext}`;

        const { error: storageErr } = await supabase.storage
          .from('event-attachments')
          .upload(objectPath, uploadBlob, {
            contentType: uploadMime,
            upsert: false,
          });

        if (storageErr) {
          setErrorMessage(t('uploadFailedError'));
          toast.error(t('uploadFailedError'));
          continue;
        }

        setUploadProgress(85);
        const safeDisplayName =
          file.name.trim().slice(0, 160) || `attachment.${ext}`;

        const actionRes = await addEventAttachment({
          eventId,
          filePath: objectPath,
          fileName: safeDisplayName,
          mimeType: uploadMime as (typeof EVENT_ATTACHMENT_ALLOWED_MIME_TYPES)[number],
          fileSizeBytes: uploadBlob.size,
        });

        if (!actionRes.success) {
          // Best-effort cleanup of orphaned storage object if DB rejected
          await supabase.storage.from('event-attachments').remove([objectPath]);
          setErrorMessage(actionRes.error.message);
          toast.error(actionRes.error.message);
          continue;
        }

        const newItem: UploadedAttachmentItem = {
          id: actionRes.data.attachmentId,
          eventId,
          filePath: objectPath,
          fileName: safeDisplayName,
          mimeType: uploadMime,
          fileSizeBytes: uploadBlob.size,
          compressionSummary,
        };

        currentList = [...currentList, newItem];
        onAttachmentsChange(currentList);
        setUploadProgress(100);
        toast.success(t('uploadedToast'));
      } catch (err) {
        if (err instanceof WebPCompressionError) {
          const msg =
            err.code === 'EXCEEDS_MAX_BYTES'
              ? t('fileTooLargeError')
              : t('compressionFailedError');
          setErrorMessage(msg);
          toast.error(msg);
        } else {
          setErrorMessage(t('uploadFailedError'));
          toast.error(t('uploadFailedError'));
        }
      }
    }

    setUploadProgress(null);
    setUploadingLabel(null);
  }

  function handleFileInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    void processFiles(selected);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled || uploadProgress !== null) return;
    const dropped = Array.from(event.dataTransfer.files ?? []);
    void processFiles(dropped);
  }

  async function handleRemove(item: UploadedAttachmentItem) {
    setErrorMessage(null);
    setRemovingId(item.id);
    try {
      const res = await removeEventAttachment({
        eventId: item.eventId,
        attachmentId: item.id,
      });

      if (!res.success) {
        setErrorMessage(res.error.message);
        toast.error(res.error.message);
        return;
      }

      onAttachmentsChange(attachments.filter((a) => a.id !== item.id));
      toast.success(t('removedToast'));
    } finally {
      setRemovingId(null);
    }
  }

  async function handlePreview(item: UploadedAttachmentItem) {
    setOpeningId(item.id);
    try {
      const res = await getPrivateDocumentSignedUrl({
        bucket: 'event-attachments',
        filePath: item.filePath,
      });

      if (!res.success) {
        toast.error(res.error.message);
        return;
      }

      window.open(res.data.signedUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningId(null);
    }
  }

  const isBusy =
    !isHydrated || disabled || uploadProgress !== null || Boolean(removingId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{t('title')}</p>
          <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Badge variant="outline" className="font-mono text-xs">
          {t('countBadge', {
            count: fmtNum(attachments.length),
            max: fmtNum(EVENT_ATTACHMENT_MAX_COUNT),
          })}
        </Badge>
      </div>

      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,application/pdf"
        aria-label={t('fileInputLabel')}
        disabled={isBusy || !eventId}
        onChange={handleFileInputChange}
        className="sr-only"
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isBusy) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors',
          isDragging
            ? 'border-primary bg-primary/5'
            : 'border-border bg-muted/20'
        )}
      >
        <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UploadCloudIcon className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">
            {t('dropzoneTitle')}
          </p>
          <p className="text-xs text-muted-foreground">{t('dropzoneHint')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isBusy || !eventId}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-11 gap-2 px-4 text-xs font-semibold sm:text-sm"
        >
          <UploadCloudIcon className="size-4" />
          <span>{t('chooseFilesButton')}</span>
        </Button>
      </div>

      {uploadProgress !== null && (
        <div className="space-y-1.5 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="truncate text-foreground">
              {t('uploadingFile', { name: uploadingLabel ?? '' })}
            </span>
            <span className="font-mono text-muted-foreground">
              {uploadProgress}%
            </span>
          </div>
          <Progress value={uploadProgress} max={100} />
        </div>
      )}

      {errorMessage && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {errorMessage}
        </p>
      )}

      {attachments.length > 0 && (
        <ul className="space-y-2.5" data-testid="event-attachments-list">
          {attachments.map((item) => {
            const isPdf = item.mimeType === 'application/pdf';
            const isRemoving = removingId === item.id;
            const isOpening = openingId === item.id;

            return (
              <li
                key={item.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                    {isPdf ? (
                      <FileTextIcon className="size-5" />
                    ) : (
                      <FileImageIcon className="size-5" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {item.fileName}
                    </p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {formatBytes(item.fileSizeBytes)} · {item.mimeType}
                    </p>
                    {item.compressionSummary && (
                      <p className="font-mono text-[11px] text-emerald-700">
                        {item.compressionSummary}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isOpening || isRemoving}
                    onClick={() => handlePreview(item)}
                    className="min-h-11 gap-1.5 px-3 text-xs font-semibold text-primary"
                  >
                    {isOpening ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      <ExternalLinkIcon className="size-4" />
                    )}
                    <span>{t('previewButton')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled || isRemoving || uploadProgress !== null}
                    onClick={() => handleRemove(item)}
                    aria-label={t('removeAriaLabel', { name: item.fileName })}
                    className="min-h-11 gap-1.5 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    {isRemoving ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      <Trash2Icon className="size-4" />
                    )}
                    <span>{t('removeButton')}</span>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
