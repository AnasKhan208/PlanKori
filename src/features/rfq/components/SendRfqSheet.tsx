'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  InfoIcon,
  Loader2Icon,
  SendIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  getVendorRfqTargetDetailsAction,
  sendRfq,
} from '@/features/rfq/actions';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import { useRfqValidationMessages } from '@/features/rfq/components/useRfqValidationMessages';
import type { CompanyRfqQuotaSummary } from '@/features/rfq/queries';
import { createSendRfqSchema } from '@/features/rfq/schemas';
import type {
  PublicVendorAvailabilityItem,
  VendorCategoryItem,
  VendorServiceItem,
} from '@/features/vendors/queries';
import { useRouter } from '@/i18n/navigation';
import {
  getDistrictLabel,
  getDivisionLabel,
} from '@/lib/constants/bd-locations';
import {
  dhakaLocalDateTimeToIso,
  getRfqResponseDeadlineBounds,
  getRfqServiceDateWindow,
  isoToDhakaDateTimeParts,
} from '@/lib/utils/date';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';

export interface SendRfqEventOption {
  id: string;
  title: string;
  eventDate: string;
  eventEndDate: string | null;
  division: string;
  district: string;
  venueName: string | null;
  guestCount: number;
}

export interface SendRfqTargetVendor {
  id: string;
  businessName: string;
  primaryCategoryId?: string | null;
}

interface SendRfqSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  events: SendRfqEventOption[];
  defaultEventId?: string;
  vendor: SendRfqTargetVendor | null;
  categories: VendorCategoryItem[];
  quota: CompanyRfqQuotaSummary;
  initialServices?: VendorServiceItem[];
  initialAvailability?: PublicVendorAvailabilityItem[];
  onSent?: (rfqId: string) => void;
}

const NO_SERVICE_SENTINEL = '__NONE__';

function buildDefaultDeliveryLocation(
  event: SendRfqEventOption | undefined,
  locale: string
): string {
  if (!event) return '';
  const parts = [
    event.venueName?.trim() || '',
    getDistrictLabel(event.district, locale),
    getDivisionLabel(event.division, locale),
  ].filter(Boolean);
  return parts.join(', ');
}

function computeInitialDeadlineParts(defaultDate: string): {
  date: string;
  time: string;
} {
  if (!defaultDate) {
    return { date: '', time: '18:00' };
  }
  const bounds = getRfqResponseDeadlineBounds(defaultDate);
  const parts = isoToDhakaDateTimeParts(bounds.defaultIso);
  return parts ?? { date: '', time: '18:00' };
}

export function SendRfqSheet(props: SendRfqSheetProps) {
  const { open, onOpenChange, vendor } = props;
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        {open && vendor && (
          <SendRfqSheetForm
            key={`${vendor.id}-${props.defaultEventId ?? 'none'}`}
            {...props}
            vendor={vendor}
            onQuotaExceeded={() => setUpgradeOpen(true)}
          />
        )}
      </Sheet>

      <SubscriptionRequiredDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        role="company"
        reason="companyQuota"
      />
    </>
  );
}

