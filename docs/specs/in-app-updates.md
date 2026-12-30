# In-app updates for Android

Status: ready to build. Date: 2026-12-29.

## Problem Statement

Kcal is installed outside the Play Store, so nothing updates it automatically. The app can notice a newer version, but for a normal update it only shows a button in Settings, which is easy to miss. The button opens the browser, and the user has to find the downloaded file and install it.

The app also only hears about updates from the server it is paired with. A phone without a server never learns that a new version exists.

The APK is about 123 MB, because it contains the native code for four processor types. A current phone uses one of them.

## Solution

When a new version is published on GitHub, the Day view shows a popup with the version and the download size, and two choices: "Update" and "Later".

- **Update** downloads the APK inside the app and shows progress. Android then asks the user to confirm, and installs the new version over the old one. All local data stays.
- **Later** closes the popup. It does not come back for that version. The update stays available in Settings.

The APK shrinks to about 40 MB by building only for current (arm64) phones.

The same popup is prepared for iPhone, where it will open a link instead. It stays off there until a link is configured.

## User Stories

### Hearing about an update

1. As an Android user, I want a popup when a new version is out, so that I don't have to look in Settings.
2. As an Android user without a server, I want to hear about updates too, so that my app does not stay old forever.
3. As an Android user away from home, I want the check to work without reaching my server, so that I can update from anywhere.
4. As an Android user, I want to see the new version number, so that I know what I am installing.
5. As an Android user on mobile data, I want to see the download size first, so that I can wait for Wi-Fi.
6. As an Android user, I want the popup only on the Day view, so that it never interrupts me while I add food.
7. As an Android user, I want a failed update check to stay silent, so that being offline does not show me errors.
8. As an Android user, I want the app to start as fast as before, so that the update check never makes me wait.
9. As an Android user on the newest version, I want to see nothing about updates.

### Saying "Later"

10. As an Android user, I want to tap "Later", so that I can keep using the app now.
11. As an Android user, I want "Later" to be remembered for that version, so that I am not asked again each time I open the app.
12. As an Android user, I want to be asked again when an even newer version comes out, so that I don't miss it.
13. As an Android user, I want an update button in Settings even after "Later", so that I can update when I choose.

### Updating

14. As an Android user, I want the download to start when I tap "Update", so that I don't have to use the browser.
15. As an Android user, I want nothing downloaded before I tap "Update", so that my mobile data is not used without asking.
16. As an Android user, I want to see download progress, so that I know it is working.
17. As an Android user, I want to cancel a running download, so that I can go back to the app.
18. As an Android user, I want a message and a "Try again" button when the download fails, so that I can recover from a bad connection.
19. As an Android user, I want Android's install screen to open when the download is done, so that I only have to confirm.
20. As an Android user, I want my entries, targets, settings, AI keys and server pairing to survive the update, so that nothing has to be set up again.
21. As an Android user, I want the local database to be upgraded when the new version starts, so that I don't have to do anything.
22. As an Android user updating for the first time, I want to be able to continue after allowing Kcal to install apps, so that the permission step does not cost me a second download.
23. As an Android user who cancelled Android's confirmation, I want to be able to install later without a new download if the file is still there.
24. As an Android user, I want used, failed and outdated downloads to be deleted, so that they don't fill my phone.
25. As an Android user, I want a download of about 40 MB instead of 123 MB, so that updates are quicker.

### App and server versions

26. As a paired user, I want sync to keep working when app and server versions differ but are compatible, so that tapping "Later" does not stop my sync.
27. As a paired user with an app that is too old, I want the "Update required" banner to start the same in-app download, so that I can fix it on the spot.
28. As a paired user with an app that is too old, I want to keep using my diary locally, so that I am never locked out.
29. As a paired user with a server that is too old, I want to be told that the server is the older side, so that I don't look for an app update that would not help.
30. As a paired user, I want changes made while sync is paused to be sent after the update, so that nothing is lost.
31. As a user who sees the "Update required" banner, I don't want the update popup as well, so that I am not asked twice.

