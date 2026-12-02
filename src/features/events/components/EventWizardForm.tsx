'use client';

import { useState, useTransition } from 'react';
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  InfoIcon,
  Loader2Icon,
  LockIcon,
  SaveIcon,
  SendIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  createOrUpdateEventDraft,
  publishEvent,
} from '@/features/events/actions';
import {
  EventAttachmentsUploader,
  type UploadedAttachmentItem,
} from '@/features/events/components/EventAttachmentsUploader';
import { HostUpgradeDialog } from '@/features/events/components/HostUpgradeDialog';
import { useEventValidationMessages } from '@/features/events/components/useEventValidationMessages';
import type {
  EventCategoryRow,
  HostEventDetail,
  HostQuotaSummary,
} from '@/features/events/queries';
import {
  createEventDraftSchema,
  createPublishedEventEditSchema,
} from '@/features/events/schemas';
import { Link, useRouter } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  addDaysToDhakaDate,
  dhakaLocalDateTimeToIso,
  formatDhakaDate,
  formatDhakaDateTime,
  getTodayInDhaka,
  isValidIsoDateString,
  isoToDhakaDateTimeParts,
  normalizeTimeToHHMM,
} from '@/lib/utils/date';
import { CurrencyDisplay } from '@/components/shared/CurrencyDisplay';
import { LocationSelector } from '@/components/shared/LocationSelector';
import { QuotaUsageMeter } from '@/components/shared/QuotaUsageMeter';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface EventWizardFormProps {
  hostId: string;
  categories: EventCategoryRow[];
  quota: HostQuotaSummary;
  initialEvent: HostEventDetail | null;
  defaultDivision?: string | null;
  defaultDistrict?: string | null;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;

export function EventWizardForm({
  hostId,
  categories,
  quota,
  initialEvent,
  defaultDivision,
  defaultDistrict,
}: EventWizardFormProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('events.wizard');
  const validationMsgs = useEventValidationMessages();

  const isPublishedEdit = initialEvent?.status === 'published';

  const todayDhaka = getTodayInDhaka();
  const defaultEventDate =
    initialEvent?.eventDate ?? addDaysToDhakaDate(todayDhaka, 60);
  const initialDeadlineParts = initialEvent?.biddingDeadline
    ? isoToDhakaDateTimeParts(initialEvent.biddingDeadline)
    : null;
  const defaultDeadlineDate =
    initialDeadlineParts?.date ?? addDaysToDhakaDate(todayDhaka, 30);
  const defaultDeadlineTime = initialDeadlineParts?.time ?? '18:00';

  const [step, setStep] = useState<WizardStep>(1);
  const [eventId, setEventId] = useState<string | null>(
    initialEvent?.id ?? null
  );

  // Step 1 fields
  const [categoryId, setCategoryId] = useState<string>(
    initialEvent?.category?.id ?? categories[0]?.id ?? ''
  );
  const [title, setTitle] = useState<string>(initialEvent?.title ?? '');
  const [description, setDescription] = useState<string>(
    initialEvent?.description ?? ''
  );

  // Step 2 fields
  const [eventDate, setEventDate] = useState<string>(defaultEventDate);
  const [eventEndDate, setEventEndDate] = useState<string>(
    initialEvent?.eventEndDate ?? ''
  );
  const [startTime, setStartTime] = useState<string>(
    normalizeTimeToHHMM(initialEvent?.startTime)
  );
  const [division, setDivision] = useState<string>(
    initialEvent?.division ?? defaultDivision ?? 'Dhaka'
  );
  const [district, setDistrict] = useState<string>(
    initialEvent?.district ??
      (defaultDivision && defaultDistrict ? defaultDistrict : 'Dhaka')
  );
  const [venueName, setVenueName] = useState<string>(
    initialEvent?.venueName ?? ''
  );
  const [addressLine, setAddressLine] = useState<string>(
    initialEvent?.addressLine ?? ''
  );

  // Step 3 fields
  const [guestCount, setGuestCount] = useState<string>(
    initialEvent ? String(initialEvent.guestCount) : '200'
  );
  const [budgetMin, setBudgetMin] = useState<string>(
    initialEvent ? String(initialEvent.budgetMin) : '150000'
  );
  const [budgetMax, setBudgetMax] = useState<string>(
    initialEvent ? String(initialEvent.budgetMax) : '300000'
  );
  const [biddingDeadlineDate, setBiddingDeadlineDate] =
    useState<string>(defaultDeadlineDate);
  const [biddingDeadlineTime, setBiddingDeadlineTime] =
    useState<string>(defaultDeadlineTime);
  const [deadlineTouched, setDeadlineTouched] = useState<boolean>(
    Boolean(initialEvent)
  );
  const [isInviteOnly, setIsInviteOnly] = useState<boolean>(
    initialEvent?.isInviteOnly ?? false
  );

  // Step 4 attachments
  const [attachments, setAttachments] = useState<UploadedAttachmentItem[]>(
    () =>
      (initialEvent?.attachments ?? []).map((att) => ({
        id: att.id,
        eventId: att.eventId,
        filePath: att.filePath,
        fileName: att.fileName,
        mimeType: att.mimeType,
        fileSizeBytes: att.fileSizeBytes,
        signedUrl: att.signedUrl,
      }))
  );

  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState<'quota' | 'inviteOnly'>(
    'quota'
  );
  const [isPending, startTransition] = useTransition();

  const fmtNum = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  function buildCurrentDraftPayload() {
    const deadlineIso =
      dhakaLocalDateTimeToIso(biddingDeadlineDate, biddingDeadlineTime) ?? '';

    return {
      eventId,
      categoryId,
      title,
      description,
      eventDate,
      eventEndDate: eventEndDate || null,
      startTime: startTime || null,
      division,
      district,
      venueName: venueName || null,
      addressLine: addressLine || null,
      guestCount,
      budgetMin,
      budgetMax,
      biddingDeadline: deadlineIso,
      isInviteOnly,
    };
  }

  function validateStepFields(targetStep: WizardStep): boolean {
    setFormError(null);
    const payload = buildCurrentDraftPayload();
    const schema = createEventDraftSchema(validationMsgs);
    const parsed = schema.safeParse(payload);

    if (parsed.success) {
      setFieldErrors({});
      return true;
    }

    const stepFieldsByStep: Record<WizardStep, readonly string[]> = {
      1: ['categoryId', 'title', 'description'],
      2: [
        'eventDate',
        'eventEndDate',
        'startTime',
        'division',
        'district',
        'venueName',
        'addressLine',
      ],
      3: ['guestCount', 'budgetMin', 'budgetMax', 'biddingDeadline', 'isInviteOnly'],
      4: [],
      5: [
        'categoryId',
        'title',
        'description',
        'eventDate',
        'eventEndDate',
        'startTime',
        'division',
        'district',
        'venueName',
        'addressLine',
        'guestCount',
        'budgetMin',
        'budgetMax',
        'biddingDeadline',
        'isInviteOnly',
      ],
    };

    const relevant = new Set(stepFieldsByStep[targetStep]);
    const collected: Record<string, string[]> = {};

    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (relevant.has(key)) {
        const list = collected[key] ?? [];
        list.push(issue.message);
        collected[key] = list;
      }
    }

    if (Object.keys(collected).length > 0) {
      setFieldErrors(collected);
      return false;
    }

    setFieldErrors({});
    return true;
  }

  function handleEventDateChange(nextDate: string) {
    setEventDate(nextDate);
    if (
      !deadlineTouched &&
      isValidIsoDateString(nextDate) &&
      nextDate > todayDhaka
    ) {
      try {
        const idealDefault = addDaysToDhakaDate(todayDhaka, 30);
        if (nextDate > idealDefault) {
          setBiddingDeadlineDate(idealDefault);
        } else {
          const dayBefore = addDaysToDhakaDate(nextDate, -1);
          if (dayBefore > todayDhaka) {
            setBiddingDeadlineDate(dayBefore);
          } else {
            setBiddingDeadlineDate(todayDhaka);
            setBiddingDeadlineTime('23:59');
          }
        }
      } catch {
        // Ignore invalid intermediate input
      }
    }
  }

  function handleNextFromStep(currentStep: WizardStep) {
    if (!validateStepFields(currentStep)) {
      return;
    }

    const nextStep = Math.min(5, currentStep + 1) as WizardStep;

    // Steps 1..3 persist the draft cleanly via Server Action before advancing
    if (currentStep <= 3) {
      const payload = buildCurrentDraftPayload();
      startTransition(async () => {
        const result = await createOrUpdateEventDraft(payload);
        if (!result.success) {
          if (result.error.fieldErrors) {
            setFieldErrors(result.error.fieldErrors);
          }
          if (
            result.error.code === 'FORBIDDEN' &&
            result.error.fieldErrors?.isInviteOnly
          ) {
            setUpgradeReason('inviteOnly');
            setUpgradeOpen(true);
          }
          setFormError(result.error.message);
          toast.error(result.error.message);
          return;
        }

        const savedId = result.data.eventId;
        if (!eventId) {
          setEventId(savedId);
          if (typeof window !== 'undefined') {
            window.history.replaceState(
              null,
              '',
              `/host/events/new?eventId=${savedId}`
            );
          }
        }
        setFieldErrors({});
        setStep(nextStep);
      });
      return;
    }

    setStep(nextStep);
  }

  function handleSaveDraftOnly() {
    if (!validateStepFields(5)) {
      return;
    }

    const payload = buildCurrentDraftPayload();
    startTransition(async () => {
      const result = await createOrUpdateEventDraft(payload);
      if (!result.success) {
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        setFormError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(t('draftSavedToast'));
      router.push(`/host/events/${result.data.eventId}`);
      router.refresh();
    });
  }

  function handlePublish() {
    if (!validateStepFields(5)) {
      return;
    }

    const payload = buildCurrentDraftPayload();
    startTransition(async () => {
      const saveResult = await createOrUpdateEventDraft(payload);
      if (!saveResult.success) {
        if (saveResult.error.fieldErrors) {
          setFieldErrors(saveResult.error.fieldErrors);
        }
        setFormError(saveResult.error.message);
        toast.error(saveResult.error.message);
        return;
      }

      const targetEventId = saveResult.data.eventId;
      setEventId(targetEventId);

      const pubResult = await publishEvent({ eventId: targetEventId });
      if (!pubResult.success) {
        if (pubResult.error.code === 'QUOTA_EXCEEDED') {
          setUpgradeReason('quota');
          setUpgradeOpen(true);
        } else if (
          pubResult.error.code === 'FORBIDDEN' &&
          isInviteOnly &&
          !quota.canUseInviteOnly
        ) {
          setUpgradeReason('inviteOnly');
          setUpgradeOpen(true);
        }
        setFormError(pubResult.error.message);
        toast.error(pubResult.error.message);
        return;
      }

      toast.success(t('publishedToast'));
      router.push(`/host/events/${targetEventId}`);
      router.refresh();
    });
  }

  function handleSavePublishedEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!eventId) return;

    setFormError(null);
    const schema = createPublishedEventEditSchema(validationMsgs);
    const parsed = schema.safeParse({
      eventId,
      title,
      description,
      venueName: venueName || null,
      addressLine: addressLine || null,
      startTime: startTime || null,
      isInviteOnly,
    });

    if (!parsed.success) {
      const errs: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        errs[key] = [...(errs[key] ?? []), issue.message];
      }
      setFieldErrors(errs);
      return;
    }

    setFieldErrors({});
    startTransition(async () => {
      const result = await createOrUpdateEventDraft({
        eventId,
        title: parsed.data.title,
        description: parsed.data.description,
        venueName: parsed.data.venueName,
        addressLine: parsed.data.addressLine,
        startTime: parsed.data.startTime,
        isInviteOnly,
      });

      if (!result.success) {
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        setFormError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(t('publishedUpdatedToast'));
      router.push(`/host/events/${eventId}`);
      router.refresh();
    });
  }

  function handleInviteOnlySwitchChange(checked: boolean) {
    if (checked && !quota.canUseInviteOnly) {
      setUpgradeReason('inviteOnly');
      setUpgradeOpen(true);
      return;
    }
    setIsInviteOnly(checked);
  }

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const selectedCategoryLabel = selectedCategory
    ? locale === 'bn'
      ? selectedCategory.name_bn
      : selectedCategory.name_en
    : '';
  const deadlinePreviewIso = dhakaLocalDateTimeToIso(
    biddingDeadlineDate,
    biddingDeadlineTime
  );
  const budgetMinNum = Number(budgetMin) || 0;
  const budgetMaxNum = Number(budgetMax) || 0;
  const activePlanName =
    locale === 'bn' ? quota.activePlan.nameBn : quota.activePlan.nameEn;

  if (isPublishedEdit && initialEvent) {
    return (
      <div className="space-y-6">
        <Alert variant="warning">
          <LockIcon className="size-4" />
          <AlertTitle>{t('publishedEditBannerTitle')}</AlertTitle>
          <AlertDescription>{t('publishedEditBannerDesc')}</AlertDescription>
        </Alert>

        <form onSubmit={handleSavePublishedEdit} className="space-y-6">
          <Card className="border-border bg-card shadow-xs">
            <CardHeader>
              <CardTitle>{t('publishedEditCardTitle')}</CardTitle>
              <CardDescription>{t('publishedEditCardDesc')}</CardDescription>
            </CardHeader>

            <CardContent className="space-y-5">
              {formError && (
                <Alert variant="destructive">
                  <AlertCircleIcon className="size-4" />
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              )}

              <div className="grid gap-2">
                <Label htmlFor="pub-title">{t('fields.titleLabel')}</Label>
                <Input
                  id="pub-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.title)}
                  className="min-h-11"
                />
                {fieldErrors.title?.[0] && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {fieldErrors.title[0]}
                  </p>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="pub-desc">{t('fields.descriptionLabel')}</Label>
                <Textarea
                  id="pub-desc"
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.description)}
                />
                {fieldErrors.description?.[0] && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {fieldErrors.description[0]}
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label htmlFor="pub-start-time">
                    {t('fields.startTimeLabel')}
                  </Label>
                  <Input
                    id="pub-start-time"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    disabled={isPending}
                    className="min-h-11"
                  />
                </div>
                <div className="grid gap-2 sm:col-span-2">
                  <Label htmlFor="pub-venue">{t('fields.venueNameLabel')}</Label>
                  <Input
                    id="pub-venue"
                    value={venueName}
                    onChange={(e) => setVenueName(e.target.value)}
                    disabled={isPending}
                    className="min-h-11"
                  />
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="pub-address">{t('fields.addressLineLabel')}</Label>
                <Input
                  id="pub-address"
                  value={addressLine}
                  onChange={(e) => setAddressLine(e.target.value)}
                  disabled={isPending}
                  className="min-h-11"
                />
              </div>

              {/* Locked Fields (D5) */}
              <div className="grid gap-4 rounded-xl border border-border bg-muted/35 p-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="locked-category">
                    {t('fields.categoryLabel')} ({t('lockedTag')})
                  </Label>
                  <Input
                    id="locked-category"
                    value={selectedCategoryLabel}
                    disabled
                    readOnly
                    className="min-h-11"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="locked-date">
                    {t('fields.eventDateLabel')} ({t('lockedTag')})
                  </Label>
                  <Input
                    id="locked-date"
                    value={eventDate}
                    disabled
                    readOnly
                    className="min-h-11 font-mono"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="locked-budget-min">
                    {t('fields.budgetMinLabel')} ({t('lockedTag')})
                  </Label>
                  <Input
                    id="locked-budget-min"
                    value={budgetMin}
                    disabled
                    readOnly
                    className="min-h-11 font-mono"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="locked-budget-max">
                    {t('fields.budgetMaxLabel')} ({t('lockedTag')})
                  </Label>
                  <Input
                    id="locked-budget-max"
                    value={budgetMax}
                    disabled
                    readOnly
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>

              <EventAttachmentsUploader
                hostId={hostId}
                eventId={eventId}
                attachments={attachments}
                onAttachmentsChange={setAttachments}
                disabled={isPending}
              />
            </CardContent>

            <CardFooter className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-between">
              <Link
                href={`/host/events/${initialEvent.id}`}
                className={cn(
                  buttonVariants({ variant: 'outline' }),
                  'min-h-11 w-full sm:w-auto'
                )}
              >
                {t('cancelEditLink')}
              </Link>
              <Button
                type="submit"
                disabled={isPending}
                className="min-h-11 w-full gap-2 px-5 font-semibold sm:w-auto"
              >
                {isPending ? (
                  <Loader2Icon className="size-4 animate-spin" />
                ) : (
                  <SaveIcon className="size-4" />
                )}
                <span>{t('savePublishedButton')}</span>
              </Button>
            </CardFooter>
          </Card>
        </form>
      </div>
    );
  }

  const steps: { num: WizardStep; label: string }[] = [
    { num: 1, label: t('steps.basics') },
    { num: 2, label: t('steps.datePlace') },
    { num: 3, label: t('steps.budgetBidding') },
    { num: 4, label: t('steps.attachments') },
    { num: 5, label: t('steps.review') },
  ];

  return (
    <div className="space-y-6">
      {/* Stepper */}
      <nav aria-label={t('stepperLabel')} className="overflow-x-auto pb-1">
        <ol className="grid min-w-[320px] grid-cols-5 gap-1.5 sm:gap-2">
          {steps.map((s) => {
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            return (
              <li key={s.num}>
                <button
                  type="button"
                  disabled={isPending || (!eventId && s.num > step)}
                  onClick={() => {
                    if (s.num < step || (eventId && s.num <= 4)) {
                      setStep(s.num);
                    }
                  }}
                  className={cn(
                    'flex min-h-11 w-full flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition-colors sm:px-3',
                    isCurrent
                      ? 'border-primary bg-primary/10 text-primary'
                      : isDone
                        ? 'border-emerald-600/30 bg-emerald-50 text-emerald-800'
                        : 'border-border bg-card text-muted-foreground'
                  )}
                >
                  <span className="font-mono text-[11px] font-bold">
                    {fmtNum(s.num)}
                  </span>
                  <span className="line-clamp-1 text-[11px] font-semibold">
                    {s.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle>{steps[step - 1]?.label}</CardTitle>
          <CardDescription>
            {t('stepIndicator', { current: fmtNum(step), total: fmtNum(5) })}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {formError && (
            <Alert variant="destructive">
              <AlertCircleIcon className="size-4" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {/* STEP 1: Basics */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid gap-2">
                <Label htmlFor="wizard-category">
                  {t('fields.categoryLabel')}
                </Label>
                <Select
                  value={categoryId || null}
                  onValueChange={(val) => setCategoryId(val ?? '')}
                  disabled={isPending}
                >
                  <SelectTrigger
                    id="wizard-category"
                    aria-invalid={Boolean(fieldErrors.categoryId)}
                    className="min-h-11 w-full bg-card"
                  >
                    <SelectValue placeholder={t('fields.categoryPlaceholder')}>
                      {selectedCategoryLabel || t('fields.categoryPlaceholder')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((cat) => (
                      <SelectItem
                        key={cat.id}
                        value={cat.id}
                        className="min-h-10"
                      >
                        {locale === 'bn' ? cat.name_bn : cat.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.categoryId?.[0] && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {fieldErrors.categoryId[0]}
                  </p>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="wizard-title">{t('fields.titleLabel')}</Label>
                <Input
                  id="wizard-title"
                  placeholder={t('fields.titlePlaceholder')}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.title)}
                  className="min-h-11"
                />
                {fieldErrors.title?.[0] && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {fieldErrors.title[0]}
                  </p>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="wizard-description">
                  {t('fields.descriptionLabel')}
                </Label>
                <Textarea
                  id="wizard-description"
                  rows={5}
                  placeholder={t('fields.descriptionPlaceholder')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  aria-invalid={Boolean(fieldErrors.description)}
                />
                {fieldErrors.description?.[0] && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {fieldErrors.description[0]}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* STEP 2: Date & Place */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label htmlFor="wizard-event-date">
                    {t('fields.eventDateLabel')}
                  </Label>
                  <Input
                    id="wizard-event-date"
                    type="date"
                    value={eventDate}
                    onChange={(e) => handleEventDateChange(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.eventDate)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.eventDate?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.eventDate[0]}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-event-end-date">
                    {t('fields.eventEndDateLabel')}
                  </Label>
                  <Input
                    id="wizard-event-end-date"
                    type="date"
                    value={eventEndDate}
                    onChange={(e) => setEventEndDate(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.eventEndDate)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.eventEndDate?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.eventEndDate[0]}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-start-time">
                    {t('fields.startTimeLabel')}
                  </Label>
                  <Input
                    id="wizard-start-time"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.startTime)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.startTime?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.startTime[0]}
                    </p>
                  )}
                </div>
              </div>

              <LocationSelector
                division={division}
                district={district}
                onDivisionChange={setDivision}
                onDistrictChange={setDistrict}
                divisionError={fieldErrors.division?.[0]}
                districtError={fieldErrors.district?.[0]}
                disabled={isPending}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="wizard-venue-name">
                    {t('fields.venueNameLabel')}
                  </Label>
                  <Input
                    id="wizard-venue-name"
                    placeholder={t('fields.venueNamePlaceholder')}
                    value={venueName}
                    onChange={(e) => setVenueName(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.venueName)}
                    className="min-h-11"
                  />
                  {fieldErrors.venueName?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.venueName[0]}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-address-line">
                    {t('fields.addressLineLabel')}
                  </Label>
                  <Input
                    id="wizard-address-line"
                    placeholder={t('fields.addressLinePlaceholder')}
                    value={addressLine}
                    onChange={(e) => setAddressLine(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.addressLine)}
                    className="min-h-11"
                  />
                  {fieldErrors.addressLine?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.addressLine[0]}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Budget & Bidding */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label htmlFor="wizard-guest-count">
                    {t('fields.guestCountLabel')}
                  </Label>
                  <Input
                    id="wizard-guest-count"
                    type="number"
                    min={1}
                    max={500000}
                    value={guestCount}
                    onChange={(e) => setGuestCount(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.guestCount)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.guestCount?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.guestCount[0]}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-budget-min">
                    {t('fields.budgetMinLabel')}
                  </Label>
                  <Input
                    id="wizard-budget-min"
                    type="number"
                    min={0}
                    step="0.01"
                    value={budgetMin}
                    onChange={(e) => setBudgetMin(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.budgetMin)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.budgetMin?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.budgetMin[0]}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-budget-max">
                    {t('fields.budgetMaxLabel')}
                  </Label>
                  <Input
                    id="wizard-budget-max"
                    type="number"
                    min={0}
                    step="0.01"
                    value={budgetMax}
                    onChange={(e) => setBudgetMax(e.target.value)}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.budgetMax)}
                    className="min-h-11 font-mono"
                  />
                  {fieldErrors.budgetMax?.[0] && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.budgetMax[0]}
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/35 p-3 text-xs font-medium text-foreground sm:text-sm">
                <span className="text-muted-foreground">
                  {t('liveBudgetPreviewLabel')}{' '}
                </span>
                <CurrencyDisplay
                  minAmount={budgetMinNum}
                  maxAmount={budgetMaxNum}
                  className="font-bold text-primary"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="wizard-deadline-date">
                    {t('fields.deadlineDateLabel')}
                  </Label>
                  <Input
                    id="wizard-deadline-date"
                    type="date"
                    value={biddingDeadlineDate}
                    onChange={(e) => {
                      setDeadlineTouched(true);
                      setBiddingDeadlineDate(e.target.value);
                    }}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.biddingDeadline)}
                    className="min-h-11 font-mono"
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="wizard-deadline-time">
                    {t('fields.deadlineTimeLabel')}
                  </Label>
                  <Input
                    id="wizard-deadline-time"
                    type="time"
                    value={biddingDeadlineTime}
                    onChange={(e) => {
                      setDeadlineTouched(true);
                      setBiddingDeadlineTime(e.target.value);
                    }}
                    disabled={isPending}
                    aria-invalid={Boolean(fieldErrors.biddingDeadline)}
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>
              {fieldErrors.biddingDeadline?.[0] && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {fieldErrors.biddingDeadline[0]}
                </p>
              )}

              {/* Invite-only toggle (D9) */}
              <div className="space-y-2 rounded-xl border border-border bg-background/60 p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="wizard-invite-only"
                      className="text-sm font-semibold"
                    >
                      {t('fields.inviteOnlyLabel')}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {quota.canUseInviteOnly
                        ? t('fields.inviteOnlyDescPaid')
                        : t('fields.inviteOnlyDescFree')}
                    </p>
                  </div>
                  <Switch
                    id="wizard-invite-only"
                    checked={isInviteOnly}
                    onCheckedChange={handleInviteOnlySwitchChange}
                    disabled={isPending}
                  />
                </div>
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  <span>{t('fields.inviteOnlyS5Hint')}</span>
                </p>
              </div>
            </div>
          )}

          {/* STEP 4: Attachments */}
          {step === 4 && (
            <EventAttachmentsUploader
              hostId={hostId}
              eventId={eventId}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              disabled={isPending}
            />
          )}

          {/* STEP 5: Review & Publish */}
          {step === 5 && (
            <div className="space-y-5">
              <QuotaUsageMeter
                planName={activePlanName}
                used={quota.eventsPostedCount}
                limit={quota.activePlan.maxEventsPerMonth}
                onUpgradeClick={() => {
                  setUpgradeReason('quota');
                  setUpgradeOpen(true);
                }}
              />

              <div className="space-y-4 rounded-xl border border-border bg-muted/25 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-primary uppercase">
                      {selectedCategoryLabel}
                    </p>
                    <h3 className="text-lg font-bold text-foreground">
                      {title}
                    </h3>
                  </div>
                  {isInviteOnly && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-semibold">
                      <LockIcon className="size-3" />
                      {t('reviewInviteOnly')}
                    </span>
                  )}
                </div>

                <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {description}
                </p>

                <dl className="grid gap-3 border-t border-border pt-3 text-xs sm:grid-cols-2 sm:text-sm">
                  <div>
                    <dt className="text-muted-foreground">
                      {t('fields.eventDateLabel')}
                    </dt>
                    <dd className="font-semibold text-foreground">
                      {formatDhakaDate(eventDate, locale)}
                      {eventEndDate
                        ? ` – ${formatDhakaDate(eventEndDate, locale)}`
                        : ''}
                      {startTime ? ` · ${startTime}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('reviewLocationLabel')}
                    </dt>
                    <dd className="font-semibold text-foreground">
                      {getDivisionLabel(division, locale)},{' '}
                      {getDistrictLabel(district, locale)}
                      {venueName ? ` — ${venueName}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('fields.guestCountLabel')}
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {fmtNum(Number(guestCount) || 0)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('reviewBudgetLabel')}
                    </dt>
                    <dd className="font-semibold text-foreground">
                      <CurrencyDisplay
                        minAmount={budgetMinNum}
                        maxAmount={budgetMaxNum}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('reviewDeadlineLabel')}
                    </dt>
                    <dd className="font-semibold text-foreground">
                      {deadlinePreviewIso
                        ? formatDhakaDateTime(deadlinePreviewIso, locale)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('reviewAttachmentsLabel')}
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {fmtNum(attachments.length)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-col-reverse gap-2.5 border-t border-border bg-muted/20 p-4 sm:flex-row sm:justify-between">
          <div>
            {step > 1 && (
              <Button
                type="button"
                variant="outline"
                disabled={isPending}
                onClick={() => setStep((step - 1) as WizardStep)}
                className="min-h-11 w-full gap-1.5 px-4 sm:w-auto"
              >
                <ArrowLeftIcon className="size-4" />
                <span>{t('backButton')}</span>
              </Button>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {step < 5 ? (
              <Button
                type="button"
                disabled={isPending}
                onClick={() => handleNextFromStep(step)}
                className="min-h-11 w-full gap-1.5 px-5 font-semibold sm:w-auto"
              >
                {isPending ? (
                  <Loader2Icon className="size-4 animate-spin" />
                ) : (
                  <ArrowRightIcon className="size-4" />
                )}
                <span>{t('nextButton')}</span>
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPending}
                  onClick={handleSaveDraftOnly}
                  className="min-h-11 w-full gap-1.5 px-4 font-semibold sm:w-auto"
                >
                  <CheckCircle2Icon className="size-4" />
                  <span>{t('saveDraftButton')}</span>
                </Button>
                <Button
                  type="button"
                  disabled={isPending}
                  onClick={handlePublish}
                  className="min-h-11 w-full gap-2 px-5 font-semibold sm:w-auto"
                >
                  {isPending ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <SendIcon className="size-4" />
                  )}
                  <span>{t('publishButton')}</span>
                </Button>
              </>
            )}
          </div>
        </CardFooter>
      </Card>

      <HostUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        reason={upgradeReason}
        plans={quota.allHostPlans}
        currentPlanCode={quota.activePlan.code}
      />
    </div>
  );
}
