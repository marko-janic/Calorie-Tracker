import type { Locator, Page, Route } from '@playwright/test';

import { AI_ANSWER } from './data';
import { expect, test } from './fixtures';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** A 1x1 PNG. The picker re-encodes it to JPEG, like any phone photo. */
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64'
);

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS'
};

/** Stores a key on the device the way the AI settings do (the web backend is localStorage). */
async function setUpKey(page: Page, extra: Record<string, string> = {}) {
  const values = { 'kcal.ai.key.openai': 'sk-test-0123456789', 'kcal.ai.haskey.openai': '1', 'kcal.ai.ack.openai': '1', ...extra };
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  }, values);
}

/** Stands in for the OpenAI API. The handler decides what each request gets; requests are recorded. */
async function mockOpenAI(page: Page, handler: (route: Route, body: any) => Promise<void> | void) {
  const requests: any[] = [];
  await page.route('https://api.openai.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    const body = JSON.parse(route.request().postData() ?? '{}');
    requests.push(body);
    await handler(route, body);
  });
  return requests;
}

const reply = (route: Route, text: string) =>
  route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: text } }] }) });

const fail = (route: Route, status: number, message: string) =>
  route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify({ error: { message } }) });

async function attachPhoto(page: Page) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose photos' }).click();
  await (await chooser).setFiles({ name: 'meal.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByLabel('Remove photo 1')).toBeVisible();
}

const description = (page: Page) => page.getByRole('textbox').first();

test('without a key the import screen is unchanged, with a hint and no photos', async ({ app, page }) => {
  await app.open('/import');

  await expect(page.getByText('Set up AI import')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy prompt', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose photos' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask AI' })).toHaveCount(0);
});

test('with a key, Ask AI fills the editable preview and the manual flow is collapsed', async ({ app, page }) => {
  await setUpKey(page);
  const requests = await mockOpenAI(page, (route) => reply(route, AI_ANSWER));
  await app.open('/import');
  await expect(page.getByRole('button', { name: 'Copy prompt', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask AI' })).toBeDisabled();

  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();

  await expect(page.getByText('Item 2')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].messages[0].content).toContain('yogurt with honey and a banana');
  await expect(page.getByRole('button', { name: 'Save all' })).toBeVisible();
});

test('a photo alone is enough, and it is sent to the provider', async ({ app, page }) => {
  await setUpKey(page);
  const requests = await mockOpenAI(page, (route) => reply(route, AI_ANSWER));
  await app.open('/import');

  await attachPhoto(page);
  await expect(page.getByText(/^~\d+ KB$/)).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI' }).click();

  await expect(page.getByText('Item 1')).toBeVisible();
  const content = requests[0].messages[0].content;
  expect(content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  // Photos are dropped once the AI has answered
  await expect(page.getByLabel('Remove photo 1')).toHaveCount(0);
});

test('a model that cannot read photos ignores them and blocks a photo-only request', async ({ app, page }) => {
  await setUpKey(page, { 'kcal.ai.model.openai': 'gpt-3.5-turbo' });
  await app.open('/import');

  await attachPhoto(page);

  await expect(page.getByText(/cannot read photos, so they will be ignored/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask AI' })).toBeDisabled();
});

/** Two clicks in the same task, before React can re-render and disable the button. */
const doubleTap = (button: Locator) =>
  button.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });

test('tapping Ask AI twice at once sends a single request', async ({ app, page }) => {
  await setUpKey(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const requests = await mockOpenAI(page, async (route) => {
    await gate;
    await reply(route, AI_ANSWER);
  });
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');

  await doubleTap(page.getByRole('button', { name: 'Ask AI' }));
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  // Gives a wrongly started second request time to reach the network
  await page.waitForTimeout(300);
  release();

  await expect(page.getByText('Item 2')).toBeVisible();
  expect(requests).toHaveLength(1);
});

test('tapping Adjust twice at once sends a single request', async ({ app, page }) => {
  await setUpKey(page);
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const requests = await mockOpenAI(page, async (route) => {
    if (++calls > 1) {
      await gate;
    }
    await reply(route, AI_ANSWER);
  });
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();
  await page.getByPlaceholder(/much less salmon/).fill('less honey');

  await doubleTap(page.getByRole('button', { name: 'Adjust' }));
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.waitForTimeout(300);
  release();

  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  expect(requests).toHaveLength(2);
});

test('Cancel stops a running request without an error', async ({ app, page }) => {
  await setUpKey(page);
  await mockOpenAI(page, () => new Promise(() => {}));
  await app.open('/import');

  await description(page).fill('porridge');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('button', { name: 'Ask AI' })).toBeEnabled();
  await expect(page.getByText(/rejected|offline|stopped/)).toHaveCount(0);
});

test('an error offers to copy the prompt and drops into the manual flow', async ({ app, page }) => {
  await setUpKey(page);
  await mockOpenAI(page, (route) => fail(route, 401, 'Incorrect API key provided: sk-test-0123456789'));
  await app.open('/import');

  await description(page).fill('porridge');
  await page.getByRole('button', { name: 'Ask AI' }).click();

  await expect(page.getByText('OpenAI rejected the API key.')).toBeVisible();
  await expect(page.getByText('sk-test-0123456789')).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy prompt instead' }).click();
  await expect(page.getByRole('button', { name: 'Copy prompt', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('What I ate:\nporridge');
});

test('an unparseable reply shows the raw reply and Retry works', async ({ app, page }) => {
  await setUpKey(page);
  let calls = 0;
  await mockOpenAI(page, (route) => reply(route, ++calls === 1 ? 'I could not format this as JSON' : AI_ANSWER));
  await app.open('/import');

  await description(page).fill('porridge');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText('I could not format this as JSON')).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();

  await expect(page.getByText('Item 2')).toBeVisible();
});

test('a reply without food keeps the photos and offers to edit the description', async ({ app, page }) => {
  await setUpKey(page);
  await mockOpenAI(page, (route) => reply(route, JSON.stringify({ schemaVersion: 1, items: [] })));
  await app.open('/import');

  await attachPhoto(page);
  await page.getByRole('button', { name: 'Ask AI' }).click();

  await expect(page.getByText('The AI found no food in your input.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit description' })).toBeVisible();
  await expect(page.getByLabel('Remove photo 1')).toBeVisible();
});

test('a correction is sent with the current numbers and replaces the preview, and Undo brings the old one back', async ({ app, page }) => {
  await setUpKey(page);
  const corrected = JSON.stringify({ schemaVersion: 1, items: [{ name: 'Greek yogurt with honey', kcal: 120, protein_g: 7, carbs_g: 14, fat_g: 4 }] });
  let calls = 0;
  const requests = await mockOpenAI(page, (route) => reply(route, ++calls === 1 ? AI_ANSWER : corrected));
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Adjust' })).toBeDisabled();
  await page.getByPlaceholder(/much less salmon/).fill('There was no banana and only half the yogurt');
  await page.getByRole('button', { name: 'Adjust' }).click();

  await expect(page.getByText('Item 2')).toHaveCount(0);
  expect(requests).toHaveLength(2);
  const prompt: string = requests[1].messages[0].content;
  expect(prompt).toContain('"name": "Banana"');
  expect(prompt).toContain('Correction from the user:\nThere was no banana and only half the yogurt');
  await page.getByRole('button', { name: 'Undo last adjustment' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();
});

test('a failed correction keeps the preview and offers to copy the prompt instead', async ({ app, page }) => {
  await setUpKey(page);
  let calls = 0;
  await mockOpenAI(page, (route) => (++calls === 1 ? reply(route, AI_ANSWER) : fail(route, 429, 'Rate limit reached')));
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();

  await page.getByPlaceholder(/much less salmon/).fill('less honey');
  await page.getByRole('button', { name: 'Adjust' }).click();

  await expect(page.getByText(/quota or rate limit/)).toBeVisible();
  await expect(page.getByText('Item 2')).toBeVisible();
  await page.getByRole('button', { name: 'Copy prompt instead' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Correction from the user:\nless honey');
});
