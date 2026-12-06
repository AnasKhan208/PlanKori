'use client';

import { useId, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { ImagePlusIcon, Loader2Icon, Trash2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createBrowserClient } from '@/lib/supabase/client';
import {
  compressImageToWebP,
  formatBytes,
  WebPCompressionError,
} from '@/lib/utils/image-webp';
import { PORTFOLIO_MAX_BYTES } from '@/lib/utils/storage-safety';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

const emptySubscribe = () => () => {};

interface PortfolioGalleryFieldProps {
  userId: string;
  value: string[];
  onChange: (nextUrls: string[]) => void;
  maxImages: number;
  disabled?: boolean;
  errorMessage?: string;
}

export function PortfolioGalleryField({
  userId,
  value,
  onChange,
  maxImages,
  disabled = false,
  errorMessage,
}: PortfolioGalleryFieldProps) {
  const t = useTranslations('profiles.portfolio');
  const tUploader = useTranslations('profiles.uploader');
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [lastSizeNote, setLastSizeNote] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const isAtQuota = value.length >= maxImages;

  async function handleFileSelected(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const selectedFile = event.target.files?.[0];
    event.target.value = '';

    if (!selectedFile) {
      return;
    }

    if (value.length >= maxImages) {
      setLocalError(t('quotaReached', { max: maxImages }));
      return;
    }

    setLocalError(null);
    setIsUploading(true);

    try {
      const compressed = await compressImageToWebP(selectedFile, {
        maxBytes: PORTFOLIO_MAX_BYTES,
      });

      const supabase = createBrowserClient();
      const objectPath = `${userId.toLowerCase()}/portfolio-${crypto.randomUUID()}.webp`;

      const { error: uploadError } = await supabase.storage
        .from('portfolio-media')
        .upload(objectPath, compressed.file, {
          contentType: 'image/webp',
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) {
        setLocalError(tUploader('uploadFailed'));
        toast.error(tUploader('uploadFailed'));
        return;
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from('portfolio-media').getPublicUrl(objectPath);

      setLastSizeNote(
        tUploader('compressedBadge', {
          compressed: formatBytes(compressed.compressedBytes),
          original: formatBytes(compressed.originalBytes),
          dimensions: `${compressed.width}×${compressed.height}`,
        })
      );
      onChange([...value, publicUrl]);
      toast.success(
        tUploader('compressedSuccessToast', {
          size: formatBytes(compressed.compressedBytes),
        })
      );
    } catch (err) {
      if (err instanceof WebPCompressionError) {
        if (err.code === 'UNSUPPORTED_TYPE') {
          setLocalError(tUploader('unsupportedFormat'));
        } else if (err.code === 'EXCEEDS_MAX_BYTES') {
          setLocalError(
            tUploader('exceedsBucketLimit', {
              size: formatBytes(err.resultingBytes ?? 0),
              max: formatBytes(PORTFOLIO_MAX_BYTES),
            })
          );
        } else {
          setLocalError(tUploader('compressionFailed'));
        }
      } else {
        setLocalError(tUploader('uploadFailed'));
      }
    } finally {
      setIsUploading(false);
    }
  }

  function handleRemoveAt(index: number) {
    const next = value.filter((_, idx) => idx !== index);
    setLocalError(null);
    onChange(next);
  }

  const displayedError = localError ?? errorMessage;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label
          htmlFor={inputId}
          className={displayedError ? 'text-destructive' : undefined}
        >
          {t('label')}
        </Label>
        <Badge variant={isAtQuota ? 'warning' : 'outline'} className="font-mono">
          {t('counter', { used: value.length, max: maxImages })}
        </Badge>
      </div>

      <p className="text-xs text-muted-foreground">
        {t('hint', { max: maxImages })}
      </p>

      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={disabled || isUploading || isAtQuota || !isHydrated}
        onChange={handleFileSelected}
        className="sr-only"
      />

      {value.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {value.map((url, idx) => (
            <div
              key={url}
              className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted/40"
            >
              <Image
                src={url}
                alt={t('itemAlt', { index: idx + 1 })}
                fill
                unoptimized
                className="object-cover"
              />
              <Button
                type="button"
                variant="destructive"
                size="icon"
                aria-label={t('removeItemLabel', { index: idx + 1 })}
                disabled={disabled || isUploading}
                onClick={() => handleRemoveAt(idx)}
                className="absolute top-2 right-2 size-11 rounded-lg bg-card/90 text-destructive shadow-xs hover:bg-card"
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || isUploading || isAtQuota || !isHydrated}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-11 gap-2 px-4 text-xs font-semibold sm:text-sm"
        >
          {isUploading ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <ImagePlusIcon className="size-4" />
          )}
          <span>
            {isUploading
              ? tUploader('compressingAndUploading')
              : isAtQuota
                ? t('quotaReached', { max: maxImages })
                : t('addButton')}
          </span>
        </Button>
      </div>

      {lastSizeNote && (
        <p className="font-mono text-xs text-emerald-700">{lastSizeNote}</p>
      )}

      {displayedError && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {displayedError}
        </p>
      )}
    </div>
  );
}
