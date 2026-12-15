#Requires -Version 5.1
# Downloads / builds Windows runtime bits for a self-contained Muvis Party install:
#   apps/host/build/transcoder/gocoder.exe + migrations + ffmpeg
#   apps/host/build/postgres/   (portable Postgres for gocoder)
#   apps/host/build/cloudflared/cloudflared.exe
$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

$Build = Join-Path $Root "apps\host\build"
$TranscoderOut = Join-Path $Build "transcoder"
$PostgresOut = Join-Path $Build "postgres"
$CloudflaredOut = Join-Path $Build "cloudflared"
$Cache = Join-Path $Build "_cache"
New-Item -ItemType Directory -Force -Path $TranscoderOut, $PostgresOut, $CloudflaredOut, $Cache | Out-Null

function Download-File([string]$Url, [string]$Dest) {
  if (Test-Path $Dest) {
    Write-Host "Ya está: $Dest" -ForegroundColor DarkGray
    return
  }
  Write-Host "Descargando $Url" -ForegroundColor Cyan
  Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing
}

function Expand-Zip([string]$Zip, [string]$Dest) {
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Expand-Archive -Path $Zip -DestinationPath $Dest -Force
}

# --- vendor Kyoo transcoder ---
$Kyoo = Join-Path $Root "vendor\kyoo\transcoder"
if (-not (Test-Path (Join-Path $Kyoo "main.go"))) {
  Write-Host "Clonando Kyoo transcoder…" -ForegroundColor Cyan
  & (Join-Path $PSScriptRoot "sync-vendors.ps1")
}
if (-not (Test-Path (Join-Path $Kyoo "main.go"))) {
  throw "Falta vendor/kyoo/transcoder. Corré scripts/sync-vendors.ps1"
}

# --- patch path.go for Windows SafePath ---
$PathGo = Join-Path $Kyoo "src\api\path.go"
$PathGoText = Get-Content -Raw -Path $PathGo
$OldCheck = @'
	if !strings.HasPrefix(path, src.Settings.SafePath+"/") {
		return "", "", echo.NewHTTPError(http.StatusBadRequest, "Selected path is not marked as safe.")
	}
'@
$NewCheck = @'
	safe := filepath.Clean(src.Settings.SafePath)
	rel, relErr := filepath.Rel(safe, path)
	if relErr != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", "", echo.NewHTTPError(http.StatusBadRequest, "Selected path is not marked as safe.")
	}
'@
if ($PathGoText -notmatch 'filepath\.Rel\(safe, path\)') {
  if ($PathGoText -notlike "*$($OldCheck.Trim())*" -and $PathGoText -notmatch 'SafePath\+"/\"') {
    # try flexible match
  }
  $Patched = [regex]::Replace(
    $PathGoText,
    'if !strings\.HasPrefix\(path, src\.Settings\.SafePath\+"/"\) \{\r?\n\t\treturn "", "", echo\.NewHTTPError\(http\.StatusBadRequest, "Selected path is not marked as safe\."\)\r?\n\t\}',
    $NewCheck.TrimEnd()
  )
  if ($Patched -eq $PathGoText) {
    throw "No pude parchear path.go (SafePath). Revisá vendor/kyoo/transcoder/src/api/path.go"
  }
  Set-Content -Path $PathGo -Value $Patched -NoNewline
  Write-Host "Parche Windows SafePath aplicado a path.go" -ForegroundColor Green
} else {
  Write-Host "path.go ya tiene el parche Windows" -ForegroundColor DarkGray
}

# --- skip screengen (CGO) so Windows builds with CGO_ENABLED=0 ---
$ThumbsGo = Join-Path $Kyoo "src\thumbnails.go"
$ThumbsText = Get-Content -Raw -Path $ThumbsGo
if ($ThumbsText -notmatch 'muvis-party: skip screengen') {
  $StubThumbs = @'
package src

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"runtime/debug"
	"sync"
)

// We want to have a thumbnail every ${interval} seconds.
var default_interval = 10

