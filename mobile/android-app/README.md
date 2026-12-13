# RawShuffle Android App (`RawShuffle-Android.apk`)

Standalone Android app porting the iOS LiveContainer wrapper 1:1 to Android (Android 8.0 / API 26+)—no sideloading tools, no 7-day re-signing, and no root required.

## Features
- **YouTube & YouTube Music Tabs:** Switch cleanly between `m.youtube.com` and `music.youtube.com` with full `RawShuffle.user.js` injected at `document-start` via AndroidX WebKit (`WebViewCompat.addDocumentStartJavaScript`).
- **Background Playback & Media Controls:** Overrides WebView visibility pausing (`BackgroundWebView`) and runs a foreground `MediaPlaybackService` with `MediaSessionCompat`, giving you Lock Screen, Notification Shade, Bluetooth headphone, and Android Auto **Previous / Play-Pause / Next** controls wired directly into RawShuffle.
- **Native Picture-in-Picture (PiP):** Tap the top-bar Miniplayer icon (or enable **Auto-Miniplayer on Home** in the gear menu) to pop out a clean floating video window.
- **In-App Google Sign-In:** Strips `; wv` from the WebView User-Agent, keeps OAuth popups in-app, and blocks redirects to the official YouTube app or Chrome.

## Installing on Android
1. Download **`RawShuffle-Android.apk`** from the [Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or track updates automatically with **[Obtainium](https://github.com/ImranR98/Obtainium)**).
2. Tap the downloaded `.apk` file and allow **Install unknown apps** if prompted.
3. Open **RawShuffle**, sign into Google once, open any playlist, and toggle RawShuffle ON.

## Optional: Persistent Signing Key for Seamless Over-the-Top Updates
By default, GitHub Actions signs `RawShuffle-Android.apk` with an ephemeral keystore so builds work with zero secrets configured. To allow Android users to install future updates directly over previous versions without uninstalling first, add these 4 optional repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
- `ANDROID_KEYSTORE_BASE64` (base64-encoded `.jks` / `.keystore` file)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
