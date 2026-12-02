'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { BidValidationMessages } from '@/features/bidding/schemas';

export function useBidValidationMessages(): BidValidationMessages {
  const t = useTranslations('bidding.validation');

  return useMemo(
    () => ({
      proposedAmountInvalid: t('proposedAmountInvalid'),
      proposedAmountDecimals: t('proposedAmountDecimals'),
      coverLetterMin: t('coverLetterMin'),
      coverLetterMax: t('coverLetterMax'),
      packageMinItems: t('packageMinItems'),
      packageMaxItems: t('packageMaxItems'),
      packageSizeExceeded: t('packageSizeExceeded'),
      packageItemTitleMin: t('packageItemTitleMin'),
      packageItemTitleMax: t('packageItemTitleMax'),
      packageItemDescMax: t('packageItemDescMax'),
      packageItemQtyInvalid: t('packageItemQtyInvalid'),
      packageItemUnitPriceInvalid: t('packageItemUnitPriceInvalid'),
      packageItemUnitPriceDecimals: t('packageItemUnitPriceDecimals'),
      timelineMaxItems: t('timelineMaxItems'),
      timelineSizeExceeded: t('timelineSizeExceeded'),
      timelineTitleMin: t('timelineTitleMin'),
      timelineTitleMax: t('timelineTitleMax'),
      timelineDueDateInvalid: t('timelineDueDateInvalid'),
      timelineNotesMax: t('timelineNotesMax'),
      validUntilInvalid: t('validUntilInvalid'),
      validUntilBounds: t('validUntilBounds'),
    }),
    [t]
  );
}
