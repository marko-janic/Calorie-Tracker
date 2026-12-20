import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from './fixtures';

const CODE = '5449000000996';
const OFF_ANSWER = readFileSync(path.join(__dirname, '..', 'src', 'domain', '__fixtures__', 'off', `${CODE}.json`), 'utf-8');

test('barcode, scan screen with the typed number', async ({ app, page }) => {
  await app.open('/entry/scan');
  // Paper's label is not an accessible label of the input, and this screen has one text field
  await expect(page.getByRole('textbox')).toBeVisible();
  await expect(page).toHaveScreenshot('scan.png');
});

test('barcode, scan result', async ({ app, page }) => {
  // The only network call of the visual tests: the Open Food Facts lookup
  await page.route(`https://world.openfoodfacts.org/api/v3/product/${CODE}.json*`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' },
      body: OFF_ANSWER
    })
  );
  await app.open('/entry/scan');
  await page.getByRole('textbox').fill(CODE);
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText('Filled in from Open Food Facts', { exact: false })).toBeVisible();
  await expect(page).toHaveScreenshot('scan-result.png');
});
