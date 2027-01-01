# Applies the persisted GoNavi brand icon to the installer-created shortcuts
# during an MSI install, so a reinstall restores the previously selected icon
# before the first launch: the in-app restore only runs once GoNavi starts,
# which left a reinstalled machine on the default icon until then.
# The data-root resolution mirrors internal/appdata/root.go: the root defaults
# to <USERPROFILE>\.gonavi and can be redirected by the dataRoot field of
# <USERPROFILE>\.gonavi\storage_root.json. The brand state lives in
# <dataRoot>\application-icons\active-icon.txt (empty content = cleared; absent
# = no brand icon was ever selected) next to the content-addressed
# gonavi-brand-*.ico files. The installing user's
# profile is derived from the MSI AppDataFolder property because the deferred
# action runs as SYSTEM. Every failure is logged and ignored: the install must
# never fail for a cosmetic restore, and a machine without persisted state
# keeps the default icon.
param(
    [string]$ApplicationDataFolder,
    [string]$StartMenuShortcut,
    [string]$DesktopShortcut,
    [string]$StagedIconDirectory,
    # Uninstall mode: remove the app's user-layer leftovers (the startup
    # migration or runtime repair creates a per-user Start Menu shortcut, so
    # MSI RemoveFiles never sees it, and the taskbar pin keeps launching the
    # uninstalled executable).
    [switch]$UninstallCleanup,
    [string]$ExpectedTarget,
    [switch]$EnsureDesktopShortcut
)

$ErrorActionPreference = 'Stop'

function Write-ApplyBrandIconLog {
    param([string]$Message)

    try {
        if (-not [string]::IsNullOrWhiteSpace($script:ApplyBrandIconLogFile)) {
            Add-Content -LiteralPath $script:ApplyBrandIconLogFile -Value ("[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $Message)
        }
    } catch {
        # Logging must never fail the install.
    }
}

function Get-BrandNormalizedFilePath {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $null
    }
    try {
        $expandedPath = [Environment]::ExpandEnvironmentVariables($Path.Trim())
        return [IO.Path]::GetFullPath($expandedPath)
    } catch {
        return $null
    }
}

function Test-GoNaviLocalDrivePath {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $false
    }
    $trimmed = $Path.Trim()
    if ($trimmed -notmatch '^[A-Za-z]:[\\/]') {
        return $false
    }
    try {
        $full = [IO.Path]::GetFullPath($trimmed)
        return $full -match '^[A-Za-z]:\\'
    } catch {
        return $false
    }
}

function Test-GoNaviPathWithinRoot {
    param(
        [string]$CandidatePath,
        [string]$RootPath
    )

    if (-not (Test-GoNaviLocalDrivePath $CandidatePath) -or -not (Test-GoNaviLocalDrivePath $RootPath)) {
        return $false
    }
    try {
        $normalizedRoot = [IO.Path]::GetFullPath($RootPath.Trim()).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
        $normalizedCandidate = [IO.Path]::GetFullPath($CandidatePath.Trim()).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
        return $normalizedCandidate.StartsWith($normalizedRoot, [StringComparison]::OrdinalIgnoreCase)
    } catch {
        return $false
    }
}

