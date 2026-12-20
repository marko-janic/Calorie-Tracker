import { AI_ANSWER } from './data';
import { expect, test } from './fixtures';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('AI import, empty', async ({ app, page }) => {
  await app.open('/import');
  await expect(page.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  await expect(page).toHaveScreenshot('import-empty.png');
});

test('AI import, pasted answer with preview', async ({ app, page }) => {
  await app.open('/import');
  // The real paste flow: the answer is on the clipboard and pasted into the field
  await page.evaluate((answer) => navigator.clipboard.writeText(answer), AI_ANSWER);
  // Paper's label is not an accessible label of the input: the answer is the second text field
  await page.getByRole('textbox').nth(1).click();
  await page.keyboard.press('ControlOrMeta+V');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();
  await expect(page).toHaveScreenshot('import-preview.png');
});
