import {
  CHECK_INTERVAL_MS,
  CHECK_TIMEOUT_MS,
  DownloadOptions,
  LATEST_RELEASE_URL,
  PULL_REQUEST_APPLICATION_ID,
  UpdateBuild,
  UpdatePlatform,
  Updater
} from './updater';

const SIZE = 40_000_000;
const RELEASE_APP: UpdateBuild = {
  os: 'android',
  applicationId: 'cloud.janic.kcal',
  isDevelopment: false,
  installedVersion: '0.4.0',
  iosLink: ''
};

const apkUrl = (version: string) => `https://github.com/marko-janic/Calorie-Tracker/releases/download/v${version}/kcal-${version}.apk`;
const release = (version: string, size = SIZE) => ({ version, size, url: apkUrl(version) });
const apkAsset = (version: string, size: unknown = SIZE) => ({ name: `kcal-${version}.apk`, size, browser_download_url: apkUrl(version) });

type Answer = () => Response | Promise<Response>;

const reply = (status: number, body: string) => ({ status, text: async () => body }) as Response;
const published = (tag: string, assets: unknown[]): Answer => () => reply(200, JSON.stringify({ tag_name: tag, assets }));
const latest = (version: string, size = SIZE) => published(`v${version}`, [apkAsset(version, size)]);
const offline: Answer = () => Promise.reject(new TypeError('Network request failed'));

/** A phone: what stays when the app is closed, and the outside world. */
class Phone {
  answer: Answer = latest('0.5.0');
  requests: string[] = [];
  now = new Date('2026-11-03T12:00:00.000Z');
  stored = new Map<string, string>();
  storageBroken = false;
  files = new Map<string, number>();
  downloads: string[] = [];
  installs: string[] = [];
  links: string[] = [];
  opensApps = true;
  /** What a download does. By default it arrives completely. */
  onDownload: (name: string, options: DownloadOptions) => Promise<void> = async (name) => void this.files.set(name, SIZE);

  platform: UpdatePlatform = {
    listDownloads: async () => [...this.files].map(([name, size]) => ({ name, size })),
    download: async (url, name, options) => {
      this.downloads.push(url);
      await this.onDownload(name, options);
    },
    deleteDownload: async (name) => void this.files.delete(name),
    openInstaller: async (name) => {
      if (!this.opensApps) throw new Error('No app can open this file');
      this.installs.push(name);
    },
    openLink: async (url) => {
      if (!this.opensApps) throw new Error('No app can open this link');
      this.links.push(url);
    }
  };

  /** A new process, as after closing the app. */
  createApp(build: Partial<UpdateBuild> = {}): Updater {
    return new Updater({
      fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
        this.requests.push(String(url));
        const aborted = new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        });
        return Promise.race([this.answer(), aborted]);
      }) as typeof fetch,
      storage: {
        getItem: async (key) => {
          if (this.storageBroken) throw new Error('Storage is broken');
          return this.stored.get(key) ?? null;
        },
        setItem: async (key, value) => {
          if (this.storageBroken) throw new Error('Storage is broken');
          this.stored.set(key, value);
        }
      },
      platform: this.platform,
      build: { ...RELEASE_APP, ...build },
      now: () => this.now
    });
  }

  async openApp(build: Partial<UpdateBuild> = {}): Promise<Updater> {
    const app = this.createApp(build);
    await app.start();
    return app;
  }

  wait(ms: number) {
    this.now = new Date(this.now.getTime() + ms);
  }
}

const NOTHING = { update: { state: 'none' }, promptDue: false };

/** A download that runs until the test ends it, or until it is cancelled. */
function controlledDownload(phone: Phone) {
  let finish!: (size?: number) => void;
  let progress!: (receivedBytes: number) => void;
  let begin!: () => void;
  const started = new Promise<void>((resolve) => (begin = resolve));
  phone.onDownload = (name, { signal, onProgress }) =>
    new Promise((resolve, reject) => {
      phone.files.set(name, 1_000);
      progress = onProgress;
      finish = (size = SIZE) => {
        phone.files.set(name, size);
        resolve();
      };
      signal.addEventListener('abort', () => reject(new Error('Aborted')));
      begin();
    });
  return { started, finish: (size?: number) => finish(size), progress: (bytes: number) => progress(bytes) };
}

