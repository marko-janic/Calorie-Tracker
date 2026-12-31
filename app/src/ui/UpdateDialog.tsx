import { StyleSheet } from 'react-native';
import { Button, Dialog, Portal, ProgressBar, Text } from 'react-native-paper';

import type { UpdateMethod, UpdateState } from '../update/updater';

/** An update that the dialog can show. */
type OfferedUpdate = Exclude<UpdateState, { state: 'none' }>;

interface UpdateDialogProps {
  update: UpdateState;
  method: UpdateMethod;
  visible: boolean;
  onUpdate: () => void;
  onLater: () => void;
  onCancel: () => void;
}

/**
 * The one update dialog, for the day view, Settings and the "Update required" banner. Only the back button closes
 * it, which counts as "Later". During a download nothing but "Cancel" does.
 */
export function UpdateDialog({ update, method, visible, onUpdate, onLater, onCancel }: UpdateDialogProps) {
  if (update.state === 'none') {
    return null;
  }
  const downloading = update.state === 'downloading';
  const { title, button } = LABELS[update.state];
  return (
    <Portal>
      <Dialog
        visible={visible}
        dismissable={false}
        dismissableBackButton={!downloading}
        onDismiss={downloading ? undefined : onLater}
      >
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Content>
          <UpdateText update={update} method={method} />
        </Dialog.Content>
        <Dialog.Actions>
          {downloading ? (
            <Button onPress={onCancel}>{button}</Button>
          ) : (
            <>
              <Button onPress={onLater}>Later</Button>
              <Button onPress={onUpdate}>{button}</Button>
            </>
          )}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const LABELS: Record<OfferedUpdate['state'], { title: string; button: string }> = {
  available: { title: 'Update available', button: 'Update' },
  downloading: { title: 'Downloading update', button: 'Cancel' },
  ready: { title: 'Ready to install', button: 'Install' },
  failed: { title: 'Update failed', button: 'Try again' }
};

function UpdateText({ update, method }: { update: OfferedUpdate; method: UpdateMethod }) {
  switch (update.state) {
    case 'available':
      return (
        <>
          <Text variant="bodyMedium">{`Kcal ${update.release.version} is available.`}</Text>
          {method === 'install' ? (
            <Text variant="bodyMedium">{`Download size: ${formatMegabytes(update.release.size)} MB`}</Text>
          ) : null}
        </>
      );
    case 'downloading':
      return (
        <>
          <Text variant="bodyMedium">
            {`Kcal ${update.release.version} · ${formatMegabytes(update.receivedBytes)} of ${formatMegabytes(update.release.size)} MB`}
          </Text>
          <ProgressBar progress={Math.min(update.receivedBytes / update.release.size, 1)} style={styles.progress} />
        </>
      );
    case 'ready':
      return (
        <Text variant="bodyMedium">
          {`Kcal ${update.release.version} is downloaded. Android asks you to confirm the installation. Your data stays on this device.`}
        </Text>
      );
    case 'failed':
      return (
        <Text variant="bodyMedium">
          {update.reason === 'download'
            ? 'The download did not finish. Check your connection and try again.'
            : method === 'link'
              ? 'The update page could not be opened.'
              : "Android's installer could not be opened."}
        </Text>
      );
  }
}

function formatMegabytes(bytes: number): string {
  return String(Math.round(bytes / 1_000_000));
}

const styles = StyleSheet.create({
  progress: { marginTop: 16 }
});
