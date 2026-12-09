$HostName = "com.rawshuffle.companion"
$InstallDir = Join-Path $env:LOCALAPPDATA "RawShuffle-Hotkeys"

Remove-Item -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName" -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Mozilla\NativeMessagingHosts\$HostName" -ErrorAction SilentlyContinue
Write-Host "[OK] Removed browser registry links." -ForegroundColor Green

if (Test-Path $InstallDir) {
    # Schedule folder removal cleanly after this script exits (works even if run from inside $InstallDir)
    Start-Process cmd.exe -ArgumentList "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q `"$InstallDir`"" -WindowStyle Hidden
    Write-Host "[OK] Removing installed folder: $InstallDir" -ForegroundColor Green
} else {
    Write-Host "[OK] No installed folder found at $InstallDir." -ForegroundColor Gray
}

Write-Host "`nRawShuffle Windows Background Hotkeys has been completely uninstalled." -ForegroundColor Yellow
