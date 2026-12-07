'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import {
  ExternalLinkIcon,
  FileTextIcon,
  Loader2Icon,
  SendIcon,
  UploadIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  getPrivateDocumentSignedUrl,
  submitVerificationDocument,
  submitVerificationForReview,
} from '@/features/profiles/actions';
import type {
  ProviderVerificationSummary,
  VerificationDocumentRow,
} from '@/features/profiles/queries';
import {
  getAllowedDocumentTypesForRole,
  getRequiredDocumentTypesForRole,
  hasAllRequiredDocuments,
} from '@/features/profiles/schemas';
import { useRouter } from '@/i18n/navigation';
import { createBrowserClient } from '@/lib/supabase/client';
import type { DocumentType } from '@/lib/supabase/database.types';
import { formatBytes } from '@/lib/utils/image-webp';
import {
  VERIFICATION_DOC_ALLOWED_MIME_TYPES,
  VERIFICATION_DOC_MAX_BYTES,
} from '@/lib/utils/storage-safety';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { VerificationStatusBanner } from '@/components/shared/VerificationStatusBanner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface KycVerificationManagerProps {
  userId: string;
  provider: ProviderVerificationSummary;
  latestDocumentsByType: Partial<Record<DocumentType, VerificationDocumentRow>>;
}

function getExtensionFromMime(mimeType: string): string {
  switch (mimeType) {
    case 'application/pdf':
      return 'pdf';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
    default:
      return 'jpg';
  }
}

const emptySubscribe = () => () => {};

