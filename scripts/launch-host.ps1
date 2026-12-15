#Requires -Version 5.1
# Doble clic de la party: UI buildeada + Electron en http://127.0.0.1:8787
# Rebuilda apps/web si el source es más nuevo que dist (código local siempre al día).
# Share (cloudflared) se enciende adentro. Cerrar la ventana lo corta.
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

function Free-Port([int]$Port) {
  $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $procId = $c.OwningProcess
    if (-not $procId) { continue }
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    Write-Host "Puerto $Port ocupado por $($proc.ProcessName) (PID $procId): liberando…" -ForegroundColor Yellow
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
}

function Needs-WebBuild {
  $index = Join-Path $Root "apps\web\dist\index.html"
  if (-not (Test-Path $index)) { return $true }
  $builtAt = (Get-Item $index).LastWriteTimeUtc
  $watch = @(
    (Join-Path $Root "apps\web\src"),
    (Join-Path $Root "apps\web\index.html"),
    (Join-Path $Root "apps\web\vite.config.ts"),
    (Join-Path $Root "apps\web\package.json"),
    (Join-Path $Root "packages\protocol"),
    (Join-Path $Root "packages\sync"),
    (Join-Path $Root "packages\library")
  )
  foreach ($path in $watch) {
    if (-not (Test-Path $path)) { continue }
    $newer = Get-ChildItem -Path $path -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.LastWriteTimeUtc -gt $builtAt } |
      Select-Object -First 1
    if ($newer) { return $true }
  }
  return $false
}

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
  Write-Host "Instalando dependencias…" -ForegroundColor Yellow
  npm install
}

$gocoder = Join-Path $Root "apps\host\build\transcoder\gocoder.exe"
if (-not (Test-Path $gocoder)) {
  Write-Host "Falta el transcoder embebido. Corriendo npm run bundle:runtime (puede tardar)…" -ForegroundColor Yellow
  npm run bundle:runtime
  if (-not (Test-Path $gocoder)) {
    throw "No pude armar gocoder.exe. Sin eso no hay MKV/HEVC."
  }
}

Free-Port 8787
Free-Port 8788

if (Needs-WebBuild) {
  Write-Host "Código más nuevo que dist: armando la UI…" -ForegroundColor Yellow
  npm run build
} else {
  Write-Host "UI al día (dist)." -ForegroundColor DarkGray
}

Write-Host ""
$libRoot = if ($env:MUVIS_LIBRARY_ROOT) { $env:MUVIS_LIBRARY_ROOT } else { Join-Path $env:USERPROFILE "Videos" }
Write-Host "Abriendo Electron… (la ventana aparece cuando el server responde en :8787)" -ForegroundColor Green
Write-Host "Mediateca (MUVIS_LIBRARY_ROOT): $libRoot"
Write-Host "Internet: Encender Share en la app. Al cerrar la ventana se corta."
Write-Host "Dejá esta consola abierta mientras corre la party." -ForegroundColor DarkGray
npm run host
if ($LASTEXITCODE -ne 0) {
  Write-Host "Falló el host (exit $LASTEXITCODE). Revisá el error arriba." -ForegroundColor Red
  Read-Host "Enter para cerrar"
}
