# Optional Discord Plugin: `ActivityPriority` (Show Games + YouTube Simultaneously)

## Why Does This Plugin Exist?
By default, Discord gives **Spotify** two first-party privileges that third-party Rich Presence apps (like **YouTube / YouTube Music**) cannot access over standard local IPC:
1. **Secondary status priority while gaming:** Without this plugin, Discord ranks activities by whichever updated most recently—so every time your song changes or its live **Listen Along** timestamp refreshes, Discord temporarily bumps YouTube ahead of your running game (like **VALORANT**) in the member list.
2. **Discord Mobile Messages activity carousel (`Song - Artist`):** On Discord Mobile's top **Messages** activity shelf (medium card), Spotify uses a hardcoded layout showing **`Song Title - Artist`**, whereas third-party RPC apps are locked to their Developer Portal app name (e.g., **`YouTube`**). `ActivityPriority` includes a toggleable **Mobile Carousel: Show 'Song - Artist'** setting (enabled by default in Plugin Settings) that formats RawShuffle's activity name over the Gateway as **`Song Title - Artist`** to match Spotify's medium card. *(Note: because Discord's full profile card header also reads `activity.name`, turning this on changes the full profile header from "Listening to YouTube" to "Listening to Song - Artist"; you can toggle it off anytime in Plugin Settings.)*

You have **three ways** to handle this—pick whichever fits your setup:

| Option | Who It's For | What Shows While Gaming | Setup Time |
| :--- | :--- | :--- | :--- |
| **1. Vanilla Discord *(Built-In, No Mods)*** | Most users (no modded client needed) | Game only while playing; YouTube resumes automatically when you exit | **0 sec** *(keep **Games Take Priority** ON)* |
| **2. BetterDiscord *(Easiest Modded Option)*** | Anyone who wants **both** Game + YouTube without compiling anything | Mini status stays on **🎮 Game**; full profile shows **both** Game + **🎵 YouTube** | **~30 sec** *(drag & drop 1 file)* |
| **3. Vencord / Equicord *(Source Build)*** | Users who already prefer Vencord or Equicord | Mini status stays on **🎮 Game**; full profile shows **both** Game + **🎵 YouTube** | **~2-3 min** *(automated PowerShell script)* |

> **Important:** With **Option 2 (BetterDiscord)** or **Option 3 (Vencord/Equicord)** enabled, turn **Games Take Priority** **OFF** inside the RawShuffle popup (while keeping **Show YouTube & YT Music on Discord** **ON**). Without one of these plugins installed, leave **Games Take Priority** **ON**.

---

## Option 2 (Easiest): BetterDiscord — 30-Second Drag & Drop

**BetterDiscord** natively supports custom plugins out of the box—no Git, no Node.js, and no compiling required.

1. Install [BetterDiscord](https://betterdiscord.app/) if you don't already have it.
2. Download **[`ActivityPriority.plugin.js`](betterdiscord/ActivityPriority.plugin.js)** *(click the link → click the **Download raw file** button in the top-right)*.
3. Open Discord → **Settings → BetterDiscord → Plugins** → click **Open Plugins Folder**.
4. Drag `ActivityPriority.plugin.js` into that folder.
5. Toggle **ActivityPriority** **ON** in Discord's Plugins list.
6. Open the **RawShuffle** popup → **Discord Rich Presence** → turn **Games Take Priority** **OFF**.

Done! Launch any game while listening to YouTube or YouTube Music—your mini status stays pinned on your game, and clicking your profile shows both your game and your live YouTube track with **Listen Along**.

---

## Option 3: Vencord (or Equicord) — One-Time Source Build

### Why Can't I Just Use the Normal Vencord Installer?
For security reasons, **Vencord's standard installer (`VencordInstaller.exe`) intentionally disables custom `userplugins`**. (Equicord works the exact same way.)

If you already use Vencord and want to run `ActivityPriority`, you have to **clone Vencord's source code once**, place our plugin inside a new `src/userplugins/` folder, and inject that local build into Discord. *(If that sounds like too much hassle, use **Option 2: BetterDiscord** above—it takes 30 seconds and does the exact same thing!)*

### Automated 1-Script Setup (Recommended on Windows)
Instead of typing every build command manually, use the bundled plain-text PowerShell script **[`Install-Vencord-ActivityPriority.ps1`](Install-Vencord-ActivityPriority.ps1)** (or double-click **[`Install-Vencord-ActivityPriority.bat`](Install-Vencord-ActivityPriority.bat)** if you cloned/unzipped the repo):

- **What it does automatically:**
  1. Checks for **Git**, **Node.js LTS**, and **pnpm** (and offers to install Git / Node.js via `winget` if missing).
  2. Clones (or updates) **Vencord** or **Equicord** cleanly into `%LOCALAPPDATA%\RawShuffle-Vencord` *(zero admin rights needed)*.
  3. Places [`activityPriority/index.ts`](activityPriority/index.ts) into `src\userplugins\activityPriority\index.ts` and verifies it.
  4. Runs `pnpm install`, `pnpm build`, and opens Vencord's official interactive `pnpm inject` menu so you can pick **Install** (or **Reinstall / Repair**) for your Discord client.

**Quick Run (Download & Execute Locally in PowerShell):**
```powershell
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/vencord-plugin/Install-Vencord-ActivityPriority.ps1" -OutFile "$env:TEMP\Install-Vencord-ActivityPriority.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\Install-Vencord-ActivityPriority.ps1"
```
*(Prefer to inspect it first? Open [`Install-Vencord-ActivityPriority.ps1`](Install-Vencord-ActivityPriority.ps1) right here on GitHub—every line is readable plain text. Re-run the script anytime to update, or pick **[3] Uninstall** / run [`Uninstall-Vencord-ActivityPriority.bat`](Uninstall-Vencord-ActivityPriority.bat) to uninject and remove the local build cleanly.)*

#### After the Script Finishes
1. Right-click the **Discord icon in the Windows system tray** (bottom-right taskbar arrow) → **Quit Discord**, then reopen Discord.
2. Go to **Settings → Vencord → Plugins** *(or Equicord → Plugins)*, search for **ActivityPriority**, toggle it **ON**, and restart Discord if prompted.
3. Open the **RawShuffle** popup → **Discord Rich Presence** → keep **Show YouTube & YT Music on Discord** **ON**, and turn **Games Take Priority** **OFF**.

### Optional: Verify It's Working
Press `Ctrl + Shift + I` inside Discord → open the **Console** tab → run:
```js
__rsActivityPriorityDebug()
```
You should see `hooked` listing 5 store hooks (`LocalActivityStore`, `SelfPresenceStore`, `PresenceStore`) and your running game locked at index `0` ahead of YouTube.

<details>
<summary><strong>Prefer to run the build commands manually? (Click to expand)</strong></summary>

#### Prerequisites
Install **Git** and **Node.js LTS** if needed, then close and reopen PowerShell:
```powershell
winget install --id Git.Git -e --source winget
winget install --id OpenJS.NodeJS.LTS -e --source winget
```

#### Manual Build & Inject Steps
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
npm install -g pnpm
git clone --depth 1 https://github.com/Vendicated/Vencord.git
cd Vencord
New-Item -ItemType Directory -Force -Path "src\userplugins\activityPriority" | Out-Null
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/vencord-plugin/activityPriority/index.ts" -OutFile "src\userplugins\activityPriority\index.ts"
pnpm install --frozen-lockfile
pnpm build
pnpm inject
```
*(Using **Equicord** instead? Clone `https://github.com/Equicord/Equicord.git` and `cd Equicord`.)*

</details>
