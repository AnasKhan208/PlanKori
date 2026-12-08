'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { Loader2Icon, SendIcon, StoreIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { searchVendorsForRfqAction } from '@/features/rfq/actions';
import {
  SendRfqSheet,
  type SendRfqEventOption,
  type SendRfqTargetVendor,
} from '@/features/rfq/components/SendRfqSheet';
import type { CompanyRfqQuotaSummary } from '@/features/rfq/queries';
import { VendorCard } from '@/features/vendors/components/VendorCard';
import { VendorDirectoryFilters } from '@/features/vendors/components/VendorDirectoryFilters';
import type {
  PublicVendorDirectoryResult,
  VendorCategoryItem,
} from '@/features/vendors/queries';
import {
  parseVendorDirectorySearchParams,
  type ParsedVendorDirectorySearchParams,
} from '@/features/vendors/schemas';
import {
  AVAILABILITY_MAX_WINDOW_DAYS,
  getDhakaDateWindow,
} from '@/lib/utils/date';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

interface VendorDirectoryPickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event: SendRfqEventOption;
  categories: VendorCategoryItem[];
  quota: CompanyRfqQuotaSummary;
}

export function VendorDirectoryPickerSheet({
  open,
  onOpenChange,
  event,
  categories,
  quota,
}: VendorDirectoryPickerSheetProps) {
  const t = useTranslations('rfq.vendorPicker');
  const [isLoading, startLoading] = useTransition();
  const [directoryResult, setDirectoryResult] =
    useState<PublicVendorDirectoryResult | null>(null);
  const [selectedVendor, setSelectedVendor] =
    useState<SendRfqTargetVendor | null>(null);
  const [sendSheetOpen, setSendSheetOpen] = useState(false);

  const availWindow = getDhakaDateWindow(AVAILABILITY_MAX_WINDOW_DAYS);
  const initialDate =
    event.eventDate >= availWindow.start && event.eventDate <= availWindow.end
      ? event.eventDate
      : '';

  const initialFilters: ParsedVendorDirectorySearchParams =
    parseVendorDirectorySearchParams({
      date: initialDate || undefined,
    });

  const runSearch = useCallback(
    (filters: {
      q?: string;
      category?: string;
      division?: string;
      district?: string;
      priceMin?: string;
      priceMax?: string;
      pricingUnit?: string;
      minRating?: string;
      date?: string;
      sort?: string;
    }) => {
      startLoading(async () => {
        const res = await searchVendorsForRfqAction(filters);
        if (res.success) {
          setDirectoryResult(res.data);
        } else {
          toast.error(res.error.message);
        }
      });
    },
    []
  );

  useEffect(() => {
    if (open) {
      runSearch({ date: initialDate || undefined });
    }
  }, [open, initialDate, runSearch]);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-4xl"
          data-testid="vendor-directory-picker-sheet"
        >
          <SheetHeader className="border-b border-border pb-4 text-left">
            <SheetTitle className="text-lg font-extrabold">
              {t('title')}
            </SheetTitle>
            <SheetDescription>
              {t('description', { event: event.title })}
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 p-4 sm:p-5">
            <VendorDirectoryFilters
              initialFilters={initialFilters}
              categories={categories}
              minDate={availWindow.start}
              maxDate={availWindow.end}
              externalPending={isLoading}
              onApplyFilters={(filters) => runSearch(filters)}
              onResetFilters={() => runSearch({})}
            />

            {isLoading && !directoryResult ? (
              <div className="flex items-center justify-center py-12 text-muted-foreground">
                <Loader2Icon className="mr-2 size-5 animate-spin text-primary" />
                <span className="text-sm">{t('loading')}</span>
              </div>
            ) : !directoryResult || directoryResult.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-muted/20 p-8 text-center">
                <StoreIcon className="size-8 text-muted-foreground" />
                <p className="text-sm font-bold text-foreground">
                  {t('emptyTitle')}
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  {t('emptyBody')}
                </p>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {directoryResult.items.map((vendor) => (
                  <VendorCard
                    key={vendor.id}
                    vendor={vendor}
                    footerSlot={
                      <div className="space-y-1.5">
                        <Button
                          type="button"
                          disabled={!vendor.acceptsRfqs}
                          data-testid={`picker-send-rfq-${vendor.slug}`}
                          onClick={() => {
                            setSelectedVendor({
                              id: vendor.id,
                              businessName: vendor.businessName,
                              primaryCategoryId: vendor.primaryCategoryId,
                            });
                            setSendSheetOpen(true);
                          }}
                          className="min-h-11 w-full gap-1.5 text-sm font-semibold"
                        >
                          <SendIcon className="size-4" />
                          <span>{t('sendRfqButton')}</span>
                        </Button>
                        {!vendor.acceptsRfqs && (
                          <p
                            data-testid={`picker-vendor-not-accepting-${vendor.slug}`}
                            className="text-center text-xs text-muted-foreground"
                          >
                            {t('vendorNotAcceptingNote')}
                          </p>
                        )}
                      </div>
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <SendRfqSheet
        open={sendSheetOpen}
        onOpenChange={setSendSheetOpen}
        events={[event]}
        defaultEventId={event.id}
        vendor={selectedVendor}
        categories={categories}
        quota={quota}
        onSent={() => {
          setSendSheetOpen(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