afterEach(() => {
  jest.useRealTimers();
});

describe('Updater: releases', () => {
  it('offers a newer release with its version and size, without downloading it', async () => {
    const phone = new Phone();
    const app = await phone.openApp();

    expect(app.getSnapshot()).toEqual({ update: { state: 'available', release: release('0.5.0') }, promptDue: true });
    expect(phone.requests).toEqual([LATEST_RELEASE_URL]);
    expect(phone.downloads).toEqual([]);
  });

  it.each(['0.4.0', '0.3.9', '0.0.10'])('offers nothing if the latest release is %s', async (version) => {
    const phone = new Phone();
    phone.answer = latest(version);
    expect((await phone.openApp()).getSnapshot()).toEqual(NOTHING);
  });

  it.each([
    ['a tag without v', published('0.5.0', [apkAsset('0.5.0')])],
    ['a tag with a suffix', published('v0.5.0-beta', [apkAsset('0.5.0'), apkAsset('0.5.0-beta')])],
    ['a tag with two numbers', published('v0.5', [apkAsset('0.5')])],
    ['no assets', published('v0.5.0', [])],
    ['the APK of another version', published('v0.5.0', [apkAsset('0.4.9')])],
    ['another APK name', published('v0.5.0', [{ ...apkAsset('0.5.0'), name: 'app-release.apk' }])],
    ['an empty APK', published('v0.5.0', [apkAsset('0.5.0', 0)])],
    ['an APK without a size', published('v0.5.0', [apkAsset('0.5.0', null)])]
  ])('ignores a release with %s', async (_name, answer) => {
    const phone = new Phone();
    phone.answer = answer;
    const app = await phone.openApp();
    expect(app.getSnapshot()).toEqual(NOTHING);
    await expect(app.checkNow()).resolves.toBe('none');
  });

  it('finds the APK among other assets', async () => {
    const phone = new Phone();
    phone.answer = published('v0.5.0', [{ ...apkAsset('0.5.0'), name: 'notes.txt' }, apkAsset('0.5.0')]);
    expect((await phone.openApp()).getSnapshot().update).toEqual({ state: 'available', release: release('0.5.0') });
  });
});