function SendRfqSheetForm({
  onOpenChange,
  events,
  defaultEventId,
  vendor,
  categories,
  initialServices,
  initialAvailability,
  onSent,
  onQuotaExceeded,
}: SendRfqSheetProps & {
  vendor: SendRfqTargetVendor;
  onQuotaExceeded: () => void;
}) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('rfq.sendSheet');
  const msgs = useRfqValidationMessages();

  const initialEvent =
    events.find((e) => e.id === (defaultEventId ?? events[0]?.id)) ?? events[0];
  const initialDateWin = initialEvent
    ? getRfqServiceDateWindow(initialEvent.eventDate, initialEvent.eventEndDate)
    : null;
  const initialServiceDate = initialEvent
    ? initialDateWin && initialEvent.eventDate < initialDateWin.minDate
      ? initialDateWin.minDate
      : initialEvent.eventDate
    : '';
  const initialDeadline = computeInitialDeadlineParts(initialServiceDate);

  const [eventId, setEventId] = useState(initialEvent?.id ?? '');
  const selectedEvent =
    events.find((e) => e.id === eventId) ?? events[0];

  const [services, setServices] = useState<VendorServiceItem[]>(
    initialServices ?? []
  );
  const [availability, setAvailability] = useState<
    PublicVendorAvailabilityItem[]
  >(initialAvailability ?? []);
  const [loadedVendorId, setLoadedVendorId] = useState<string | null>(
    initialServices !== undefined && initialAvailability !== undefined
      ? vendor.id
      : null
  );
  const loadingVendorDetails = loadedVendorId !== vendor.id;

  const [vendorServiceId, setVendorServiceId] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>(
    vendor.primaryCategoryId ?? categories[0]?.id ?? ''
  );
  const [title, setTitle] = useState('');
  const [requirements, setRequirements] = useState('');
  const [serviceDate, setServiceDate] = useState(initialServiceDate);
  const [guestCount, setGuestCount] = useState(
    String(initialEvent?.guestCount ?? 100)
  );
  const [targetBudget, setTargetBudget] = useState('');
  const [deliveryLocation, setDeliveryLocation] = useState(() =>
    buildDefaultDeliveryLocation(initialEvent, locale)
  );
  const [deadlineDate, setDeadlineDate] = useState(initialDeadline.date);
  const [deadlineTime, setDeadlineTime] = useState(initialDeadline.time);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const serviceDateWindow = useMemo(
    () =>
      selectedEvent
        ? getRfqServiceDateWindow(
            selectedEvent.eventDate,
            selectedEvent.eventEndDate
          )
        : { minDate: '', maxDate: '', hasValidWindow: false },
    [selectedEvent]
  );

  useEffect(() => {
    if (initialServices !== undefined && initialAvailability !== undefined) {
      return;
    }
    let cancelled = false;
    void getVendorRfqTargetDetailsAction(vendor.id).then((res) => {
      if (cancelled) return;
      if (res.success) {
        setServices(res.data.services);
        setAvailability(res.data.availability);
      }
      setLoadedVendorId(vendor.id);
    });
    return () => {
      cancelled = true;
    };
  }, [vendor.id, initialServices, initialAvailability]);

  function handleEventChange(nextEventId: string) {
    setEventId(nextEventId);
    const evt = events.find((e) => e.id === nextEventId);
    if (!evt) return;
    const win = getRfqServiceDateWindow(evt.eventDate, evt.eventEndDate);
    const nextDate = evt.eventDate < win.minDate ? win.minDate : evt.eventDate;
    setServiceDate(nextDate);
    setGuestCount(String(evt.guestCount));
    setDeliveryLocation(buildDefaultDeliveryLocation(evt, locale));
    const bounds = getRfqResponseDeadlineBounds(nextDate);
    const parts = isoToDhakaDateTimeParts(bounds.defaultIso);
    if (parts) {
      setDeadlineDate(parts.date);
      setDeadlineTime(parts.time);
    }
  }

  function handleServiceDateChange(nextDate: string) {
    setServiceDate(nextDate);
    if (nextDate) {
      const bounds = getRfqResponseDeadlineBounds(nextDate);
      const parts = isoToDhakaDateTimeParts(bounds.defaultIso);
      if (parts) {
        setDeadlineDate(parts.date);
        setDeadlineTime(parts.time);
      }
    }
  }

  function handleVendorServiceChange(nextVal: string | null) {
    if (!nextVal || nextVal === NO_SERVICE_SENTINEL) {
      setVendorServiceId('');
      return;
    }
    setVendorServiceId(nextVal);
    const svc = services.find((s) => s.id === nextVal);
    if (svc) {
      setCategoryId(svc.categoryId);
      if (!title.trim()) {
        setTitle(`RFQ: ${svc.title}`.slice(0, 120));
      }
    }
  }

  const availOnDate = useMemo(() => {
    if (!serviceDate) return 'available';
    const match = availability.find((a) => a.availableDate === serviceDate);
    return match?.status ?? 'available';
  }, [availability, serviceDate]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const selectedService = services.find((s) => s.id === vendorServiceId);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!vendor) return;
    setErrorText(null);

    const deadlineIso = dhakaLocalDateTimeToIso(deadlineDate, deadlineTime);
    if (!deadlineIso) {
      setErrorText(msgs.responseDeadlineInvalid);
      return;
    }

    const parsed = createSendRfqSchema(msgs).safeParse({
      eventId,
      vendorId: vendor.id,
      vendorServiceId: vendorServiceId || null,
      categoryId,
      title,
      requirementsDescription: requirements,
      serviceDate,
      guestOrUnitCount: guestCount,
      targetBudget: targetBudget.trim() ? targetBudget.trim() : null,
      deliveryLocation,
      responseDeadline: deadlineIso,
    });

    if (!parsed.success) {
      setErrorText(parsed.error.issues[0]?.message ?? t('validationFailed'));
      return;
    }

    setIsPending(true);
    try {
      const res = await sendRfq(parsed.data);
      if (!res.success) {
        if (
          res.error.code === 'SUBSCRIPTION_REQUIRED' ||
          res.error.code === 'QUOTA_EXCEEDED'
        ) {
          onQuotaExceeded();
        }
        toast.error(res.error.message);
        setErrorText(res.error.message);
        return;
      }

      toast.success(t('sentToast'));
      onOpenChange(false);
      onSent?.(res.data.rfqId);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <SheetContent
      side="right"
      className="w-full overflow-y-auto sm:max-w-xl"
      data-testid="send-rfq-sheet"
    >
      <SheetHeader className="border-b border-border pb-4 text-left">
        <SheetTitle className="text-lg font-extrabold">
          {t('title', { vendor: vendor.businessName })}
        </SheetTitle>
        <SheetDescription>{t('description')}</SheetDescription>
      </SheetHeader>

          <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-5">
            <Alert className="border-primary/25 bg-primary/5">
              <InfoIcon className="size-4 text-primary" />
              <AlertDescription className="text-xs leading-relaxed">
                {t('privacyNotice')}
              </AlertDescription>
            </Alert>

            {events.length > 1 ? (
              <div className="space-y-1.5">
                <Label htmlFor="rfq-event-select">{t('eventLabel')}</Label>
                <Select
                  value={eventId}
                  onValueChange={(val) => {
                    if (val) handleEventChange(val);
                  }}
                >
                  <SelectTrigger
                    id="rfq-event-select"
                    data-testid="rfq-event-select"
                    className="min-h-11 w-full bg-background"
                  >
                    <SelectValue>
                      {selectedEvent?.title ?? t('selectEventPlaceholder')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {events.map((evt) => (
                      <SelectItem key={evt.id} value={evt.id} className="min-h-10">
                        {evt.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : selectedEvent ? (
              <div className="rounded-xl border border-border bg-muted/35 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-muted-foreground">
                  {t('eventLabel')}:{' '}
                </span>
                <span className="font-bold text-foreground">
                  {selectedEvent.title}
                </span>
              </div>
            ) : null}

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rfq-category-select">{t('categoryLabel')}</Label>
                <Select
                  value={categoryId}
                  onValueChange={(val) => {
                    if (val) {
                      setCategoryId(val);
                      if (
                        selectedService &&
                        selectedService.categoryId !== val
                      ) {
                        setVendorServiceId('');
                      }
                    }
                  }}
                >
                  <SelectTrigger
                    id="rfq-category-select"
                    data-testid="rfq-category-select"
                    className="min-h-11 w-full bg-background"
                  >
                    <SelectValue>
                      {selectedCategory
                        ? locale === 'bn'
                          ? selectedCategory.name_bn
                          : selectedCategory.name_en
                        : t('selectCategoryPlaceholder')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id} className="min-h-10">
                        {locale === 'bn' ? cat.name_bn : cat.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rfq-service-select">{t('serviceLabel')}</Label>
                <Select
                  value={vendorServiceId || NO_SERVICE_SENTINEL}
                  disabled={loadingVendorDetails}
                  onValueChange={handleVendorServiceChange}
                >
                  <SelectTrigger
                    id="rfq-service-select"
                    data-testid="rfq-service-select"
                    className="min-h-11 w-full bg-background"
                  >
                    <SelectValue>
                      {selectedService
                        ? selectedService.title
                        : t('anyServiceOption')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SERVICE_SENTINEL} className="min-h-10">
                      {t('anyServiceOption')}
                    </SelectItem>
                    {services.map((svc) => (
                      <SelectItem key={svc.id} value={svc.id} className="min-h-10">
                        {svc.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rfq-title">{t('titleLabel')}</Label>
              <Input
                id="rfq-title"
                data-testid="rfq-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                placeholder={t('titlePlaceholder')}
                className="min-h-11"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rfq-requirements">{t('requirementsLabel')}</Label>
              <Textarea
                id="rfq-requirements"
                data-testid="rfq-requirements-input"
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
                maxLength={3000}
                rows={4}
                placeholder={t('requirementsPlaceholder')}
              />
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rfq-service-date">{t('serviceDateLabel')}</Label>
                <Input
                  id="rfq-service-date"
                  data-testid="rfq-service-date-input"
                  type="date"
                  min={serviceDateWindow.minDate}
                  max={serviceDateWindow.maxDate}
                  value={serviceDate}
                  onChange={(e) => handleServiceDateChange(e.target.value)}
                  className="min-h-11 font-mono"
                />
                <p
                  data-testid="rfq-availability-hint"
                  className="flex items-center gap-1.5 text-xs font-medium"
                >
                  {availOnDate === 'blocked' || availOnDate === 'booked' ? (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <AlertTriangleIcon className="size-3.5" />
                      <span>{t('availabilityBlocked')}</span>
                    </span>
                  ) : availOnDate === 'tentative' ? (
                    <span className="inline-flex items-center gap-1 text-accent-foreground">
                      <ClockIcon className="size-3.5 text-marigold" />
                      <span>{t('availabilityTentative')}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2Icon className="size-3.5" />
                      <span>{t('availabilityOpen')}</span>
                    </span>
                  )}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rfq-guest-count">{t('guestCountLabel')}</Label>
                <Input
                  id="rfq-guest-count"
                  data-testid="rfq-guest-count-input"
                  type="number"
                  min="1"
                  max="100000"
                  step="1"
                  value={guestCount}
                  onChange={(e) => setGuestCount(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rfq-target-budget">
                  {t('targetBudgetLabel')}
                </Label>
                <Input
                  id="rfq-target-budget"
                  data-testid="rfq-target-budget-input"
                  type="number"
                  min="1"
                  step="0.01"
                  value={targetBudget}
                  onChange={(e) => setTargetBudget(e.target.value)}
                  placeholder={t('targetBudgetPlaceholder')}
                  className="min-h-11 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rfq-delivery-location">
                  {t('deliveryLocationLabel')}
                </Label>
                <Input
                  id="rfq-delivery-location"
                  data-testid="rfq-delivery-location-input"
                  value={deliveryLocation}
                  onChange={(e) => setDeliveryLocation(e.target.value)}
                  maxLength={300}
                  placeholder={t('deliveryLocationPlaceholder')}
                  className="min-h-11"
                />
                <p className="text-[11px] text-muted-foreground">
                  {t('deliveryLocationHint')}
                </p>
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rfq-deadline-date">
                  {t('deadlineDateLabel')}
                </Label>
                <Input
                  id="rfq-deadline-date"
                  type="date"
                  value={deadlineDate}
                  onChange={(e) => setDeadlineDate(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rfq-deadline-time">
                  {t('deadlineTimeLabel')}
                </Label>
                <Input
                  id="rfq-deadline-time"
                  type="time"
                  value={deadlineTime}
                  onChange={(e) => setDeadlineTime(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
            </div>

            {errorText && (
              <p className="text-xs font-medium text-destructive">{errorText}</p>
            )}

            <div className="flex flex-wrap justify-end gap-2.5 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={isPending}
                onClick={() => onOpenChange(false)}
                className="min-h-11 px-4"
              >
                {t('cancelButton')}
              </Button>
              <Button
                type="submit"
                disabled={
                  isPending ||
                  availOnDate === 'blocked' ||
                  availOnDate === 'booked'
                }
                data-testid="submit-send-rfq-btn"
                className="min-h-11 gap-1.5 px-5 font-semibold"
              >
                {isPending ? (
                  <Loader2Icon className="size-4 animate-spin" />
                ) : (
                  <SendIcon className="size-4" />
                )}
                <span>{t('submitButton')}</span>
              </Button>
            </div>
          </form>
        </SheetContent>
  );
}
