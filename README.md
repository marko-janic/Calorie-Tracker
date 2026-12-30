# Kcal Tracker

A single-user food diary for energy (kcal), protein, carbohydrates, fat and fibre.

- **App** (`app/`): one Expo codebase for an Android APK (sideloaded) and a web version. Every client keeps a full local copy of the diary in SQLite and works offline.
- **Server** (`server/`): .NET 10 API with SQLite. It is the sync hub and also serves the web UI and the APK.
- **Deployment** (`deploy/`): one compose project (`kcal`) with the server and Caddy (TLS via the Cloudflare DNS challenge).

`plan.md` is the complete specification. This README is the setup and operations runbook.

## Contents

1. Local development
2. First-time setup on the VM
3. Operations
4. Non-interference with Home Assistant and wg-easy
5. CI/CD secrets and the signing key
6. AI import with your own API key
7. In-app updates

---

## 1. Local development

| Task | Command |
|---|---|
| Server tests | `dotnet test server/Kcal.sln` |
| Run the server (http://localhost:5080, data in `server/Kcal.Server/.data/`) | `dotnet run --project server/Kcal.Server` |
| First pairing code (local) | `dotnet run --project server/Kcal.Server -- pair` |
| App checks | `cd app && npm ci && npm run typecheck && npm run lint && npm test` |
| Visual tests | They run in CI only. Baselines are generated on Linux, so do not run them on Windows. See "Visual baselines" below. |
| App on web (Expo dev server, http://localhost:8081) | `cd app && npm run web` |
| App on Android (Expo Go) | `cd app && npm start`, then connect to `http://<pc-ip>:5080` in Settings. Plain HTTP works in development builds only. |
| Web UI served by the local server | `cd app && npx expo export --platform web --output-dir ../server/Kcal.Server/wwwroot`, then `dotnet run --project server/Kcal.Server` and open http://localhost:5080 |
| API requests | Open `bruno/` in Bruno (see `bruno/README.md`) and use the `local` environment. |

**Versioning:** the version of a release is its Git tag. Merging to `main` builds and publishes nothing, and PRs don't need a version bump. To release, tag the commit on `main` and push the tag (minor and patch must stay below 100):

```powershell
git tag v0.4.0
git push origin v0.4.0
```

`VERSION` in the repo is only what local builds and the PR test APK use; the release workflow overwrites it with the tag before building, so there is no need to keep it in step. Installed Android apps offer the new version by themselves, see "In-app updates".

### Visual baselines

The `visual` job in `pr.yml` shoots the main screens of the web build (4 variants: mobile and desktop, light and dark) with Playwright and compares them with the PNGs in `app/e2e/baselines/`. It runs on pull requests to `main`, on pushes to `main` and before a release. A mismatch fails the check; download the `playwright-report` artifact of the run to see expected, actual and diff.

The job also runs functional browser tests that take no screenshots (`app/e2e/import-ai.spec.ts`). They run once, in the `functional` project of `app/playwright.config.ts`, instead of in all 4 variants.

To update the baselines after an intended UI change:

1. Open **Actions → Update visual baselines → Run workflow** and pick the PR branch (it refuses to run on `main`).
2. The job commits the changed PNGs to that branch. Pull them, look at the images, then let the `visual` check re-run.

The job pushes with the repository secret `BASELINE_PUSH_TOKEN`, a fine-grained PAT with `contents: write` for this repository only (a push with the default token would not re-run the checks).

The Playwright container image (`mcr.microsoft.com/playwright:v<version>-noble`) in both workflows must match the `@playwright/test` version in `app/package.json`. Bump all three together.

---

## 2. First-time setup on the VM

1. **Cloudflare token:** create a custom API token for kcal only.
   - Permissions: Zone > DNS > Edit, Zone > Zone > Read.
   - Zone resources: Include > Specific zone > `example.com`.
   - Optional: client IP filtering, if the home public IP is static.
2. **Cloudflare DNS:** add the A records `kcal.example.com` and `ui.kcal.example.com`.
   - Value: the VM's LAN IP.
   - Proxy status: **DNS only** (grey cloud).
   - TTL: Auto.
   - The VM's IP must be fixed (static or DHCP reservation).
3. **Ports on the VM:** run `sudo ss -tlnp | grep ':443'` and `sudo ss -ulnp | grep ':443'`.
   - Empty output: keep `KCAL_HTTPS_PORT=443`.
   - Otherwise: use `8443` and set `KCAL_UI_ORIGIN=https://ui.kcal.example.com:8443`. All URLs then include `:8443`.
4. **Install the files on the VM:**
   ```sh
   sudo mkdir -p /opt/kcal
   sudo cp deploy/docker-compose.yml /opt/kcal/
   sudo cp deploy/.env.example /opt/kcal/.env
   sudo nano /opt/kcal/.env          # fill in CLOUDFLARE_API_TOKEN
   sudo chown root:root /opt/kcal/.env
   sudo chmod 600 /opt/kcal/.env
   ```
5. **Private images only:** if the GHCR images are private, run `docker login ghcr.io -u <github-user>` with a personal access token that has `read:packages`.
6. **Start:** in `/opt/kcal`, run `docker compose up -d`, then watch `docker compose logs -f caddy` until both certificates are obtained.
7. **First pairing code:** `docker compose exec kcal-server kcal pair`. The server also logs a fresh code at startup while no device is paired.
8. **PC:** open `https://ui.kcal.example.com` and pair with the code (device name e.g. "PC browser").
9. **Phone**, on home Wi-Fi or with WireGuard on:
   1. Open `https://kcal.example.com/download/kcal.apk` and install the app. Allow "Install unknown apps" for the browser once. The APK needs a 64-bit (arm64) phone.
   2. Go to Settings → Connect and enter `https://kcal.example.com`. Allow the local network permission if Android asks for it.
   3. Pair with a code from the web UI (Settings → Devices → "Pair a new device").
10. **DNS rebind check** on a device on home Wi-Fi: `nslookup kcal.example.com` must return the VM's IP.
    - If it fails while `nslookup kcal.example.com 1.1.1.1` works, the router's DNS rebind protection is blocking a public name that points to a private IP.
    - Add `kcal.example.com` and `ui.kcal.example.com` to the router's rebind exceptions. On a FRITZ!Box: Home Network → Network → Network Settings → DNS Rebind Protection.
    - WireGuard clients use the DNS server wg-easy hands out (1.1.1.1 by default) and are not affected.

The Cloudflare token can technically edit every record in `example.com`, including `wireguard.example.com`, because Cloudflare tokens cannot be limited to single records. In operation Caddy only touches its own `_acme-challenge.…` TXT records. Keep `.env` readable by root only.

---

## 3. Operations

All commands run in `/opt/kcal`.

- **Update**
  - With Watchtower (`docker compose --profile autoupdate up -d`): automatic, only for the kcal containers.
  - Without: `docker compose pull && docker compose up -d`.
  - To pin a version, set `KCAL_VERSION=v0.3.0` in `.env`.
- **Logs:** `docker compose logs -f kcal-server`.
- **Backups**
  - The server writes a nightly `VACUUM INTO` snapshot and keeps the newest 14.
  - Snapshots live in the volume `kcal_kcal-data` under `backups/`.
  - Proxmox VM backups also include them.
  - Every synced client holds a full copy too.
- **Restore**
  1. `docker compose stop kcal-server`
  2. Copy a snapshot over `kcal.db` in the volume and delete `kcal.db-wal` and `kcal.db-shm`, e.g.
     ```sh
     VOLUME=$(docker volume inspect kcal_kcal-data --format '{{ .Mountpoint }}')
     sudo cp "$VOLUME/backups/kcal-2026-11-03.db" "$VOLUME/kcal.db"
     sudo rm -f "$VOLUME/kcal.db-wal" "$VOLUME/kcal.db-shm"
     ```
  3. `docker compose start kcal-server`
  - Clients with newer local changes push them again on their next sync.
- **New pairing code:** `docker compose exec kcal-server kcal pair`.
- **Revoke a device:** in the app, Settings → Devices → remove.

---

## 4. Non-interference with Home Assistant and wg-easy

- **Own compose project:** `kcal`, with its own network and volumes.
- **One port pair:** it publishes only `KCAL_HTTPS_PORT` (tcp and udp).
- **Nothing else touched:**
  - wg-easy, its DNS setting and its port;
  - the router and port forwarding;
  - Home Assistant;
  - the `wireguard.example.com` record.
- **Cloudflare changes:**
  - two new DNS-only A records;
  - temporary `_acme-challenge` TXT records.
- **Watchtower** (optional) only updates containers labelled `com.centurylinklabs.watchtower.enable=true`.

Check after changes: Home Assistant and wg-easy keep working, and `docker ps` shows only the `kcal-*` containers as new.

---

## 5. CI/CD secrets and the signing key

Workflows (GitHub-hosted runners):
- `.github/workflows/pr.yml` ("CI"; pull requests to `main`, pushes to `main`, and before a release): server tests, app typecheck, lint and tests, visual tests.
- `.github/workflows/pr-apk.yml` (on request, started by hand): a debug-signed test APK, linked in the run summary. See "Test APK from a pull request" below.
- `.github/workflows/release.yml` (push of a tag `vX.Y.Z`): all CI checks must pass first; the tag becomes the version → signed APK (arm64 only) → server and Caddy images (amd64, arm64) on GHCR, tagged `v<version>` and `latest` → GitHub Release with the APK.

Repository secrets:

| Secret | Content |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of `kcal-release.p12` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | `kcal` |
| `ANDROID_KEY_PASSWORD` | key password (same as the keystore password for PKCS12) |

The release workflow fails if any of them is missing; it never publishes a debug-signed APK. Local `assembleRelease` builds without the `KCAL_UPLOAD_*` variables fall back to debug signing.

Create the signing key once on the dev PC (Java 21):

```powershell
keytool -genkeypair -v -storetype PKCS12 -keystore kcal-release.p12 -alias kcal -keyalg RSA -keysize 4096 -validity 36500
[Convert]::ToBase64String([IO.File]::ReadAllBytes("kcal-release.p12")) | Set-Clipboard
```

**Back up `kcal-release.p12` and its password** (e.g. in a password manager). Android only installs updates signed with the same key. Losing it means uninstalling and reinstalling the app; sync restores the data afterwards.

The `GITHUB_TOKEN` covers the GHCR pushes and the release, through the workflow permissions.

### Test APK from a pull request

`pr-apk.yml` builds an APK only on request: Actions tab → "PR APK" → "Run workflow", and pick the branch of the pull request. New pushes are not built automatically; run it again for a newer APK.

It links the APK in the run summary. On the phone, open the link while logged in to GitHub, allow "Install unknown apps" for the browser once, and install it.

- The app is called "Kcal PR" and has its own application ID (`cloud.janic.kcal.pr`, switched by `KCAL_APP_VARIANT=pr` in `app/app.config.ts`). It installs next to the release app, keeps its own local data and is paired like a new device.
- It is signed with the debug key and the workflow uses no secrets, so it can never replace the release app.
- It is built for arm64 phones only and kept for 14 days.
- It uses the API version of the pull request. Against an older server it shows the "server is older" message and works offline only.

---

## 6. AI import with your own API key

Besides the copy/paste flow, **AI import** can call an LLM directly. Add a key for OpenAI, Anthropic or Google Gemini in **Settings → AI import** and the import screen gets an "Ask AI" button that also takes up to 3 photos (camera or gallery). The reply goes through the same validation and editable preview as a pasted answer; nothing is saved until you tap "Save all". Without a key the screen works as before, with a hint that points to the AI settings.

**Privacy**

- The device or browser calls the provider's API directly. The server is not involved: no key, prompt or photo is ever sent to it. It only allows the browser to reach the three provider addresses (the `connect-src` rule in `SecurityHeadersMiddleware.cs`).
- Keys, the active provider, the model choice, the photo compression step and the per-provider acknowledgement live only on the device (key prefix `kcal.ai.`): Android SecureStore on Android, `localStorage` in the browser. They are never synced, are not part of the database, and "Disconnect" in Settings does not clear them. Only "Remove key" deletes a key.
- The browser storage is weaker than Android's secure storage (any script on the site can read it). The AI settings say so, and advise a scoped key with a spend limit that is used for this app only.
- **Accepted risk (review finding F2):** on the web the key is stored in clear text in `localStorage` and persists across browser restarts. Any script running on the app's origin (XSS, a compromised dependency, a browser extension with page access) can read it. This is accepted because the web app must be able to set its own key and keep it after the browser is closed, and no client-side storage can prevent same-origin reads. It is limited by the strict CSP (`script-src 'self'`), by the warning in the AI settings, and by using a scoped key with a spend limit. Revoke the key at the provider if the device or site may be compromised.
- **Accepted risk (Android backup):** Android's automatic backup may include the saved key, but only in encrypted form. What is needed to decrypt it never leaves the phone, so the copy in the backup is useless to anyone else. After restoring the backup on a new phone, the app can't read the old key either. It acts as if no key is saved, and you enter it again.
- Prompts, replies and the photos as they are sent are kept in memory only and are dropped after the request. Photos are re-encoded to JPEG (this also handles HEIC) and sent as base64. The JPEG re-encoding drops EXIF/GPS metadata, and the re-encoded copy in the app cache is deleted right away (native only). The picked image stays in the app cache while the photo is attached, so it can be encoded again with another compression step. It is deleted when the photo is removed, the AI has answered or the screen closes; if the app is killed before that, it stays until Android clears the cache.
- The key is never logged and is removed from error messages and from the raw reply that is shown after an unparseable answer.

**Behaviour**

- One provider is active at a time, with one key per provider. Without a model of its own the provider follows the app's default model, so updates of the app can improve the results; picking a model (or entering a model ID) pins it until "Reset to app default".
- "Test key" sends a minimal request to the selected model (a few tokens), because listing models is a separate permission and does not show that a key may generate. The model list is fetched afterwards and only fills the model menu. A restricted OpenAI key needs "Model capabilities: Request"; "List models: Read" is optional.
- Requests time out after 60 seconds, can be cancelled, and are never retried automatically, except once without the JSON parameter when a provider answers 400 to it.
- **Refinement:** under the preview, "Not right? Ask the AI to adjust it" takes a correction in your own words (e.g. "that was much less salmon, about 100 g"). It is one stateless request: the original description, the current preview (with your manual edits, and without items you removed) and the correction go to the provider, and the complete corrected list replaces the preview. Photos are not sent again, because they are dropped after the first answer. "Undo last adjustment" brings the previous preview back. A failed adjustment leaves the preview untouched and offers "Copy prompt instead", which copies the refinement prompt for the manual flow. It needs a key, so the screen without a key is unchanged.
- Photos: the compression slider in the AI settings (Original, High 2048 px, Medium 1280 px (default), Low 768 px) resizes the long side and sets the JPEG quality. Changing it also applies to photos that are already attached. Models known not to read images drop the photos (with a hint). Unknown models get them, and a rejection offers "retry with text only".
- On the web the Anthropic call carries the `anthropic-dangerous-direct-browser-access` header. CORS preflights of all three providers were checked (December 2026) and are allowed. If a provider blocks the browser request anyway, the app says so and points to the Android app or copy/paste.

**Maintenance:** default models, which models are known to read photos or support structured output, the provider size limits, the photo limit and the timeout are in `app/src/ai/constants.ts`. Check them against the providers' docs from time to time.

**Shipping:** the feature adds the native modules `expo-image-picker` and `expo-image-manipulator` (plus the picker config plugin and its permission strings), so it needs a new APK. The in-app update flow installs it as usual; the web build only needs a redeploy. The visual baselines of the AI import screen change (the hint), so run "Update visual baselines" for the PR.

---

## 7. In-app updates

**Android** asks GitHub for the latest release of this repository when the app starts or returns to the foreground, at most every 6 hours after a successful check. It works without a server. A failed check stays silent and is repeated at the next opening.

- If the release is newer than the installed app, the day view shows a popup with the version and the download size. Nothing is downloaded before "Update" is tapped.
- **Update** downloads the APK into the app's cache and opens Android's install screen. The first time, Android asks to allow Kcal to install apps. Entries, settings, AI keys and the pairing stay, and the database is upgraded when the new version starts.
- **Later** silences the popup for that version. The update stays available in Settings → About.
- Used, incomplete and outdated downloads are deleted at the next start. A complete one is kept until it is installed.
- A release counts only if its tag is `vX.Y.Z` and it contains `kcal-X.Y.Z.apk`. Drafts and pre-releases are never offered.
- The APK is built for arm64 only. 32-bit phones are not supported.
- "Kcal PR" and development builds never offer updates, because a release APK cannot replace them.
- Versions without this feature (0.3.0 and older) need one more manual update from `/download/kcal.apk`.

**Web:** reloading the page is enough. The web version never contacts GitHub. **iPhone:** prepared, but off until `IOS_UPDATE_LINK` in `app/src/update/platform.native.ts` is set; the popup then opens that link.

The server updates itself separately (see "Operations"). It still serves the APK for first installs.

### When to raise the compatibility numbers

App and server don't need the same version. Sync pauses only if one of these two numbers says so, and every raise makes users update before they can sync again. Local use always continues, and waiting changes are sent after the update.

| Number | Where | Raise it when |
|---|---|---|
| Minimum app version | `MinAppVersion` in `server/Kcal.Server/ServerInfo.cs` | a server change breaks older apps, but the new app still works with the same API version. Set it to the first app version that works. Older apps show "Update required". |
| API version | `ApiVersion` in `server/Kcal.Server/ServerInfo.cs` **and** `SUPPORTED_API_VERSION` in `app/src/sync/versions.ts` | the sync API changes so that old and new don't understand each other in either direction. Always raise both together. The older side is told to update: the app shows "Update required", or says that the server is older. |

Raise neither for changes that both sides tolerate, such as a new optional field, a new screen or a bug fix.

During a release the server image is published a few minutes before the GitHub Release. If a number was raised, "Update required" can say in that time that the new version is not available yet.