describe('Updater: when it checks', () => {
  it.each<[string, Answer]>([
    ['being offline', offline],
    ['a rate limit', () => reply(403, '{"message":"API rate limit exceeded"}')],
    ['a server error', () => reply(500, '')],
    ['an HTML page', () => reply(200, '<html></html>')],
    ['JSON of another shape', () => reply(200, '{"tag_name":5}')]
  ])('stays silent after %s and tries again at the next opening', async (_name, answer) => {
    const phone = new Phone();
    phone.answer = answer;
    const app = await phone.openApp();
    expect(app.getSnapshot()).toEqual(NOTHING);

    phone.answer = latest('0.5.0');
    await app.onForeground();
    expect(app.getSnapshot().update.state).toBe('available');
  });

  it('gives up after the timeout', async () => {
    jest.useFakeTimers();
    const phone = new Phone();
    phone.answer = () => new Promise(() => undefined);
    const app = phone.createApp();
    const opened = app.start();
    await jest.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    await opened;
    expect(app.getSnapshot()).toEqual(NOTHING);
  });

  it('checks again only when the last successful check is 6 hours old', async () => {
    const phone = new Phone();
    const app = await phone.openApp();

    phone.wait(CHECK_INTERVAL_MS - 1);
    await app.onForeground();
    await phone.openApp();
    expect(phone.requests).toHaveLength(1);

    phone.wait(1);
    await app.onForeground();
    expect(phone.requests).toHaveLength(2);
  });

  it('checks if the clock was set back', async () => {
    const phone = new Phone();
    await phone.openApp();
    phone.wait(-1);
    await phone.openApp();
    expect(phone.requests).toHaveLength(2);
  });

  it('remembers the result between checks', async () => {
    const phone = new Phone();
    await phone.openApp();
    phone.answer = offline;
    expect((await phone.openApp()).getSnapshot().update).toEqual({ state: 'available', release: release('0.5.0') });
    phone.wait(CHECK_INTERVAL_MS);
    expect((await phone.openApp()).getSnapshot().update).toEqual({ state: 'available', release: release('0.5.0') });
  });

  it('forgets a release that was withdrawn', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    phone.answer = latest('0.4.0');
    phone.wait(CHECK_INTERVAL_MS);
    await app.onForeground();
    expect(app.getSnapshot()).toEqual(NOTHING);
  });

  it('checks at once for "Update required" and says how it went', async () => {
    const phone = new Phone();
    phone.answer = latest('0.4.0');
    const app = await phone.openApp();
    await expect(app.checkNow()).resolves.toBe('none');

    phone.answer = offline;
    await expect(app.checkNow()).resolves.toBe('failed');

    phone.answer = latest('0.5.0');
    await expect(app.checkNow()).resolves.toBe('available');
    expect(app.getSnapshot().update.state).toBe('available');
    expect(phone.requests).toHaveLength(4);
  });

  it('sends one request for checks at the same time', async () => {
    const phone = new Phone();
    const app = phone.createApp();
    await Promise.all([app.start(), app.checkNow(), app.onForeground()]);
    expect(phone.requests).toHaveLength(1);
  });

  it('works without a working storage', async () => {
    const phone = new Phone();
    phone.storageBroken = true;
    const app = await phone.openApp();
    await app.later();
    expect(app.getSnapshot()).toMatchObject({ update: { state: 'available' }, promptDue: false });
  });
});

describe('Updater: "Later"', () => {
  it('silences this version, also after a restart, and keeps the update available', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    await app.later();

    const silenced = { update: { state: 'available', release: release('0.5.0') }, promptDue: false };
    expect(app.getSnapshot()).toEqual(silenced);
    await app.onForeground();
    expect(app.getSnapshot()).toEqual(silenced);
    expect((await phone.openApp()).getSnapshot()).toEqual(silenced);
  });

  it('asks again for an even newer version, also after a restart', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    await app.later();

    phone.answer = latest('0.6.0');
    phone.wait(CHECK_INTERVAL_MS);
    await app.onForeground();

    const asked = { update: { state: 'available', release: release('0.6.0') }, promptDue: true };
    expect(app.getSnapshot()).toEqual(asked);
    expect((await phone.openApp()).getSnapshot()).toEqual(asked);
  });

  it('asks once per opening until "Later"', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    app.promptShown();
    expect(app.getSnapshot().promptDue).toBe(false);
    await app.onForeground();
    expect(app.getSnapshot().promptDue).toBe(true);
  });

  it('leaves a failed download behind', async () => {
    const phone = new Phone();
    phone.onDownload = () => Promise.reject(new Error('Connection reset'));
    const app = await phone.openApp();
    await app.update();
    await app.later();
    expect(app.getSnapshot()).toEqual({ update: { state: 'available', release: release('0.5.0') }, promptDue: false });
  });
});

describe('Updater: "Later" after a failure to open', () => {
  it('still offers the downloaded APK for installation', async () => {
    const phone = new Phone();
    phone.opensApps = false;
    const app = await phone.openApp();
    await app.update();
    await app.later();
    expect(app.getSnapshot()).toEqual({ update: { state: 'ready', release: release('0.5.0') }, promptDue: false });

    phone.opensApps = true;
    await app.update();
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
    expect(phone.downloads).toHaveLength(1);
  });

  it('offers the link again on an iPhone, where nothing is downloaded', async () => {
    const phone = new Phone();
    phone.opensApps = false;
    const app = await phone.openApp({ os: 'ios', iosLink: 'https://example.com/kcal' });
    await app.update();
    await app.later();
    expect(app.getSnapshot()).toEqual({ update: { state: 'available', release: release('0.5.0') }, promptDue: false });
  });
});