// The maximim number of thumbnails per video.
// Setting this too high allows really long processing times.
var max_numcaps = 300

type Thumbnail struct {
	ready sync.WaitGroup
	path  string
}

const ThumbsVersion = 2

func getThumbPath(sha string) string {
	return fmt.Sprintf("%s/thumbs-v%d.jpg", sha, ThumbsVersion)
}

func getThumbVttPath(sha string) string {
	return fmt.Sprintf("%s/thumbs-v%d.vtt", sha, ThumbsVersion)
}

func (s *MetadataService) GetThumbVtt(ctx context.Context, path string, sha string) (io.ReadCloser, error) {
	_, err := s.ExtractThumbs(context.WithoutCancel(ctx), path, sha)
	if err != nil {
		return nil, err
	}

	vttPath := getThumbVttPath(sha)
	vtt, err := s.storage.GetItem(ctx, vttPath)
	if err != nil {
		return nil, fmt.Errorf("failed to get thumbnail vtt with path %q: %w", vttPath, err)
	}
	return vtt, nil
}

func (s *MetadataService) GetThumbSprite(ctx context.Context, path string, sha string) (io.ReadCloser, error) {
	_, err := s.ExtractThumbs(context.WithoutCancel(ctx), path, sha)
	if err != nil {
		return nil, err
	}

	spritePath := getThumbPath(sha)
	sprite, err := s.storage.GetItem(ctx, spritePath)
	if err != nil {
		return nil, fmt.Errorf("failed to get thumbnail sprite with path %q: %w", spritePath, err)
	}
	return sprite, nil
}

func (s *MetadataService) ExtractThumbs(ctx context.Context, path string, sha string) (res interface{}, err error) {
	get_running, set := s.thumbLock.Start(sha)
	if get_running != nil {
		return get_running()
	}
	defer func() {
		if r := recover(); r != nil {
			slog.ErrorContext(ctx, "recovered from panic while extracting thumbnails",
				"path", path, "panic", fmt.Sprintf("%v", r), "stack", string(debug.Stack()))
			res, err = set(nil, fmt.Errorf("panic while extracting thumbnails: %v", r))
		}
	}()

	err = s.extractThumbnail(ctx, path, sha)
	if err != nil {
		return set(nil, err)
	}
	_, err = s.Database.Exec(ctx, `update gocoder.info set ver_thumbs = $2 where sha = $1`, sha, ThumbsVersion)
	return set(nil, err)
}

func (s *MetadataService) extractThumbnail(ctx context.Context, path string, sha string) (err error) {
	// muvis-party: skip screengen (needs CGO). Seek thumbnails unavailable in Windows bundle.
	_ = default_interval
	_ = max_numcaps
	slog.InfoContext(ctx, "thumbnail extraction skipped in Windows bundle", "path", path)
	return nil
}

func tsToVttTime(ts int) string {
	return fmt.Sprintf("%02d:%02d:%02d.000", ts/3600, (ts/60)%60, ts%60)
}
'@
  Set-Content -Path $ThumbsGo -Value $StubThumbs -NoNewline
  Write-Host "Parche thumbnails (sin CGO) aplicado" -ForegroundColor Green
} else {
  Write-Host "thumbnails.go ya saltea screengen" -ForegroundColor DarkGray
}

