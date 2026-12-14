# Optional Discord Plugin: `ActivityPriority` (Show Games + YouTube Simultaneously)

## Why Does This Plugin Exist?
By default, Discord only gives **Spotify** built-in secondary status priority. For third-party Rich Presence like **Listening to YouTube / YouTube Music**, Discord ranks activities by whichever updated most recently—so every time your song changes or its live **Listen Along** timestamp refreshes, Discord temporarily bumps YouTube ahead of your running game (like **VALORANT**) in the member list.

You have **three ways** to handle this—pick whichever fits your setup:

| Option | Who It's For | What Shows While Gaming | Setup Time |
| :--- | :--- | :--- | :--- |
| **1. Vanilla Discord *(Built-In, No Mods)*** | Most users (no modded client needed) | Game only while playing; YouTube resumes automatically when you exit | **0 sec** *(keep **Games Take Priority** ON)* |
| **2. BetterDiscord *(Easiest Modded Option)*** | Anyone who wants **both** Game + YouTube without compiling anything | Mini status stays on **🎮 Game**; full profile shows **both** Game + **🎵 YouTube** | **~30 sec** *(drag & drop 1 file)* |
| **3. Vencord / Equicord *(Source Build)*** | Users who already prefer Vencord or Equicord | Mini status stays on **🎮 Game**; full profile shows **both** Game + **🎵 YouTube** | **~5 min** *(one-time source build)* |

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

### Prerequisites (Windows)
Open **PowerShell** and install **Git** and **Node.js LTS** if you don't already have them, then **close and reopen PowerShell**:
```powershell
winget install --id Git.Git -e --source winget
winget install --id OpenJS.NodeJS.LTS -e --source winget
```

### Step-by-Step Setup (Copy & Paste in PowerShell)

#### 1. Clone Vencord & Install Dependencies
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
npm install -g pnpm
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
```
*(Using **Equicord** instead? Clone `https://github.com/Equicord/Equicord.git` and `cd Equicord`—all remaining steps are identical.)*

#### 2. Create the `userplugins` Folder & Download `ActivityPriority`
The `src/userplugins` folder does not exist by default in a fresh Vencord clone—these two lines create it and download [`activityPriority/index.ts`](activityPriority/index.ts) right into the exact required path:
```powershell
New-Item -ItemType Directory -Force -Path "src\userplugins\activityPriority" | Out-Null
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/vencord-plugin/activityPriority/index.ts" -OutFile "src\userplugins\activityPriority\index.ts"
```

#### 3. Build & Inject Your Custom Vencord Build
From inside the `Vencord` folder:
```powershell
pnpm build
pnpm inject
```
In the interactive menu that pops up, choose **Install** (or **Reinstall / Repair** if standard Vencord was already installed) and pick your Discord client (**Stable** / PTB / Canary).

#### 4. Fully Restart Discord & Enable the Plugin
1. Right-click the **Discord icon in the Windows system tray** (bottom-right taskbar arrow) → **Quit Discord**, then reopen Discord.
2. Go to **Settings → Vencord → Plugins**, search for **ActivityPriority**, toggle it **ON**, and restart Discord if prompted.
3. Open the **RawShuffle** popup → **Discord Rich Presence** → keep **Show YouTube & YT Music on Discord** **ON**, and turn **Games Take Priority** **OFF**.

### Optional: Verify It's Working
Press `Ctrl + Shift + I` inside Discord → open the **Console** tab → run:
```js
__rsActivityPriorityDebug()
```
You should see `hooked` listing 5 store hooks (`LocalActivityStore`, `SelfPresenceStore`, `PresenceStore`) and your running game locked at index `0` ahead of YouTube.

### Updating Later
Whenever Discord updates or you want the latest Vencord build, open PowerShell in your `Vencord` folder and run:
```powershell
git pull
pnpm install --frozen-lockfile
pnpm build
pnpm inject
```