describe('Updater: download and installation', () => {
  it('downloads the APK with progress and opens the installer', async () => {
    const phone = new Phone();
    const download = controlledDownload(phone);
    const app = await phone.openApp();

    const updated = app.update();
    expect(app.getSnapshot().update).toEqual({ state: 'downloading', release: release('0.5.0'), receivedBytes: 0 });
    await download.started;
    download.progress(12_000_000);
    expect(app.getSnapshot().update).toMatchObject({ state: 'downloading', receivedBytes: 12_000_000 });
    expect(phone.installs).toEqual([]);

    download.finish();
    await updated;
    expect(phone.downloads).toEqual([apkUrl('0.5.0')]);
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
    expect(app.getSnapshot().update.state).toBe('ready');
  });

  it('downloads once if "Update" is tapped twice', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    await Promise.all([app.update(), app.update()]);
    expect(phone.downloads).toHaveLength(1);
    expect(phone.installs).toHaveLength(1);
  });

  it('cancels a download, deletes the partial file and does not install', async () => {
    const phone = new Phone();
    const download = controlledDownload(phone);
    const app = await phone.openApp();
    app.promptShown();
    const updated = app.update();
    await download.started;

    app.cancel();
    expect(app.getSnapshot()).toEqual({ update: { state: 'available', release: release('0.5.0') }, promptDue: false });
    download.progress(20_000_000);
    await updated;
    expect(app.getSnapshot().update.state).toBe('available');
    expect(phone.files.size).toBe(0);
    expect(phone.installs).toEqual([]);

    // Only "Later" silences a version
    await app.onForeground();
    expect(app.getSnapshot().promptDue).toBe(true);
  });

  it('can start again right after cancelling', async () => {
    const phone = new Phone();
    const download = controlledDownload(phone);
    const app = await phone.openApp();
    const first = app.update();
    await download.started;
    app.cancel();
    phone.onDownload = async (name) => void phone.files.set(name, SIZE);
    await Promise.all([first, app.update()]);

    expect(app.getSnapshot().update.state).toBe('ready');
    expect(phone.files.get('kcal-0.5.0.apk')).toBe(SIZE);
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
  });

  it('reports a failed download, deletes the partial file and can try again', async () => {
    const phone = new Phone();
    phone.onDownload = async (name) => {
      phone.files.set(name, 1_000);
      throw new Error('Connection reset');
    };
    const app = await phone.openApp();
    await app.update();
    expect(app.getSnapshot().update).toEqual({ state: 'failed', release: release('0.5.0'), reason: 'download' });
    expect(phone.files.size).toBe(0);

    phone.onDownload = async (name) => void phone.files.set(name, SIZE);
    await app.update();
    expect(app.getSnapshot().update.state).toBe('ready');
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
  });

  it.each([SIZE - 1, SIZE + 1])('does not install a file of %i bytes', async (size) => {
    const phone = new Phone();
    phone.onDownload = async (name) => void phone.files.set(name, size);
    const app = await phone.openApp();
    await app.update();
    expect(app.getSnapshot().update).toMatchObject({ state: 'failed', reason: 'download' });
    expect(phone.files.size).toBe(0);
    expect(phone.installs).toEqual([]);
  });

  it('keeps the file if the installer cannot be opened', async () => {
    const phone = new Phone();
    phone.opensApps = false;
    const app = await phone.openApp();
    await app.update();
    expect(app.getSnapshot().update).toMatchObject({ state: 'failed', reason: 'open' });

    phone.opensApps = true;
    await app.update();
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
    expect(phone.downloads).toHaveLength(1);
  });

  it('keeps the release of a running download', async () => {
    const phone = new Phone();
    const download = controlledDownload(phone);
    const app = await phone.openApp();
    const updated = app.update();
    await download.started;

    phone.answer = latest('0.6.0');
    phone.wait(CHECK_INTERVAL_MS);
    await app.onForeground();
    await app.checkNow();
    expect(app.getSnapshot().update).toMatchObject({ state: 'downloading', release: { version: '0.5.0' } });

    download.finish();
    await updated;
    expect(phone.installs).toEqual(['kcal-0.5.0.apk']);
    await app.onForeground();
    expect(app.getSnapshot().update).toEqual({ state: 'available', release: release('0.6.0') });
  });
});

