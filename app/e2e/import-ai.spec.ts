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

test('a pasted answer without food says so instead of showing an empty preview', async ({ app, page }) => {
  await app.open('/import');
  await page.getByRole('textbox').nth(1).fill(JSON.stringify({ schemaVersion: 1, items: [] }));

  await page.getByRole('button', { name: 'Check', exact: true }).click();

  await expect(page.getByText('The AI found no food in your input.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save all' })).toHaveCount(0);
});

test('a failed key removal is reported, and the key can still be removed', async ({ app, page }) => {
  await setUpKey(page);
  await page.addInitScript(() => {
    const removeItem = Storage.prototype.removeItem;
    let failed = false;
    Storage.prototype.removeItem = function (key: string) {
      if (key === 'kcal.ai.key.openai' && !failed) {
        failed = true;
        throw new Error('Could not delete the value');
      }
      return removeItem.call(this, key);
    };
  });
  await app.open('/settings/ai');

  await page.getByRole('button', { name: 'Remove key' }).click();
  await expect(page.getByText(/Couldn't remove the key/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove key' }).click();

  await expect(page.getByRole('button', { name: 'Remove key' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('kcal.ai.key.openai'))).toBeNull();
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

test('a correction includes the quantity, and Undo brings the quantity back', async ({ app, page }) => {
  await setUpKey(page);
  const requests = await mockOpenAI(page, (route) => reply(route, AI_ANSWER));
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  // The text fields in order: the description, then name, kcal and quantity of item 1
  const quantity = page.getByRole('textbox').nth(3);
  await expect(quantity).toHaveValue('1');
  await quantity.fill('2');
  await expect(page.getByText('= 420 kcal')).toBeVisible();

  await page.getByPlaceholder(/much less salmon/).fill('the banana was small');
  await page.getByRole('button', { name: 'Adjust' }).click();

  await expect(page.getByRole('button', { name: 'Undo last adjustment' })).toBeVisible();
  const prompt: string = requests[1].messages[0].content;
  const sent = JSON.parse(prompt.split('Current estimate (the user may have edited the numbers):\n')[1].split('\n\nCorrection from the user:')[0]);
  // The whole amount of the changed item, and the other one as it was
  expect(sent.items[0]).toMatchObject({ kcal: 420, protein_g: 24, carbs_g: 48, fat_g: 14, portionSize: 400 });
  expect(sent.items[1]).toMatchObject({ kcal: 105, protein_g: 1.3, portionSize: null });
  await page.getByRole('button', { name: 'Undo last adjustment' }).click();
  await expect(quantity).toHaveValue('2');
});

test('the preview can not be edited while an adjustment is running', async ({ app, page }) => {
  await setUpKey(page);
  let calls = 0;
  await mockOpenAI(page, (route) => (++calls === 1 ? reply(route, AI_ANSWER) : new Promise<void>(() => {})));
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await page.getByText('Manual mode').click();
  // The text fields in order: the description, the pasted answer, 9 for each of the 2 items, the correction
  const fields = page.getByRole('textbox');
  await expect(fields).toHaveCount(21);
  await fields.nth(1).fill(AI_ANSWER);
  const buttons = [
    page.getByRole('button', { name: 'ml', exact: true }).first(),
    page.getByRole('button', { name: 'Remove item' }).first(),
    page.getByRole('button', { name: 'Check', exact: true })
  ];
  const expectLocked = async (locked: boolean) => {
    for (let index = 2; index < 20; index++) {
      await expect(fields.nth(index)).toBeEditable({ editable: !locked });
    }
    for (const button of buttons) {
      await expect(button).toBeEnabled({ enabled: !locked });
    }
  };
  await expectLocked(false);

  await page.getByPlaceholder(/much less salmon/).fill('less honey');
  await page.getByRole('button', { name: 'Adjust' }).click();

  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expectLocked(true);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expectLocked(false);
});

test('the manual flow and the AI settings still open when the stored AI settings can not be read', async ({ app, page }) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('kcal.ai.')) {
        throw new Error('Could not decrypt the value');
      }
      return getItem.call(this, key);
    };
  });

  await app.open('/import');
  await expect(page.getByRole('button', { name: 'Copy prompt', exact: true })).toBeVisible();

  await page.getByText('Set up AI import').click();
  await expect(page.getByRole('button', { name: 'Save key' })).toBeVisible();
});