function Test-GoNaviPathHasReparsePoint {
    param(
        [string]$TargetPath,
        [string]$StopAtRoot,
        [switch]$ExcludeStopRoot
    )

    if ([string]::IsNullOrWhiteSpace($TargetPath)) {
        return $true
    }
    try {
        $current = [IO.Path]::GetFullPath($TargetPath.Trim()).TrimEnd('\', '/')
        if ($current.Length -eq 2 -and $current[1] -eq ':') {
            $current += [IO.Path]::DirectorySeparatorChar
        }
        $stop = ''
        if (-not [string]::IsNullOrWhiteSpace($StopAtRoot)) {
            $stop = [IO.Path]::GetFullPath($StopAtRoot.Trim()).TrimEnd('\', '/')
            if ($stop.Length -eq 2 -and $stop[1] -eq ':') {
                $stop += [IO.Path]::DirectorySeparatorChar
            }
        }
        while (-not [string]::IsNullOrWhiteSpace($current)) {
            if ($ExcludeStopRoot -and -not [string]::IsNullOrWhiteSpace($stop) -and [string]::Equals($current, $stop, [StringComparison]::OrdinalIgnoreCase)) {
                break
            }
            if ([IO.File]::Exists($current) -or [IO.Directory]::Exists($current)) {
                $attrs = [IO.File]::GetAttributes($current)
                if (($attrs -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                    return $true
                }
            }
            if (-not [string]::IsNullOrWhiteSpace($stop) -and [string]::Equals($current, $stop, [StringComparison]::OrdinalIgnoreCase)) {
                break
            }
            $parent = [IO.Path]::GetDirectoryName($current)
            if ([string]::IsNullOrWhiteSpace($parent) -or [string]::Equals($parent, $current, [StringComparison]::OrdinalIgnoreCase)) {
                break
            }
            $current = $parent
        }
        return $false
    } catch {
        return $true
    }
}

function Test-GoNaviLeafIsReparsePoint {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $true
    }
    try {
        if (-not ([IO.File]::Exists($Path) -or [IO.Directory]::Exists($Path))) {
            return $false
        }
        $attrs = [IO.File]::GetAttributes($Path)
        return (($attrs -band [IO.FileAttributes]::ReparsePoint) -ne 0)
    } catch {
        return $true
    }
}

function Test-GoNaviValidIcoBytes {
    param([byte[]]$Bytes)

    if ($null -eq $Bytes) {
        return $false
    }
    if ($Bytes.Length -lt 22 -or $Bytes.Length -gt (4 * 1024 * 1024)) {
        return $false
    }
    if ($Bytes[0] -ne 0 -or $Bytes[1] -ne 0 -or $Bytes[2] -ne 1 -or $Bytes[3] -ne 0) {
        return $false
    }
    $iconCount = [int]$Bytes[4] + ([int]$Bytes[5] * 256)
    return $iconCount -ge 1
}

function Copy-GoNaviStagedBrandIcon {
    param(
        [byte[]]$IconBytes,
        [string]$StagedDirectory
    )

    if (-not (Test-GoNaviLocalDrivePath $StagedDirectory)) {
        return $null
    }
    $resolvedDir = [IO.Path]::GetFullPath($StagedDirectory.Trim())
    if (-not [IO.Directory]::Exists($resolvedDir)) {
        return $null
    }
    if (Test-GoNaviLeafIsReparsePoint -Path $resolvedDir) {
        return $null
    }
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $sha256.ComputeHash($IconBytes)
    } finally {
        $sha256.Dispose()
    }
    $hex = ([BitConverter]::ToString($hashBytes, 0, 8) -replace '-', '').ToLowerInvariant()
    $stagedName = 'gonavi-staged-brand-' + $hex + '.ico'
    $stagedPath = [IO.Path]::Combine($resolvedDir, $stagedName)
    if ([IO.File]::Exists($stagedPath) -and (Test-GoNaviLeafIsReparsePoint -Path $stagedPath)) {
        return $null
    }
    foreach ($existing in @(Get-ChildItem -LiteralPath $resolvedDir -Filter 'gonavi-staged-brand-*.ico' -File -ErrorAction SilentlyContinue)) {
        if (-not [string]::Equals($existing.Name, $stagedName, [StringComparison]::OrdinalIgnoreCase)) {
            if (-not (Test-GoNaviLeafIsReparsePoint -Path $existing.FullName)) {
                Remove-Item -LiteralPath $existing.FullName -Force -ErrorAction SilentlyContinue
            }
        }
    }
    $needsWrite = $true
    if ([IO.File]::Exists($stagedPath)) {
        try {
            $existingBytes = [IO.File]::ReadAllBytes($stagedPath)
            if ($existingBytes.Length -eq $IconBytes.Length) {
                $same = $true
                for ($i = 0; $i -lt $IconBytes.Length; $i++) {
                    if ($existingBytes[$i] -ne $IconBytes[$i]) {
                        $same = $false
                        break
                    }
                }
                if ($same) {
                    $needsWrite = $false
                }
            }
        } catch {
            $needsWrite = $true
        }
    }
    if ($needsWrite) {
        [IO.File]::WriteAllBytes($stagedPath, $IconBytes)
    }
    return $stagedPath
}

function Test-BrandSameFilePath {
    param(
        [string]$Left,
        [string]$Right
    )

    $normalizedLeft = Get-BrandNormalizedFilePath $Left
    $normalizedRight = Get-BrandNormalizedFilePath $Right
    if ([string]::IsNullOrWhiteSpace($normalizedLeft) -or [string]::IsNullOrWhiteSpace($normalizedRight)) {
        return $false
    }
    return [string]::Equals($normalizedLeft, $normalizedRight, [StringComparison]::OrdinalIgnoreCase)
}

function Ensure-BrandCleanupShellNotificationType {
    if ('GoNaviBrandCleanupShellNotification' -as [type]) {
        return
    }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class GoNaviBrandCleanupShellNotification
{
    private const uint SHCNE_UPDATEDIR = 0x04000000;
    private const uint SHCNE_ASSOCCHANGED = 0x08000000;
    private const uint SHCNF_IDLIST = 0x0000;
    private const uint SHCNF_PATHW = 0x0005;
    private const uint SHCNF_FLUSHNOWAIT = 0x2000;

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern void SHChangeNotify(uint eventId, uint flags, string item1, IntPtr item2);

    public static void NotifyDirectoryUpdated(string path)
    {
        SHChangeNotify(SHCNE_UPDATEDIR, SHCNF_PATHW | SHCNF_FLUSHNOWAIT, path, IntPtr.Zero);
    }

    public static void NotifyAssociationsChanged()
    {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSHNOWAIT, null, IntPtr.Zero);
    }
}
'@
}