export function KycVerificationManager({
  userId,
  provider,
  latestDocumentsByType,
}: KycVerificationManagerProps) {
  const t = useTranslations('verification.page');
  const tDocTypes = useTranslations('verification.docTypes');
  const router = useRouter();
  const [uploadingSlot, setUploadingSlot] = useState<DocumentType | null>(null);
  const [openingPreviewSlot, setOpeningPreviewSlot] =
    useState<DocumentType | null>(null);
  const [slotErrors, setSlotErrors] = useState<
    Partial<Record<DocumentType, string>>
  >({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [prevDocsProp, setPrevDocsProp] = useState(latestDocumentsByType);
  const [localDocumentsByType, setLocalDocumentsByType] = useState<
    Partial<Record<DocumentType, VerificationDocumentRow>>
  >({});
  const [isSubmittingReview, startSubmitTransition] = useTransition();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (prevDocsProp !== latestDocumentsByType) {
    setPrevDocsProp(latestDocumentsByType);
    setLocalDocumentsByType({});
  }

  const mergedDocumentsByType: Partial<
    Record<DocumentType, VerificationDocumentRow>
  > = {
    ...latestDocumentsByType,
    ...localDocumentsByType,
  };

  const role = provider.entityType;
  const slots = getAllowedDocumentTypesForRole(role);
  const requiredSet = new Set<DocumentType>(
    getRequiredDocumentTypesForRole(role)
  );

  const uploadedTypes = slots.filter((slot) => Boolean(mergedDocumentsByType[slot]));
  const canEditUploads =
    provider.verificationStatus === 'unsubmitted' ||
    provider.verificationStatus === 'rejected';
  const allRequiredUploaded = hasAllRequiredDocuments(role, uploadedTypes);
  const canSubmitForReview = canEditUploads && allRequiredUploaded;

  async function handleSlotFileSelected(
    docType: DocumentType,
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const selectedFile = event.target.files?.[0];
    event.target.value = '';

    if (!selectedFile) {
      return;
    }

    setSlotErrors((prev) => ({ ...prev, [docType]: undefined }));
    setSubmitError(null);

    // Decision D8: KYC files are NOT recompressed so official text remains legible;
    // validate size <= 5 MB and allowed MIME type before uploading.
    if (
      !(VERIFICATION_DOC_ALLOWED_MIME_TYPES as readonly string[]).includes(
        selectedFile.type
      )
    ) {
      const msg = t('invalidMimeError');
      setSlotErrors((prev) => ({ ...prev, [docType]: msg }));
      return;
    }

    if (selectedFile.size <= 0 || selectedFile.size > VERIFICATION_DOC_MAX_BYTES) {
      const msg = t('fileTooLargeError');
      setSlotErrors((prev) => ({ ...prev, [docType]: msg }));
      return;
    }

    setUploadingSlot(docType);

    try {
      const ext = getExtensionFromMime(selectedFile.type);
      const objectPath = `${userId.toLowerCase()}/${docType}-${crypto.randomUUID()}.${ext}`;
      const supabase = createBrowserClient();

      const { error: uploadError } = await supabase.storage
        .from('verification-docs')
        .upload(objectPath, selectedFile, {
          contentType: selectedFile.type,
          upsert: false,
        });

      if (uploadError) {
        setSlotErrors((prev) => ({ ...prev, [docType]: t('uploadError') }));
        toast.error(t('uploadError'));
        return;
      }

      const safeDisplayName =
        selectedFile.name.trim().slice(0, 160) || `${docType}.${ext}`;

      const recordResult = await submitVerificationDocument({
        docType,
        filePath: objectPath,
        fileName: safeDisplayName,
        mimeType: selectedFile.type,
        fileSizeBytes: selectedFile.size,
      });

      if (!recordResult.success) {
        setSlotErrors((prev) => ({
          ...prev,
          [docType]: recordResult.error.message,
        }));
        toast.error(recordResult.error.message);
        return;
      }

      const nowIso = new Date().toISOString();
      setLocalDocumentsByType((prev) => ({
        ...prev,
        [docType]: {
          id: recordResult.data.documentId,
          owner_id: userId,
          company_id: role === 'company' ? provider.entityId : null,
          vendor_id: role === 'vendor' ? provider.entityId : null,
          doc_type: docType,
          file_path: objectPath,
          file_name: safeDisplayName,
          mime_type: selectedFile.type,
          file_size_bytes: selectedFile.size,
          status: 'pending',
          reviewed_by: null,
          reviewed_at: null,
          rejection_reason: null,
          created_at: nowIso,
          updated_at: nowIso,
        },
      }));

      toast.success(t('docUploadedToast'));
      router.refresh();
    } catch {
      setSlotErrors((prev) => ({ ...prev, [docType]: t('uploadError') }));
      toast.error(t('uploadError'));
    } finally {
      setUploadingSlot(null);
    }
  }

  async function handlePreviewDocument(
    docType: DocumentType,
    filePath: string
  ) {
    setOpeningPreviewSlot(docType);
    try {
      const result = await getPrivateDocumentSignedUrl({
        bucket: 'verification-docs',
        filePath,
      });

      if (!result.success) {
        toast.error(result.error.message);
        return;
      }

      window.open(result.data.signedUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningPreviewSlot(null);
    }
  }

  function handleSubmitForReview() {
    setSubmitError(null);

    startSubmitTransition(async () => {
      const result = await submitVerificationForReview();
      if (!result.success) {
        setSubmitError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(t('submittedForReviewToast'));
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <VerificationStatusBanner
        role={role}
        status={provider.verificationStatus}
        rejectionReason={provider.rejectionReason}
        hideActionLink={true}
      />

      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="space-y-1.5">
          <CardTitle className="text-base font-bold sm:text-lg">
            {t('slotsCardTitle')}
          </CardTitle>
          <CardDescription>{t('slotsCardDesc')}</CardDescription>
        </CardHeader>

        <CardContent className="grid gap-4 sm:grid-cols-2">
          {slots.map((docType) => {
            const isRequired = requiredSet.has(docType);
            const existingDoc = mergedDocumentsByType[docType];
            const isUploadingThis = uploadingSlot === docType;
            const isOpeningThis = openingPreviewSlot === docType;
            const slotError = slotErrors[docType];
            const inputId = `kyc-slot-${docType}`;

            return (
              <div
                key={docType}
                className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-background/60 p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-foreground">
                      {tDocTypes(`${docType}.title`)}
                    </h3>
                    <Badge
                      variant={isRequired ? 'default' : 'outline'}
                      className="text-[11px]"
                    >
                      {isRequired ? t('requiredTag') : t('optionalTag')}
                    </Badge>
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {tDocTypes(`${docType}.desc`)}
                  </p>

                  {existingDoc ? (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-border bg-card p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <FileTextIcon className="size-4 shrink-0 text-primary" />
                          <span className="truncate text-xs font-semibold text-foreground">
                            {existingDoc.file_name}
                          </span>
                        </div>
                        <VerificationBadge status={existingDoc.status} />
                      </div>

                      <p className="font-mono text-[11px] text-muted-foreground">
                        {formatBytes(existingDoc.file_size_bytes)} ·{' '}
                        {existingDoc.mime_type}
                      </p>

                      {existingDoc.status === 'rejected' &&
                        existingDoc.rejection_reason && (
                          <p className="text-xs font-medium text-destructive">
                            {existingDoc.rejection_reason}
                          </p>
                        )}
                    </div>
                  ) : (
                    <p className="text-xs font-medium text-muted-foreground/80">
                      {t('noFileUploadedYet')}
                    </p>
                  )}

                  {slotError && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {slotError}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canEditUploads && (
                    <>
                      <input
                        id={inputId}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        disabled={
                          !isHydrated ||
                          Boolean(uploadingSlot) ||
                          isSubmittingReview
                        }
                        onChange={(e) => handleSlotFileSelected(docType, e)}
                        className="sr-only"
                      />
                      <label
                        htmlFor={inputId}
                        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-within:ring-3 focus-within:ring-ring/50"
                      >
                        {isUploadingThis ? (
                          <Loader2Icon className="size-4 animate-spin" />
                        ) : (
                          <UploadIcon className="size-4" />
                        )}
                        <span>
                          {isUploadingThis
                            ? t('uploadingButton')
                            : existingDoc
                              ? t('replaceDocButton')
                              : t('uploadDocButton')}
                        </span>
                      </label>
                    </>
                  )}

                  {existingDoc && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={isOpeningThis}
                      onClick={() =>
                        handlePreviewDocument(docType, existingDoc.file_path)
                      }
                      className="min-h-11 gap-1.5 px-3 text-xs font-semibold text-primary"
                    >
                      {isOpeningThis ? (
                        <Loader2Icon className="size-4 animate-spin" />
                      ) : (
                        <ExternalLinkIcon className="size-4" />
                      )}
                      <span>{t('preview60sButton')}</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>

        <CardFooter className="flex flex-col items-stretch justify-between gap-3 border-t border-border bg-muted/30 p-4 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground sm:text-sm">
              {canEditUploads
                ? allRequiredUploaded
                  ? t('readyToSubmitHint')
                  : t('uploadRequiredFirstHint')
                : t('lockedWhileInReviewHint')}
            </p>
            {submitError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {submitError}
              </p>
            )}
          </div>

          <Button
            type="button"
            disabled={!canSubmitForReview || isSubmittingReview || Boolean(uploadingSlot)}
            onClick={handleSubmitForReview}
            className="min-h-11 shrink-0 gap-2 px-5 text-sm font-semibold"
          >
            {isSubmittingReview ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <SendIcon className="size-4" />
            )}
            <span>
              {isSubmittingReview
                ? t('submittingReviewButton')
                : t('submitForReviewButton')}
            </span>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
