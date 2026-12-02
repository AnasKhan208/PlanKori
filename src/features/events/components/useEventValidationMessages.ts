'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { EventValidationMessages } from '@/features/events/schemas';

export function useEventValidationMessages(): EventValidationMessages {
  const t = useTranslations('events.validation');

  return useMemo(
    () => ({
      categoryRequired: t('categoryRequired'),
      titleMin: t('titleMin'),
      titleMax: t('titleMax'),
      descriptionMin: t('descriptionMin'),
      descriptionMax: t('descriptionMax'),
      eventDateInvalid: t('eventDateInvalid'),
      eventDateFuture: t('eventDateFuture'),
      eventEndDateInvalid: t('eventEndDateInvalid'),
      eventEndDateOrder: t('eventEndDateOrder'),
      startTimeInvalid: t('startTimeInvalid'),
      divisionRequired: t('divisionRequired'),
      districtRequired: t('districtRequired'),
      districtMismatch: t('districtMismatch'),
      venueNameMax: t('venueNameMax'),
      addressLineMax: t('addressLineMax'),
      guestCountMin: t('guestCountMin'),
      guestCountMax: t('guestCountMax'),
      budgetMinInvalid: t('budgetMinInvalid'),
      budgetMaxInvalid: t('budgetMaxInvalid'),
      budgetDecimals: t('budgetDecimals'),
      budgetOrder: t('budgetOrder'),
      biddingDeadlineInvalid: t('biddingDeadlineInvalid'),
      biddingDeadlineFuture: t('biddingDeadlineFuture'),
      biddingDeadlineBeforeEvent: t('biddingDeadlineBeforeEvent'),
      cancelReasonMin: t('cancelReasonMin'),
      cancelReasonMax: t('cancelReasonMax'),
    }),
    [t]
  );
}
