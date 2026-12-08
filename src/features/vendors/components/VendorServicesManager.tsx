'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { AlertTriangleIcon, PackagePlusIcon, PlusIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  archiveVendorService,
  setVendorServiceActive,
} from '@/features/vendors/actions';
import { FairUseMeter } from '@/features/subscriptions/components/FairUseMeter';
import { SubscriptionRequiredDialog } from '@/features/subscriptions/components/SubscriptionRequiredDialog';
import { VendorServiceCard } from '@/features/vendors/components/VendorServiceCard';
import { VendorServiceForm } from '@/features/vendors/components/VendorServiceForm';
import type {
  VendorCategoryItem,
  VendorServiceItem,
  VendorWorkspaceContext,
} from '@/features/vendors/queries';
import { VENDOR_SERVICE_MAX_NON_DELETED } from '@/features/vendors/schemas';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

interface VendorServicesManagerProps {
  userId: string;
  context: VendorWorkspaceContext;
  services: VendorServiceItem[];
  activeCount: number;
  totalCount: number;
  isOverCap: boolean;
  categories: VendorCategoryItem[];
}

export function VendorServicesManager({
  userId,
  context,
  services,
  activeCount,
  totalCount,
  isOverCap,
  categories,
}: VendorServicesManagerProps) {
  const router = useRouter();
  const t = useTranslations('vendors.servicesPage');

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingService, setEditingService] =
    useState<VendorServiceItem | null>(null);
  const [limitDialogOpen, setLimitDialogOpen] = useState(false);
  const [busyServiceId, setBusyServiceId] = useState<string | null>(null);

  const isSuspended = context.verificationStatus === 'suspended';
  const atStorageGuardCap = totalCount >= VENDOR_SERVICE_MAX_NON_DELETED;

  function openCreateSheet() {
    setEditingService(null);
    setSheetOpen(true);
  }

  function openEditSheet(svc: VendorServiceItem) {
    setEditingService(svc);
    setSheetOpen(true);
  }

  async function handleToggleActive(
    svc: VendorServiceItem,
    nextActive: boolean
  ) {
    setBusyServiceId(svc.id);
    try {
      const res = await setVendorServiceActive({
        serviceId: svc.id,
        isActive: nextActive,
      });

      if (!res.success) {
        if (res.error.code === 'SERVICE_LIMIT_REACHED') {
          setLimitDialogOpen(true);
          toast.error(res.error.message);
        } else {
          toast.error(res.error.message);
        }
        return;
      }

      toast.success(
        nextActive ? t('activatedToast') : t('deactivatedToast')
      );
      router.refresh();
    } finally {
      setBusyServiceId(null);
    }
  }

  async function handleArchive(svc: VendorServiceItem) {
    setBusyServiceId(svc.id);
    try {
      const res = await archiveVendorService({ serviceId: svc.id });
      if (!res.success) {
        toast.error(res.error.message);
        return;
      }
      toast.success(t('archivedToast'));
      router.refresh();
    } finally {
      setBusyServiceId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <Button
          type="button"
          onClick={openCreateSheet}
          disabled={isSuspended || atStorageGuardCap}
          className="min-h-11 w-full gap-2 px-5 text-sm font-semibold sm:w-auto"
        >
          <PlusIcon className="size-4" />
          <span>{t('newServiceCta')}</span>
        </Button>
      </div>

      <FairUseMeter
        kind="services"
        planNameEn={context.activePlan.nameEn}
        planNameBn={context.activePlan.nameBn}
        isPaid={context.isPaid}
        canTransact={context.canTransact}
        currentPeriodEnd={context.currentPeriodEnd}
        used={activeCount}
        limit={context.activePlan.maxActiveServices}
        onUpgradeClick={() => setLimitDialogOpen(true)}
      />

      {isOverCap && context.activePlan.maxActiveServices !== null && (
        <Alert variant="warning" data-testid="vendor-over-cap-warning">
          <AlertTriangleIcon className="size-4" />
          <AlertTitle>{t('overCapTitle')}</AlertTitle>
          <AlertDescription>
            {t('overCapBody', {
              active: activeCount,
              limit: context.activePlan.maxActiveServices,
            })}
          </AlertDescription>
        </Alert>
      )}

      {atStorageGuardCap && (
        <Alert variant="warning">
          <AlertTriangleIcon className="size-4" />
          <AlertTitle>{t('maxTotalServicesTitle')}</AlertTitle>
          <AlertDescription>
            {t('maxTotalServicesBody', {
              max: VENDOR_SERVICE_MAX_NON_DELETED,
            })}
          </AlertDescription>
        </Alert>
      )}

      {services.length === 0 ? (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <PackagePlusIcon className="size-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground sm:text-lg">
                {t('emptyTitle')}
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {t('emptyBody')}
              </p>
            </div>
            <Button
              type="button"
              onClick={openCreateSheet}
              disabled={isSuspended}
              className="mt-2 min-h-11 gap-2 px-5 text-sm font-semibold"
            >
              <PlusIcon className="size-4" />
              <span>{t('emptyCta')}</span>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {services.map((service) => (
            <VendorServiceCard
              key={service.id}
              service={service}
              isBusy={busyServiceId === service.id}
              onEdit={openEditSheet}
              onToggleActive={handleToggleActive}
              onArchive={handleArchive}
            />
          ))}
        </div>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-xl"
        >
          <SheetHeader className="border-b border-border pb-3">
            <SheetTitle>
              {editingService ? t('editSheetTitle') : t('createSheetTitle')}
            </SheetTitle>
            <SheetDescription>
              {editingService ? t('editSheetDesc') : t('createSheetDesc')}
            </SheetDescription>
          </SheetHeader>

          <div className="p-4">
            <VendorServiceForm
              key={editingService?.id ?? 'new-service'}
              userId={userId}
              categories={categories}
              maxImagesPerService={context.activePlan.maxPortfolioImages}
              initialService={editingService}
              onSuccess={() => {
                setSheetOpen(false);
                setEditingService(null);
                router.refresh();
              }}
              onServiceLimitReached={() => {
                setLimitDialogOpen(true);
              }}
              onCancel={() => {
                setSheetOpen(false);
                setEditingService(null);
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      <SubscriptionRequiredDialog
        open={limitDialogOpen}
        onOpenChange={setLimitDialogOpen}
        role="vendor"
        reason="vendorServiceLimit"
      />
    </div>
  );
}
