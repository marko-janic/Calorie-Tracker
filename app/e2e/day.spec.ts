import { DUMMY_ENTRIES, DUMMY_PROFILE } from './data';
import { expect, test } from './fixtures';

test('day view, empty', async ({ app, page }) => {
  await app.open('/');
  await expect(page.getByText('Nothing logged on this day.')).toBeVisible();
  await expect(page).toHaveScreenshot('day-empty.png');
});

test('day view, filled', async ({ app, page }) => {
  await app.open('/');
  await app.seed(DUMMY_ENTRIES, DUMMY_PROFILE);
  await expect(page.getByText('Salmon with rice')).toBeVisible();
  await expect(page).toHaveScreenshot('day-filled.png');
});