### Other platforms and builds

32. As a web user, I want no update popup, because reloading the page is enough.
33. As a tester with a "Kcal PR" build, I want no update popup, because the release APK would install as a separate app.
34. As a developer running a local development build, I want no update popup, because a release APK is signed with a different key and could not replace it.
35. As the maintainer, I want the iPhone popup to need only a link, so that I don't have to redesign updating when I add iPhone.
36. As a future iPhone user, I don't want to see an update popup that does nothing.

### Publishing

37. As the maintainer, I want pushing a version tag to stay the only step for a release.
38. As the maintainer, I want the app to ignore a release that has no usable APK, so that a failed or half-finished release is never offered.
39. As the maintainer, I want the README to explain when to raise the compatibility numbers, so that I don't break sync for older apps.

## Implementation Decisions

### Where updates come from

- The Android app asks GitHub for the latest release of the public Calorie-Tracker repository. It no longer uses the paired server to find or download an update.
- GitHub's "latest release" leaves out drafts and pre-releases, so those are never offered.
- A release counts only if its tag has the form `vX.Y.Z`, it contains the APK named after that version, and that APK has a size. Anything else is treated as "no update".
- An update exists when the release version is higher than the installed version. The existing version comparison is reused.
- The server keeps updating itself separately (Watchtower or by hand). It also keeps bundling and serving the APK, which the web version's "Get the Android app" button uses for first installs.

### When the app checks

- It checks when the app starts and when it returns to the foreground, if the last successful check is at least 6 hours old. GitHub allows 60 unauthenticated requests per hour per IP address, so the check must not be tied to the 60-second sync.
- The check runs in the background, has a timeout, and never throws or shows an error. A failed check does not count, so the next opening tries again.
- The result of the last successful check is stored on the device. Popup and Settings button therefore also work between checks.
- Tapping "Update required" checks immediately, whatever the interval. If no newer release is found or GitHub cannot be reached, the user gets a short message and can try again. This can happen for a few minutes during a release, because the server image is published before the GitHub Release.

### The updater

- A new updater module holds all update logic: checking, remembering "Later", downloading, opening the installer and cleaning up. It is framework-free and exposes a snapshot and a subscription, like the sync engine.
- Everything it needs from outside is passed in: the network request, device storage, the clock, the installed version, and a platform part that downloads files and opens the installer.
- It is separate from the sync engine and works without a paired server.
- Its states are: nothing to do, update available, downloading (with progress), ready to install, and failed.
- "Later" and the last check are kept in device-local key/value storage. They must not go into the sync state, because disconnecting from a server clears it. No database change is needed.

### The popup

- One dialog is used everywhere: by the Day view, the Settings button and the "Update required" banner.
- It opens by itself only on the Day view, only if an update is available, and only if the user has not chosen "Later" for that version.
- It shows the version and the size. It has no release notes and does not block mobile data.
- Closing it with the back button counts as "Later".
- During a download it shows progress and "Cancel". It stays in front, so the user cannot start an entry that would be lost when the installation closes the app.
- "Later" is the only thing that silences a version. If the user tapped "Update" but the installation did not happen, the popup returns the next time the app is opened.
- While the app-side "Update required" banner is showing, the popup does not open by itself. "Later" has no effect on the banner.

### Download and installation

- The APK is downloaded to the app's cache folder. A download is complete only if its size matches the size GitHub gave.
- The app then opens the file, which brings up Android's own install screen. Android checks that the new APK has the same app ID and signing key, so the app does not add its own signature check.
- The release app gets the Android permission to request package installations. "Kcal PR" builds do not need it.
- `expo-file-system` provides the download, its progress and opening the file. It is not a dependency on `main` yet, although the AI import branch has it, so this work adds it.
- On start, the app deletes every downloaded APK except a complete one that is newer than the installed version. That one is kept because Android may close the app when the user first allows it to install apps. The next attempt reuses it.
- After the installation Android normally offers to open the app. No reload is needed, and the existing database migrations run on first start.

