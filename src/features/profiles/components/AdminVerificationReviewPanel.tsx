'use client';

import { useState, useTransition } from 'react';
import Image from 'next/image';
import {
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileTextIcon,
  Loader2Icon,
  RefreshCwIcon,
  XCircleIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  adminReviewVerification,
  getPrivateDocumentSignedUrl,
} from '@/features/profiles/actions';
import type { AdminVerificationDetail } from '@/features/profiles/queries';
import { useRouter } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { formatBytes } from '@/lib/utils/image-webp';
import { VerificationBadge } from '@/components/shared/VerificationBadge';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface AdminVerificationReviewPanelProps {
  detail: AdminVerificationDetail;
}

export function AdminVerificationReviewPanel({
  detail,
}: AdminVerificationReviewPanelProps) {
  const locale = useLocale();
  const t = useTranslations('adminVerifications');
  const tDocTypes = useTranslations('verification.docTypes');
  const tRoles = useTranslations('roles');
  const router = useRouter();

  const [rejectReason, setRejectReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshingDocId, setRefreshingDocId] = useState<string | null>(null);
  const [signedUrlOverrides, setSignedUrlOverrides] = useState<
    Record<string, string>
  >({});
  const [isPending, startTransition] = useTransition();

  async function handleRefreshSignedUrl(docId: string, filePath: string) {
    setRefreshingDocId(docId);
    try {
      const result = await getPrivateDocumentSignedUrl({
        bucket: 'verification-docs',
        filePath,
      });

      if (!result.success) {
        toast.error(result.error.message);
        return;
      }

      setSignedUrlOverrides((prev) => ({
        ...prev,
        [docId]: result.data.signedUrl,
      }));
      toast.success(t('signedUrlRefreshedToast'));
    } finally {
      setRefreshingDocId(null);
    }
  }

  function handleDecision(decision: 'verified' | 'rejected') {
    setReasonError(null);
    setActionError(null);

    if (decision === 'rejected' && rejectReason.trim().length < 3) {
      setReasonError(t('rejectReasonRequiredError'));
      return;
    }

    startTransition(async () => {
      const result = await adminReviewVerification({
        entityType: detail.entityType,
        entityId: detail.entityId,
        decision,
        reason: decision === 'rejected' ? rejectReason.trim() : null,
      });

      if (!result.success) {
        if (result.error.fieldErrors?.reason?.[0]) {
          setReasonError(result.error.fieldErrors.reason[0]);
        } else {
          setActionError(result.error.message);
        }
        toast.error(result.error.message);
        return;
      }

      setRejectReason('');
      toast.success(
        decision === 'verified' ? t('approvedToast') : t('rejectedToast')
      );
      router.push('/admin/verifications');
      router.refresh();
    });
  }

  const categoryDisplay =
    detail.entityType === 'vendor'
      ? locale === 'bn'
        ? detail.primaryCategoryNameBn
        : detail.primaryCategoryNameEn
      : null;

  return (
    <Card className="min-w-0 border-border bg-card shadow-xs">
      <CardHeader className="space-y-2 border-b border-border/70 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">
              {tRoles(`${detail.entityType}.badge`)}
            </Badge>
            <VerificationBadge status={detail.status} />
          </div>
          <span className="break-all font-mono text-xs text-muted-foreground">
            /{detail.entityType === 'company' ? 'companies' : 'vendors'}/
            {detail.slug}
          </span>
        </div>

        <CardTitle className="break-words text-lg font-extrabold sm:text-xl">
          {detail.displayName}
        </CardTitle>
        {detail.tagline && (
          <CardDescription className="text-sm">
            {detail.tagline}
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="space-y-6 pt-5">
        {/* Provider & Owner Metadata */}
        <div className="grid min-w-0 gap-3 rounded-xl border border-border bg-muted/30 p-4 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {t('ownerLabel')}
            </p>
            <p className="font-semibold text-foreground">
              {detail.ownerFullName ?? '—'}
            </p>
            {detail.ownerEmail && (
              <p className="break-all text-xs text-muted-foreground">
                {detail.ownerEmail}
              </p>
            )}
            {detail.ownerPhone && (
              <p className="font-mono text-xs text-muted-foreground">
                {detail.ownerPhone}
              </p>
            )}
          </div>

          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {t('locationLabel')}
            </p>
            <p className="font-semibold text-foreground">
              {detail.division
                ? `${getDivisionLabel(detail.division, locale)}${
                    detail.district
                      ? `, ${getDistrictLabel(detail.district, locale)}`
                      : ''
                  }`
                : '—'}
            </p>
            {detail.address && (
              <p className="break-words text-xs text-muted-foreground">{detail.address}</p>
            )}
          </div>

          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {detail.entityType === 'company'
                ? t('tradeLicenseFieldLabel')
                : t('nidOrLicenseFieldLabel')}
            </p>
            <p className="break-all font-mono text-sm font-medium text-foreground">
              {detail.tradeLicenseOrNid ?? '—'}
            </p>
          </div>

          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {t('tinFieldLabel')}
            </p>
            <p className="break-all font-mono text-sm font-medium text-foreground">
              {detail.tinNo ?? '—'}
            </p>
          </div>

          {categoryDisplay && (
            <div className="min-w-0">
              <p className="text-xs font-semibold text-muted-foreground">
                {t('vendorCategoryLabel')}
              </p>
              <p className="font-medium text-foreground">{categoryDisplay}</p>
            </div>
          )}

          {detail.serviceAreas.length > 0 && (
            <div className="min-w-0 sm:col-span-2">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                {t('serviceAreasLabel')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {detail.serviceAreas.map((area) => (
                  <Badge key={area} variant="secondary" className="text-xs">
                    {getDivisionLabel(area, locale)}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Uploaded Private KYC Documents (60-second signed URLs) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">
              {t('documentsHeading')}
            </h3>
            <span className="text-xs text-muted-foreground">
              {t('signedUrlExpiryNote')}
            </span>
          </div>

          {detail.documents.length === 0 ? (
            <p className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              {t('noDocumentsFound')}
            </p>
          ) : (
            <div className="grid min-w-0 gap-4">
              {detail.documents.map((doc) => {
                const activeSignedUrl =
                  signedUrlOverrides[doc.id] ?? doc.signedUrl;
                const isPdf = doc.mimeType === 'application/pdf';
                const isRefreshing = refreshingDocId === doc.id;

                return (
                  <div
                    key={doc.id}
                    className="min-w-0 space-y-3 rounded-xl border border-border bg-background/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-foreground">
                          {tDocTypes(`${doc.docType}.title`)}
                        </p>
                        <p className="break-all font-mono text-xs text-muted-foreground">
                          {doc.fileName} · {formatBytes(doc.fileSizeBytes)} ·{' '}
                          {doc.mimeType}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isRefreshing}
                          onClick={() =>
                            handleRefreshSignedUrl(doc.id, doc.filePath)
                          }
                          className="min-h-10 gap-1.5 text-xs font-semibold"
                        >
                          {isRefreshing ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <RefreshCwIcon className="size-3.5" />
                          )}
                          <span>{t('refresh60sButton')}</span>
                        </Button>

                        {activeSignedUrl && (
                          <a
                            href={activeSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              buttonVariants({ variant: 'secondary', size: 'sm' }),
                              'min-h-10 gap-1.5 text-xs font-semibold'
                            )}
                          >
                            {isPdf && <FileTextIcon className="size-3.5" />}
                            <span>
                              {isPdf ? t('openPdfLink') : t('openFullImage')}
                            </span>
                            <ExternalLinkIcon className="size-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    {!isPdf && activeSignedUrl && (
                      <div className="relative isolate h-64 w-full overflow-hidden rounded-lg border border-border bg-muted/40 sm:h-80">
                        <Image
                          src={activeSignedUrl}
                          alt={tDocTypes(`${doc.docType}.title`)}
                          fill
                          unoptimized
                          className="pointer-events-none object-contain"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <Separator />

        {/* Approve / Reject Decision Form */}
        <div className="space-y-4">
          {actionError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive"
            >
              {actionError}
            </div>
          )}

          <div className="grid gap-2">
            <Label
              htmlFor="admin-reject-reason"
              className={reasonError ? 'text-destructive' : undefined}
            >
              {t('rejectReasonLabel')}
            </Label>
            <Textarea
              id="admin-reject-reason"
              rows={3}
              value={rejectReason}
              disabled={isPending}
              onChange={(e) => {
                setRejectReason(e.target.value);
                if (reasonError) {
                  setReasonError(null);
                }
              }}
              placeholder={t('rejectReasonPlaceholder')}
              aria-invalid={Boolean(reasonError)}
            />
            <p className="text-xs text-muted-foreground">
              {t('rejectReasonHint')}
            </p>
            {reasonError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {reasonError}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={() => handleDecision('rejected')}
              className="min-h-11 gap-2 px-5 text-sm font-semibold"
            >
              {isPending ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <XCircleIcon className="size-4" />
              )}
              <span>{t('rejectButton')}</span>
            </Button>

            <Button
              type="button"
              variant="default"
              disabled={isPending}
              onClick={() => handleDecision('verified')}
              className="min-h-11 gap-2 px-6 text-sm font-semibold"
            >
              {isPending ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <CheckCircle2Icon className="size-4" />
              )}
              <span>{t('approveButton')}</span>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
