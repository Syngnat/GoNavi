[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$SourceExe,
    [string]$Wix = "wix",
    [string]$WixUiExtension = "WixToolset.UI.wixext/6.0.2",
    [string]$WorkDirectory = "",
    [int]$MsiTimeoutSeconds = 120,
    [int]$MsiMaxAttempts = 2
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$InstallerWxs = Join-Path $RepoRoot "build\windows\installer.wxs"
$LegacyPreWxs = Join-Path $PSScriptRoot "legacy-pre-component.wxs"
$LegacyShortcutWxs = Join-Path $PSScriptRoot "legacy-shortcut-component.wxs"

if (-not (Test-Path -LiteralPath $SourceExe -PathType Leaf)) {
    throw "SourceExe not found: $SourceExe"
}
if (-not (Test-Path -LiteralPath $InstallerWxs -PathType Leaf)) {
    throw "Installer source not found: $InstallerWxs"
}

$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Run this script from an elevated PowerShell session; the MSI lifecycle test installs per-machine packages."
}

if ([string]::IsNullOrWhiteSpace($WorkDirectory)) {
    $WorkDirectory = Join-Path $env:TEMP ("gonavi-msi-lifecycle-" + [Guid]::NewGuid().ToString("N"))
}
$WorkDirectory = [IO.Path]::GetFullPath($WorkDirectory)
$BuildDirectory = Join-Path $WorkDirectory "msi"
New-Item -ItemType Directory -Path $BuildDirectory -Force | Out-Null

$ProductName = "GoNaviMsiLifecycleTest"
$InstallFolderName = "GoNaviMsiLifecycleTest"
$RegistryKeyName = "GoNaviMsiLifecycleTest"
$UpgradeCode = "A6D2C8F1-5B74-4E9A-8C3D-2F1B7E904A65"
$MainA = "11111111-1111-4111-8111-111111111111"
$MainB = "22222222-2222-4222-8222-222222222222"
$DesktopA = "33333333-3333-4333-8333-333333333333"
$DesktopB = "44444444-4444-4444-8444-444444444444"

$DesktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::CommonDesktopDirectory)
$ProgramsDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::CommonPrograms)
$DesktopShortcut = Join-Path $DesktopDirectory ($ProductName + ".lnk")
$StartMenuShortcut = Join-Path $ProgramsDirectory ($ProductName + ".lnk")
$RegistryPath = "HKLM:\Software\Syngnat\$RegistryKeyName"

$IconPath = Join-Path $RepoRoot "build\windows\icon.ico"
$ApplyBrandIconScript = Join-Path $RepoRoot "build\windows\apply-brand-icon.ps1"
$LicenseFile = Join-Path $RepoRoot "LICENSE"
$NoticeFile = Join-Path $RepoRoot "NOTICE"
$LicenseRtf = Join-Path $WorkDirectory "license.rtf"
$InstallMarker = Join-Path $WorkDirectory ".gonavi-msi-install"
$LegacyStubExe = Join-Path $WorkDirectory "legacy-stub.exe"

Set-Content -LiteralPath $LicenseRtf -Value "{\rtf1\ansi\deff0 License}" -Encoding ASCII
Set-Content -LiteralPath $InstallMarker -Value "MSI" -Encoding ASCII -NoNewline
[IO.File]::WriteAllBytes($LegacyStubExe, [byte[]](0x4D, 0x5A, 0x90, 0x00))

Add-Type @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class GoNaviMsiFileIdentity
{
    [StructLayout(LayoutKind.Sequential)]
    private struct ByHandleFileInformation
    {
        public uint FileAttributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
        public uint VolumeSerialNumber;
        public uint FileSizeHigh;
        public uint FileSizeLow;
        public uint NumberOfLinks;
        public uint FileIndexHigh;
        public uint FileIndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out ByHandleFileInformation info);

    public static string Get(string path)
    {
        using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            ByHandleFileInformation info;
            if (!GetFileInformationByHandle(stream.SafeFileHandle, out info))
            {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
            return info.VolumeSerialNumber.ToString("X8") + ":" + info.FileIndexHigh.ToString("X8") + info.FileIndexLow.ToString("X8");
        }
    }
}
"@

$script:Assertions = 0
$script:InstalledMsiPath = $null
$script:LastLogPath = $null
$exitCode = 0

function Get-FileIdentity {
    param([string]$Path)
    return [GoNaviMsiFileIdentity]::Get($Path)
}

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) {
        throw "ASSERT FAILED: $Message"
    }
    $script:Assertions++
    Write-Host "ok: $Message"
}

