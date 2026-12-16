param(
    [string]$ChromeExtensionId = "kpgjodgagibnijgjbedbfpnmddijijdh"
)

$ErrorActionPreference = "Stop"
$HostName = "com.rawshuffle.companion"
$SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallDir = Join-Path $env:LOCALAPPDATA "RawShuffle-Hotkeys"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  RawShuffle: Windows Companion Setup" -ForegroundColor Cyan
Write-Host "  Global Hotkeys + Discord Rich Presence + Taskbar Widget" -ForegroundColor Gray
Write-Host "  Works across Chrome, Edge, Brave, Vivaldi, Opera, Firefox & Spotify Desktop" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

function Find-Python3 {
    # 1. Try Windows Python Launcher (py -3)
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        try {
            $exe = (& py -3 -c "import sys; print(sys.executable)" 2>$null).Trim()
            if ($exe -and (Test-Path $exe) -and ($exe -notlike "*WindowsApps*")) {
                return $exe
            }
        } catch {}
    }

    # 2. Try python / python3 on PATH (ignoring Microsoft Store stub)
    foreach ($cmdName in @("python", "python3")) {
        $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source -and ($cmd.Source -notlike "*WindowsApps*")) {
            try {
                $ver = (& $cmd.Source --version 2>&1)
                if ($ver -match "Python 3\.") {
                    return $cmd.Source
                }
            } catch {}
        }
    }

    # 3. Scan standard Windows Python 3 install directories directly
    $searchGlobs = @(
        "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe",
        "$env:ProgramFiles\Python3*\python.exe",
        "C:\Python3*\python.exe"
    )
    foreach ($glob in $searchGlobs) {
        $found = Get-ChildItem -Path $glob -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
        if ($found) {
            return $found.FullName
        }
    }

    return $null
}

Write-Host "Checking for Python 3..." -ForegroundColor Cyan
$PythonExe = Find-Python3

if (-not $PythonExe) {
    Write-Host "[!] Python 3 was not found on your PC." -ForegroundColor Yellow
    Write-Host "    Installing Python 3.12 automatically via winget..." -ForegroundColor Cyan
    & winget install --id Python.Python.3.12 -e --source winget --accept-package-agreements --accept-source-agreements
    $PythonExe = Find-Python3
}

if (-not $PythonExe) {
    Write-Host "[ERROR] Could not locate Python 3 after installation." -ForegroundColor Red
    Write-Host "Please install Python 3 from https://www.python.org/downloads/ (check 'Add Python to PATH') and run this installer again." -ForegroundColor Yellow
    exit 1
}

Write-Host "[OK] Using Python 3 at: $PythonExe" -ForegroundColor Green
Write-Host ""

# Copy helper files into tidy Windows AppData location (%LOCALAPPDATA%\RawShuffle-Hotkeys)
Write-Host "Installing helper files to: $InstallDir" -ForegroundColor Cyan
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null

$FilesToCopy = @(
    "rawshuffle_companion.py",
    "taskbar_widget.py",
    "config.json",
    "Start-Taskbar-Widget.bat",
    "Uninstall-Windows-Hotkeys.bat",
    "uninstall_windows.ps1",
    "README.md"
)
foreach ($f in $FilesToCopy) {
    $srcFile = Join-Path $SourceDir $f
    $dstFile = Join-Path $InstallDir $f
    # Preserve existing user config.json if upgrading
    if ($f -eq "config.json" -and (Test-Path $dstFile)) { continue }
    if (Test-Path $srcFile) {
        Copy-Item -Path $srcFile -Destination $dstFile -Force
    }
}

# Write run_companion.bat using the exact full path to python.exe (works even if not on PATH)
$BatPath = Join-Path $InstallDir "run_companion.bat"
$BatContent = "@echo off`r`n`"$PythonExe`" -I `"%~dp0rawshuffle_companion.py`"`r`n"
Set-Content -Path $BatPath -Value $BatContent -Encoding ASCII

# Write Start-Taskbar-Widget.bat for standalone Spotify Desktop use (no browser required)
$PythonDir = Split-Path -Parent $PythonExe
$PythonwExe = Join-Path $PythonDir "pythonw.exe"
$GuiPython = if (Test-Path $PythonwExe) { $PythonwExe } else { $PythonExe }
$StandaloneBatPath = Join-Path $InstallDir "Start-Taskbar-Widget.bat"
$StandaloneBatContent = "@echo off`r`nstart `"`" `"$GuiPython`" -I `"%~dp0rawshuffle_companion.py`" --standalone`r`n"
Set-Content -Path $StandaloneBatPath -Value $StandaloneBatContent -Encoding ASCII

