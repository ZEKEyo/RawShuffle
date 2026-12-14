<#
.SYNOPSIS
    Automated source-build installer, updater, and uninstaller for the RawShuffle ActivityPriority Vencord/Equicord userplugin.
.DESCRIPTION
    Because standard Vencord/Equicord installers intentionally disable custom userplugins,
    this script automates the local source build cleanly inside %LOCALAPPDATA%:
      - Install / Update: Checks Git, Node.js, and pnpm, clones/updates Vencord or Equicord,
        adds RawShuffle's ActivityPriority userplugin, compiles, and opens pnpm inject.
      - Uninstall (-Uninstall): Runs pnpm uninject to restore vanilla Discord and optionally
        deletes the %LOCALAPPDATA%\RawShuffle-<Client> build folder.
#>
[CmdletBinding()]
param(
    [ValidateSet("Vencord", "Equicord", "")]
    [string]$Client = "",
    [string]$InstallDir = "",
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {}

function Write-Step([string]$Msg) {
    Write-Host "`n==> $Msg" -ForegroundColor Cyan
}

function Write-Ok([string]$Msg) {
    Write-Host "[OK] $Msg" -ForegroundColor Green
}

function Write-Warn([string]$Msg) {
    Write-Host "[!] $Msg" -ForegroundColor Yellow
}

function Write-Fail([string]$Msg) {
    Write-Host "`n[ERROR] $Msg" -ForegroundColor Red
}

function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $npmGlobal = Join-Path $env:APPDATA "npm"
    $parts = @($machinePath, $userPath, $npmGlobal) | Where-Object { $_ -and $_.Trim() -ne "" }
    $env:Path = ($parts -join ";")
}

function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$StepLabel) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $global:LASTEXITCODE = 0
        & $FilePath @Arguments
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($code -ne 0) {
        throw "$StepLabel failed (exit code $code)."
    }
}

