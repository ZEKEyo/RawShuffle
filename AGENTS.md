# AGENTS.md — RawShuffle

Technical instructions for AI coding agents working on `ZEKEyo/RawShuffle` (branch `main`).

## Project Overview
RawShuffle is a free, privacy-first, unbiased CSPRNG playlist shuffler for YouTube, YouTube Music, and Spotify Web across 9 targets: Chrome/Edge/Firefox browser extensions, Android standalone APK, iOS Safari userscript, iOS LiveContainer IPA, iOS `.dylib` tweaks, 3-in-1 Windows Companion (Hotkeys, Taskbar Widget, Discord RPC), and Vencord/BetterDiscord plugins.

## Repository Layout
- `src/` — Shared browser extension source (`content.js`, `page-bridge.js`, `spotify-content.js`, `spotify-bridge.js`, `rng.js`, `hotkeys.js`, `playlist-search.js`, `background.js`, `popup/`)
- `manifests/` — Target manifests (`manifest.chrome.json`, `manifest.firefox.json`, `manifest.safari.json`)
- `scripts/build.js` — Builds `dist/chrome`, `dist/firefox`, and `dist/safari`
- `scripts/build-ios-source.js` — Writes `livecontainer.json` (AltStore-format source for the iOS IPA, plus dylib versions and hashes for the tweaks' Check for Updates button); CI attaches it to each release
- `userscript/RawShuffle.user.js` — Standalone iOS Safari / desktop userscript (keep synced with `mobile/android-app/app/src/main/assets/RawShuffle.user.js` and `mobile/ios-app/Resources/RawShuffle.user.js` when making shared changes)
- `mobile/android-app/` — Kotlin Android standalone app
- `mobile/ios-app/` — Swift iOS LiveContainer app (`project.yml`)
- `mobile/ios-tweaks/` — Objective-C native iOS YouTube & Spotify `.dylib` tweaks
- `companion/` — Optional 3-in-1 Python Windows Companion (global keyboard/mouse hotkeys, taskbar widget, and Discord Rich Presence)
- `vencord-plugin/` — Vencord/Equicord & BetterDiscord `ActivityPriority` plugins
- `docs/` — GitHub Pages landing page and privacy policy

## Build & Verification
- Build browser extensions: `npm run build` (runs `node scripts/build.js`).
- Keep Windows PowerShell/batch scripts in `companion/` and `vencord-plugin/` pure ASCII for Windows PowerShell 5.1 compatibility.
- Keep `README.md`, `package.json`, and `manifests/*.json` versions aligned when cutting a release.
- Privacy guarantee: zero telemetry, zero analytics, zero ads, and zero external tracking.
- Use `[skip ci]` in docs-only commit messages when no release/build is needed.
- **Keep `AGENTS.md` current:** When adding a major new feature, folder, target, or build/release rule, update `AGENTS.md` in the same commit (skip for small bugfixes or routine version bumps).
