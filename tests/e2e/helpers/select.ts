import { expect, type Page } from '@playwright/test';

export async function selectComboboxOption(
  page: Page,
  label: string | RegExp,
  optionText: string
): Promise<void> {
  const trigger = page.getByLabel(label);
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();

  const option = page.getByRole('option', { name: optionText, exact: true });
  await expect(option).toBeVisible();
  await option.click();
}
