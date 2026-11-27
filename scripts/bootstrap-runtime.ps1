[CmdletBinding()]
param(
    [string]$TargetDir
)

$ErrorActionPreference = 'Stop'

$NodeVersion = 'v24.22.3'
$ExpectedHashes = @{
    'x64'   = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
    'arm64' = 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14'
}

$ProjectRoot = Split-Path -Parent $PSScriptRoot
if (-not $TargetDir) {
    $TargetDir = Join-Path $ProjectRoot '.runtime\node'
}

$NodeExe = Join-Path $TargetDir 'node.exe'
if (Test-Path -LiteralPath $NodeExe) {
    exit 0
}

# Detect Windows OS architecture (handles 32-bit WOW64 shells accurately)
$ArchRaw = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
$Arch = switch -Regex ($ArchRaw) {
    'ARM64' { 'arm64' }
    'AMD64|x86_64' { 'x64' }
    default {
        throw "Unsupported Windows architecture: $ArchRaw (64-bit Windows x64 or ARM64 is required)."
    }
}

$FolderName = "node-$NodeVersion-win-$Arch"
$ZipName = "$FolderName.zip"
$DownloadUrl = "https://nodejs.org/dist/$NodeVersion/$ZipName"
$ExpectedSha = $ExpectedHashes[$Arch]

$RuntimeRoot = Split-Path -Parent $TargetDir
if (-not (Test-Path -LiteralPath $RuntimeRoot)) {
    New-Item -ItemType Directory -Path $RuntimeRoot -Force | Out-Null
}

$RunId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
$TempZip = Join-Path ([System.IO.Path]::GetTempPath()) "jarvis-$RunId-$ZipName"
$TempExtract = Join-Path $RuntimeRoot "_extract_$RunId"

try {
    Write-Host "[J.A.R.V.I.S.] Portable runtime setup (no Node.js installation required)." -ForegroundColor Cyan
    Write-Host "[J.A.R.V.I.S.] Downloading official Node.js $NodeVersion ($Arch)..." -ForegroundColor Cyan

    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $Downloaded = $false
    $CurlCmd = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($CurlCmd) {
        try {
            & $CurlCmd.Source --fail --location --retry 2 --progress-bar -o $TempZip $DownloadUrl
            if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $TempZip)) {
                $Downloaded = $true
            }
        } catch {
            $Downloaded = $false
        }
    }

    if (-not $Downloaded) {
        Write-Host "[J.A.R.V.I.S.] Using PowerShell downloader..." -ForegroundColor DarkGray
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $DownloadUrl -OutFile $TempZip -UseBasicParsing
    }

    Write-Host "[J.A.R.V.I.S.] Verifying SHA-256 integrity..." -ForegroundColor Cyan
    $ActualSha = (Get-FileHash -LiteralPath $TempZip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualSha -ne $ExpectedSha) {
        throw "SHA-256 mismatch! Expected $ExpectedSha, got $ActualSha"
    }

    Write-Host "[J.A.R.V.I.S.] Extracting portable runtime..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $TempExtract -Force | Out-Null

    $Extracted = $false
    $TarCmd = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($TarCmd) {
        try {
            & $TarCmd.Source -xf $TempZip -C $TempExtract 2>$null
            if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath (Join-Path $TempExtract "$FolderName\node.exe"))) {
                $Extracted = $true
            }
        } catch {
            $Extracted = $false
        }
    }

    if (-not $Extracted) {
        $ProgressPreference = 'SilentlyContinue'
        Expand-Archive -LiteralPath $TempZip -DestinationPath $TempExtract -Force
    }

    $ExtractedNodeDir = Join-Path $TempExtract $FolderName
    if (-not (Test-Path -LiteralPath (Join-Path $ExtractedNodeDir 'node.exe'))) {
        throw "Extraction succeeded, but node.exe was not found in $ExtractedNodeDir"
    }

    if (Test-Path -LiteralPath $TargetDir) {
        Remove-Item -LiteralPath $TargetDir -Recurse -Force
    }

    # Retry move briefly in case antivirus or OneDrive momentarily inspects freshly extracted files
    $Moved = $false
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        try {
            Move-Item -LiteralPath $ExtractedNodeDir -Destination $TargetDir
            $Moved = $true
            break
        } catch {
            if ($attempt -eq 5) { throw }
            Start-Sleep -Milliseconds 600
        }
    }

    if ($Moved) {
        Write-Host "[J.A.R.V.I.S.] Portable Node.js $NodeVersion is ready." -ForegroundColor Green
    }
}
finally {
    if (Test-Path -LiteralPath $TempZip) {
        Remove-Item -LiteralPath $TempZip -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $TempExtract) {
        Remove-Item -LiteralPath $TempExtract -Recurse -Force -ErrorAction SilentlyContinue
    }
}
