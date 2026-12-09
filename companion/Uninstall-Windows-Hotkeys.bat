@echo off
title RawShuffle — Uninstall Windows Background Hotkeys
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall_windows.ps1"
echo.
pause