function Assert-DesktopIdentity {
    param([string]$ExpectedIdentity, [string]$Message)
    $actual = Get-FileIdentity $DesktopShortcut
    if (-not [string]::Equals($actual, $ExpectedIdentity, [StringComparison]::OrdinalIgnoreCase)) {
        throw "ASSERT FAILED: $Message (expected $ExpectedIdentity, actual $actual)"
    }
    $script:Assertions++
    Write-Host "ok: $Message"
}

function Assert-ShortcutTarget {
    param([string]$ShortcutPath, [string]$ExpectedTarget, [string]$Message)
    Assert-True (Test-Path -LiteralPath $ShortcutPath -PathType Leaf) ($Message + " shortcut exists")
    $shell = New-Object -ComObject WScript.Shell
    $actualTarget = [string]$shell.CreateShortcut($ShortcutPath).TargetPath
    $expectedFull = [IO.Path]::GetFullPath($ExpectedTarget)
    $actualFull = [IO.Path]::GetFullPath($actualTarget)
    if (-not [string]::Equals($actualFull, $expectedFull, [StringComparison]::OrdinalIgnoreCase)) {
        throw "ASSERT FAILED: $Message (expected target '$expectedFull', actual '$actualFull')"
    }
    $script:Assertions++
    Write-Host "ok: $Message"
}

function Assert-ExeIdentity {
    param([string]$Path, [string]$ExpectedHash, [string]$Message)
    Assert-True (Test-Path -LiteralPath $Path -PathType Leaf) ($Message + " executable exists")
    $actualHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    if (-not [string]::Equals($actualHash, $ExpectedHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "ASSERT FAILED: $Message (executable hash mismatch)"
    }
    $script:Assertions++
    Write-Host "ok: $Message executable matches source"
}

function Get-RegistryValueNames {
    if (-not (Test-Path -LiteralPath $RegistryPath)) {
        return @()
    }
    $item = Get-Item -LiteralPath $RegistryPath
    return @($item.Property | Where-Object { $_ -notmatch '^PS' })
}

function Assert-CleanState {
    param([string]$Label)
    Assert-True (-not (Test-Path -LiteralPath $DesktopShortcut)) ($Label + ": desktop shortcut removed")
    Assert-True (-not (Test-Path -LiteralPath $StartMenuShortcut)) ($Label + ": start menu shortcut removed")
    $remaining = @(Get-RegistryValueNames)
    Assert-True ($remaining.Count -eq 0) ($Label + ": registry values removed")
}

function Remove-TestState {
    if (Test-Path -LiteralPath $DesktopShortcut) {
        Remove-Item -LiteralPath $DesktopShortcut -Force
    }
    if (Test-Path -LiteralPath $StartMenuShortcut) {
        Remove-Item -LiteralPath $StartMenuShortcut -Force
    }
    if (Test-Path -LiteralPath $RegistryPath) {
        Remove-Item -LiteralPath $RegistryPath -Recurse -Force
    }
}

function Quote-NativeArgument {
    param([string]$Value)
    if ($Value -match '[\s"]') {
        return '"' + $Value.Replace('"', '\"') + '"'
    }
    return $Value
}

function Write-MsiLogTail {
    param(
        [string]$LogPath,
        [int]$TailLines = 60
    )
    if (-not [string]::IsNullOrWhiteSpace($LogPath) -and (Test-Path -LiteralPath $LogPath -PathType Leaf)) {
        Write-Host ("--- tail of " + $LogPath + " ---")
        Get-Content -LiteralPath $LogPath -Tail $TailLines | ForEach-Object { Write-Host $_ }
    }
}

function Stop-HungMsiProcessTree {
    param([int]$ProcessId)
    try {
        & taskkill.exe /PID $ProcessId /T /F 2>&1 | Out-Null
    } catch {
    }
    try {
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    } catch {
    }
}

function Invoke-MsiExec {
    param(
        [string[]]$Arguments,
        [int[]]$AllowedExitCodes = @(0, 3010, 1641),
        [string]$LogPath = ""
    )
    $argumentLine = ($Arguments | ForEach-Object { Quote-NativeArgument $_ }) -join " "
    $maxAttempts = [Math]::Max(1, $MsiMaxAttempts)
    $timeoutMs = [Math]::Max(10, $MsiTimeoutSeconds) * 1000
    $maxBusyRetries = 3

    for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
        for ($busyAttempt = 0; $busyAttempt -le $maxBusyRetries; $busyAttempt++) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            $process = Start-Process -FilePath "msiexec.exe" -ArgumentList $argumentLine -PassThru -NoNewWindow
            # Cache Handle before waiting so Windows PowerShell 5.1 always populates ExitCode.
            $null = $process.Handle
            $exited = $process.WaitForExit($timeoutMs)
            $sw.Stop()

            if (-not $exited) {
                Write-Host ("WARNING: msiexec timed out after " + $MsiTimeoutSeconds + "s (attempt " + $attempt + "/" + $maxAttempts + "): " + $argumentLine) -ForegroundColor Yellow
                Stop-HungMsiProcessTree -ProcessId $process.Id
                Write-MsiLogTail -LogPath $LogPath -TailLines 60
                if ($attempt -lt $maxAttempts) {
                    Start-Sleep -Seconds 5
                    break
                }
                throw ("msiexec timed out after " + $MsiTimeoutSeconds + "s on final attempt (" + $attempt + "/" + $maxAttempts + "); arguments: " + $argumentLine)
            }

            $code = $process.ExitCode
            if ($code -eq 1618 -and $busyAttempt -lt $maxBusyRetries) {
                Write-Host ("WARNING: msiexec reported 1618 (another install in progress), retrying in 5s (" + ($busyAttempt + 1) + "/" + $maxBusyRetries + "): " + $argumentLine) -ForegroundColor Yellow
                Start-Sleep -Seconds 5
                continue
            }
            if ($AllowedExitCodes -notcontains $code) {
                throw "msiexec failed with exit code $code (elapsed $([Math]::Round($sw.Elapsed.TotalSeconds, 1))s); arguments: $argumentLine"
            }
            return $code
        }
    }
    throw "msiexec exhausted all attempts; arguments: $argumentLine"
}

