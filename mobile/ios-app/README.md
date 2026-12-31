# RawShuffle for iOS — LiveContainer Standalone App (`mobile/ios-app`)

A lightweight, native SwiftUI `WKWebView` player for **YouTube** and **YouTube Music** with **RawShuffle v1.6.6** built in—designed for **[LiveContainer](https://github.com/LiveContainer/LiveContainer)** with **0 App Extensions (`.appex`)** and **0 extra SideStore App IDs**.

> **Looking for Spotify on iOS?** Use the zero-substrate native tweak **`RawShuffleSpotify.dylib`** in [`mobile/ios-tweaks/`](../ios-tweaks/) with your sideloaded Spotify IPA inside LiveContainer.

## Features
- **Works inside LiveContainer on a Free Apple ID:** Zero app extensions, so it imports and launches cleanly inside LiveContainer without consuming SideStore's 3-app / 10-App-ID limit.
- **YouTube & YT Music Tabs (with Tab Memory):** Switch between `m.youtube.com` and `music.youtube.com` from the top segmented picker while remembering your active playlist on each tab.
- **Full RawShuffle Engine Built In:** Bundles `userscript/RawShuffle.user.js` (CSPRNG shuffling across 2,500+ tracks, sticky Song/Video mode on YT Music, `0:00` track start enforcement, instant playlist search `🔍`, and manual-pick history).
- **Background Audio & Picture-in-Picture:** Configured with `AVAudioSession` playback mode, `UIBackgroundModes: audio`, PiP support, and `MediaSession` Lock Screen / CarPlay controls.

## How to Install (No Mac Required)
1. Download **`RawShuffle-LiveContainer.ipa`** from the [RawShuffle Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or run **Actions → Build & Release RawShuffle (All Platforms)** manually).
2. Import **`RawShuffle-LiveContainer.ipa`** into **LiveContainer** (`+` icon) and launch.

## Easy Updates (LiveContainer Source)
1. In LiveContainer, open the **Sources** tab and add this URL:
   ```
   https://github.com/ZEKEyo/RawShuffle/releases/latest/download/livecontainer.json
   ```
2. When a new version is out, tap **Install** on RawShuffle in that source.

The URL always serves the newest release. Sources can only list apps, so the `.dylib` tweaks are updated [separately](../ios-tweaks/README.md#update-the-dylibs-with-a-shortcut).