function Invoke-GoNaviShellAssocRefresh {
    # Tell Explorer to reload MSI-written .sql ProgID/Capabilities entries
    # even on a fresh install that has no persisted brand icon to apply.
    try {
        Ensure-BrandCleanupShellNotificationType
        [GoNaviBrandCleanupShellNotification]::NotifyAssociationsChanged()
    } catch {
        Write-ApplyBrandIconLog ("shell association refresh failed: " + $_.Exception.Message)
    }
}

function Restart-BrandStartMenuHost {
    # The all-apps list snapshots shortcuts into its own database and ignores
    # shell notifications; restarting its host is the same refresh mechanism
    # the runtime repair script uses, and the system respawns the process on
    # demand.
    try {
        $startMenuHost = Get-Process -Name 'StartMenuExperienceHost' -ErrorAction SilentlyContinue
        if ($null -ne $startMenuHost) {
            Stop-Process -InputObject $startMenuHost -Force -ErrorAction SilentlyContinue
            Write-ApplyBrandIconLog ("restarted StartMenuExperienceHost after uninstall cleanup")
        }
    } catch {
        Write-ApplyBrandIconLog ("StartMenuExperienceHost restart failed: " + $_.Exception.Message)
    }
}

function Remove-GoNaviUserShortcutsForUninstall {
    param(
        [string]$UserProfile,
        [string]$Target
    )

    $userPrograms = [IO.Path]::Combine($UserProfile, 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs')
    $taskbarPins = [IO.Path]::Combine($UserProfile, 'AppData\Roaming\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
    $iconDirectory = [IO.Path]::Combine($UserProfile, '.gonavi\application-icons')
    $ownedIconPrefix = [IO.Path]::GetFullPath($iconDirectory)
    if (-not $ownedIconPrefix.EndsWith([IO.Path]::DirectorySeparatorChar)) {
        $ownedIconPrefix += [IO.Path]::DirectorySeparatorChar
    }
    $normalizedTarget = Get-BrandNormalizedFilePath $Target
    $deletedCount = 0
    $startMenuDeleted = $false
    $changedDirectories = @()

    $shell = New-Object -ComObject WScript.Shell
    foreach ($directory in @($userPrograms, $taskbarPins)) {
        if ([string]::IsNullOrWhiteSpace($directory) -or -not [IO.Directory]::Exists($directory)) {
            Write-ApplyBrandIconLog ("uninstall cleanup skipped missing directory: " + $directory)
            continue
        }
        if (Test-GoNaviPathHasReparsePoint -TargetPath $directory -StopAtRoot $UserProfile -ExcludeStopRoot) {
            Write-ApplyBrandIconLog ("uninstall cleanup skipped reparse point directory: " + $directory)
            continue
        }
        $isPinsDirectory = Test-BrandSameFilePath $directory $taskbarPins
        $entries = @(Get-ChildItem -LiteralPath $directory -Filter 'GoNavi*.lnk' -File -ErrorAction SilentlyContinue)
        Write-ApplyBrandIconLog ("uninstall cleanup scanned " + (@($entries).Count) + " GoNavi shortcut(s) in " + $directory)
        foreach ($entry in $entries) {
            try {
                if (Test-GoNaviPathHasReparsePoint -TargetPath $entry.FullName -StopAtRoot $UserProfile -ExcludeStopRoot) {
                    continue
                }
                $shortcut = $shell.CreateShortcut($entry.FullName)
                $targetPath = [string]$shortcut.TargetPath
                $matchesTarget = $false
                if (-not [string]::IsNullOrWhiteSpace($normalizedTarget)) {
                    $matchesTarget = Test-BrandSameFilePath $targetPath $normalizedTarget
                }
                if (-not $matchesTarget) {
                    # A shortcut targeting this exact install is always ours.
                    # Everything else must be a dead GoNavi-named pin whose
                    # icon ownership points into this user's brand-icon
                    # directory; foreign or live shortcuts stay untouched.
                    $targetMissing = [string]::IsNullOrWhiteSpace($targetPath) -or -not [IO.File]::Exists($targetPath)
                    if (-not $isPinsDirectory -or -not $targetMissing) {
                        continue
                    }
                    $classicIcon = Get-BrandNormalizedFilePath ((([string]$shortcut.IconLocation) -replace ',\d+$', ''))
                    $owned = (-not [string]::IsNullOrWhiteSpace($classicIcon)) -and
                        $classicIcon.StartsWith($ownedIconPrefix, [StringComparison]::OrdinalIgnoreCase)
                    if (-not $owned) {
                        continue
                    }
                }
                Remove-Item -LiteralPath $entry.FullName -Force -ErrorAction Stop
                $deletedCount++
                if (-not $isPinsDirectory) {
                    $startMenuDeleted = $true
                }
                if (-not ($changedDirectories -contains $directory)) {
                    $changedDirectories += $directory
                }
                Write-ApplyBrandIconLog ("uninstall removed GoNavi shortcut: " + $entry.FullName)
            } catch {
                Write-ApplyBrandIconLog ("uninstall shortcut cleanup failed for " + $entry.FullName + ": " + $_.Exception.Message)
            }
        }
    }
    if ($deletedCount -gt 0) {
        try {
            Ensure-BrandCleanupShellNotificationType
            foreach ($directory in $changedDirectories) {
                [GoNaviBrandCleanupShellNotification]::NotifyDirectoryUpdated($directory)
            }
        } catch {
            Write-ApplyBrandIconLog ("uninstall cleanup shell refresh failed: " + $_.Exception.Message)
        }
        if ($startMenuDeleted) {
            Restart-BrandStartMenuHost
        }
    }
    return $deletedCount
}

function Set-GoNaviShortcutRelaunchProperties {
    param(
        [string]$ShortcutPath,
        [string]$TargetPath,
        [string]$IconPath,
        [string]$ApplicationUserModelID = 'Syngnat.GoNavi'
    )

    if ([string]::IsNullOrWhiteSpace($ApplicationUserModelID)) {
        $ApplicationUserModelID = 'Syngnat.GoNavi'
    }
    try {
        if (-not ('GoNaviInstallerPropertyStore' -as [type])) {
            Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class GoNaviInstallerPropertyStore
{
    private const ushort VT_LPWSTR = 31;
    private static readonly Guid PKEY_AppUserModel = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");

    [ComImport]
    [Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport]
    [Guid("0000010B-0000-0000-C000-000000000046")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPersistFile
    {
        void GetClassID(out Guid classId);
        [PreserveSig] int IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string fileName, uint mode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string fileName, bool remember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string fileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string fileName);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;

        public PROPERTYKEY(Guid formatId, uint propertyId)
        {
            fmtid = formatId;
            pid = propertyId;
        }
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
    }

    [ComImport]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, IntPtr value);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        [PreserveSig] int Commit();
    }

    private static void SetString(IPropertyStore store, PROPERTYKEY key, string value)
    {
        IntPtr text = Marshal.StringToCoTaskMemUni(value ?? String.Empty);
        PROPVARIANT variant = new PROPVARIANT { vt = VT_LPWSTR, pointerValue = text };
        try
        {
            Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref variant));
        }
        finally
        {
            Marshal.FreeCoTaskMem(text);
        }
    }

    public static bool SetRelaunchProperties(string shortcutPath, string targetPath, string iconPath, string applicationUserModelID)
    {
        if (String.IsNullOrWhiteSpace(applicationUserModelID))
        {
            applicationUserModelID = "Syngnat.GoNavi";
        }
        object shellLink = new ShellLink();
        try
        {
            IPersistFile persistence = (IPersistFile)shellLink;
            persistence.Load(shortcutPath, 2);
            IPropertyStore store = (IPropertyStore)shellLink;
            // AppUserModel.ID must be written last. Windows uses that write to
            // notify the taskbar that the preceding relaunch values changed.
            // RelaunchIconResource uses the plain .ico path: a trailing ',0'
            // makes Explorer parse it as a PE resource index, which fails for
            // .ico files and blanks the taskbar button.
            SetString(store, new PROPERTYKEY(PKEY_AppUserModel, 2), "\"" + targetPath + "\"");
            SetString(store, new PROPERTYKEY(PKEY_AppUserModel, 3), iconPath);
            SetString(store, new PROPERTYKEY(PKEY_AppUserModel, 4), "GoNavi");
            SetString(store, new PROPERTYKEY(PKEY_AppUserModel, 5), applicationUserModelID);
            Marshal.ThrowExceptionForHR(store.Commit());
            persistence.Save(shortcutPath, true);
            return true;
        }
        finally
        {
            Marshal.ReleaseComObject(shellLink);
        }
    }
}
'@
        }
        return [GoNaviInstallerPropertyStore]::SetRelaunchProperties($ShortcutPath, $TargetPath, $IconPath, $ApplicationUserModelID)
    } catch {
        Write-ApplyBrandIconLog ("shortcut relaunch property update failed for " + $ShortcutPath + ": " + $_.Exception.Message)
        return $false
    }
}
function Ensure-GoNaviInstalledShortcut {
    param([string]$ShortcutPath, [string]$ExpectedTarget, [switch]$AllowCreate)
    $normalizedTarget = Get-BrandNormalizedFilePath $ExpectedTarget
    $normalizedShortcut = Get-BrandNormalizedFilePath $ShortcutPath
    if ([string]::IsNullOrWhiteSpace($normalizedTarget) -or -not [IO.File]::Exists($normalizedTarget) -or [string]::IsNullOrWhiteSpace($normalizedShortcut)) { return $false }
    $shortcutDirectory = [IO.Path]::GetDirectoryName($normalizedShortcut)
    if ([IO.File]::Exists($normalizedShortcut)) {
        if (Test-GoNaviLeafIsReparsePoint -Path $normalizedShortcut) { return $false }
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($normalizedShortcut)
        if (Test-BrandSameFilePath ([string]$shortcut.TargetPath) $normalizedTarget) { return $false }
    } else {
        if (-not $AllowCreate.IsPresent -or [string]::IsNullOrWhiteSpace($shortcutDirectory) -or -not [IO.Directory]::Exists($shortcutDirectory) -or (Test-GoNaviLeafIsReparsePoint -Path $shortcutDirectory)) { return $false }
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($normalizedShortcut)
    }
    $shortcut.TargetPath = $normalizedTarget
    $shortcut.WorkingDirectory = [IO.Path]::GetDirectoryName($normalizedTarget)
    $shortcut.IconLocation = $normalizedTarget + ',0'
    $shortcut.Save()
    [void](Set-GoNaviShortcutRelaunchProperties -ShortcutPath $normalizedShortcut -TargetPath $normalizedTarget -IconPath $normalizedTarget)
    return $true
}
function Reset-GoNaviShortcutAcl {
    param([string]$ShortcutPath, [string]$ExpectedTarget)
    $normalizedShortcut = Get-BrandNormalizedFilePath $ShortcutPath
    $normalizedTarget = Get-BrandNormalizedFilePath $ExpectedTarget
    if ([string]::IsNullOrWhiteSpace($normalizedShortcut) -or [string]::IsNullOrWhiteSpace($normalizedTarget) -or -not [IO.File]::Exists($normalizedShortcut) -or (Test-GoNaviLeafIsReparsePoint -Path $normalizedShortcut)) { return $false }
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($normalizedShortcut)
    if (-not (Test-BrandSameFilePath ([string]$shortcut.TargetPath) $normalizedTarget)) { return $false }
    $currentAcl = [IO.File]::GetAccessControl($normalizedShortcut)
    $explicitRules = @($currentAcl.Access | Where-Object { -not $_.IsInherited })
    if (-not $currentAcl.AreAccessRulesProtected -and $explicitRules.Count -eq 0) { return $false }
    # Rebuild the DACL from the parent in place, dropping historical explicit ACEs while preserving file identity.
    $resetAcl = New-Object System.Security.AccessControl.FileSecurity
    $resetAcl.SetAccessRuleProtection($false, $false)
    [IO.File]::SetAccessControl($normalizedShortcut, $resetAcl)
    return $true
}
try {
    if ($UninstallCleanup) {
        # Runs impersonated as the uninstalling user; AppDataFolder carries the
        # user's roaming directory, and the profile is two levels up.
        if ([string]::IsNullOrWhiteSpace($ApplicationDataFolder)) {
            exit 0
        }
        if (-not (Test-GoNaviLocalDrivePath $ApplicationDataFolder)) {
            exit 0
        }
        $appDataRoot = [IO.Path]::GetFullPath($ApplicationDataFolder.Trim())
        $userProfile = [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($appDataRoot))
        if ([string]::IsNullOrWhiteSpace($userProfile) -or -not [IO.Directory]::Exists($userProfile)) {
            exit 0
        }
        try {
            $brandIconDirectory = [IO.Path]::Combine($userProfile, '.gonavi\application-icons')
            if (-not (Test-GoNaviPathHasReparsePoint -TargetPath $brandIconDirectory -StopAtRoot $userProfile -ExcludeStopRoot)) {
                [void](New-Item -ItemType Directory -Path $brandIconDirectory -Force -ErrorAction SilentlyContinue)
                $logCandidate = [IO.Path]::Combine($brandIconDirectory, 'installer-brand-icon.log')
                if (-not (Test-GoNaviPathHasReparsePoint -TargetPath $logCandidate -StopAtRoot $userProfile -ExcludeStopRoot)) {
                    $script:ApplyBrandIconLogFile = $logCandidate
                }
            }
        } catch {
            # Logging stays best effort.
        }
        [void](Remove-GoNaviUserShortcutsForUninstall -UserProfile $userProfile -Target $ExpectedTarget)
        exit 0
    }
    if (-not [string]::IsNullOrWhiteSpace($ExpectedTarget)) {
        $shortcutTargets = @($StartMenuShortcut)
        if ($EnsureDesktopShortcut.IsPresent) { $shortcutTargets += $DesktopShortcut }
        foreach ($shortcutPath in $shortcutTargets) {
            try {
                [void](Ensure-GoNaviInstalledShortcut -ShortcutPath $shortcutPath -ExpectedTarget $ExpectedTarget -AllowCreate)
            } catch {
                Write-ApplyBrandIconLog ("installed shortcut ensure failed for " + $shortcutPath + ": " + $_.Exception.Message)
            }
            try {
                [void](Reset-GoNaviShortcutAcl -ShortcutPath $shortcutPath -ExpectedTarget $ExpectedTarget)
            } catch {
                Write-ApplyBrandIconLog ("shortcut ACL reset failed for " + $shortcutPath + ": " + $_.Exception.Message)
            }
        }
    }
    Invoke-GoNaviShellAssocRefresh
    if ([string]::IsNullOrWhiteSpace($ApplicationDataFolder)) {
        exit 0
    }
    if (-not (Test-GoNaviLocalDrivePath $ApplicationDataFolder)) {
        exit 0
    }
    # AppDataFolder is <user>\AppData\Roaming; two levels up is the profile.
    # System.IO.Path helpers instead of the Split-Path cmdlet: Windows
    # PowerShell 5.1 throws AmbiguousParameterSet for its -Parent form
    # combined with literal paths (silently swallowed by catch blocks).
    $appDataRoot = [IO.Path]::GetFullPath($ApplicationDataFolder.Trim())
    $userProfile = [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($appDataRoot))
    if ([string]::IsNullOrWhiteSpace($userProfile) -or -not [IO.Directory]::Exists($userProfile)) {
        exit 0
    }
    $gonaviRoot = [IO.Path]::Combine($userProfile, '.gonavi')
    if (Test-GoNaviPathHasReparsePoint -TargetPath $gonaviRoot -StopAtRoot $userProfile -ExcludeStopRoot) {
        exit 0
    }
    $activeRoot = $gonaviRoot
    $bootstrapPath = [IO.Path]::Combine($gonaviRoot, 'storage_root.json')
    if ([IO.File]::Exists($bootstrapPath)) {
        if (Test-GoNaviPathHasReparsePoint -TargetPath $bootstrapPath -StopAtRoot $userProfile -ExcludeStopRoot) {
            exit 0
        }
        try {
            $bootstrapInfo = New-Object IO.FileInfo($bootstrapPath)
            if ($bootstrapInfo.Length -gt (64 * 1024)) {
                exit 0
            }
            $bootstrap = Get-Content -LiteralPath $bootstrapPath -Raw | ConvertFrom-Json
            $configuredRoot = [string]$bootstrap.dataRoot
            if (-not [string]::IsNullOrWhiteSpace($configuredRoot)) {
                # Restrict SYSTEM-context redirects strictly to the launching
                # user's own local profile tree; external dataRoot paths wait
                # for user-mode startup restore.
                if (-not (Test-GoNaviPathWithinRoot -CandidatePath $configuredRoot -RootPath $userProfile)) {
                    exit 0
                }
                $activeRoot = [IO.Path]::GetFullPath($configuredRoot.Trim())
            }
        } catch {
            # A malformed bootstrap file falls back to the default root.
        }
    }

    # Install-time restore runs as SYSTEM: never open or create log files inside
    # user-writable directories (prevents arbitrary log writes and junction/
    # hardlink races).
    $iconDir = [IO.Path]::Combine($activeRoot, 'application-icons')
    if (Test-GoNaviPathHasReparsePoint -TargetPath $iconDir -StopAtRoot $userProfile -ExcludeStopRoot) {
        exit 0
    }
    $statePath = [IO.Path]::Combine($iconDir, 'active-icon.txt')

    $iconName = $null
    if ([IO.File]::Exists($statePath)) {
        if (Test-GoNaviPathHasReparsePoint -TargetPath $statePath -StopAtRoot $userProfile -ExcludeStopRoot) {
            exit 0
        }
        $rawLine = Get-Content -LiteralPath $statePath -TotalCount 1
        $candidate = ''
        if ($null -ne $rawLine) {
            $candidate = ([string]$rawLine).Trim()
        }
        if ([string]::IsNullOrWhiteSpace($candidate)) {
            # An empty pointer is the explicit cleared state: keep the default.
            exit 0
        }
        $iconName = $candidate
    }
    # The pointer file is the only authority: when it is absent the installing
    # user never selected a brand icon, so the machine keeps the default icon.
    # Do not reintroduce a "newest gonavi-brand-*.ico" fallback here: those
    # content-addressed ICO files are never pruned and survive uninstall, so
    # guessing resurrects an icon the user never chose (an older release's
    # default mascot, for example) and applies it to the fresh shortcuts before
    # GoNavi ever starts. Mirrors the Go loader in application_icon_windows_ico.go.
    if ([string]::IsNullOrWhiteSpace($iconName)) {
        exit 0
    }
    # Same contract as the Go loader: the pointer holds a bare .ico file name.
    if ([IO.Path]::GetFileName($iconName) -ne $iconName) {
        exit 0
    }
    if (-not [string]::Equals([IO.Path]::GetExtension($iconName), '.ico', [StringComparison]::OrdinalIgnoreCase)) {
        exit 0
    }
    $iconPath = [IO.Path]::Combine($iconDir, $iconName)
    if (-not [IO.File]::Exists($iconPath)) {
        exit 0
    }
    if (Test-GoNaviPathHasReparsePoint -TargetPath $iconPath -StopAtRoot $userProfile -ExcludeStopRoot) {
        exit 0
    }
    $iconInfo = New-Object IO.FileInfo($iconPath)
    if ($iconInfo.Length -lt 22 -or $iconInfo.Length -gt (4 * 1024 * 1024)) {
        exit 0
    }
    $iconBytes = [IO.File]::ReadAllBytes($iconPath)
    if (-not (Test-GoNaviValidIcoBytes -Bytes $iconBytes)) {
        exit 0
    }
    $effectiveIconPath = $iconPath
    if (-not [string]::IsNullOrWhiteSpace($StagedIconDirectory)) {
        $stagedPath = Copy-GoNaviStagedBrandIcon -IconBytes $iconBytes -StagedDirectory $StagedIconDirectory
        if ([string]::IsNullOrWhiteSpace($stagedPath)) {
            exit 0
        }
        $effectiveIconPath = $stagedPath
    }

    # Remove replacement stubs a previous killed run may have left behind.
    foreach ($directory in @([IO.Path]::GetDirectoryName($StartMenuShortcut), [IO.Path]::GetDirectoryName($DesktopShortcut))) {
        if ([string]::IsNullOrWhiteSpace($directory) -or -not [IO.Directory]::Exists($directory)) {
            continue
        }
        if (Test-GoNaviLeafIsReparsePoint -Path $directory) {
            continue
        }
        Get-ChildItem -LiteralPath $directory -Filter '*-gonavi-apply-*.lnk' -File -ErrorAction SilentlyContinue |
            Remove-Item -Force -ErrorAction SilentlyContinue
    }
    $iconShortcutPaths = if ($EnsureDesktopShortcut.IsPresent) { @($StartMenuShortcut, $DesktopShortcut) } else { @($StartMenuShortcut) }
    foreach ($shortcutPath in $iconShortcutPaths) {
        if ([string]::IsNullOrWhiteSpace($shortcutPath) -or -not [IO.File]::Exists($shortcutPath)) {
            continue
        }
        if (Test-GoNaviLeafIsReparsePoint -Path $shortcutPath) {
            continue
        }
        try {
            $shell = New-Object -ComObject WScript.Shell
            $shortcut = $shell.CreateShortcut($shortcutPath)
            $targetPath = [string]$shortcut.TargetPath
            if ([string]::IsNullOrWhiteSpace($targetPath) -or -not [IO.File]::Exists($targetPath)) {
                continue
            }
            $wantedIconLocation = $effectiveIconPath + ',0'
            if ([string]::Equals([string]$shortcut.IconLocation, $wantedIconLocation, [StringComparison]::OrdinalIgnoreCase)) {
                continue
            }
            $shortcut.IconLocation = $wantedIconLocation
            $isDesktopShortcut = Test-BrandSameFilePath $shortcutPath $DesktopShortcut
            if ($isDesktopShortcut) {
                $shortcut.Save()
            } else {
                # The Start menu never re-reads an in-place IconLocation rewrite;
                # a whole-file replacement is what makes it pick up the new icon
                # immediately (the same mechanism the runtime repair script and the
                # MSI's own shortcut creation use). The replacement inherits the
                # machine directory's admin-only write ACLs (never Users-Modify).
                $replaced = $false
                $replacementPath = ''
                try {
                    $replacementPath = [IO.Path]::Combine(
                        [IO.Path]::GetDirectoryName($shortcutPath),
                        ([IO.Path]::GetFileNameWithoutExtension($shortcutPath) + '-gonavi-apply-' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.lnk'))
                    $replacement = $shell.CreateShortcut($replacementPath)
                    $replacement.TargetPath = $shortcut.TargetPath
                    $replacement.Arguments = $shortcut.Arguments
                    $replacement.WorkingDirectory = $shortcut.WorkingDirectory
                    $replacement.WindowStyle = $shortcut.WindowStyle
                    $replacement.Description = $shortcut.Description
                    $replacement.IconLocation = $wantedIconLocation
                    $replacement.Save()
                    Move-Item -LiteralPath $replacementPath -Destination $shortcutPath -Force
                    $replaced = $true
                } catch {
                    if (-not [string]::IsNullOrWhiteSpace($replacementPath) -and [IO.File]::Exists($replacementPath)) {
                        Remove-Item -LiteralPath $replacementPath -Force -ErrorAction SilentlyContinue
                    }
                    Write-ApplyBrandIconLog ("replacement failed, falling back to in-place save: " + $shortcutPath + ": " + $_.Exception.Message)
                }
                if (-not $replaced) {
                    $shortcut.Save()
                }
            }
            # A WScript.Shell save - and any replacement - drops the
            # AppUserModel property bag the MSI wrote on the shortcut. Restore
            # the relaunch identity with the ID (pid 5) written last so
            # Explorer re-reads the taskbar group.
            if (-not (Set-GoNaviShortcutRelaunchProperties -ShortcutPath $shortcutPath -TargetPath $targetPath -IconPath $effectiveIconPath)) {
                continue
            }
            Write-ApplyBrandIconLog ("applied persisted brand icon: " + $shortcutPath + " -> " + $effectiveIconPath)
        } catch {
            Write-ApplyBrandIconLog ("brand icon apply failed for " + $shortcutPath + ": " + $_.Exception.Message)
        }
    }
} catch {
    # The installer must never fail because of a cosmetic brand-icon restore,
    # but the failure must be diagnosable: persist it next to the brand state.
    Write-ApplyBrandIconLog ("apply flow failed: " + $_.Exception.Message)
    exit 0
}
exit 0