# --- cross-compile gocoder.exe with Docker golang ---
$GocoderExe = Join-Path $TranscoderOut "gocoder.exe"
if (-not (Test-Path $GocoderExe)) {
  Write-Host "Compilando gocoder.exe (GOOS=windows vía Docker)…" -ForegroundColor Cyan
  $null = docker version 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Docker tiene que estar corriendo para compilar gocoder.exe" }
  $KyooUnix = ($Kyoo -replace '\\', '/')
  docker run --rm `
    -v "${Kyoo}:/app" `
    -w /app `
    -e GOOS=windows `
    -e GOARCH=amd64 `
    -e CGO_ENABLED=0 `
    golang:1.26 `
    go build -o /app/gocoder.exe .
  if ($LASTEXITCODE -ne 0) { throw "go build de gocoder falló" }
  $Built = Join-Path $Kyoo "gocoder.exe"
  if (-not (Test-Path $Built)) { throw "No apareció vendor/.../gocoder.exe" }
  Copy-Item -Force $Built $GocoderExe
  Remove-Item -Force $Built
}
Write-Host "gocoder.exe OK" -ForegroundColor Green

# migrations
$MigSrc = Join-Path $Kyoo "migrations"
$MigDst = Join-Path $TranscoderOut "migrations"
if (Test-Path $MigDst) { Remove-Item -Recurse -Force $MigDst }
Copy-Item -Recurse $MigSrc $MigDst

# --- FFmpeg (static win64) ---
$FfZip = Join-Path $Cache "ffmpeg-win64.zip"
$FfUrl = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"
Download-File $FfUrl $FfZip
$FfExtract = Join-Path $Cache "ffmpeg-extract"
if (-not (Test-Path (Join-Path $TranscoderOut "ffmpeg.exe"))) {
  Expand-Zip $FfZip $FfExtract
  $FfBin = Get-ChildItem -Path $FfExtract -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
  $FpBin = Get-ChildItem -Path $FfExtract -Recurse -Filter "ffprobe.exe" | Select-Object -First 1
  if (-not $FfBin -or -not $FpBin) { throw "No encontré ffmpeg/ffprobe en el zip" }
  Copy-Item -Force $FfBin.FullName (Join-Path $TranscoderOut "ffmpeg.exe")
  Copy-Item -Force $FpBin.FullName (Join-Path $TranscoderOut "ffprobe.exe")
}
Write-Host "ffmpeg OK" -ForegroundColor Green

# --- PostgreSQL portable (EDB binaries zip) ---
$PgMarker = Join-Path $PostgresOut "bin\postgres.exe"
if (-not (Test-Path $PgMarker)) {
  $PgZip = Join-Path $Cache "postgresql-win64.zip"
  # Official EDB binary distribution (no installer)
  $PgUrl = "https://get.enterprisedb.com/postgresql/postgresql-17.4-1-windows-x64-binaries.zip"
  try {
    Download-File $PgUrl $PgZip
  } catch {
    Write-Host "EDB 17.4 falló; pruebo 17.2…" -ForegroundColor Yellow
    $PgUrl = "https://get.enterprisedb.com/postgresql/postgresql-17.2-1-windows-x64-binaries.zip"
    Download-File $PgUrl $PgZip
  }
  $PgExtract = Join-Path $Cache "postgres-extract"
  Expand-Zip $PgZip $PgExtract
  $PgRoot = Get-ChildItem $PgExtract -Directory | Where-Object { Test-Path (Join-Path $_.FullName "bin\postgres.exe") } | Select-Object -First 1
  if (-not $PgRoot) {
    $found = Get-ChildItem $PgExtract -Recurse -Filter "postgres.exe" | Select-Object -First 1
    if ($found) { $PgRoot = $found.Directory.Parent }
  }
  if (-not $PgRoot) { throw "No encontré bin/postgres.exe en el zip de PostgreSQL" }
  if (Test-Path $PostgresOut) { Remove-Item -Recurse -Force $PostgresOut }
  New-Item -ItemType Directory -Force -Path $PostgresOut | Out-Null
  Copy-Item -Recurse -Force (Join-Path $PgRoot.FullName "*") $PostgresOut
}
Write-Host "postgres OK" -ForegroundColor Green

# --- cloudflared ---
$CfExe = Join-Path $CloudflaredOut "cloudflared.exe"
if (-not (Test-Path $CfExe)) {
  $CfUrl = "https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-windows-amd64.exe"
  Download-File $CfUrl $CfExe
}
Write-Host "cloudflared OK" -ForegroundColor Green

Write-Host ""
Write-Host "Runtime listo en $Build" -ForegroundColor Green
Write-Host "  transcoder/gocoder.exe, ffmpeg, migrations"
Write-Host "  postgres/"
Write-Host "  cloudflared/cloudflared.exe"