describe('Updater: downloaded files', () => {
  it('installs a finished download after a restart without downloading it again', async () => {
    const phone = new Phone();
    await (await phone.openApp()).update();
    phone.answer = offline;

    const app = await phone.openApp();
    expect(app.getSnapshot()).toEqual({ update: { state: 'ready', release: release('0.5.0') }, promptDue: true });
    await app.update();
    expect(phone.downloads).toHaveLength(1);
    expect(phone.installs).toHaveLength(2);
  });

  it('downloads again if Android cleared the cache', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    await app.update();
    phone.files.clear();
    await app.update();
    expect(phone.downloads).toHaveLength(2);
    expect(phone.installs).toHaveLength(2);
  });

  it('deletes the file after the update', async () => {
    const phone = new Phone();
    await (await phone.openApp()).update();
    const updated = await phone.openApp({ installedVersion: '0.5.0' });
    expect(phone.files.size).toBe(0);
    expect(updated.getSnapshot()).toEqual(NOTHING);
  });

  it('deletes incomplete and outdated files on start', async () => {
    const phone = new Phone();
    await phone.openApp();
    phone.files.set('kcal-0.5.0.apk', SIZE - 1).set('kcal-0.3.0.apk', SIZE).set('kcal-0.4.0.apk', SIZE);
    const app = await phone.openApp();
    expect(phone.files.size).toBe(0);
    expect(app.getSnapshot().update.state).toBe('available');
  });

  it('replaces a download when an even newer version is installed instead', async () => {
    const phone = new Phone();
    const app = await phone.openApp();
    await app.update();
    phone.answer = latest('0.6.0');
    phone.wait(CHECK_INTERVAL_MS);
    await app.onForeground();
    await app.update();
    expect([...phone.files.keys()]).toEqual(['kcal-0.6.0.apk']);
  });
});

describe('Updater: platforms and builds', () => {
  it.each<[string, Partial<UpdateBuild>]>([
    ['the web', { os: 'web', applicationId: null }],
    ['an iPhone without a link', { os: 'ios' }],
    ['a "Kcal PR" build', { applicationId: PULL_REQUEST_APPLICATION_ID }],
    ['a development build', { isDevelopment: true }],
    ['a development build on an iPhone with a link', { os: 'ios', isDevelopment: true, iosLink: 'https://example.com/kcal' }]
  ])('is off on %s', async (_name, build) => {
    const phone = new Phone();
    const app = await phone.openApp(build);
    await app.onForeground();
    await expect(app.checkNow()).resolves.toBe('none');
    await app.update();

    expect(app.method).toBe('none');
    expect(app.getSnapshot()).toEqual(NOTHING);
    expect(phone.requests).toEqual([]);
    expect(phone.downloads).toEqual([]);
  });

  it('opens the link on an iPhone and downloads nothing', async () => {
    const phone = new Phone();
    const app = await phone.openApp({ os: 'ios', iosLink: 'https://example.com/kcal' });
    expect(app.getSnapshot()).toMatchObject({ update: { state: 'available' }, promptDue: true });

    phone.opensApps = false;
    await app.update();
    expect(app.getSnapshot().update).toMatchObject({ state: 'failed', reason: 'open' });

    phone.opensApps = true;
    await app.update();
    expect(app.getSnapshot().update.state).toBe('available');
    expect(phone.links).toEqual(['https://example.com/kcal']);
    expect(phone.downloads).toEqual([]);
  });
});