try {
    Write-Host "=================================================================" -ForegroundColor Cyan
    Write-Host "  RawShuffle - ActivityPriority Manager (Vencord / Equicord)" -ForegroundColor Cyan
    Write-Host "=================================================================" -ForegroundColor Cyan
    Write-Host "Zero admin rights required. All files stay in your user profile." -ForegroundColor DarkGray

    Refresh-SessionPath

    # 1. Interactive mode selector if -Client and -Uninstall were not passed
    if (-not $Uninstall -and -not $Client) {
        Write-Host ""
        Write-Host "What would you like to do?" -ForegroundColor White
        Write-Host "  [1] Install / Update Vencord  + ActivityPriority (default)" -ForegroundColor Gray
        Write-Host "  [2] Install / Update Equicord + ActivityPriority" -ForegroundColor Gray
        Write-Host "  [3] Uninstall Vencord / Equicord local build" -ForegroundColor Gray
        $choice = (Read-Host "Enter 1, 2, or 3 (Press Enter for 1)").Trim()
        if ($choice -eq "3" -or $choice -match "^uninstall$") {
            $Uninstall = $true
        } elseif ($choice -eq "2" -or $choice -match "^equicord$") {
            $Client = "Equicord"
        } else {
            $Client = "Vencord"
        }
    }

    # ==========================================================================
    # UNINSTALL FLOW
    # ==========================================================================
    if ($Uninstall) {
        if (-not $Client) {
            $hasVen = Test-Path (Join-Path $env:LOCALAPPDATA "RawShuffle-Vencord")
            $hasEqu = Test-Path (Join-Path $env:LOCALAPPDATA "RawShuffle-Equicord")
            if ($hasVen -and -not $hasEqu) {
                $Client = "Vencord"
            } elseif ($hasEqu -and -not $hasVen) {
                $Client = "Equicord"
            } else {
                Write-Host ""
                Write-Host "Which local build do you want to uninstall?" -ForegroundColor White
                Write-Host "  [1] Vencord  (default)" -ForegroundColor Gray
                Write-Host "  [2] Equicord" -ForegroundColor Gray
                $uChoice = (Read-Host "Press Enter for Vencord, or type 2 for Equicord").Trim()
                $Client = if ($uChoice -eq "2" -or $uChoice -match "^equicord$") { "Equicord" } else { "Vencord" }
            }
        }

        if (-not $InstallDir) {
            $InstallDir = Join-Path $env:LOCALAPPDATA "RawShuffle-$Client"
        }

        Write-Step "Uninstalling $Client ($InstallDir)..."

        if (Test-Path $InstallDir) {
            if (Get-Command pnpm -ErrorAction SilentlyContinue) {
                Write-Host "Launching official $Client uninjector (select your Discord client to restore vanilla Discord)..." -ForegroundColor Yellow
                Push-Location $InstallDir
                try {
                    $prevEap = $ErrorActionPreference
                    $ErrorActionPreference = "Continue"
                    try {
                        $global:LASTEXITCODE = 0
                        & pnpm uninject
                        $unCode = $LASTEXITCODE
                    } finally {
                        $ErrorActionPreference = $prevEap
                    }
                    if ($unCode -eq 0) {
                        Write-Ok "$Client uninjected from Discord."
                    } else {
                        Write-Warn "pnpm uninject exited with code $unCode (Discord may already be uninjected)."
                    }
                } finally {
                    Pop-Location
                }
            } else {
                Write-Warn "pnpm not found on PATH - skipping pnpm uninject. You can also uninject via the official $Client installer."
            }

            $delAns = (Read-Host "Delete local build folder '$InstallDir'? [Y/n]").Trim()
            if ($delAns -eq "" -or $delAns -match "^y") {
                Remove-Item -LiteralPath $InstallDir -Recurse -Force
                Write-Ok "Deleted $InstallDir"
            } else {
                Write-Host "Kept build folder: $InstallDir" -ForegroundColor Gray
            }
        } else {
            Write-Warn "Local build folder '$InstallDir' was not found. Nothing to remove."
        }

        Write-Host ""
        Write-Host "=================================================================" -ForegroundColor Green
        Write-Host "  Uninstall Complete!" -ForegroundColor Green
        Write-Host "=================================================================" -ForegroundColor Green
        Write-Host "  1. Fully QUIT Discord from the Windows system tray and reopen it."
        Write-Host "  2. In RawShuffle popup -> Discord Rich Presence, turn 'Games Take Priority' back ON."
        exit 0
    }

    # ==========================================================================
    # INSTALL / UPDATE FLOW
    # ==========================================================================
    $RepoUrl = if ($Client -eq "Equicord") {
        "https://github.com/Equicord/Equicord.git"
    } else {
        "https://github.com/Vendicated/Vencord.git"
    }

    if (-not $InstallDir) {
        $InstallDir = Join-Path $env:LOCALAPPDATA "RawShuffle-$Client"
    }

    Write-Ok "Target client: $Client"
    Write-Ok "Build folder:  $InstallDir"

    # 2. Check prerequisites (Git, Node.js, npm)
    Write-Step "Checking prerequisites (Git & Node.js)..."

    $hasWinget = [bool](Get-Command winget -ErrorAction SilentlyContinue)
    $installedSomething = $false

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        Write-Warn "Git was not found on PATH."
        if ($hasWinget) {
            $ans = (Read-Host "Install Git automatically via winget? [Y/n]").Trim()
            if ($ans -eq "" -or $ans -match "^y") {
                Invoke-Checked "winget" @("install", "--id", "Git.Git", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements") "winget install Git"
                $installedSomething = $true
            }
        }
    }

    if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Warn "Node.js (LTS) was not found on PATH."
        if ($hasWinget) {
            $ans = (Read-Host "Install Node.js LTS automatically via winget? [Y/n]").Trim()
            if ($ans -eq "" -or $ans -match "^y") {
                Invoke-Checked "winget" @("install", "--id", "OpenJS.NodeJS.LTS", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements") "winget install Node.js LTS"
                $installedSomething = $true
            }
        }
    }

    if ($installedSomething) {
        Refresh-SessionPath
    }

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw "Git is required. Install it from https://git-scm.com/download/win , reopen PowerShell, and run this script again."
    }
    if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw "Node.js LTS is required. Install it from https://nodejs.org/ , reopen PowerShell, and run this script again."
    }

    $gitVer = (& git --version)
    $nodeVer = (& node --version)
    Write-Ok "$gitVer | Node $nodeVer"

    # 3. Ensure pnpm is available (user-level global npm install, no admin needed)
    Write-Step "Checking pnpm..."
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Write-Warn "pnpm not found - installing pnpm via npm..."
        Invoke-Checked "npm" @("install", "-g", "pnpm") "npm install -g pnpm"
        Refresh-SessionPath
    }
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        throw "pnpm was installed but is not yet visible in this window. Close and reopen PowerShell, then re-run this script."
    }
    $pnpmVer = (& pnpm --version)
    Write-Ok "pnpm v$pnpmVer"

    # 4. Clone or update Vencord / Equicord source repository
    Write-Step "Fetching $Client source code..."
    if (Test-Path (Join-Path $InstallDir ".git")) {
        Write-Host "Existing $Client clone found - pulling latest updates..." -ForegroundColor Gray
        Push-Location $InstallDir
        try {
            $prevEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                $global:LASTEXITCODE = 0
                & git pull --ff-only
                $pullCode = $LASTEXITCODE
            } finally {
                $ErrorActionPreference = $prevEap
            }
            if ($pullCode -ne 0) {
                Write-Warn "git pull skipped (local changes or branch divergence). Continuing with existing source."
            } else {
                Write-Ok "$Client source updated."
            }
        } finally {
            Pop-Location
        }
    } else {
        if (Test-Path $InstallDir) {
            throw "Folder '$InstallDir' already exists but is not a git repository. Delete/rename it or pass -InstallDir to use a different folder."
        }
        Invoke-Checked "git" @("clone", "--depth", "1", $RepoUrl, $InstallDir) "git clone $Client"
        Write-Ok "Cloned $Client into $InstallDir"
    }

    # 5. Install RawShuffle's ActivityPriority userplugin
    Write-Step "Installing ActivityPriority userplugin..."
    $PluginTargetDir = Join-Path $InstallDir "src\userplugins\activityPriority"
    $PluginTargetFile = Join-Path $PluginTargetDir "index.ts"
    New-Item -ItemType Directory -Force -Path $PluginTargetDir | Out-Null

    $LocalPluginFile = if ($PSScriptRoot) { Join-Path $PSScriptRoot "activityPriority\index.ts" } else { "" }
    $RawPluginUrl = "https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/vencord-plugin/activityPriority/index.ts"

    if ($LocalPluginFile -and (Test-Path $LocalPluginFile)) {
        Copy-Item -LiteralPath $LocalPluginFile -Destination $PluginTargetFile -Force
        Write-Ok "Copied local activityPriority\index.ts"
    } else {
        Write-Host "Downloading latest activityPriority\index.ts from ZEKEyo/RawShuffle..." -ForegroundColor Gray
        Invoke-WebRequest -Uri $RawPluginUrl -OutFile $PluginTargetFile -UseBasicParsing
        Write-Ok "Downloaded activityPriority\index.ts"
    }

    $PluginContent = Get-Content -LiteralPath $PluginTargetFile -Raw -Encoding UTF8
    if ($PluginContent -notmatch 'name:\s*"ActivityPriority"' -or $PluginContent -notmatch 'export default definePlugin') {
        throw "Downloaded/copied index.ts did not pass sanity verification. Aborting build."
    }

    # 6. Install dependencies & compile Vencord/Equicord with ActivityPriority bundled
    Push-Location $InstallDir
    try {
        Write-Step "Installing $Client dependencies (this takes 1-2 minutes the first time)..."
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $global:LASTEXITCODE = 0
            & pnpm install --frozen-lockfile
            $installCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
        }
        if ($installCode -ne 0) {
            Write-Warn "Frozen lockfile install returned $installCode - retrying with standard pnpm install..."
            Invoke-Checked "pnpm" @("install") "pnpm install"
        }
        Write-Ok "Dependencies ready."

        Write-Step "Building $Client with ActivityPriority bundled..."
        Invoke-Checked "pnpm" @("build") "pnpm build"
        Write-Ok "Build succeeded!"

        Write-Step "Launching official $Client injector..."
        Write-Host "In the interactive menu below:" -ForegroundColor Yellow
        Write-Host "  1. Choose 'Install' (or 'Reinstall / Repair' if $Client was already installed)." -ForegroundColor Yellow
        Write-Host "  2. Select your Discord installation (Stable / PTB / Canary)." -ForegroundColor Yellow
        Write-Host ""
        Invoke-Checked "pnpm" @("inject") "pnpm inject"
    } finally {
        Pop-Location
    }

    Write-Host ""
    Write-Host "=================================================================" -ForegroundColor Green
    Write-Host "  All Done! Final 3 Steps Inside Discord & RawShuffle:" -ForegroundColor Green
    Write-Host "=================================================================" -ForegroundColor Green
    Write-Host "  1. Fully QUIT Discord from the Windows system tray (bottom-right arrow) and reopen it."
    Write-Host "  2. Open Discord Settings -> $Client -> Plugins -> search 'ActivityPriority' -> toggle ON."
    Write-Host "  3. Open RawShuffle popup -> Discord Rich Presence -> turn 'Games Take Priority' OFF."
    Write-Host ""
    Write-Host "Tip: Re-run this script anytime to update, or choose [3] / pass -Uninstall to remove." -ForegroundColor DarkGray
    exit 0
} catch {
    Write-Fail $_.Exception.Message
    exit 1
}
