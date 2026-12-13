# Packages Windows 7 SP1 x64 dual artifacts:
#   1. Lightweight portable ZIP: GoNavi-<Version>-Windows-Amd64-Win7-Portable.zip
#      (also used for Win7 in-place online updates so existing WebView2Fixed/ stays intact)
#   2. Full offline ZIP (optional, when -WebView2FixedDir is provided):
#      GoNavi-<Version>-Windows-Amd64-Win7-Offline.zip
#      (bundles Microsoft Edge WebView2 Fixed Version 109.0.1518.78 x64 in WebView2Fixed\)
param(
    [Parameter(Mandatory = $true)]
    [string]$SourceExe,

    [Parameter(Mandatory = $true)]
    [string]$Version,

    [Parameter(Mandatory = $true)]
    [string]$OutputDir,

    [string]$LicenseFile = "LICENSE",

    [string]$NoticeFile = "NOTICE",

    [string]$WebView2FixedDir = ""
)

$ErrorActionPreference = 'Stop'

function Assert-ExistingFile {
    param([string]$Path, [string]$Label)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required $Label not found: $Path"
    }
}

Assert-ExistingFile -Path $SourceExe -Label "GoNavi Win7 executable"
Assert-ExistingFile -Path $LicenseFile -Label "LICENSE file"
Assert-ExistingFile -Path $NoticeFile -Label "NOTICE file"

$normalizedVersion = $Version.Trim().TrimStart('v', 'V')
if ([string]::IsNullOrWhiteSpace($normalizedVersion)) {
    throw "Version cannot be empty"
}

if (-not (Test-Path -LiteralPath $OutputDir -PathType Container)) {
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}

$readmeContent = @"
GoNavi for Windows 7 SP1 (x64)
==============================

System Requirements:
- Windows 7 Service Pack 1 (64-bit / x64)
- Recommended Windows updates: KB2533623, KB3063858 (for full security/TLS support)
- Microsoft Edge WebView2 Runtime 109.0.1518.78 (final version supporting Windows 7)

Package Variants:
1. GoNavi-$normalizedVersion-Windows-Amd64-Win7-Portable.zip (Lightweight)
   - Requires WebView2 Runtime 109 installed on the machine, OR a WebView2 109 Fixed Version
     folder extracted into "WebView2Fixed" next to GoNavi.exe (or in your GoNavi data directory).
   - Also used by in-app online updates so your existing WebView2Fixed folder is preserved.

2. GoNavi-$normalizedVersion-Windows-Amd64-Win7-Offline.zip (All-in-one Offline)
   - Bundles Microsoft Edge WebView2 109 Fixed Version inside "WebView2Fixed\".
   - Extract anywhere and double-click GoNavi.exe directly — no internet connection required.

Override Runtime Location:
- You may set environment variable GONAVI_WEBVIEW2_BROWSER_PATH to any directory containing
  msedgewebview2.exe.
"@

$stageRoot = Join-Path ([IO.Path]::GetTempPath()) ("gonavi-win7-stage-" + [Guid]::NewGuid().ToString("N"))
$portableStage = Join-Path $stageRoot "portable"
$offlineStage = Join-Path $stageRoot "offline"

try {
    New-Item -ItemType Directory -Path $portableStage -Force | Out-Null
    Copy-Item -LiteralPath $SourceExe -Destination (Join-Path $portableStage "GoNavi.exe") -Force
    Copy-Item -LiteralPath $LicenseFile -Destination (Join-Path $portableStage "LICENSE") -Force
    Copy-Item -LiteralPath $NoticeFile -Destination (Join-Path $portableStage "NOTICE") -Force
    Set-Content -LiteralPath (Join-Path $portableStage "README-Win7.txt") -Value $readmeContent -Encoding UTF8

    $portableZip = Join-Path $OutputDir ("GoNavi-{0}-Windows-Amd64-Win7-Portable.zip" -f $normalizedVersion)
    if (Test-Path -LiteralPath $portableZip) {
        Remove-Item -LiteralPath $portableZip -Force
    }
    Compress-Archive -Path (Join-Path $portableStage "*") -DestinationPath $portableZip -CompressionLevel Optimal -Force
    Write-Host ("Created lightweight Win7 package: {0}" -f $portableZip)

    if (-not [string]::IsNullOrWhiteSpace($WebView2FixedDir)) {
        if (-not (Test-Path -LiteralPath $WebView2FixedDir -PathType Container)) {
            throw "WebView2FixedDir not found: $WebView2FixedDir"
        }
        $webviewExe = Get-ChildItem -LiteralPath $WebView2FixedDir -Filter "msedgewebview2.exe" -Recurse -File | Select-Object -First 1
        if ($null -eq $webviewExe) {
            throw "msedgewebview2.exe was not found inside WebView2FixedDir: $WebView2FixedDir"
        }
        $runtimeSourceDir = $webviewExe.DirectoryName

        New-Item -ItemType Directory -Path $offlineStage -Force | Out-Null
        Copy-Item -Path (Join-Path $portableStage "*") -Destination $offlineStage -Recurse -Force
        $targetWebViewDir = Join-Path $offlineStage "WebView2Fixed"
        New-Item -ItemType Directory -Path $targetWebViewDir -Force | Out-Null
        Copy-Item -Path (Join-Path $runtimeSourceDir "*") -Destination $targetWebViewDir -Recurse -Force

        $offlineZip = Join-Path $OutputDir ("GoNavi-{0}-Windows-Amd64-Win7-Offline.zip" -f $normalizedVersion)
        if (Test-Path -LiteralPath $offlineZip) {
            Remove-Item -LiteralPath $offlineZip -Force
        }
        Compress-Archive -Path (Join-Path $offlineStage "*") -DestinationPath $offlineZip -CompressionLevel Optimal -Force
        Write-Host ("Created all-in-one offline Win7 package: {0}" -f $offlineZip)
    }
} finally {
    if (Test-Path -LiteralPath $stageRoot) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
