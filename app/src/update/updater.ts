/**
 * In-app updates: checks GitHub for a newer release, remembers "Later", downloads the APK, opens the
 * installer and cleans up. Framework-free, and separate from the sync engine: it works without a server.
 */
import { z } from 'zod';

import type { KeyValueStorage } from '../storage/deviceStorage';
import { compareVersions } from '../sync/versions';

/** GitHub leaves drafts and pre-releases out of "latest". */
export const LATEST_RELEASE_URL = 'https://api.github.com/repos/marko-janic/Calorie-Tracker/releases/latest';

/** GitHub allows 60 unauthenticated requests per hour and IP address. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const CHECK_TIMEOUT_MS = 10_000;

/** The application ID of "Kcal PR" builds (app.config.ts). A release APK would install next to them. */
export const PULL_REQUEST_APPLICATION_ID = 'cloud.janic.kcal.pr';

// Device-local on purpose: disconnecting from a server clears the sync state, but not these.
const LAST_CHECK_KEY = 'kcal.update.lastCheck';
const LATER_KEY = 'kcal.update.later';

/** How this build updates: download and install the APK, open a link, or not at all. */
export type UpdateMethod = 'install' | 'link' | 'none';

export interface UpdateBuild {
  os: string;
  applicationId: string | null;
  isDevelopment: boolean;
  installedVersion: string;
  /** Where an iPhone gets the new version. While it is empty, the updater is off on iPhone. */
  iosLink: string;
}

export interface DownloadOptions {
  signal: AbortSignal;
  onProgress: (receivedBytes: number) => void;
}

/** Downloaded files and the apps that open them. File names are relative to the updater's own cache folder. */
export interface UpdatePlatform {
  listDownloads(): Promise<{ name: string; size: number }[]>;
  /** Replaces an existing file. Rejects if the download fails or `signal` aborts; a partial file may remain. */
  download(url: string, name: string, options: DownloadOptions): Promise<void>;
  deleteDownload(name: string): Promise<void>;
  openInstaller(name: string): Promise<void>;
  openLink(url: string): Promise<void>;
}

export interface UpdaterOptions {
  fetchImpl: typeof fetch;
  storage: Pick<KeyValueStorage, 'getItem' | 'setItem'>;
  platform: UpdatePlatform;
  build: UpdateBuild;
  now?: () => Date;
}

const ReleaseSchema = z.object({ version: z.string(), size: z.number(), url: z.string() });
const LastCheckSchema = z.object({ checkedAt: z.string(), release: ReleaseSchema.nullable() });

/** The parts of GitHub's answer that the updater reads. */
const GitHubReleaseSchema = z.object({
  tag_name: z.string(),
  assets: z.array(z.object({ name: z.string(), size: z.number().catch(0), browser_download_url: z.string() }))
});

/** A release with a usable APK. `size` is in bytes. */
export type Release = z.infer<typeof ReleaseSchema>;

export type UpdateState =
  | { state: 'none' }
  | { state: 'available'; release: Release }
  | { state: 'downloading'; release: Release; receivedBytes: number }
  | { state: 'ready'; release: Release }
  /** `open`: the installer (or the link) could not be opened. */
  | { state: 'failed'; release: Release; reason: 'download' | 'open' };

export interface UpdateSnapshot {
  update: UpdateState;
  /** Whether the popup should open by itself: not after "Later", and once each time the app is opened. */
  promptDue: boolean;
}

export type CheckOutcome = 'available' | 'none' | 'failed';

export class Updater {
  readonly method: UpdateMethod;

  private readonly options: UpdaterOptions;
  private readonly now: () => Date;
  private snapshot: UpdateSnapshot = { update: { state: 'none' }, promptDue: false };
  private readonly listeners = new Set<() => void>();

  private lastCheck: z.infer<typeof LastCheckSchema> | null = null;
  private laterVersion: string | null = null;
  private promptedVersion: string | null = null;

  private loading: Promise<void> | null = null;
  private checking: Promise<CheckOutcome> | null = null;
  /** The running download or installation, and the promise that ends when it has also cleaned up. */
  private attempt: AbortController | null = null;
  private lastRun: Promise<void> = Promise.resolve();

  constructor(options: UpdaterOptions) {
    this.options = options;
    this.now = options.now ?? (() => new Date());
    this.method = updateMethod(options.build);
  }

  // Status store, for useSyncExternalStore

  getSnapshot = (): UpdateSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // Checking