function Install-TestMsi {
    param(
        [string]$MsiPath,
        [string]$LogName,
        [string]$InstallDirectory,
        [string]$InstallDesktopShortcut = "1"
    )
    $logPath = Join-Path $WorkDirectory $LogName
    $script:LastLogPath = $logPath
    [void](Invoke-MsiExec -Arguments @(
        "/i", $MsiPath, "/qn", "/norestart", "/L*v", $logPath,
        ("INSTALLFOLDER=" + $InstallDirectory),
        ("INSTALLDESKTOPSHORTCUT=" + $InstallDesktopShortcut)
    ) -LogPath $logPath)
    $script:InstalledMsiPath = $MsiPath
}

function Uninstall-TestMsi {
    param([string]$LogName, [switch]$AllowMissing)
    if ([string]::IsNullOrWhiteSpace($script:InstalledMsiPath)) {
        return
    }
    $logPath = Join-Path $WorkDirectory $LogName
    $script:LastLogPath = $logPath
    $allowed = @(0, 3010, 1641)
    if ($AllowMissing.IsPresent) {
        $allowed += @(1605, 1606)
    }
    [void](Invoke-MsiExec -Arguments @(
        "/x", $script:InstalledMsiPath, "/qn", "/norestart", "/L*v", $logPath
    ) -AllowedExitCodes $allowed -LogPath $logPath)
    $script:InstalledMsiPath = $null
}

function Get-ExplicitUsersAceCount {
    param([string]$Path)
    $acl = Get-Acl -LiteralPath $Path
    $usersSid = New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-545")
    $count = 0
    foreach ($rule in @($acl.Access)) {
        if ($rule.IsInherited) {
            continue
        }
        try {
            $ruleSid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier])
            if ($ruleSid -eq $usersSid) {
                $count++
            }
        } catch {
        }
    }
    return $count
}

