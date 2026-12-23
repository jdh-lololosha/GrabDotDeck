param(
    [string]$Repo = "jdh-lololosha/GrabDotDeck",
    [string]$Version = "",
    [ValidateSet("chrome", "firefox")]
    [string]$Browser = "chrome",
    [ValidateSet("", "ru", "en")]
    [string]$Lang = "",
    [string]$InstallDir = "",
    [switch]$NoPath,
    [switch]$Force,
    [switch]$Quiet,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Ensure UTF-8 console output on Windows PowerShell 5.1
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

# Enforce TLS 1.2 for Windows PowerShell 5.1 compatibility
try {
    $currentProto = [Net.ServicePointManager]::SecurityProtocol
    [Net.ServicePointManager]::SecurityProtocol = $currentProto -bor [Net.SecurityProtocolType]::Tls12
} catch {
}

# --- Language detection (RU if Windows UI culture is Russian, otherwise EN) ---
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
        BannerTitle       = "GrabDotDeck CLI — установщик (пользовательский режим, без прав администратора)"
        DryRunBadge       = "[ТЕСТОВЫЙ РЕЖИМ / DRY-RUN] Файлы и PATH изменяться не будут."
        Step1             = "[1/4] Проверка окружения..."
        Step2             = "[2/4] Поиск релиза на GitHub ({0})..."
        Step3             = "[3/4] Загрузка и проверка контрольной суммы SHA-256..."
        Step4             = "[4/4] Установка в {0}..."
        PsVersionOk       = "PowerShell: v{0}"
        PsVersionOld      = "Требуется PowerShell 5.1 или новее (обнаружена v{0})."
        AdminNotice       = "Подсказка: запуск от имени администратора не требуется. Установка идёт в папку пользователя."
        ProcRunning       = "Обнаружен запущенный процесс GrabDotDeck ({0}). Закройте его перед установкой."
        InvalidRepo       = "Неверный формат репозитория: '{0}'. Ожидается OWNER/REPO."
        PlaceholderRepo   = "Параметр -Repo не задан (сейчас 'OWNER/REPO'). Укажите свой публичный репозиторий: .\install.ps1 -Repo ваш-ник/grabdotdeck"
        InvalidVersion    = "Неверный формат тега версии: '{0}'."
        InstallDirEmpty   = "Не удалось определить папку установки (LOCALAPPDATA не задана). Укажите -InstallDir."
        DirNotWritable    = "Нет прав на запись в папку пользователя: {0}"
        ApiCheckOk        = "Доступ к GitHub API подтверждён."
        ApiCheckFail      = "Не удалось обратиться к GitHub API ({0}). Проверьте интернет-соединение и имя репозитория."
        ApiFallback       = "GitHub API недоступен; переход на прямой URL SHA256SUMS.txt."
        DryRunSkipNet     = "Пропуск сетевых запросов в тестовом режиме (-DryRun)."
        NoZipAsset        = "В релизе {0} не найден ZIP-архив GrabDotDeck."
        NoSumsAsset       = "В релизе {0} отсутствует SHA256SUMS.txt. Установка прервана в целях безопасности."
        NoHashForAsset    = "В SHA256SUMS.txt не найдена контрольная сумма для файла '{0}'. Установка прервана."
        FoundRelease      = "Найден релиз: {0} ({1})"
        Downloading       = "Скачивание {0}..."
        VerifyingHash     = "Проверка SHA-256 для {0}..."
        HashOk            = "SHA-256 совпадает: {0}"
        HashMismatch      = "ОШИБКА БЕЗОПАСНОСТИ: SHA-256 не совпадает для {0}! Ожидалось: {1}, получено: {2}."
        DryRunExtract     = "План: распаковать архив в {0} (сохраняя папку config/), создать bin\grabdotdeck.ps1 и bin\grabdotdeck.cmd."
        DryRunPathAdd     = "План: добавить {0} в пользовательский PATH."
        DryRunPathSkip    = "План: изменение пользовательского PATH пропущено (-NoPath)."
        UnsafeArchive     = "Архив содержит небезопасный путь: {0}. Распаковка прервана."
        Extracting        = "Распаковка архива..."
        PathAdded         = "Добавлено в пользовательский PATH: {0}"
        PathExists        = "Уже присутствует в пользовательском PATH: {0}"
        PathSkipped       = "Изменение пользовательского PATH пропущено (-NoPath)."
        DoneTitle         = "Установка GrabDotDeck ({0}) успешно завершена!"
        DoneHintTitle     = "Быстрый старт (откройте новое окно PowerShell/Terminal для обновления PATH):"
        DoneHint1         = "  grabdotdeck --version     Показать установленную версию"
        DoneHint2         = "  grabdotdeck --status      Проверить состояние установки и путь к конфигам"
        DoneHint3         = "  grabdotdeck --update      Проверить и установить обновление из GitHub Releases"
        DoneHint4         = "  grabdotdeck --uninstall   Удалить GrabDotDeck (добавьте -KeepConfig, чтобы сохранить настройки)"
        DoneHintBrowser   = "  Загрузка в браузер: chrome://extensions (или edge://extensions) -> Developer mode -> Load unpacked -> {0}"
        ConfigKept        = "Пользовательские настройки сохранены: {0}"
        ErrorPrefix       = "Ошибка: "
    }
    $en = @{
        BannerTitle       = "GrabDotDeck CLI Installer (user-scope, no administrator rights required)"
        DryRunBadge       = "[DRY-RUN] No files or PATH entries will be modified."
        Step1             = "[1/4] Checking environment..."
        Step2             = "[2/4] Resolving GitHub release ({0})..."
        Step3             = "[3/4] Downloading and verifying SHA-256 checksum..."
        Step4             = "[4/4] Installing to {0}..."
        PsVersionOk       = "PowerShell: v{0}"
        PsVersionOld      = "PowerShell 5.1 or newer is required (detected v{0})."
        AdminNotice       = "Note: administrator elevation is not required. GrabDotDeck installs in your user profile."
        ProcRunning       = "A running GrabDotDeck process was detected ({0}). Please close it before installing."
        InvalidRepo       = "Invalid repository format: '{0}'. Expected OWNER/REPO."
        PlaceholderRepo   = "Parameter -Repo is still 'OWNER/REPO'. Specify your public repository: .\install.ps1 -Repo your-name/grabdotdeck"
        InvalidVersion    = "Invalid version tag format: '{0}'."
        InstallDirEmpty   = "Could not determine install directory (LOCALAPPDATA is not set). Pass -InstallDir."
        DirNotWritable    = "No write permission for user directory: {0}"
        ApiCheckOk        = "GitHub API is reachable."
        ApiCheckFail      = "Failed to reach GitHub API ({0}). Check your internet connection and repository name."
        ApiFallback       = "GitHub API unavailable; falling back to direct SHA256SUMS.txt URL."
        DryRunSkipNet     = "Skipping network calls in dry-run mode (-DryRun)."
        NoZipAsset        = "No GrabDotDeck ZIP archive found in release {0}."
        NoSumsAsset       = "SHA256SUMS.txt is missing in release {0}. Aborting for security reasons."
        NoHashForAsset    = "No SHA-256 entry found for '{0}' in SHA256SUMS.txt. Aborting."
        FoundRelease      = "Found release: {0} ({1})"
        Downloading       = "Downloading {0}..."
        VerifyingHash     = "Verifying SHA-256 for {0}..."
        HashOk            = "SHA-256 verified: {0}"
        HashMismatch      = "SECURITY ERROR: SHA-256 mismatch for {0}! Expected: {1}, got: {2}."
        DryRunExtract     = "Plan: extract archive into {0} (preserving config/), create bin\grabdotdeck.ps1 and bin\grabdotdeck.cmd."
        DryRunPathAdd     = "Plan: add {0} to User PATH."
        DryRunPathSkip    = "Plan: skipping User PATH update (-NoPath)."
        UnsafeArchive     = "Archive contains an unsafe path entry: {0}. Extraction aborted."
        Extracting        = "Extracting archive..."
        PathAdded         = "Added to User PATH: {0}"
        PathExists        = "Already present in User PATH: {0}"
        PathSkipped       = "User PATH update skipped (-NoPath)."
        DoneTitle         = "GrabDotDeck ({0}) installed successfully!"
        DoneHintTitle     = "Quick start (open a new PowerShell/Terminal window to reload PATH):"
        DoneHint1         = "  grabdotdeck --version     Show installed version"
        DoneHint2         = "  grabdotdeck --status      Check installation status and config folder"
        DoneHint3         = "  grabdotdeck --update      Check and install updates from GitHub Releases"
        DoneHint4         = "  grabdotdeck --uninstall   Uninstall GrabDotDeck (add -KeepConfig to keep settings)"
        DoneHintBrowser   = "  Load in browser: chrome://extensions (or edge://extensions) -> Developer mode -> Load unpacked -> {0}"
        ConfigKept        = "User settings preserved: {0}"
        ErrorPrefix       = "Error: "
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

function Write-Step {
    param([string]$Message)
    if (-not $Quiet) {
        Write-Host ""
        Write-Host $Message -ForegroundColor Cyan
    }
}

function Test-IsWritableDirectory {
    param([string]$TargetDir)
    $probeRoot = $TargetDir
    while ($probeRoot -and -not (Test-Path -LiteralPath $probeRoot)) {
        $parent = Split-Path -Parent $probeRoot
        if ($parent -eq $probeRoot) {
            break
        }
        $probeRoot = $parent
    }
    if (-not $probeRoot -or -not (Test-Path -LiteralPath $probeRoot)) {
        return $false
    }
    $probeFile = Join-Path $probeRoot (".grabdotdeck-write-test-" + [Guid]::NewGuid().ToString("N"))
    try {
        [System.IO.File]::WriteAllText($probeFile, "")
        Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue
        return $true
    } catch {
        return $false
    }
}

function Get-ExpectedSha256FromFile {
    param([string]$SumsPath, [string]$AssetFileName)
    $lines = Get-Content -LiteralPath $SumsPath -Encoding UTF8
    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) {
            continue
        }
        # Supports standard "HASH  filename" and "HASH *filename" formats
        if ($trimmed -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
            $hash = $Matches[1].ToLowerInvariant()
            $file = $Matches[2].Trim()
            # Match either exact path or basename
            if ($file -eq $AssetFileName -or (Split-Path -Leaf $file) -eq $AssetFileName) {
                return $hash
            }
        }
    }
    return ""
}