  /** App start: restores the last result, deletes old downloads and checks if a check is due. Never throws. */
  async start(): Promise<void> {
    if (this.method === 'none') {
      return;
    }
    await this.load();
    if (this.isCheckDue()) {
      await this.check();
    }
  }

  /** Return to the foreground, which counts as opening the app: the popup may show again. Never throws. */
  async onForeground(): Promise<void> {
    this.promptedVersion = null;
    this.refreshPrompt();
    await this.start();
  }

  /** Checks whatever the interval, for "Update required". Never throws. */
  async checkNow(): Promise<CheckOutcome> {
    if (this.method === 'none') {
      return 'none';
    }
    await this.load();
    return this.check();
  }

  // The popup

  /** The popup is open, so it does not have to open by itself again until the app is opened again. */
  promptShown(): void {
    const { update } = this.snapshot;
    if (update.state !== 'none') {
      this.promptedVersion = update.release.version;
      this.refreshPrompt();
    }
  }

  /** Silences the popup for this version. The update stays available. */
  async later(): Promise<void> {
    const { update } = this.snapshot;
    if (update.state === 'none' || update.state === 'downloading') {
      return;
    }
    const { release } = update;
    this.laterVersion = release.version;
    if (update.state === 'failed') {
      // If only the installer could not be opened, the APK is still there
      const downloaded = update.reason === 'open' && this.method === 'install';
      this.setUpdate({ state: downloaded ? 'ready' : 'available', release });
    } else {
      this.refreshPrompt();
    }
    await this.write(LATER_KEY, release.version);
  }

  // Updating

  /** Downloads the APK, unless it is already complete, and opens the installer. On iPhone it opens the link. */
  async update(): Promise<void> {
    const { update } = this.snapshot;
    if (update.state === 'none' || this.attempt) {
      return;
    }
    const { release } = update;
    if (this.method === 'link') {
      await this.openLink(release);
      return;
    }

    const attempt = new AbortController();
    this.attempt = attempt;
    if (update.state !== 'ready') {
      this.setUpdate({ state: 'downloading', release, receivedBytes: 0 });
    }
    // A cancelled download may still be cleaning up the same file
    this.lastRun = this.lastRun.then(() => this.downloadAndInstall(release, attempt));
    await this.lastRun;
  }

  /** Stops a running download. The update stays available. */
  cancel(): void {
    const { update } = this.snapshot;
    if (update.state === 'downloading') {
      this.attempt?.abort();
      this.attempt = null;
      this.setUpdate({ state: 'available', release: update.release });
    }
  }

  private async downloadAndInstall(release: Release, attempt: AbortController): Promise<void> {
    const { platform } = this.options;
    const { signal } = attempt;
    const name = apkName(release.version);
    const showProgress = (receivedBytes: number) => {
      if (!signal.aborted) {
        this.setUpdate({ state: 'downloading', release, receivedBytes });
      }
    };

    let reason: 'download' | 'open' = 'download';
    try {
      if (!(await this.keepOnlyCompleteApk(release)) && !signal.aborted) {
        showProgress(0);
        await platform.download(release.url, name, { signal, onProgress: showProgress });
        if (!(await this.keepOnlyCompleteApk(release))) {
          throw new Error('The downloaded file is incomplete');
        }
      }
      if (signal.aborted) {
        return;
      }
      this.setUpdate({ state: 'ready', release });
      reason = 'open';
      await platform.openInstaller(name);
    } catch {
      await this.keepOnlyCompleteApk(release);
      if (!signal.aborted) {
        this.setUpdate({ state: 'failed', release, reason });
      }
    } finally {
      if (this.attempt === attempt) {
        this.attempt = null;
      }
    }
  }

  private async openLink(release: Release): Promise<void> {
    try {
      await this.options.platform.openLink(this.options.build.iosLink);
      this.setUpdate({ state: 'available', release });
    } catch {
      this.setUpdate({ state: 'failed', release, reason: 'open' });
    }
  }

  /**
   * Deletes every download except the complete APK of this release. Returns whether that one exists.
   * A file that cannot be deleted is left for the next time.
   */
  private async keepOnlyCompleteApk(release: Release | null): Promise<boolean> {
    const { platform } = this.options;
    try {
      let complete = false;
      for (const file of await platform.listDownloads()) {
        if (release && file.name === apkName(release.version) && file.size === release.size) {
          complete = true;
        } else {
          await platform.deleteDownload(file.name).catch(() => undefined);
        }
      }
      return complete;
    } catch {
      return false;
    }
  }

