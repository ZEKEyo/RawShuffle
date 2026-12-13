# RawShuffle for iOS — LiveContainer Standalone App (`mobile/ios-app`)

A lightweight, native SwiftUI `WKWebView` player for **YouTube**, **YouTube Music**, and **Spotify Web** with **RawShuffle v1.4.2** built in—designed for **[LiveContainer](https://github.com/LiveContainer/LiveContainer)** with **0 App Extensions (`.appex`)** and **0 extra SideStore App IDs**.

## Features
- **Works inside LiveContainer on a Free Apple ID:** Zero app extensions, so it imports and launches cleanly inside LiveContainer without consuming SideStore's 3-app / 10-App-ID limit.
- **YouTube, YT Music & Spotify Tabs:** Switch between `m.youtube.com`, `music.youtube.com`, and `open.spotify.com` from the top segmented picker.
  - *Note on Spotify on iOS:* Apple's `WKWebView` does not expose Widevine EME DRM for direct in-browser Spotify audio decoding, so the Spotify tab supports full playlist indexing, instant search, and **Spotify Connect** shuffling (controlling playback on your PC, speakers, or the Spotify app).
- **Full RawShuffle Engine Built In:** Bundles `userscript/RawShuffle.user.js` (CSPRNG shuffling across 2,500+ tracks, sticky Song/Video mode on YT Music, `0:00` track start enforcement, instant playlist search `🔍`, and manual-pick history).
- **Background Audio & Picture-in-Picture:** Configured with `AVAudioSession` playback mode, `UIBackgroundModes: audio`, PiP support, and `MediaSession` Lock Screen / CarPlay controls.

## How to Install (No Mac Required)
1. Download **`RawShuffle-LiveContainer.ipa`** from the [RawShuffle Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or run **Actions → Build & Release RawShuffle (All Platforms)** manually).
2. Import **`RawShuffle-LiveContainer.ipa`** into **LiveContainer** (`+` icon) and launch.