function Expand-ZipSafely {
    param([string]$ZipPath, [string]$DestinationDir)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $fullDest = [System.IO.Path]::GetFullPath($DestinationDir)
    if (-not $fullDest.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
        $fullDest = $fullDest + [System.IO.Path]::DirectorySeparatorChar
    }
    $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $archive.Entries) {
            $entryName = $entry.FullName
            if (-not $entryName) {
                continue
            }
            if ($entryName.Contains("..") -or $entryName.StartsWith("/") -or $entryName.StartsWith("\") -or ($entryName -match '^[A-Za-z]:')) {
                throw ((Get-Text "UnsafeArchive") -f $entryName)
            }
            $targetPath = [System.IO.Path]::GetFullPath((Join-Path $DestinationDir $entryName))
            if (-not $targetPath.StartsWith($fullDest, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw ((Get-Text "UnsafeArchive") -f $entryName)
            }
            if ($entryName.EndsWith("/") -or $entryName.EndsWith("\")) {
                New-Item -ItemType Directory -Path $targetPath -Force | Out-Null
            } else {
                $parent = Split-Path -Parent $targetPath
                if ($parent -and -not (Test-Path -LiteralPath $parent)) {
                    New-Item -ItemType Directory -Path $parent -Force | Out-Null
                }
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $targetPath, $true)
            }
        }
    } finally {
        $archive.Dispose()
    }
}

