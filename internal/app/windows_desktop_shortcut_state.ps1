function Get-GoNaviDesktopDirectories {
    return @(
        [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory),
        [Environment]::GetFolderPath([Environment+SpecialFolder]::CommonDesktopDirectory)
    )
}

function Test-GoNaviFileContentEqual {
    param(
        [string]$LeftPath,
        [string]$RightPath
    )

    if ([string]::IsNullOrWhiteSpace($LeftPath) -or [string]::IsNullOrWhiteSpace($RightPath)) {
        return $false
    }
    try {
        if (-not [IO.File]::Exists($LeftPath) -or -not [IO.File]::Exists($RightPath)) {
            return $false
        }
        $leftInfo = New-Object IO.FileInfo($LeftPath)
        $rightInfo = New-Object IO.FileInfo($RightPath)
        if ($leftInfo.Length -ne $rightInfo.Length) {
            return $false
        }
        $leftBytes = [IO.File]::ReadAllBytes($LeftPath)
        $rightBytes = [IO.File]::ReadAllBytes($RightPath)
        if ($leftBytes.Length -ne $rightBytes.Length) {
            return $false
        }
        for ($index = 0; $index -lt $leftBytes.Length; $index++) {
            if ($leftBytes[$index] -ne $rightBytes[$index]) {
                return $false
            }
        }
        return $true
    } catch {
        return $false
    }
}

function Save-GoNaviDesktopShortcutState {
    param(
        [string]$TargetPath,
        [string]$BackupDirectory,
        [string[]]$DesktopDirectories
    )

    if ($null -eq $DesktopDirectories -or $DesktopDirectories.Count -eq 0) {
        $DesktopDirectories = @(Get-GoNaviDesktopDirectories)
    }

    $state = [pscustomobject]@{
        Succeeded = $true
        InstallValue = '0'
        Entries = @()
    }
    try {
        if ([string]::IsNullOrWhiteSpace($BackupDirectory)) {
            throw 'desktop shortcut backup directory is missing'
        }
        if (-not (Test-Path -LiteralPath $BackupDirectory -PathType Container)) {
            [void](New-Item -ItemType Directory -Path $BackupDirectory -Force -ErrorAction Stop)
        }
        $shell = New-Object -ComObject WScript.Shell
        $entryIndex = 0
        foreach ($desktopDirectory in $DesktopDirectories) {
            if ([string]::IsNullOrWhiteSpace($desktopDirectory)) {
                continue
            }
            $shortcutPath = Join-Path $desktopDirectory 'GoNavi.lnk'
            if (-not (Test-Path -LiteralPath $shortcutPath -PathType Leaf)) {
                continue
            }
            try {
                $shortcut = $shell.CreateShortcut($shortcutPath)
                $matchesTarget = Test-SameFilePath $shortcut.TargetPath $TargetPath
                $backupPath = Join-Path $BackupDirectory (('desktop-shortcut-{0}.lnk' -f $entryIndex))
                Copy-Item -LiteralPath $shortcutPath -Destination $backupPath -Force -ErrorAction Stop
                $state.Entries += [pscustomobject]@{
                    Path = $shortcutPath
                    BackupPath = $backupPath
                    MatchesTarget = $matchesTarget
                }
                if ($matchesTarget) {
                    $state.InstallValue = '1'
                }
                $entryIndex++
            } catch {
                $state.Succeeded = $false
                $state.InstallValue = '1'
                Write-ShortcutRepairLog ("desktop shortcut backup failed for " + $shortcutPath + ": " + $_.Exception.Message)
            }
        }
    } catch {
        $state.Succeeded = $false
        $state.InstallValue = '1'
        Write-ShortcutRepairLog ("desktop shortcut state backup failed: " + $_.Exception.Message)
    }
    return $state
}

function Restore-GoNaviDesktopShortcutState {
    param(
        [object]$State,
        [switch]$OnlyForeign
    )

    if ($null -eq $State) {
        return $true
    }
    $succeeded = $true
    foreach ($entry in @($State.Entries)) {
        if ($OnlyForeign.IsPresent -and $entry.MatchesTarget) {
            continue
        }
        if ([string]::IsNullOrWhiteSpace($entry.Path) -or [string]::IsNullOrWhiteSpace($entry.BackupPath)) {
            $succeeded = $false
            Write-ShortcutRepairLog 'desktop shortcut restore entry is incomplete'
            continue
        }
        if (-not [IO.File]::Exists($entry.BackupPath)) {
            $succeeded = $false
            Write-ShortcutRepairLog ("desktop shortcut backup is missing: " + $entry.BackupPath)
            continue
        }
        if (Test-GoNaviFileContentEqual -LeftPath $entry.Path -RightPath $entry.BackupPath) {
            Write-ShortcutRepairLog ("desktop shortcut already matches backup, keeping file identity: " + $entry.Path)
            continue
        }
        try {
            Copy-Item -LiteralPath $entry.BackupPath -Destination $entry.Path -Force -ErrorAction Stop
            if (Get-Command -Name Send-ShellItemUpdatedNotification -CommandType Function -ErrorAction SilentlyContinue) {
                Send-ShellItemUpdatedNotification $entry.Path
            }
            Write-ShortcutRepairLog ("restored desktop shortcut: " + $entry.Path)
        } catch {
            $succeeded = $false
            Write-ShortcutRepairLog ("desktop shortcut restore failed for " + $entry.Path + ": " + $_.Exception.Message)
        }
    }
    return $succeeded
}