### Platforms

- Each platform has one update method: Android downloads and installs, iPhone opens a link, and web has none.
- The iPhone link is a single, empty setting. While it is empty, the updater is off on iPhone: no check and no popup.
- On the web nothing changes. The Reload button and its server version check stay, and the web version never contacts GitHub.
- The updater is also off in "Kcal PR" builds, recognised by their application ID, and in development builds.

### App and server compatibility

- The existing rules stay. Sync pauses only if the app is below the server's minimum app version, or if the two API versions differ. App and server do not need the same version number.
- The server-side "older than this app" message stays as it is, without a download.
- The server's version number no longer decides whether Android offers an update.

### Release build

- The release workflow builds the APK for arm64 only, as the pull request builds already do. 32-bit phones are no longer supported.
- The asset name, the version code and the signing stay as they are.

### README

- Describe the new update flow and the arm64-only APK.
- Explain when to raise the minimum app version and the API version.

## Testing Decisions

- Tests check what the user or the outside world can see: which state the updater reports, what it requests, what it stores, and whether it opens the installer. They do not check internal calls or private state.
- There is one seam: the updater module with its outside parts replaced by fakes (GitHub's answers, storage, clock, downloads and installer).
- Behaviour to cover through that seam:
  - newer, equal and older releases;
  - releases with a malformed tag, without an APK or with the wrong APK name;
  - offline, timeout, rate limit and unreadable answers, which all stay silent;
  - the 6-hour interval, the retry after a failed check, and the forced check for "Update required";
  - "Later" for one version, a newer version after "Later", and both after a restart;
  - progress, cancel, failure, retry and an incomplete file;
  - a finished download that is reused after a restart;
  - cleaning up old and incomplete files;
  - iPhone without a link, iPhone with a link, web, "Kcal PR" and development builds.
- Prior art: the sync engine tests (a framework-free module with in-memory fakes), the barcode lookup tests (a stubbed network request with timeouts and bad answers), and the app config tests (differences between release and "Kcal PR" builds). The new permission is covered by extending the app config tests.
- The existing browser tests fail on any request that leaves localhost, so they also prove that the web version does not contact GitHub. No visual baselines should change.
- Automated tests cannot tap through Android's own screens. Test this by hand on a real phone with release-signed builds:
  1. Update from one version to the next, including the first-time permission.
  2. Check that entries, settings and pairing are still there.
  3. Cancel Android's confirmation, reopen the app and install without a new download.
  4. Check that the downloaded file is gone after the update.

## Out of Scope

- Installing without Android's confirmation.
- Downloading updates in the background or before the user asks.
- Release notes in the popup.
- An update popup on the web.
- Building, testing or distributing an iPhone app, and Apple registration.
- The Play Store or any other app store on Android.
- Registering with Google for Android developer verification.
- Requiring identical app and server versions.
- Changes to how the server updates itself.
- APKs for 32-bit phones.

## Further Notes

- **Check the installer first.** `expo-file-system` can open a file with the matching Android app. That was read in its code but not tried with an APK on a phone. Prove it early. If it does not work, use another way to open Android's installer, such as `expo-intent-launcher`; the rest of the design stays the same.
- **One last manual update.** Versions released before this feature do not have the popup. Those phones need one more update the old way.
- **Android developer verification.** Google plans to extend this rule worldwide in 2027. Once it applies to a phone, installing or updating an unregistered app fails unless the owner has allowed unregistered apps. It affects every way of installing the APK, not just this popup. The maintainer has decided not to register for now.
- **The signing key.** Updates only install if they are signed with the same key. If the key is lost, every user has to uninstall and reinstall.
- **iPhone later.** The version check would still ask GitHub, while the iPhone version may become available later than the GitHub Release. Decide how to handle that as part of the iPhone work.
- **Branch.** Build this in a new worktree on a new branch from an up-to-date `main`. The AI import branch also adds `expo-file-system`, so expect a small conflict in the package files when both are merged.
