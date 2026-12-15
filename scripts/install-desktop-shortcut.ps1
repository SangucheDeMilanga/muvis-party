#Requires -Version 5.1
# Crea "Muvis Party.lnk" en el Escritorio → scripts\launch-host.ps1 (Electron + rebuild si hace falta).
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
$launch = Join-Path $Root "scripts\launch-host.ps1"
if (-not (Test-Path $launch)) { throw "No está $launch" }

$desktop = [Environment]::GetFolderPath("Desktop")
$lnkPath = Join-Path $desktop "Muvis Party.lnk"
$psExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"

$w = New-Object -ComObject WScript.Shell
$s = $w.CreateShortcut($lnkPath)
$s.TargetPath = $psExe
$s.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$launch`""
$s.WorkingDirectory = $Root
$s.WindowStyle = 1
$s.Description = "Muvis Party (Electron, siempre con el código actual del repo)"
$s.Save()

Write-Host "Acceso directo: $lnkPath"
Write-Host "Apunta a: $launch"
