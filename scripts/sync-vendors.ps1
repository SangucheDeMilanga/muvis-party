#Requires -Version 5.1
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

$KyooDir = Join-Path $Root "vendor\kyoo"
if (-not (Test-Path (Join-Path $KyooDir ".git")) -and -not (Test-Path (Join-Path $KyooDir "transcoder"))) {
  Write-Host "Clonando Kyoo (shallow) en vendor/kyoo ..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Path (Join-Path $Root "vendor") -Force | Out-Null
  git clone --depth 1 https://github.com/zoriya/Kyoo.git $KyooDir
  Push-Location $KyooDir
  git sparse-checkout init --cone
  git sparse-checkout set transcoder
  Pop-Location
} else {
  Write-Host "Actualizando vendor/kyoo ..." -ForegroundColor Cyan
  Push-Location $KyooDir
  git pull --ff-only
  git sparse-checkout init --cone
  git sparse-checkout set transcoder
  Pop-Location
}

$commit = (git -C $KyooDir rev-parse --short HEAD)
Write-Host "Kyoo @ $commit — transcoder en vendor/kyoo/transcoder" -ForegroundColor Green
Write-Host "Anotá el commit en docs/SOURCES.md si lo pinneás."
