import { expect, test } from './fixtures';

test('manual entry, empty form', async ({ app, page }) => {
  await app.open('/entry/new');
  await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
  await expect(page).toHaveScreenshot('entry-empty.png');
});

test('manual entry, validation errors', async ({ app, page }) => {
  await app.open('/entry/new');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Required').first()).toBeVisible();
  await expect(page).toHaveScreenshot('entry-errors.png');
});