test('a key that can not list models still passes the key test', async ({ app, page }) => {
  await setUpKey(page);
  await mockOpenAI(page, (route) =>
    route.request().method() === 'GET' ? fail(route, 401, 'Missing scopes: api.model.read') : reply(route, 'OK')
  );
  await app.open('/settings/ai');

  await page.getByRole('button', { name: 'Test key' }).click();

  await expect(page.getByText(/The key works, but its models couldn't be listed/)).toBeVisible();
});

test('switching the provider stops a running key test', async ({ app, page }) => {
  await setUpKey(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const requests = await mockOpenAI(page, async (route) => {
    await gate;
    // The page has given up on this request, so there may be nobody left to answer
    await reply(route, 'OK').catch(() => undefined);
  });
  await app.open('/settings/ai');
  const aborted = page.waitForEvent('requestfailed', (request) => request.url().startsWith('https://api.openai.com/'));

  await page.getByRole('button', { name: 'Test key' }).click();
  await expect.poll(() => requests.length).toBe(1);
  await page.getByRole('button', { name: 'Anthropic', exact: true }).click();

  await aborted;
  release();
  await expect(page.getByRole('button', { name: 'Create a Anthropic key' })).toBeVisible();
  // Gives a wrongly accepted reply time to show up
  await page.waitForTimeout(300);
  await expect(page.getByText(/The key works/)).toHaveCount(0);
  await expect(page.getByText('Cancelled.')).toHaveCount(0);
});

test('a saved key that can not be read is reported by Ask AI and by Adjust', async ({ app, page }) => {
  await setUpKey(page);
  await mockOpenAI(page, (route) => reply(route, AI_ANSWER));
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (key === 'kcal.ai.key.openai' && (window as any).keyBroken) {
        throw new Error('Could not decrypt the value');
      }
      return getItem.call(this, key);
    };
  });
  const setKeyBroken = (broken: boolean) => page.evaluate((value) => void ((window as any).keyBroken = value), broken);
  const message = page.getByText('The saved key could not be read. Enter it again in the AI settings.');
  await app.open('/import');
  await description(page).fill('yogurt with honey and a banana');

  await setKeyBroken(true);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(message).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open AI settings' })).toBeVisible();

  await setKeyBroken(false);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText('Item 2')).toBeVisible();
  await expect(message).toHaveCount(0);

  await setKeyBroken(true);
  await page.getByPlaceholder(/much less salmon/).fill('less honey');
  await page.getByRole('button', { name: 'Adjust' }).click();
  await expect(message).toBeVisible();
  await expect(page.getByText('Item 2')).toBeVisible();
});

/** A noisy JPEG made in the browser. The noise keeps it large, so the compression steps differ clearly in size. */
async function noisyPhoto(page: Page, width: number, height: number) {
  const base64 = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d')!;
      const image = context.createImageData(w, h);
      for (let index = 0; index < image.data.length; index++) {
        image.data[index] = index % 4 === 3 ? 255 : Math.random() * 256;
      }
      context.putImageData(image, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
    },
    [width, height]
  );
  return Buffer.from(base64, 'base64');
}

async function choosePhotos(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose photos' }).click();
  await (await chooser).setFiles(files);
}

test('changing the compression encodes the attached photos again', async ({ app, page }) => {
  await setUpKey(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('kcal.ai.compression') === null) {
      localStorage.setItem('kcal.ai.compression', 'original');
    }
  });
  const requests = await mockOpenAI(page, (route) => fail(route, 413, 'Request too large'));
  await app.open('/import');
  await choosePhotos(page, [{ name: 'meal.jpg', mimeType: 'image/jpeg', buffer: await noisyPhoto(page, 1600, 1200) }]);
  await expect(page.getByLabel('Remove photo 1')).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(page.getByText(/request is too large/)).toBeVisible();

  await page.getByRole('button', { name: 'Open AI settings' }).click();
  await page.getByRole('radio', { name: 'Low' }).click();
  await expect(page.getByText(/Up to 768 px/)).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Remove photo 1')).toBeVisible();
  await expect(page.getByText(/request is too large/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect.poll(() => requests.length).toBe(2);

  const urls: string[] = requests.map((request) => request.messages[0].content[1].image_url.url);
  const widths = await page.evaluate(
    (sources) =>
      Promise.all(
        sources.map(async (source) => {
          const image = new Image();
          image.src = source;
          await image.decode();
          return image.naturalWidth;
        })
      ),
    urls
  );
  expect(widths).toEqual([1600, 768]);
});

test('one unreadable photo does not discard the others', async ({ app, page }) => {
  await setUpKey(page);
  await app.open('/import');

  await choosePhotos(page, [
    { name: 'a.png', mimeType: 'image/png', buffer: PHOTO },
    { name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not an image') },
    { name: 'b.png', mimeType: 'image/png', buffer: PHOTO }
  ]);

  await expect(page.getByText("1 of 3 photos couldn't be read. Try other ones.")).toBeVisible();
  await expect(page.getByLabel(/^Remove photo/)).toHaveCount(2);
});

test('a file that the picker rejects is reported', async ({ app, page }) => {
  await setUpKey(page);
  await app.open('/import');

  await choosePhotos(page, [{ name: 'meal.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') }]);

  await expect(page.getByText(/The photos couldn't be opened/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose photos' })).toBeEnabled();
});
