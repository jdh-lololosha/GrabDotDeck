param(
    [string]$InstallDir = "",
    [ValidateSet("", "ru", "en")]
    [string]$Lang = "",
    [switch]$KeepConfig,
    [switch]$Force,
    [switch]$Quiet,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

if (-not $Lang) {
    try {
        $iso = (Get-UICulture).TwoLetterISOLanguageName
        if ($iso -eq "ru") {
            $Lang = "ru"
        } else {
            $Lang = "en"
        }
    } catch {
        $Lang = "en"
    }
}

function Get-Text {
    param([string]$Key)
    $ru = @{
        Title          = "GrabDotDeck CLI — удаление"
        DryRunBadge    = "[ТЕСТОВЫЙ РЕЖИМ / DRY-RUN] Файлы и PATH изменяться не будут."
        NoInstallDir   = "Не удалось определить папку установки (LOCALAPPDATA не задана). Укажите -InstallDir."
        NotFound       = "Установка GrabDotDeck не найдена в: {0}"
        UnsafeTarget   = "Отказ удаления: папка '{0}' не похожа на установку GrabDotDeck (нет install-meta.json)."
        ConfirmPrompt  = "Удалить GrabDotDeck из '{0}'{1}? (y/N)"
        KeepConfigNote = " (настройки в config\ будут сохранены)"
        Cancelled      = "Удаление отменено."
        ProcRunning    = "Обнаружен запущенный процесс GrabDotDeck ({0}). Закройте его и повторите."
        RemovingFiles  = "Удаление файлов GrabDotDeck..."
        KeepingConfig  = "Сохранены пользовательские настройки: {0}"
        PathRemoved    = "Запись удалена из пользовательского PATH: {0}"
        PathClean      = "Запись в пользовательском PATH не обнаружена."
        DryRunRemove   = "План: удалить {0}{1}."
        DryRunPath     = "План: удалить {0} из пользовательского PATH."
        RefusingSymlink= "Отказ удаления: '{0}' является ссылкой (symlink/junction). Удалите её вручную."
        Done           = "GrabDotDeck успешно удалён."
        ErrorPrefix    = "Ошибка: "
    }
    $en = @{
        Title          = "GrabDotDeck CLI — Uninstall"
        DryRunBadge    = "[DRY-RUN] No files or PATH entries will be modified."
        NoInstallDir   = "Could not determine install directory (LOCALAPPDATA is not set). Pass -InstallDir."
        NotFound       = "GrabDotDeck installation not found at: {0}"
        UnsafeTarget   = "Refusing to delete: '{0}' does not look like a GrabDotDeck installation (missing install-meta.json)."
        ConfirmPrompt  = "Remove GrabDotDeck from '{0}'{1}? (y/N)"
        KeepConfigNote = " (settings in config\ will be preserved)"
        Cancelled      = "Uninstall cancelled."
        ProcRunning    = "A running GrabDotDeck process was detected ({0}). Please close it and try again."
        RemovingFiles  = "Removing GrabDotDeck files..."
        KeepingConfig  = "User settings preserved: {0}"
        PathRemoved    = "Removed from User PATH: {0}"
        PathClean      = "No GrabDotDeck entry found in User PATH."
        DryRunRemove   = "Plan: remove {0}{1}."
        DryRunPath     = "Plan: remove {0} from User PATH."
        RefusingSymlink= "Refusing to delete: '{0}' is a symlink/junction. Remove it manually."
        Done           = "GrabDotDeck has been uninstalled."
        ErrorPrefix    = "Error: "
    }
    if ($Lang -eq "ru") {
        return $ru[$Key]
    }
    return $en[$Key]
}

function Write-Info {
    param([string]$Message, [string]$Color = "Gray")
    if (-not $Quiet) {
        Write-Host $Message -ForegroundColor $Color
    }
}

function Remove-UserPathEntry {
    param([string]$BinDir)
    $normalized = $BinDir.Trim().TrimEnd('\', '/')
    $current = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $current) {
        return $false
    }

    $kept = New-Object System.Collections.Generic.List[string]
    $removed = $false
    foreach ($item in ($current -split ';')) {
        $clean = $item.Trim()
        if (-not $clean) {
            continue
        }
        if ($clean.TrimEnd('\', '/').Equals($normalized, [System.StringComparison]::OrdinalIgnoreCase)) {
            $removed = $true
            continue
        }
        $kept.Add($clean)
    }

    if ($removed) {
        $newPath = [string]::Join(";", $kept.ToArray())
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    }
    return $removed
}

try {
    Write-Info ""
    Write-Info (Get-Text "Title") "Cyan"
    if ($DryRun) {
        Write-Info (Get-Text "DryRunBadge") "Yellow"
    }

    if (-not $InstallDir) {
        if (-not $env:LOCALAPPDATA) {
            throw (Get-Text "NoInstallDir")
        }
        $InstallDir = Join-Path $env:LOCALAPPDATA "GrabDotDeck"
    } else {
        $InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
    }

    $binDir = Join-Path $InstallDir "bin"
    $configDir = Join-Path $InstallDir "config"
    $metaPath = Join-Path $InstallDir "install-meta.json"
    $wrapperPath = Join-Path $binDir "grabdotdeck.ps1"

    if (-not (Test-Path -LiteralPath $InstallDir)) {
        Write-Info ((Get-Text "NotFound") -f $InstallDir) "Yellow"
        if ($DryRun) {
            Write-Info ((Get-Text "DryRunPath") -f $binDir) "Yellow"
        } elseif (Remove-UserPathEntry -BinDir $binDir) {
            Write-Info ((Get-Text "PathRemoved") -f $binDir) "Green"
        } else {
            Write-Info (Get-Text "PathClean") "DarkGray"
        }
        exit 0
    }

    # Safety check: remove only a real GrabDotDeck install (marker is mandatory).
    $item = Get-Item -LiteralPath $InstallDir -Force
    $isReparse = (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
    if ($isReparse) {
        throw ((Get-Text "RefusingSymlink") -f $InstallDir)
    }
    $hasMeta = Test-Path -LiteralPath $metaPath
    if (-not $hasMeta) {
        throw ((Get-Text "UnsafeTarget") -f $InstallDir)
    }

    $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^grabdotdeck' }
    if ($running) {
        $names = ($running | Select-Object -ExpandProperty ProcessName -Unique) -join ", "
        throw ((Get-Text "ProcRunning") -f $names)
    }

    $keepNote = if ($KeepConfig) { Get-Text "KeepConfigNote" } else { "" }
    if (-not $Force -and -not $DryRun) {
        $answer = Read-Host ((Get-Text "ConfirmPrompt") -f $InstallDir, $keepNote)
        if ($answer -notin @("y", "Y", "yes", "YES", "д", "Д", "да", "ДА")) {
            Write-Info (Get-Text "Cancelled") "Yellow"
            exit 0
        }
    }

    if ($DryRun) {
        Write-Info ((Get-Text "DryRunRemove") -f $InstallDir, $keepNote) "Yellow"
        Write-Info ((Get-Text "DryRunPath") -f $binDir) "Yellow"
        Write-Info (Get-Text "Done") "Green"
        exit 0
    }

    Write-Info (Get-Text "RemovingFiles")
    if ($KeepConfig) {
        Get-ChildItem -LiteralPath $InstallDir -Force | ForEach-Object {
            if ($_.Name -ne "config") {
                Remove-Item -LiteralPath $_.FullName -Recurse -Force
            }
        }
        if (Test-Path -LiteralPath $configDir) {
            Write-Info ((Get-Text "KeepingConfig") -f $configDir) "Green"
        }
    } else {
        Remove-Item -LiteralPath $InstallDir -Recurse -Force
    }

    if (Remove-UserPathEntry -BinDir $binDir) {
        Write-Info ((Get-Text "PathRemoved") -f $binDir) "Green"
    } else {
        Write-Info (Get-Text "PathClean") "DarkGray"
    }

    Write-Info ""
    Write-Info (Get-Text "Done") "Green"
    Write-Info ""
    exit 0
} catch {
    Write-Host ""
    Write-Host ((Get-Text "ErrorPrefix") + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
