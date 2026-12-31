# RawShuffle iOS Tweaks (`.dylib` for LiveContainer — `mobile/ios-tweaks`)

Native **arm64** `.dylib` tweaks for **Spotify iOS** ([EeveeSpotifyReincarnated](https://github.com/SideloadLabs/EeveeSpotifyReincarnated)) and **YouTube iOS** (`YouMod` / `uYouEnhanced` / stock decrypted IPA), built specifically for **[LiveContainer](https://github.com/LiveContainer/LiveContainer)'s `TweakLoader`** with **zero `CydiaSubstrate` / `ElleKit` dependency**.

## Why Zero-Substrate?
LiveContainer often fails to load standard jailbreak tweaks because of `/Library/Frameworks/CydiaSubstrate.framework` path mismatches or `arm64e` slice errors. These `.dylib` binaries use pure Apple Objective-C runtime swizzling (`<objc/runtime.h>`), `SecRandomCopyBytes` hardware CSPRNG, and UIKit—linking **only** standard iOS system frameworks (`Foundation`, `UIKit`, `Security`, `MediaPlayer`).

## Included Dylibs
- **`RawShuffleSpotify.dylib`:** Hardware CSPRNG rejection-sampled shuffle engine, optional Reduce Session Repeats (`0.25^plays`), draggable floating RawShuffle pill, and a built-in **Copy Hook & Class Diagnostics** button to inspect live Spotify `9.2.x` class & selector names straight from your iPhone.
- **`RawShuffleYT.dylib`:** Same zero-substrate CSPRNG engine, draggable pill, and live class/selector diagnostics for YouTube iOS (`21.x`).

## How to Get & Install in LiveContainer (No Mac Required)
1. **Download the `.dylib`s:**
   - Grab `RawShuffleSpotify.dylib` and `RawShuffleYT.dylib` from the [RawShuffle Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest), **or**
   - Go to **Actions → Build iOS LiveContainer App & Dylibs → Run workflow** in `ZEKEyo/RawShuffle` (~15-second build) and download the `RawShuffle-iOS-Dylibs` artifact.
2. **Add to LiveContainer on your iPhone:**
   - Open **LiveContainer → Tweaks** (or Files app → `On My iPhone → LiveContainer → Tweaks`).
   - Put **`RawShuffleSpotify.dylib`** in its own folder (e.g. `SpotifyTweaks`), then long-press **EeveeSpotifyReincarnated** in LiveContainer → **Settings → Tweak Folder** and select `SpotifyTweaks`.
   - Put **`RawShuffleYT.dylib`** in its own folder (e.g. `YouTubeTweaks`), then long-press **YouTube** in LiveContainer → **Settings → Tweak Folder** and select `YouTubeTweaks`.
3. Launch Spotify or YouTube inside LiveContainer and tap the floating **`✓ RawShuffle`** pill to toggle settings or copy runtime diagnostics.

## Update the Dylibs
From v1.7.8 on, tap the RawShuffle pill and choose **Check for Updates**. If there is a new version, tap **Install**, fully close the app, open LiveContainer itself, and tap the app in its list, which signs the new file. Don't use a Home Screen shortcut for that first launch: it skips signing, and the tweak fails with `code signature invalid`. If you see that error, use **Force Sign** in the app's LiveContainer settings. This also works for Shared Apps, whose tweak folder is hidden from Files. RawShuffle contacts GitHub only when you tap the button, and checks the file's SHA-256 before replacing anything.

## Update the Dylibs with a Shortcut
For versions before v1.7.8, or as a fallback, an iOS Shortcut can replace the file. It can only reach Private Apps' tweak folders:
1. In **Shortcuts**, create a shortcut with **Get Contents of URL**:
   ```
   https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffleYT.dylib
   ```
2. Add **Save File**. Turn off **Ask Where to Save**, choose your tweak folder (e.g. `On My iPhone → LiveContainer → Tweaks → YouTubeTweaks`), set the subpath to `RawShuffleYT.dylib`, and turn on **Overwrite If File Exists**.
3. Fully close YouTube, run the shortcut, then launch YouTube from LiveContainer, which signs the new file before starting the app.

For Spotify, use `RawShuffleSpotify.dylib` and its own tweak folder.
