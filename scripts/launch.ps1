#Requires -Version 5.1
# Levanta server + web para una party en LAN.
# Transcoder: nativo si existe apps/host/build (npm run bundle:runtime); si no, Docker (dev).
# Party con Electron + Share: scripts\launch-host.ps1 (o Muvis Party.bat en la mediateca)
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
  npm install
}

$libRoot = if ($env:MUVIS_LIBRARY_ROOT) { $env:MUVIS_LIBRARY_ROOT } else { Join-Path $env:USERPROFILE "Videos" }
Write-Host "Muvis Party — dev en http://127.0.0.1:5173" -ForegroundColor Green
Write-Host "Mediateca (MUVIS_LIBRARY_ROOT): $libRoot"
npm run dev
