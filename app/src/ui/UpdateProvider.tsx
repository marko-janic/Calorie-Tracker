import { useIsFocused } from 'expo-router';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { deviceStorage } from '../storage/deviceStorage';
import { isAppUpdateRequired } from '../sync/status';
import { onForeground } from '../sync/triggers';
import { updateBuild, updatePlatform } from '../update/platform';
import { Updater } from '../update/updater';
import { useSnackbar } from './SnackbarProvider';
import { useSyncSnapshot } from './SyncProvider';
import { UpdateDialog } from './UpdateDialog';

interface Updates {
  updater: Updater;
  openDialog: () => void;
}

const UpdateContext = createContext<Updates | null>(null);

function useUpdateContext(): Updates {
  const updates = useContext(UpdateContext);
  if (!updates) {
    throw new Error('In-app update hooks must be used inside UpdateProvider');
  }
  return updates;
}

/** The live update state, and the dialog that shows it. */
export function useUpdates() {
  const { updater, openDialog } = useUpdateContext();
  const snapshot = useSyncExternalStore(updater.subscribe, updater.getSnapshot);
  return { ...snapshot, openDialog };
}

/** "Update required": checks right away and opens the dialog. `start` is null in builds without in-app updates. */
export function useRequiredUpdate() {
  const { updater, openDialog } = useUpdateContext();
  const showSnackbar = useSnackbar();
  const [checking, setChecking] = useState(false);

  const start = async () => {
    setChecking(true);
    const outcome = await updater.checkNow();
    setChecking(false);
    if (outcome === 'available') {
      openDialog();
    } else {
      showSnackbar(
        outcome === 'none'
          ? 'The new version is not available yet. Try again in a few minutes.'
          : 'Could not check for the new version. Try again later.'
      );
    }
  };

  return { checking, start: updater.method === 'none' ? null : start };
}

/** Opens the dialog by itself. Only for the day view, so that it never interrupts adding an entry. */
export function useUpdatePrompt(): void {
  const { promptDue, openDialog } = useUpdates();
  const { status, hasRun } = useSyncSnapshot();
  const focused = useIsFocused();

  // Until a sync run has ended, it is not known whether the "Update required" banner is about to show
  const syncing = !hasRun || status.state === 'syncing';
  const bannerShows = isAppUpdateRequired(status);
  const open = promptDue && focused && !syncing && !bannerShows;

  useEffect(() => {
    if (open) {
      openDialog();
    }
  }, [open, openDialog]);
}

/** Creates the updater, checks at app start and on return to the foreground, and holds the update dialog. */
export function UpdateProvider({ children }: { children: ReactNode }) {
  const [updater] = useState(
    () => new Updater({ fetchImpl: fetch, storage: deviceStorage, platform: updatePlatform, build: updateBuild })
  );
  const { update } = useSyncExternalStore(updater.subscribe, updater.getSnapshot);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    void updater.start();
    return onForeground(() => void updater.onForeground());
  }, [updater]);

  const openDialog = useCallback(() => {
    updater.promptShown();
    setVisible(true);
  }, [updater]);

  if (visible && update.state === 'none') {
    // The release was withdrawn. Without this, the dialog would come back by itself with the next one.
    setVisible(false);
  }

  const startUpdate = async () => {
    await updater.update();
    if (updater.method === 'link' && updater.getSnapshot().update.state !== 'failed') {
      setVisible(false);
    }
  };

  const [context] = useState<Updates>({ updater, openDialog });

  return (
    <UpdateContext.Provider value={context}>
      {children}
      <UpdateDialog
        update={update}
        method={updater.method}
        visible={visible}
        onUpdate={() => void startUpdate()}
        onLater={() => {
          setVisible(false);
          void updater.later();
        }}
        onCancel={() => {
          setVisible(false);
          updater.cancel();
        }}
      />
    </UpdateContext.Provider>
  );
}