  // The last check

  private load(): Promise<void> {
    this.loading ??= (async () => {
      this.laterVersion = await this.read(LATER_KEY);
      this.lastCheck = parseLastCheck(await this.read(LAST_CHECK_KEY));
      const release = this.newerRelease();
      const complete = this.method === 'install' && (await this.keepOnlyCompleteApk(release));
      if (release) {
        this.setUpdate({ state: complete ? 'ready' : 'available', release });
      }
    })();
    return this.loading;
  }

  private isCheckDue(): boolean {
    if (this.attempt) {
      return false;
    }
    if (!this.lastCheck) {
      return true;
    }
    const age = this.now().getTime() - Date.parse(this.lastCheck.checkedAt);
    // A negative age means that the clock was set back
    return !(age >= 0 && age < CHECK_INTERVAL_MS);
  }

  private check(): Promise<CheckOutcome> {
    this.checking ??= this.runCheck().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async runCheck(): Promise<CheckOutcome> {
    const answer = await this.fetchLatestRelease();
    if (!answer) {
      return 'failed';
    }
    // The release must not change under a running download, so the answer is dropped. The next check gets it again.
    if (!this.attempt) {
      this.lastCheck = { checkedAt: this.now().toISOString(), release: answer.release };
      this.showNewerRelease();
      await this.write(LAST_CHECK_KEY, JSON.stringify(this.lastCheck));
    }
    return this.snapshot.update.state === 'none' ? 'none' : 'available';
  }

  /** The latest release, `release: null` if it has no usable APK, or null if the check failed. */
  private async fetchLatestRelease(): Promise<{ release: Release | null } | null> {
    const { fetchImpl, build } = this.options;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    try {
      const response = await fetchImpl(LATEST_RELEASE_URL, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Kcal/${build.installedVersion}` },
        signal: controller.signal
      });
      if (response.status !== 200) {
        return null;
      }
      return { release: usableRelease(GitHubReleaseSchema.parse(JSON.parse(await response.text()))) };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private newerRelease(): Release | null {
    const release = this.lastCheck?.release ?? null;
    return release && compareVersions(release.version, this.options.build.installedVersion) > 0 ? release : null;
  }

  private showNewerRelease(): void {
    const { update } = this.snapshot;
    const release = this.newerRelease();
    if (!release) {
      this.setUpdate({ state: 'none' });
    } else if (update.state === 'none' || !isSameRelease(update.release, release)) {
      this.setUpdate({ state: 'available', release });
    }
  }

  // Helpers

  private setUpdate(update: UpdateState): void {
    const version = update.state === 'none' ? null : update.release.version;
    const promptDue = version !== null && version !== this.laterVersion && version !== this.promptedVersion;
    this.snapshot = { update, promptDue };
    this.listeners.forEach((listener) => listener());
  }

  /** Recalculates `promptDue`. The update itself stays the same. */
  private refreshPrompt(): void {
    this.setUpdate(this.snapshot.update);
  }

  private async read(key: string): Promise<string | null> {
    try {
      return await this.options.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private async write(key: string, value: string): Promise<void> {
    try {
      await this.options.storage.setItem(key, value);
    } catch {
      // Only remembered until the app is closed
    }
  }
}

function updateMethod({ os, applicationId, isDevelopment, iosLink }: UpdateBuild): UpdateMethod {
  if (isDevelopment || applicationId === PULL_REQUEST_APPLICATION_ID) {
    return 'none';
  }
  if (os === 'android') {
    return 'install';
  }
  return os === 'ios' && iosLink !== '' ? 'link' : 'none';
}

/** The name of the release asset (release.yml), also used for the downloaded file. */
function apkName(version: string): string {
  return `kcal-${version}.apk`;
}

function usableRelease({ tag_name: tag, assets }: z.infer<typeof GitHubReleaseSchema>): Release | null {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  const apk = version && assets.find((asset) => asset.name === apkName(version));
  return apk && apk.size > 0 ? { version, size: apk.size, url: apk.browser_download_url } : null;
}

function isSameRelease(a: Release, b: Release): boolean {
  return a.version === b.version && a.size === b.size && a.url === b.url;
}

function parseLastCheck(value: string | null): z.infer<typeof LastCheckSchema> | null {
  try {
    return LastCheckSchema.parse(JSON.parse(value ?? ''));
  } catch {
    return null;
  }
}
