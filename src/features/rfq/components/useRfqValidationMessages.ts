'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { RfqValidationMessages } from '@/features/rfq/schemas';

export function useRfqValidationMessages(): RfqValidationMessages {
  const t = useTranslations('rfq.validation');
  return useMemo(
    () => ({
      eventRequired: t('eventRequired'),
      vendorRequired: t('vendorRequired'),
      categoryRequired: t('categoryRequired'),
      titleMin: t('titleMin'),
      titleMax: t('titleMax'),
      requirementsMin: t('requirementsMin'),
      requirementsMax: t('requirementsMax'),
      serviceDateInvalid: t('serviceDateInvalid'),
      guestCountInvalid: t('guestCountInvalid'),
      targetBudgetInvalid: t('targetBudgetInvalid'),
      targetBudgetDecimals: t('targetBudgetDecimals'),
      deliveryLocationMin: t('deliveryLocationMin'),
      deliveryLocationMax: t('deliveryLocationMax'),
      responseDeadlineInvalid: t('responseDeadlineInvalid'),
      responseDeadlineBounds: t('responseDeadlineBounds'),
      noteMax300: t('noteMax300'),
      noteMax1000: t('noteMax1000'),
      quotedAmountInvalid: t('quotedAmountInvalid'),
      quotedAmountDecimals: t('quotedAmountDecimals'),
      quotedAmountMismatch: t('quotedAmountMismatch'),
      lineItemsMin: t('lineItemsMin'),
      lineItemsMax: t('lineItemsMax'),
      lineItemsSizeExceeded: t('lineItemsSizeExceeded'),
      lineItemTitleMin: t('lineItemTitleMin'),
      lineItemTitleMax: t('lineItemTitleMax'),
      lineItemDescMax: t('lineItemDescMax'),
      lineItemQtyInvalid: t('lineItemQtyInvalid'),
      lineItemUnitPriceInvalid: t('lineItemUnitPriceInvalid'),
      lineItemUnitPriceDecimals: t('lineItemUnitPriceDecimals'),
      inclusionsMax: t('inclusionsMax'),
      exclusionsMax: t('exclusionsMax'),
      termsMax: t('termsMax'),
      validUntilInvalid: t('validUntilInvalid'),
      validUntilBounds: t('validUntilBounds'),
      counterAmountInvalid: t('counterAmountInvalid'),
      counterAmountDecimals: t('counterAmountDecimals'),
    }),
    [t]
  );
}