function Add-ExplicitUsersModifyAce {
    param([string]$Path)
    $acl = Get-Acl -LiteralPath $Path
    $usersSid = New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-545")
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
        $usersSid,
        [System.Security.AccessControl.FileSystemRights]::Modify,
        [System.Security.AccessControl.AccessControlType]::Allow
    )
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Build-MsiPackage {
    param(
        [string]$WxsPath,
        [string]$OutputName,
        [string]$Version,
        [string]$MainGuid,
        [string]$DesktopGuid = "",
        [string]$CompatGuid = "",
        [string]$CompatDesktopGuid = "",
        [string]$ExePath,
        [switch]$Production
    )
    $outputPath = Join-Path $BuildDirectory $OutputName
    $objDirectory = Join-Path $WorkDirectory ("wixobj-" + [IO.Path]::GetFileNameWithoutExtension($OutputName))
    $arguments = @(
        "build", $WxsPath, "-arch", "x64", "-ext", $WixUiExtension,
        "-d", ("ProductName=" + $ProductName),
        "-d", ("ProductVersion=" + $Version),
        "-d", ("UpgradeCode=" + $UpgradeCode),
        "-d", ("ComponentGuid=" + $MainGuid),
        "-d", ("InstallFolderName=" + $InstallFolderName),
        "-d", ("RegistryKeyName=" + $RegistryKeyName),
        "-d", ("SourceExe=" + $ExePath),
        "-d", ("IconPath=" + $IconPath),
        "-pdbtype", "none",
        "-intermediatefolder", $objDirectory,
        "-out", $outputPath
    )
    if (-not [string]::IsNullOrWhiteSpace($DesktopGuid)) {
        $arguments += @("-d", ("DesktopShortcutComponentGuid=" + $DesktopGuid))
    }
    if ($Production.IsPresent) {
        $arguments += @(
            "-d", ("CompatComponentGuid=" + $CompatGuid),
            "-d", ("CompatDesktopShortcutComponentGuid=" + $CompatDesktopGuid),
            "-d", ("InstallMarker=" + $InstallMarker),
            "-d", ("ApplyBrandIconScript=" + $ApplyBrandIconScript),
            "-d", ("LicenseRtf=" + $LicenseRtf),
            "-d", ("LicenseFile=" + $LicenseFile),
            "-d", ("NoticeFile=" + $NoticeFile)
        )
    }
    $wixOutput = & $Wix @arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        $wixOutput | ForEach-Object { Write-Host $_ }
        throw "wix build failed for $OutputName with exit code $LASTEXITCODE"
    }
    if (-not (Test-Path -LiteralPath $outputPath -PathType Leaf)) {
        throw "MSI output missing: $outputPath"
    }
    return $outputPath
}

$sourceHash = (Get-FileHash -LiteralPath $SourceExe -Algorithm SHA256).Hash

$msiX64V20 = Build-MsiPackage -WxsPath $InstallerWxs -OutputName "new-x64-2.0.0.msi" -Version "2.0.0" -MainGuid $MainA -DesktopGuid $DesktopA -CompatGuid $MainB -CompatDesktopGuid $DesktopB -ExePath $SourceExe -Production
$msiAltV21 = Build-MsiPackage -WxsPath $InstallerWxs -OutputName "new-alt-2.1.0.msi" -Version "2.1.0" -MainGuid $MainB -DesktopGuid $DesktopB -CompatGuid $MainA -CompatDesktopGuid $DesktopA -ExePath $SourceExe -Production
$msiX64V22 = Build-MsiPackage -WxsPath $InstallerWxs -OutputName "new-x64-2.2.0.msi" -Version "2.2.0" -MainGuid $MainA -DesktopGuid $DesktopA -CompatGuid $MainB -CompatDesktopGuid $DesktopB -ExePath $SourceExe -Production
$msiLegacyShortcut = Build-MsiPackage -WxsPath $LegacyShortcutWxs -OutputName "legacy-shortcut-1.1.4.msi" -Version "1.1.4" -MainGuid $MainA -DesktopGuid $DesktopA -ExePath $LegacyStubExe
$msiLegacyPre = Build-MsiPackage -WxsPath $LegacyPreWxs -OutputName "legacy-pre-1.0.0.msi" -Version "1.0.0" -MainGuid $MainA -ExePath $LegacyStubExe
$msiLegacyShortcutAlt = Build-MsiPackage -WxsPath $LegacyShortcutWxs -OutputName "legacy-shortcut-alt-1.1.4.msi" -Version "1.1.4" -MainGuid $MainB -DesktopGuid $DesktopB -ExePath $LegacyStubExe
$msiLegacyPreAlt = Build-MsiPackage -WxsPath $LegacyPreWxs -OutputName "legacy-pre-alt-1.0.0.msi" -Version "1.0.0" -MainGuid $MainB -ExePath $LegacyStubExe

