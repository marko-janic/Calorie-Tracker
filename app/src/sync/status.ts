/** Sync status (6.6) and its texts. */

export type OfflineReason = 'timeout' | 'network' | 'localNetworkPermission';

export type NeedsPairingReason = 'deviceRemoved' | 'serverChanged';

/** Which side is older: the app (update it) or the server (nothing to download). */
export type UpdateRequiredReason = 'app' | 'server';

export type SyncStatus =
  | { state: 'disabled' }
  | { state: 'syncing' }
  | { state: 'idle' }
  | { state: 'offline'; reason: OfflineReason }
  | { state: 'needsPairing'; reason: NeedsPairingReason }
  | { state: 'updateRequired'; reason: UpdateRequiredReason }
  | { state: 'error'; message: string };

export interface SyncSnapshot {
  status: SyncStatus;
  /** Whether a run has ended since the app started. Before that, the status says nothing about the server. */
  hasRun: boolean;
  /** Local changes not pushed yet. */
  waiting: number;
  lastSyncAt: string | null;
  serverVersion: string | null;
  /** The server is newer than this app, so reloading the page updates the web version. */
  webReloadAvailable: boolean;
  /** Deletions rejected by the server in the latest run (6.5); shown once as a snackbar. */
  skippedDeletions: number;
}

export const INITIAL_SNAPSHOT: SyncSnapshot = {
  status: { state: 'disabled' },
  hasRun: false,
  waiting: 0,
  lastSyncAt: null,
  serverVersion: null,
  webReloadAvailable: false,
  skippedDeletions: 0
};

const OFFLINE_REASONS: Record<OfflineReason, string> = {
  timeout: 'Timeout',
  network: 'Network or certificate error',
  localNetworkPermission: 'Local network permission missing'
};

/** Sync is paused because this app is too old, so updating it helps. False if the server is the older side. */
export function isAppUpdateRequired(status: SyncStatus): boolean {
  return status.state === 'updateRequired' && status.reason === 'app';
}

/** The small status line on the day view; null means no line. */
export function statusLine(snapshot: SyncSnapshot, formatTime: (utc: string) => string): string | null {
  const { status } = snapshot;
  switch (status.state) {
    case 'disabled':
      return null;
    case 'syncing':
      return 'Syncing…';
    case 'idle':
      return snapshot.lastSyncAt ? `Synced ${formatTime(snapshot.lastSyncAt)}` : 'Synced';
    case 'offline':
      return `Not connected · ${snapshot.waiting} waiting`;
    case 'needsPairing':
      return needsPairingText(status.reason);
    case 'updateRequired':
      return updateRequiredText(status.reason);
    case 'error':
      return 'Sync error';
  }
}

/** The reason in small print below the offline line. */
export function offlineReasonText(reason: OfflineReason): string {
  return OFFLINE_REASONS[reason];
}

export function needsPairingText(reason: NeedsPairingReason): string {
  return reason === 'deviceRemoved' ? 'This device was removed – pair again' : 'Server was reset – pair again';
}

export function updateRequiredText(reason: UpdateRequiredReason): string {
  return reason === 'app' ? 'Update required to sync' : 'The server is older than this app. Sync is paused.';
}

export function skippedDeletionsText(count: number): string {
  return count === 1
    ? '1 deletion skipped – the entry was changed on another device'
    : `${count} deletions skipped – the entries were changed on another device`;
}
