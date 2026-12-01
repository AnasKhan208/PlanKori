'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { ProfileValidationMessages } from '@/features/profiles/schemas';

export function useProfileValidationMessages(): ProfileValidationMessages {
  const t = useTranslations('profiles.validation');

  return useMemo(
    () => ({
      fullNameMin: t('fullNameMin'),
      fullNameMax: t('fullNameMax'),
      phoneInvalid: t('phoneInvalid'),
      divisionRequired: t('divisionRequired'),
      districtRequired: t('districtRequired'),
      districtMismatch: t('districtMismatch'),
      companyNameMin: t('companyNameMin'),
      companyNameMax: t('companyNameMax'),
      businessNameMin: t('businessNameMin'),
      businessNameMax: t('businessNameMax'),
      slugMin: t('slugMin'),
      slugMax: t('slugMax'),
      slugFormat: t('slugFormat'),
      slugReserved: t('slugReserved'),
      categoryRequired: t('categoryRequired'),
      taglineMax: t('taglineMax'),
      descriptionMax: t('descriptionMax'),
      addressMax: t('addressMax'),
      establishedYearRange: t('establishedYearRange'),
      teamSizeRange: t('teamSizeRange'),
      serviceAreasMin: t('serviceAreasMin'),
      serviceAreasInvalid: t('serviceAreasInvalid'),
      licenseMax: t('licenseMax'),
      tinMax: t('tinMax'),
      imageUrlInvalid: t('imageUrlInvalid'),
      rejectReasonRequired: t('rejectReasonRequired'),
      rejectReasonMax: t('rejectReasonMax'),
    }),
    [t]
  );
}