try {
    Remove-TestState

    # Scenario 1: fresh x64 -> simulated cross-arch upgrade -> back -> uninstall.
    $installDir = Join-Path $WorkDirectory "install-s1"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s1-fresh.log" -InstallDirectory $installDir
    $freshIdentity = Get-FileIdentity $DesktopShortcut
    $freshProps = Get-ItemProperty -LiteralPath $RegistryPath -ErrorAction SilentlyContinue
    Assert-True ($null -eq $freshProps.CompatDesktopShortcutInstalled) "S1 fresh install has no compatibility marker"
    Assert-ShortcutTarget $DesktopShortcut (Join-Path $installDir "GoNavi.exe") "S1 fresh desktop"
    Assert-ShortcutTarget $StartMenuShortcut (Join-Path $installDir "GoNavi.exe") "S1 fresh start menu"

    Install-TestMsi -MsiPath $msiAltV21 -LogName "s1-alt.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $freshIdentity "S1 cross-arch upgrade preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S1 cross-arch upgrade"

    Install-TestMsi -MsiPath $msiX64V22 -LogName "s1-back.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $freshIdentity "S1 upgrade back preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S1 upgrade back"

    Uninstall-TestMsi -LogName "s1-uninstall.log"
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $installDir "GoNavi.exe"))) "S1 uninstall removes executable"
    Assert-CleanState "S1"

    # Scenario 2: legacy v1.2.x same-architecture upgrade.
    $installDir = Join-Path $WorkDirectory "install-s2"
    Install-TestMsi -MsiPath $msiLegacyShortcut -LogName "s2-old.log" -InstallDirectory $installDir
    $legacyIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s2-new.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $legacyIdentity "S2 legacy shortcut-component upgrade preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S2 legacy shortcut-component upgrade"
    Uninstall-TestMsi -LogName "s2-uninstall.log"
    Assert-CleanState "S2"

    # Scenario 3: pre-DesktopShortcutComponent same-architecture upgrade.
    $installDir = Join-Path $WorkDirectory "install-s3"
    Install-TestMsi -MsiPath $msiLegacyPre -LogName "s3-old.log" -InstallDirectory $installDir
    $legacyIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s3-new.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $legacyIdentity "S3 pre-component upgrade preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S3 pre-component upgrade"
    Uninstall-TestMsi -LogName "s3-uninstall.log"
    Assert-CleanState "S3"

    # Scenario 4: legacy v1.2.x simulated cross-architecture upgrade.
    $installDir = Join-Path $WorkDirectory "install-s4"
    Install-TestMsi -MsiPath $msiLegacyShortcutAlt -LogName "s4-old.log" -InstallDirectory $installDir
    $legacyIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s4-new.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $legacyIdentity "S4 cross-arch legacy shortcut-component upgrade preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S4 cross-arch legacy shortcut-component upgrade"
    Uninstall-TestMsi -LogName "s4-uninstall.log"
    Assert-CleanState "S4"

    # Scenario 5: pre-component simulated cross-architecture upgrade.
    $installDir = Join-Path $WorkDirectory "install-s5"
    Install-TestMsi -MsiPath $msiLegacyPreAlt -LogName "s5-old.log" -InstallDirectory $installDir
    $legacyIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s5-new.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $legacyIdentity "S5 cross-arch pre-component upgrade preserves desktop shortcut file identity"
    Assert-ExeIdentity (Join-Path $installDir "GoNavi.exe") $sourceHash "S5 cross-arch pre-component upgrade"
    Uninstall-TestMsi -LogName "s5-uninstall.log"
    Assert-CleanState "S5"

    # Scenario 6: online update with no matching shortcut keeps it absent.
    $installDir = Join-Path $WorkDirectory "install-s6"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s6-fresh.log" -InstallDirectory $installDir
    Remove-Item -LiteralPath $DesktopShortcut -Force
    Install-TestMsi -MsiPath $msiX64V22 -LogName "s6-upgrade.log" -InstallDirectory $installDir -InstallDesktopShortcut "0"
    Assert-True (-not (Test-Path -LiteralPath $DesktopShortcut)) "S6 flag 0 keeps missing desktop shortcut absent"
    Uninstall-TestMsi -LogName "s6-uninstall.log"
    Assert-CleanState "S6"

    # Scenario 7: manual upgrade restores a deleted desktop shortcut through the helper.
    $installDir = Join-Path $WorkDirectory "install-s7"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s7-fresh.log" -InstallDirectory $installDir
    Remove-Item -LiteralPath $DesktopShortcut -Force
    Install-TestMsi -MsiPath $msiX64V22 -LogName "s7-upgrade.log" -InstallDirectory $installDir -InstallDesktopShortcut "1"
    Assert-ShortcutTarget $DesktopShortcut (Join-Path $installDir "GoNavi.exe") "S7 deleted desktop shortcut restored"
    Uninstall-TestMsi -LogName "s7-uninstall.log"
    Assert-CleanState "S7"

    # Scenario 8: changed install folder retargets shortcuts in place.
    $oldInstallDir = Join-Path $WorkDirectory "install-s8-old"
    $newInstallDir = Join-Path $WorkDirectory "install-s8-new"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s8-fresh.log" -InstallDirectory $oldInstallDir
    $moveIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V22 -LogName "s8-move.log" -InstallDirectory $newInstallDir
    Assert-DesktopIdentity $moveIdentity "S8 changed install folder preserves desktop shortcut file identity"
    Assert-ShortcutTarget $DesktopShortcut (Join-Path $newInstallDir "GoNavi.exe") "S8 desktop shortcut retargeted"
    Assert-ShortcutTarget $StartMenuShortcut (Join-Path $newInstallDir "GoNavi.exe") "S8 start menu shortcut retargeted"
    Assert-ExeIdentity (Join-Path $newInstallDir "GoNavi.exe") $sourceHash "S8 changed install folder"
    Uninstall-TestMsi -LogName "s8-uninstall.log"
    Assert-CleanState "S8"

    # Scenario 9: install clears historical explicit Users Modify ACE in place.
    $installDir = Join-Path $WorkDirectory "install-s9"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s9-fresh.log" -InstallDirectory $installDir
    $aclIdentity = Get-FileIdentity $DesktopShortcut
    Add-ExplicitUsersModifyAce $DesktopShortcut
    Assert-True ((Get-ExplicitUsersAceCount $DesktopShortcut) -gt 0) "S9 test explicit Users Modify ACE added"
    Install-TestMsi -MsiPath $msiX64V22 -LogName "s9-upgrade.log" -InstallDirectory $installDir
    Assert-DesktopIdentity $aclIdentity "S9 ACL reset preserves desktop shortcut file identity"
    Assert-True ((Get-ExplicitUsersAceCount $DesktopShortcut) -eq 0) "S9 ACL reset clears explicit Users Modify ACE"
    Uninstall-TestMsi -LogName "s9-uninstall.log"
    Assert-CleanState "S9"

    # Scenario 10: online update with a non-matching existing shortcut preserves it in place.
    $installDir = Join-Path $WorkDirectory "install-s10"
    Install-TestMsi -MsiPath $msiX64V20 -LogName "s10-fresh.log" -InstallDirectory $installDir
    $foreignTarget = Join-Path $env:SystemRoot "System32\cmd.exe"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($DesktopShortcut)
    $shortcut.TargetPath = $foreignTarget
    $shortcut.Save()
    $foreignIdentity = Get-FileIdentity $DesktopShortcut
    Install-TestMsi -MsiPath $msiX64V22 -LogName "s10-upgrade.log" -InstallDirectory $installDir -InstallDesktopShortcut "0"
    Assert-DesktopIdentity $foreignIdentity "S10 flag 0 preserves foreign desktop shortcut file identity"
    Assert-ShortcutTarget $DesktopShortcut $foreignTarget "S10 flag 0 keeps foreign desktop shortcut target"
    Uninstall-TestMsi -LogName "s10-uninstall.log"
    Assert-CleanState "S10"
} catch {
    Write-Host ("ERROR: " + $_.Exception.Message) -ForegroundColor Red
    if (-not [string]::IsNullOrWhiteSpace($script:LastLogPath) -and (Test-Path -LiteralPath $script:LastLogPath -PathType Leaf)) {
        Write-Host ("--- tail of " + $script:LastLogPath + " ---")
        Get-Content -LiteralPath $script:LastLogPath -Tail 80 | ForEach-Object { Write-Host $_ }
    }
    $exitCode = 1
} finally {
    try {
        Uninstall-TestMsi -LogName "cleanup-uninstall.log" -AllowMissing
    } catch {
        Write-Host ("warning: cleanup uninstall failed: " + $_.Exception.Message) -ForegroundColor Yellow
    }
    try {
        Remove-TestState
    } catch {
        Write-Host ("warning: cleanup state failed: " + $_.Exception.Message) -ForegroundColor Yellow
    }
}

if ($exitCode -ne 0) {
    exit $exitCode
}
Write-Host ("Windows MSI lifecycle passed: " + $script:Assertions + " assertions. Logs: " + $WorkDirectory)
