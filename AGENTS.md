# AGENTS.md — RawShuffle

Technical instructions for AI coding agents working on `ZEKEyo/RawShuffle` (branch `main`).

## Project Overview
RawShuffle is a free, privacy-first, unbiased CSPRNG playlist shuffler for YouTube, YouTube Music, and Spotify Web across 9 targets: Chrome/Edge/Firefox browser extensions, Android standalone APK, iOS Safari userscript, iOS LiveContainer IPA, iOS `.dylib` tweaks, Windows Companion (Discord RPC & global hotkeys), and Vencord/BetterDiscord plugins.

## Repository Layout
- `src/` — Shared browser extension source (`content.js`, `page-bridge.js`, `spotify-content.js`, `spotify-bridge.js`, `rng.js`, `hotkeys.js`, `playlist-search.js`, `background.js`, `popup/`)
- `manifests/` — Target manifests (`manifest.chrome.json`, `manifest.firefox.json`, `manifest.safari.json`)
- `scripts/build.js` — Builds `dist/chrome`, `dist/firefox`, and `dist/safari`
- `userscript/RawShuffle.user.js` — Standalone iOS Safari / desktop userscript (keep synced with `mobile/android-app/app/src/main/assets/RawShuffle.user.js` and `mobile/ios-app/Resources/RawShuffle.user.js` when making shared changes)
- `mobile/android-app/` — Kotlin Android standalone app
- `mobile/ios-app/` — Swift iOS LiveContainer app (`project.yml`)
- `mobile/ios-tweaks/` — Objective-C native iOS YouTube & Spotify `.dylib` tweaks
- `companion/` — Optional Python Windows helper for Discord Rich Presence & global keyboard/mouse hotkeys
- `vencord-plugin/` — Vencord/Equicord & BetterDiscord `ActivityPriority` plugins
- `docs/` — GitHub Pages landing page and privacy policy

## Build & Verification
- Build browser extensions: `npm run build` (runs `node scripts/build.js`).
- Keep Windows PowerShell/batch scripts in `companion/` and `vencord-plugin/` pure ASCII for Windows PowerShell 5.1 compatibility.
- Keep `README.md`, `package.json`, and `manifests/*.json` versions aligned when cutting a release.
- Privacy guarantee: zero telemetry, zero analytics, zero ads, and zero external tracking.
- Use `[skip ci]` in docs-only commit messages when no release/build is needed.