# 1. Register Firefox Native Messaging Host (fixed extension ID - automatic)
$FirefoxManifestPath = Join-Path $InstallDir "com.rawshuffle.companion.firefox.json"
$FirefoxManifest = @{
    name = $HostName
    description = "RawShuffle Windows Background Hotkeys Helper"
    path = $BatPath
    type = "stdio"
    allowed_extensions = @("rawshuffle@zekeyo.github.io")
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($FirefoxManifestPath, $FirefoxManifest, [System.Text.UTF8Encoding]::new($false))

$FirefoxReg = "HKCU:\Software\Mozilla\NativeMessagingHosts\$HostName"
New-Item -Path $FirefoxReg -Force | Out-Null
Set-ItemProperty -Path $FirefoxReg -Name "(Default)" -Value $FirefoxManifestPath
Write-Host "[OK] Firefox Background Hotkeys registered!" -ForegroundColor Green

# 2. Register Chrome, Edge, and Brave Native Messaging Hosts
Write-Host ""
if (-not $ChromeExtensionId) {
    Write-Host "Using Chrome, Edge, or Brave? Paste your RawShuffle Extension ID below" -ForegroundColor Cyan
    Write-Host "(Find it at chrome://extensions -> RawShuffle -> ID). Press Enter to skip:" -ForegroundColor Gray
    $ChromeExtensionId = Read-Host "Chrome Extension ID"
}

if ($ChromeExtensionId) {
    $ChromeExtensionId = $ChromeExtensionId.Trim().ToLower()
    if ($ChromeExtensionId -notmatch '^[a-p]{32}$') {
        Write-Host "[ERROR] Invalid Chromium Extension ID format (expected 32 lowercase letters a-p)." -ForegroundColor Red
        exit 1
    }
    $AllowedOrigins = [System.Collections.Generic.List[string]]::new()
    $AllowedOrigins.Add("chrome-extension://$ChromeExtensionId/")
    $EdgeStoreId = "ifnjccbiadefmpkbdlihamcfdpahbhcm"
    if ($ChromeExtensionId -ne $EdgeStoreId) {
        $AllowedOrigins.Add("chrome-extension://$EdgeStoreId/")
    }

    $ChromeManifestPath = Join-Path $InstallDir "com.rawshuffle.companion.chrome.json"
    $ChromeManifest = @{
        name = $HostName
        description = "RawShuffle Windows Companion (Background Hotkeys + Discord Rich Presence)"
        path = $BatPath
        type = "stdio"
        allowed_origins = $AllowedOrigins.ToArray()
    } | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($ChromeManifestPath, $ChromeManifest, [System.Text.UTF8Encoding]::new($false))

    $ChromiumTargets = @(
        @{ Name = "Chrome";   Path = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName" },
        @{ Name = "Edge";     Path = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName" },
        @{ Name = "Brave";    Path = "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName" },
        @{ Name = "Vivaldi";  Path = "HKCU:\Software\Vivaldi\NativeMessagingHosts\$HostName" },
        @{ Name = "Opera";    Path = "HKCU:\Software\Opera Software\Opera Stable\NativeMessagingHosts\$HostName" },
        @{ Name = "Chromium"; Path = "HKCU:\Software\Chromium\NativeMessagingHosts\$HostName" }
    )

    foreach ($target in $ChromiumTargets) {
        New-Item -Path $target.Path -Force | Out-Null
        Set-ItemProperty -Path $target.Path -Name "(Default)" -Value $ChromeManifestPath
        Write-Host "[OK] $($target.Name) Background Hotkeys registered!" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  ALL DONE!" -ForegroundColor Green
Write-Host "  Installed cleanly to: $InstallDir" -ForegroundColor White
Write-Host "  (You can now safely delete the unzipped Downloads folder.)" -ForegroundColor Gray
Write-Host ""
Write-Host "  Next step:" -ForegroundColor Green
Write-Host "  1. Click the RawShuffle icon in your browser toolbar." -ForegroundColor White
Write-Host "  2. Turn ON 'Windows Background Hotkeys', 'Discord Rich Presence', and/or 'Windows Taskbar Widget'." -ForegroundColor White
Write-Host "  3. Using Spotify Desktop without a browser open? Run Start-Taskbar-Widget.bat in $InstallDir." -ForegroundColor White
Write-Host "============================================================" -ForegroundColor Green
