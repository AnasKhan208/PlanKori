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
import type { S2PublicImageBucket } from '@/lib/utils/storage-safety';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

const emptySubscribe = () => () => {};

interface ImageUploaderWebPProps {
  userId: string;
  bucket: S2PublicImageBucket;
  maxBytes: number;
  pathPrefix: 'avatar' | 'logo' | 'cover' | 'portfolio';
  value: string | null;
  onChange: (nextUrl: string | null) => void;
  label: string;
  helperText?: string;
  previewAlt: string;
  variant?: 'avatar' | 'banner';
  disabled?: boolean;
  errorMessage?: string;
}

export function ImageUploaderWebP({
  userId,
  bucket,
  maxBytes,
  pathPrefix,
  value,
  onChange,
  label,
  helperText,
  previewAlt,
  variant = 'avatar',
  disabled = false,
  errorMessage,
}: ImageUploaderWebPProps) {
  const t = useTranslations('profiles.uploader');
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [compressionStats, setCompressionStats] = useState<{
    originalBytes: number;
    compressedBytes: number;
    width: number;
    height: number;
  } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  async function handleFileSelected(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const selectedFile = event.target.files?.[0];
    // Reset input so selecting the same file again re-triggers onChange
    event.target.value = '';

    if (!selectedFile) {
      return;
    }

    setLocalError(null);
    setIsUploading(true);

    try {
      const compressed = await compressImageToWebP(selectedFile, {
        maxBytes,
      });

      const supabase = createBrowserClient();
      const objectPath = `${userId.toLowerCase()}/${pathPrefix}-${crypto.randomUUID()}.webp`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(objectPath, compressed.file, {
          contentType: 'image/webp',
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) {
        setLocalError(t('uploadFailed'));
        toast.error(t('uploadFailed'));
        return;
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from(bucket).getPublicUrl(objectPath);

      setCompressionStats({
        originalBytes: compressed.originalBytes,
        compressedBytes: compressed.compressedBytes,
        width: compressed.width,
        height: compressed.height,
      });
      onChange(publicUrl);
      toast.success(
        t('compressedSuccessToast', {
          size: formatBytes(compressed.compressedBytes),
        })
      );
    } catch (err) {
      if (err instanceof WebPCompressionError) {
        if (err.code === 'UNSUPPORTED_TYPE') {
          setLocalError(t('unsupportedFormat'));
        } else if (err.code === 'EXCEEDS_MAX_BYTES') {
          setLocalError(
            t('exceedsBucketLimit', {
              size: formatBytes(err.resultingBytes ?? 0),
              max: formatBytes(maxBytes),
            })
          );
        } else {
          setLocalError(t('compressionFailed'));
        }
      } else {
        setLocalError(t('uploadFailed'));
      }
    } finally {
      setIsUploading(false);
    }
  }

  function handleRemove() {
    setLocalError(null);
    setCompressionStats(null);
    onChange(null);
  }

  const displayedError = localError ?? errorMessage;

  return (
    <div className="space-y-2.5">
      <Label
        htmlFor={inputId}
        className={displayedError ? 'text-destructive' : undefined}
      >
        {label}
      </Label>

      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={disabled || isUploading || !isHydrated}
        onChange={handleFileSelected}
        className="sr-only"
      />

      {variant === 'banner' ? (
        <div className="space-y-2.5">
          <div className="relative aspect-[3/1] w-full overflow-hidden rounded-xl border border-border bg-muted/40">
            {value ? (
              <Image
                src={value}
                alt={previewAlt}
                fill
                unoptimized
                className="object-cover"
              />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-1.5 p-4 text-center text-xs text-muted-foreground">
                <ImagePlusIcon className="size-6 text-muted-foreground/70" />
                <span>{t('noBannerSelected')}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || isUploading || !isHydrated}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-11 gap-2 px-3.5 text-xs font-semibold sm:text-sm"
            >
              {isUploading ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <ImagePlusIcon className="size-4" />
              )}
              <span>
                {isUploading
                  ? t('compressingAndUploading')
                  : value
                    ? t('replaceImage')
                    : t('chooseImage')}
              </span>
            </Button>

            {value && (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled || isUploading || !isHydrated}
                onClick={handleRemove}
                className="min-h-11 gap-1.5 px-3 text-xs font-medium text-destructive hover:bg-destructive/10 hover:text-destructive sm:text-sm"
              >
                <Trash2Icon className="size-4" />
                <span>{t('removeImage')}</span>
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          <div
            className={cn(
              'relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-muted/40'
            )}
          >
            {value ? (
              <Image
                src={value}
                alt={previewAlt}
                width={80}
                height={80}
                unoptimized
                className="size-full object-cover"
              />
            ) : (
              <ImagePlusIcon className="size-6 text-muted-foreground/70" />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || isUploading || !isHydrated}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-11 gap-2 px-3.5 text-xs font-semibold sm:text-sm"
            >
              {isUploading ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <ImagePlusIcon className="size-4" />
              )}
              <span>
                {isUploading
                  ? t('compressingAndUploading')
                  : value
                    ? t('replaceImage')
                    : t('chooseImage')}
              </span>
            </Button>

            {value && (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled || isUploading || !isHydrated}
                onClick={handleRemove}
                className="min-h-11 gap-1.5 px-3 text-xs font-medium text-destructive hover:bg-destructive/10 hover:text-destructive sm:text-sm"
              >
                <Trash2Icon className="size-4" />
                <span>{t('removeImage')}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {compressionStats && (
        <p className="font-mono text-xs text-emerald-700">
          {t('compressedBadge', {
            compressed: formatBytes(compressionStats.compressedBytes),
            original: formatBytes(compressionStats.originalBytes),
            dimensions: `${compressionStats.width}×${compressionStats.height}`,
          })}
        </p>
      )}

      {helperText && (
        <p className="text-xs text-muted-foreground">{helperText}</p>
      )}

      {displayedError && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {displayedError}
        </p>
      )}
    </div>
  );
}
