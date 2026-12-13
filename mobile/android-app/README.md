# RawShuffle Android App (`RawShuffle-Android.apk`)

Standalone Android app for **YouTube**, **YouTube Music**, and **Spotify Web** (Android 8.0 / API 26+)—no sideloading tools, no 7-day re-signing, and no root required.

## Features
- **YouTube, YT Music & Spotify Tabs:** Switch cleanly between `m.youtube.com`, `music.youtube.com`, and `open.spotify.com` with `RawShuffle.user.js` injected at `document-start` via AndroidX WebKit (`WebViewCompat.addDocumentStartJavaScript`).
- **Widevine DRM Support for Spotify Web:** Automatically grants `RESOURCE_PROTECTED_MEDIA_ID` on `open.spotify.com` so full Spotify tracks play directly inside the app.
- **Background Playback & Media Controls:** Overrides WebView visibility pausing (`BackgroundWebView`) and runs a foreground `MediaPlaybackService` with `MediaSessionCompat` for Lock Screen, Notification Shade, Bluetooth, and Android Auto **Previous / Play-Pause / Next** controls.
- **Native Picture-in-Picture (PiP):** Tap the top-bar Miniplayer icon (or enable **Auto-Miniplayer on Home** in the gear menu) for floating YouTube / YT Music video playback.
- **In-App Sign-In & Link Guard:** Keeps Google/Spotify OAuth popups in-app and blocks redirects out to external apps.

## Installing on Android
1. Download **`RawShuffle-Android.apk`** from the [Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or auto-update via **[Obtainium](https://github.com/ImranR98/Obtainium)**).
2. Tap the `.apk` and allow **Install unknown apps** if prompted.
3. Open **RawShuffle**, sign in once, open any playlist, and toggle RawShuffle ON.

## Optional: Persistent Signing Key for Seamless Updates
By default, GitHub Actions signs `RawShuffle-Android.apk` with an ephemeral keystore so builds work with zero secrets configured. To allow over-the-top updates without uninstalling first, add these 4 optional repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
