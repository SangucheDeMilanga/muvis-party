#Requires -Version 5.1
# Deja "Muvis Party.bat" en la carpeta de la mediateca.
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
$defaultsFile = Join-Path $Root "media-default.txt"
$first = $null
if (Test-Path $defaultsFile) {
  $first = Get-Content $defaultsFile |
    Where-Object { $_.Trim() -and -not $_.Trim().StartsWith("#") } |
    Select-Object -First 1
}
if ($first) {
  $mediaRoot = Split-Path $first.Trim() -Parent
} elseif ($env:MUVIS_LIBRARY_ROOT) {
  $mediaRoot = $env:MUVIS_LIBRARY_ROOT
} else {
  $mediaRoot = Join-Path $env:USERPROFILE "Videos"
}
if (-not (Test-Path $mediaRoot)) {
  New-Item -ItemType Directory -Path $mediaRoot -Force | Out-Null
}

$launch = Join-Path $Root "scripts\launch-host.ps1"
$bat = Join-Path $mediaRoot "Muvis Party.bat"
@"
@echo off
title Muvis Party
powershell -NoProfile -ExecutionPolicy Bypass -File "$launch"
"@ | Set-Content -Path $bat -Encoding ASCII
Write-Host "Launcher: $bat"
