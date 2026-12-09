@echo off
title RawShuffle — Build Chrome & Firefox Extensions
powershell -NoProfile -Command "New-Item -ItemType Directory -Force -Path '%~dp0dist\chrome', '%~dp0dist\firefox' | Out-Null; Copy-Item -Path '%~dp0src\*' -Destination '%~dp0dist\chrome' -Recurse -Force; Copy-Item -Path '%~dp0src\*' -Destination '%~dp0dist\firefox' -Recurse -Force; Copy-Item -Path '%~dp0manifests\manifest.chrome.json' -Destination '%~dp0dist\chrome\manifest.json' -Force; Copy-Item -Path '%~dp0manifests\manifest.firefox.json' -Destination '%~dp0dist\firefox\manifest.json' -Force"
echo.
echo [OK] Built dist\chrome and dist\firefox successfully!
echo.
pause
