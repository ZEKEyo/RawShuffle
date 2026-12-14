# Optional Vencord Plugin: `ActivityPriority` (Games + YouTube Simultaneous RPC)

By default, Discord ranks third-party Rich Presence ("Listening to YouTube") by recency, so whenever a song changes or its live **Listen Along** timestamp updates, Discord temporarily bumps YouTube ahead of a running game (like **VALORANT**) on your mini status bar.

RawShuffle's built-in **Games Take Priority** switch solves that for vanilla Discord users by automatically pausing YouTube RPC while a game is running.

**Want the bonus Spotify-like behavior instead?** With this lightweight Vencord userplugin:
- Your **mini status bar / member list** stays pinned on your running game (e.g. **🎮 Playing VALORANT**) even when tracks change or **Listen Along** timestamps refresh every 25 seconds, and keeps your game card sticky against brief match-loading/alt-tab blips for as long as the game process is open.
- Your **full Discord profile** shows **both** your game card *and* your live **Listening to YouTube / YouTube Music** card with a live **Listen Along** button simultaneously.

---

## 5-Minute Setup on Windows

> Requires **Git** and **Node.js LTS** (`winget install OpenJS.NodeJS.LTS` in PowerShell, then restart PowerShell).

### 1. Clone Vencord & Install Dependencies
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
npm install -g pnpm
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
```

### 2. Add the `ActivityPriority` Userplugin
Copy [`activityPriority/index.ts`](activityPriority/index.ts) into:
```text
Vencord/src/userplugins/activityPriority/index.ts
```

### 3. Build & Inject into Discord
From the `Vencord` folder:
```powershell
pnpm build
pnpm inject
```
Select your Discord installation (Stable / PTB / Canary), then completely quit Discord from the Windows system tray and reopen it.

### 4. Enable in Discord & Configure RawShuffle
1. Open Discord **Settings → Vencord → Plugins**, search for **ActivityPriority**, toggle it **ON**, and restart Discord if prompted.
2. Open the **RawShuffle** popup → **Discord Rich Presence** → keep **Show YouTube & YT Music on Discord** **ON**, and turn **Games Take Priority** **OFF**.

That's it! Launch **VALORANT** (or any game) while listening to YouTube or YouTube Music—your mini status stays on your game while friends can still see your live track and click **Listen Along** on your full profile.