function Add-UserPathEntry {
    param([string]$BinDir)
    $normalized = $BinDir.Trim().TrimEnd('\', '/')
    $current = [Environment]::GetEnvironmentVariable("Path", "User")
    $parts = New-Object System.Collections.Generic.List[string]
    $exists = $false

    if ($current) {
        foreach ($item in ($current -split ';')) {
            $clean = $item.Trim()
            if (-not $clean) {
                continue
            }
            if ($clean.TrimEnd('\', '/').Equals($normalized, [System.StringComparison]::OrdinalIgnoreCase)) {
                $exists = $true
            }
            $parts.Add($clean)
        }
    }

    if ($exists) {
        return $false
    }

    $parts.Add($normalized)
    $newPath = [string]::Join(";", $parts.ToArray())
    [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    if ($env:Path -and -not ($env:Path -split ';' | Where-Object { $_.Trim().TrimEnd('\', '/').Equals($normalized, [System.StringComparison]::OrdinalIgnoreCase) })) {
        $env:Path = "$env:Path;$normalized"
    }
    return $true
}

function Write-CliWrapper {
    param(
        [string]$InstallRoot,
        [string]$RepoSlug,
        [string]$InstalledVersion,
        [string]$SelectedLang,
        [string]$SelfScriptPath = ""
    )
    $binDir = Join-Path $InstallRoot "bin"
    New-Item -ItemType Directory -Path $binDir -Force | Out-Null

    $wrapperPs1 = @'
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$CliArgs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

$BinDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallRoot = Split-Path -Parent $BinDir
$MetaPath = Join-Path $InstallRoot "install-meta.json"
$ConfigDir = Join-Path $InstallRoot "config"
$UninstallScript = Join-Path $InstallRoot "uninstall.ps1"

$lang = "en"
try {
    if ((Get-UICulture).TwoLetterISOLanguageName -eq "ru") {
        $lang = "ru"
    }
} catch {
}

$meta = $null
if (Test-Path -LiteralPath $MetaPath) {
    try {
        $meta = Get-Content -LiteralPath $MetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($meta.lang -eq "ru" -or $meta.lang -eq "en") {
            $lang = [string]$meta.lang
        }
    } catch {
        $meta = $null
    }
}

$cmd = if ($CliArgs -and $CliArgs.Count -gt 0) { $CliArgs[0].ToLowerInvariant() } else { "--help" }
$ver = if ($meta -and $meta.version) { [string]$meta.version } else { "unknown" }
$repo = if ($meta -and $meta.repo) { [string]$meta.repo } else { "jdh-lololosha/GrabDotDeck" }

switch ($cmd) {
    { $_ -in @("--version", "-v", "version") } {
        Write-Host "GrabDotDeck CLI $ver"
        exit 0
    }
    { $_ -in @("--status", "status") } {
        if ($lang -eq "ru") {
            Write-Host "GrabDotDeck: установлен" -ForegroundColor Green
            Write-Host "Версия: $ver"
            Write-Host "Репозиторий: $repo"
            Write-Host "Папка установки: $InstallRoot"
            Write-Host "Папка настроек: $ConfigDir"
        } else {
            Write-Host "GrabDotDeck: installed" -ForegroundColor Green
            Write-Host "Version: $ver"
            Write-Host "Repository: $repo"
            Write-Host "Install directory: $InstallRoot"
            Write-Host "Config directory: $ConfigDir"
        }
        exit 0
    }
    { $_ -in @("--update", "update") } {
        if ($repo -eq "OWNER/REPO") {
            if ($lang -eq "ru") {
                Write-Host "Репозиторий обновлений не задан. Переустановите с -Repo ваш-ник/grabdotdeck." -ForegroundColor Yellow
            } else {
                Write-Host "Update repository is not configured. Re-run installer with -Repo your-name/grabdotdeck." -ForegroundColor Yellow
            }
            exit 1
        }
        $localInstaller = Join-Path $InstallRoot "install.ps1"
        if (Test-Path -LiteralPath $localInstaller) {
            & $localInstaller -Repo $repo -InstallDir $InstallRoot -Lang $lang
            exit $LASTEXITCODE
        }
        if ($lang -eq "ru") {
            Write-Host "Локальный install.ps1 не найден. Скачайте актуальный скрипт из https://github.com/$repo/releases/latest" -ForegroundColor Yellow
        } else {
            Write-Host "Local install.ps1 not found. Download the latest script from https://github.com/$repo/releases/latest" -ForegroundColor Yellow
        }
        exit 1
    }
    { $_ -in @("--uninstall", "uninstall") } {
        if (-not (Test-Path -LiteralPath $UninstallScript)) {
            if ($lang -eq "ru") {
                Write-Host "Файл uninstall.ps1 не найден в $InstallRoot." -ForegroundColor Red
            } else {
                Write-Host "uninstall.ps1 not found in $InstallRoot." -ForegroundColor Red
            }
            exit 1
        }
        $keepConfig = $CliArgs -contains "-KeepConfig" -or $CliArgs -contains "--keep-config"
        if ($keepConfig) {
            & $UninstallScript -InstallDir $InstallRoot -Lang $lang -KeepConfig
        } else {
            & $UninstallScript -InstallDir $InstallRoot -Lang $lang
        }
        exit $LASTEXITCODE
    }
    { $_ -in @("apply", "restore", "status") } {
        $patcher = Join-Path $InstallRoot "desktop-patcher\patch.ps1"
        if (-not (Test-Path -LiteralPath $patcher)) {
            Write-Host "Desktop patcher not found: $patcher" -ForegroundColor Red
            exit 1
        }
        & $patcher -Action $cmd
        exit $LASTEXITCODE
    }
    default {
        if ($lang -eq "ru") {
            Write-Host "GrabDotDeck CLI $ver" -ForegroundColor Cyan
            Write-Host "Использование:"
            Write-Host "  grabdotdeck --version      Показать версию"
            Write-Host "  grabdotdeck --status       Состояние установки и путь к настройкам"
            Write-Host "  grabdotdeck --update       Проверить и установить обновление"
            Write-Host "  grabdotdeck --uninstall    Удалить GrabDotDeck (можно добавить --keep-config)"
            Write-Host "  grabdotdeck apply          Применить инжект к десктопному grab"
            Write-Host "  grabdotdeck restore        Откатить инжект к оригинальному клиенту"
            Write-Host "  grabdotdeck status         Состояние инжекта клиента grab"
        } else {
            Write-Host "GrabDotDeck CLI $ver" -ForegroundColor Cyan
            Write-Host "Usage:"
            Write-Host "  grabdotdeck --version      Show version"
            Write-Host "  grabdotdeck --status       Show install status and config path"
            Write-Host "  grabdotdeck --update       Check and install updates"
            Write-Host "  grabdotdeck --uninstall    Uninstall GrabDotDeck (optional --keep-config)"
            Write-Host "  grabdotdeck apply          Apply desktop inject to grab"
            Write-Host "  grabdotdeck restore        Restore original grab client"
            Write-Host "  grabdotdeck status         Show desktop inject status"
        }
        exit 0
    }
}
'@

    $wrapperCmd = "@echo off`r`nsetlocal`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"%~dp0grabdotdeck.ps1`" %*`r`nexit /b %ERRORLEVEL%`r`n"

    $utf8Bom = New-Object System.Text.UTF8Encoding($true)
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText((Join-Path $binDir "grabdotdeck.ps1"), $wrapperPs1.Replace("`r`n", "`n").Replace("`n", "`r`n"), $utf8Bom)
    [System.IO.File]::WriteAllText((Join-Path $binDir "grabdotdeck.cmd"), $wrapperCmd, $utf8NoBom)

    # Copy self into install root so `grabdotdeck --update` can run without remote eval
    if ($SelfScriptPath -and (Test-Path -LiteralPath $SelfScriptPath)) {
        $destSelf = Join-Path $InstallRoot "install.ps1"
        if (-not $SelfScriptPath.Equals($destSelf, [System.StringComparison]::OrdinalIgnoreCase)) {
            Copy-Item -LiteralPath $SelfScriptPath -Destination $destSelf -Force
        }
    }
}

$tempDir = ""
try {
    Write-Info ""
    Write-Info (Get-Text "BannerTitle") "Cyan"
    if ($DryRun) {
        Write-Info (Get-Text "DryRunBadge") "Yellow"
    }

    # Resolve target install directory
    if (-not $InstallDir) {
        if (-not $env:LOCALAPPDATA) {
            throw (Get-Text "InstallDirEmpty")
        }
        $InstallDir = Join-Path $env:LOCALAPPDATA "GrabDotDeck"
    } else {
        $InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
    }

    # Validate repo & version inputs strictly
    if (-not ($Repo -match '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$')) {
        throw ((Get-Text "InvalidRepo") -f $Repo)
    }
    if ($Version -and -not ($Version -match '^[A-Za-z0-9._-]+$')) {
        throw ((Get-Text "InvalidVersion") -f $Version)
    }

    # --- [1/4] Environment checks ---
    Write-Step (Get-Text "Step1")
    $psVer = $PSVersionTable.PSVersion
    if ($psVer.Major -lt 5 -or ($psVer.Major -eq 5 -and $psVer.Minor -lt 1)) {
        throw ((Get-Text "PsVersionOld") -f $psVer.ToString())
    }
    Write-Info ((Get-Text "PsVersionOk") -f $psVer.ToString()) "DarkGray"

    # Warn if running elevated (no UAC / admin needed)
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            Write-Info (Get-Text "AdminNotice") "Yellow"
        }
    } catch {
    }

    # Check for conflicting running GrabDotDeck processes
    $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^grabdotdeck' }
    if ($running) {
        $names = ($running | Select-Object -ExpandProperty ProcessName -Unique) -join ", "
        throw ((Get-Text "ProcRunning") -f $names)
    }

    if (-not (Test-IsWritableDirectory -TargetDir $InstallDir)) {
        throw ((Get-Text "DirNotWritable") -f $InstallDir)
    }

    $apiHeaders = @{
        "User-Agent" = "GrabDotDeck-Installer/0.7.1"
        "Accept"     = "application/vnd.github+json"
    }

    # --- [2/4] Resolve GitHub Release ---
    $releaseLabel = if ($Version) { "$Repo@$Version" } else { "$Repo@latest" }
    Write-Step ((Get-Text "Step2") -f $releaseLabel)

    $release = $null
    $zipAsset = $null
    $sumsAsset = $null
    $tag = if ($Version) { $Version } else { "latest" }
    $zipPattern = if ($Browser -eq "firefox") {
        '^grabdotdeck-firefox-v\d+\.\d+\.\d+\.zip$'
    } else {
        '^grabdotdeck-v\d+\.\d+\.\d+\.zip$'
    }
    $versionPattern = if ($Browser -eq "firefox") {
        '^grabdotdeck-firefox-v(\d+\.\d+\.\d+)\.zip$'
    } else {
        '^grabdotdeck-v(\d+\.\d+\.\d+)\.zip$'
    }
    $releaseBase = if ($Version) {
        "https://github.com/$Repo/releases/download/$([Uri]::EscapeDataString($Version))"
    } else {
        "https://github.com/$Repo/releases/latest/download"
    }

    if ($DryRun) {
        Write-Info (Get-Text "DryRunSkipNet") "Yellow"
    } else {
        $apiUrl = if ($Version) {
            "https://api.github.com/repos/$Repo/releases/tags/$([Uri]::EscapeDataString($Version))"
        } else {
            "https://api.github.com/repos/$Repo/releases/latest"
        }

        try {
            $release = Invoke-RestMethod -Uri $apiUrl -Headers $apiHeaders -Method Get -TimeoutSec 20
            Write-Info (Get-Text "ApiCheckOk") "Green"

            $tag = [string]$release.tag_name
            $assets = @($release.assets)
            $zipAsset = $assets | Where-Object { $_.name -match $zipPattern } | Select-Object -First 1
            $sumsAsset = $assets | Where-Object { $_.name -eq "SHA256SUMS.txt" } | Select-Object -First 1
            if (-not $zipAsset -or -not $sumsAsset) {
                throw ((Get-Text "NoZipAsset") -f $tag)
            }
            Write-Info ((Get-Text "FoundRelease") -f $tag, $zipAsset.name) "Green"
        } catch {
            Write-Info (Get-Text "ApiFallback") "Yellow"
            $sumsFallback = Join-Path $env:TEMP ("grabdotdeck-sums-" + [Guid]::NewGuid().ToString("N") + ".txt")
            try {
                Invoke-WebRequest -Uri "$releaseBase/SHA256SUMS.txt" -OutFile $sumsFallback -Headers $apiHeaders -UseBasicParsing -TimeoutSec 30
                $zipName = ""
                foreach ($line in (Get-Content -LiteralPath $sumsFallback -Encoding UTF8)) {
                    $trimmed = $line.Trim()
                    if ($trimmed -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
                        $candidate = Split-Path -Leaf $Matches[2].Trim()
                        if ($candidate -match $zipPattern) {
                            $zipName = $candidate
                            break
                        }
                    }
                }
                if (-not $zipName) {
                    throw ((Get-Text "NoZipAsset") -f $tag)
                }
                if ($zipName -match $versionPattern) {
                    $tag = "v" + $Matches[1]
                }
                $zipAsset = [pscustomobject]@{ name = $zipName; browser_download_url = "$releaseBase/$zipName" }
                $sumsAsset = [pscustomobject]@{ browser_download_url = "$releaseBase/SHA256SUMS.txt" }
                Write-Info ((Get-Text "FoundRelease") -f $tag, $zipName) "Green"
            } finally {
                if (Test-Path -LiteralPath $sumsFallback) {
                    Remove-Item -LiteralPath $sumsFallback -Force -ErrorAction SilentlyContinue
                }
            }
        }
    }

    # --- [3/4] Download & Verify SHA-256 ---
    Write-Step (Get-Text "Step3")

    $tempDir = Join-Path $env:TEMP ("grabdotdeck-install-" + [Guid]::NewGuid().ToString("N"))
    $zipTemp = ""
    $verifiedHash = ""

    if ($DryRun) {
        $verifiedHash = "dry-run-skipped"
        Write-Info (Get-Text "DryRunSkipNet") "Yellow"
    } else {
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
        $zipTemp = Join-Path $tempDir ([string]$zipAsset.name)
        $sumsTemp = Join-Path $tempDir "SHA256SUMS.txt"

        Write-Info ((Get-Text "Downloading") -f "SHA256SUMS.txt")
        Invoke-WebRequest -Uri ([string]$sumsAsset.browser_download_url) -OutFile $sumsTemp -Headers $apiHeaders -UseBasicParsing -TimeoutSec 30

        $expectedHash = Get-ExpectedSha256FromFile -SumsPath $sumsTemp -AssetFileName ([string]$zipAsset.name)
        if (-not $expectedHash) {
            throw ((Get-Text "NoHashForAsset") -f $zipAsset.name)
        }

        Write-Info ((Get-Text "Downloading") -f $zipAsset.name)
        Invoke-WebRequest -Uri ([string]$zipAsset.browser_download_url) -OutFile $zipTemp -Headers $apiHeaders -UseBasicParsing -TimeoutSec 120

        Write-Info ((Get-Text "VerifyingHash") -f $zipAsset.name)
        $actualHash = (Get-FileHash -LiteralPath $zipTemp -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw ((Get-Text "HashMismatch") -f $zipAsset.name, $expectedHash, $actualHash)
        }
        $verifiedHash = $actualHash
        Write-Info ((Get-Text "HashOk") -f $actualHash) "Green"
    }

    # --- [4/4] Install to user folder & configure PATH ---
    Write-Step ((Get-Text "Step4") -f $InstallDir)
    $binDir = Join-Path $InstallDir "bin"
    $configDir = Join-Path $InstallDir "config"
    $finalVersion = if ($release -and $release.tag_name) { [string]$release.tag_name } elseif ($tag -ne "latest") { $tag } elseif ($Version) { $Version } else { "dry-run" }

    if ($DryRun) {
        Write-Info ((Get-Text "DryRunExtract") -f $InstallDir) "Yellow"
        if ($NoPath) {
            Write-Info (Get-Text "DryRunPathSkip") "Yellow"
        } else {
            Write-Info ((Get-Text "DryRunPathAdd") -f $binDir) "Yellow"
        }
    } else {
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        New-Item -ItemType Directory -Path $configDir -Force | Out-Null

        Write-Info (Get-Text "Extracting")
        Expand-ZipSafely -ZipPath $zipTemp -DestinationDir $InstallDir

        Write-CliWrapper -InstallRoot $InstallDir -RepoSlug $Repo -InstalledVersion $finalVersion -SelectedLang $Lang -SelfScriptPath $PSCommandPath

        $metaObj = [ordered]@{
            app         = "grabdotdeck"
            version     = $finalVersion
            repo        = $Repo
            lang        = $Lang
            sha256      = $verifiedHash
            installDir  = $InstallDir
            installedAt = (Get-Date).ToUniversalTime().ToString("o")
        }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $InstallDir "install-meta.json"), (($metaObj | ConvertTo-Json -Depth 4) + "`n"), $utf8NoBom)

        if ($NoPath) {
            Write-Info (Get-Text "PathSkipped") "Yellow"
        } else {
            $added = Add-UserPathEntry -BinDir $binDir
            if ($added) {
                Write-Info ((Get-Text "PathAdded") -f $binDir) "Green"
            } else {
                Write-Info ((Get-Text "PathExists") -f $binDir) "DarkGray"
            }
        }
    }

    Write-Info ""
    Write-Info ((Get-Text "DoneTitle") -f $finalVersion) "Green"
    Write-Info ((Get-Text "ConfigKept") -f $configDir) "DarkGray"
    Write-Info ""
    Write-Info (Get-Text "DoneHintTitle") "Cyan"
    Write-Info (Get-Text "DoneHint1")
    Write-Info (Get-Text "DoneHint2")
    Write-Info (Get-Text "DoneHint3")
    Write-Info (Get-Text "DoneHint4")
    Write-Info ((Get-Text "DoneHintBrowser") -f $InstallDir)
    Write-Info ""
    exit 0
} catch {
    Write-Host ""
    Write-Host ((Get-Text "ErrorPrefix") + $_.Exception.Message) -ForegroundColor Red
    exit 1
} finally {
    if ($tempDir -and (Test-Path -LiteralPath $tempDir)) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
