# RawShuffle for iOS — LiveContainer Standalone App (`mobile/ios-app`)

A lightweight, native SwiftUI `WKWebView` YouTube & YouTube Music player with **RawShuffle v1.2.1** built in—specifically designed for **[LiveContainer](https://github.com/LiveContainer/LiveContainer)** with **zero App Extensions (`.appex`)** and **0 extra Apple Developer App IDs**.

## Features
- **Works inside LiveContainer on a Free Apple ID:** Contains zero app extensions, so it imports and launches cleanly inside LiveContainer without consuming SideStore's 3-app / 10-App-ID limit.
- **Full RawShuffle Engine Built In:** Automatically bundles `userscript/RawShuffle.user.js` (CSPRNG shuffling across 2,500+ songs, instant playlist search `🔍`, manual-pick history, and optional Cloudflare LavaRand entropy).
- **Background Audio & Picture-in-Picture:** Configured with `AVAudioSession` playback mode, `UIBackgroundModes: audio`, PiP support, and `MediaSession` lock-screen Next/Previous hooks.
- **YouTube & YouTube Music Switcher:** Tap the top bar to switch between `m.youtube.com` and `music.youtube.com` anytime.

## How to Get the `.ipa` (No Mac Required)
- **From Releases:** Download **`RawShuffle-LiveContainer.ipa`** from the [RawShuffle Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest).
- **Build On-Demand:** Open the **Actions** tab in `ZEKEyo/RawShuffle` → **Build iOS LiveContainer App & Dylibs** → **Run workflow**, then download the `RawShuffle-LiveContainer-IPA` artifact.
- **Install on iPhone:** Import **`RawShuffle-LiveContainer.ipa`** into **LiveContainer** (`+` icon) and launch.
