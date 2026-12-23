param(
    [ValidateSet("apply", "restore", "status")]
    [string]$Action = "status",
    [string]$TargetPath = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

# Respect the Author / No Grab+ Bypass: inject only styles, Market UI, and local settings.
# Never disable Electron isolation (contextIsolation, sandbox, nodeIntegration, CSP).
$PatcherDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $PatcherDir
$CoreDir = Join-Path $RootDir "grabdotdeck"
$LoaderSrc = Join-Path $PatcherDir "loader.js"
$MarkerName = "grabdotdeck-loader.json"
$BackupName = "_app.asar"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$FilesToCopy = @(
    "content.css",
    "shared/policy_guard.js",
    "shared/defaults.js",
    "themes/presets.js",
    "marketplace/catalog.js",
    "marketplace/github_client.js",
    "plugins/registry.js",
    "plugins/lyrics_safety.js",
    "plugins/style_plugins.js",
    "plugins/example_plugin.js.txt",
    "desktop/ui_snapshot.js",
    "desktop/panel.css",
    "desktop/panel.js",
    "data/profanity_ru.json",
    "data/tos_ru.json"
)

function Clean-PathInput([string]$Raw) {
    if (-not $Raw) { return "" }
    $p = $Raw.Trim().Trim('"').Trim("'")
    if ($p.Length -gt 3) {
        $p = $p.TrimEnd('\', '/')
    }
    return $p
}

function Get-CandidateGrabDirs {
    $list = New-Object System.Collections.Generic.List[string]
    if ($env:LOCALAPPDATA) {
        $list.Add((Join-Path $env:LOCALAPPDATA "Programs\grab-desktop"))
        $list.Add((Join-Path $env:LOCALAPPDATA "Programs\grab"))
        $list.Add((Join-Path $env:LOCALAPPDATA "grab"))
    }
    return $list
}

function Resolve-ResourcesDir([string]$RawInput) {
    $cleaned = Clean-PathInput $RawInput
    $candidates = if ($cleaned) { @($cleaned) } else { @(Get-CandidateGrabDirs) }
    foreach ($cand in $candidates) {
        if (-not $cand -or -not (Test-Path -LiteralPath $cand)) { continue }
        if ((Test-Path -LiteralPath (Join-Path $cand "app.asar")) -or (Test-Path -LiteralPath (Join-Path $cand $BackupName))) {
            return (Resolve-Path -LiteralPath $cand).Path
        }
        $resDir = Join-Path $cand "resources"
        if ((Test-Path -LiteralPath (Join-Path $resDir "app.asar")) -or (Test-Path -LiteralPath (Join-Path $resDir $BackupName))) {
            return (Resolve-Path -LiteralPath $resDir).Path
        }
    }
    return $null
}

function Read-PackageJsonFromAsar([string]$AsarPath) {
    $fs = [System.IO.File]::Open($AsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $sizeBuf = New-Object byte[] 16
        $null = $fs.Read($sizeBuf, 0, 16)
        $headerSize = [BitConverter]::ToUInt32($sizeBuf, 12)
        $headerBuf = New-Object byte[] $headerSize
        $null = $fs.Read($headerBuf, 0, [int]$headerSize)
        $header = ([System.Text.Encoding]::UTF8.GetString($headerBuf)) | ConvertFrom-Json

        $padding = (4 - ($headerSize % 4)) % 4
        $baseOffset = [int64]16 + [int64]$headerSize + [int64]$padding
        $pkgEntry = $header.files."package.json"
        if (-not $pkgEntry) {
            return [pscustomobject]@{
                name = "grab-desktop"
                productName = "grab."
                version = "0.0.0"
                description = ""
                homepage = "https://grabdot.app"
                main = "src/main.js"
            }
        }
        $offset = $baseOffset + [int64]$pkgEntry.offset
        $size = [int]$pkgEntry.size
        $null = $fs.Seek($offset, [System.IO.SeekOrigin]::Begin)
        $pkgBuf = New-Object byte[] $size
        $readTotal = 0
        while ($readTotal -lt $size) {
            $n = $fs.Read($pkgBuf, $readTotal, $size - $readTotal)
            if ($n -le 0) { break }
            $readTotal += $n
        }
        return ([System.Text.Encoding]::UTF8.GetString($pkgBuf, 0, $readTotal) | ConvertFrom-Json)
    } finally {
        $fs.Dispose()
    }
}

function Read-Marker([string]$AppDir) {
    $markerPath = Join-Path $AppDir $MarkerName
    if (-not (Test-Path -LiteralPath $markerPath)) { return $null }
    try {
        return (Get-Content -LiteralPath $markerPath -Raw -Encoding UTF8 | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Ensure-GrabNotRunning {
    $procs = @(Get-Process -Name "grab" -ErrorAction SilentlyContinue)
    if ($procs.Count -gt 0) {
        throw "Процесс grab запущен. Закройте grab (включая иконку в трее) и повторите попытку."
    }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    [System.IO.File]::WriteAllText($Path, $Text, $Utf8NoBom)
}

try {
    if (-not (Test-Path -LiteralPath $LoaderSrc)) {
        throw "Не найден $LoaderSrc. Установите GrabDotDeck через install.ps1."
    }
    if ($Action -ne "status" -and -not (Test-Path -LiteralPath (Join-Path $CoreDir "manifest.json"))) {
        throw "Не найдена папка ядра grabdotdeck рядом с desktop-patcher."
    }

    $resDir = Resolve-ResourcesDir $TargetPath
    if (-not $resDir) {
        throw "Не найден клиент grab (resources\app.asar). Укажите путь: grabdotdeck apply <путь_к_папке_grab>"
    }

    $appDir = Join-Path $resDir "app"
    $asarPath = Join-Path $resDir "app.asar"
    $backupPath = Join-Path $resDir $BackupName
    $marker = Read-Marker $appDir
    $running = @(Get-Process -Name "grab" -ErrorAction SilentlyContinue)

    if ($Action -eq "status") {
        Write-Host "=== GrabDotDeck Desktop Injector (status) ===" -ForegroundColor Cyan
        Write-Host "Клиент: $resDir"
        if ($running.Count -gt 0) {
            Write-Host "Процесс grab: ЗАПУЩЕН (закройте перед apply/restore)" -ForegroundColor Yellow
        } else {
            Write-Host "Процесс grab: НЕ запущен" -ForegroundColor DarkGray
        }
        if ($marker -and (Test-Path -LiteralPath $backupPath)) {
            $pkg = Read-PackageJsonFromAsar $backupPath
            Write-Host "Состояние: ПРОПАТЧЕН GrabDotDeck $($marker.grabDotDeckVersion)" -ForegroundColor Green
            Write-Host "Версия клиента grab: $($pkg.version)"
            if (Test-Path -LiteralPath $asarPath) {
                Write-Host "Обнаружен свежий app.asar (автообновление) — выполните grabdotdeck apply" -ForegroundColor Yellow
            }
            Write-Host "Оригинал: $backupPath (не изменён)"
            Write-Host "Данные: $(Join-Path $appDir 'grabdotdeck\data')"
        } elseif (Test-Path -LiteralPath $asarPath) {
            $pkg = Read-PackageJsonFromAsar $asarPath
            Write-Host "Состояние: НЕ пропатчен (чистый клиент)" -ForegroundColor Yellow
            Write-Host "Версия клиента grab: $($pkg.version)"
        } else {
            Write-Host "Состояние: неполные файлы в папке resources." -ForegroundColor Red
        }
        exit 0
    }

    Ensure-GrabNotRunning

    if ($Action -eq "apply") {
        if ((Test-Path -LiteralPath $appDir) -and (-not $marker)) {
            throw "В $resDir уже существует сторонняя папка app\. Установка остановлена для безопасности."
        }

        # При первом apply или после автообновления свежий app.asar становится бэкапом.
        if (Test-Path -LiteralPath $asarPath) {
            if (Test-Path -LiteralPath $backupPath) {
                Remove-Item -LiteralPath $backupPath -Force
            }
            Move-Item -LiteralPath $asarPath -Destination $backupPath -Force
        }
        if (-not (Test-Path -LiteralPath $backupPath)) {
            throw "Не найден оригинальный архив: $backupPath"
        }

        $origPkg = Read-PackageJsonFromAsar $backupPath
        $origMain = if ($origPkg.main) { [string]$origPkg.main } else { "src/main.js" }

        New-Item -ItemType Directory -Path $appDir -Force | Out-Null
        Copy-Item -LiteralPath $LoaderSrc -Destination (Join-Path $appDir "loader.js") -Force

        $loaderPkg = [ordered]@{
            name        = if ($origPkg.name) { [string]$origPkg.name } else { "grab-desktop" }
            productName = if ($origPkg.productName) { [string]$origPkg.productName } else { "grab." }
            version     = if ($origPkg.version) { [string]$origPkg.version } else { "0.0.0" }
            description = if ($origPkg.description) { [string]$origPkg.description } else { "" }
            homepage    = if ($origPkg.homepage) { [string]$origPkg.homepage } else { "https://grabdot.app" }
            main        = "loader.js"
            private     = $true
        }
        if ($origPkg.author) { $loaderPkg["author"] = $origPkg.author }
        if ($origPkg.dependencies) { $loaderPkg["dependencies"] = $origPkg.dependencies }
        Write-Utf8NoBom (Join-Path $appDir "package.json") (($loaderPkg | ConvertTo-Json -Depth 10) + "`n")

        $targetExtDir = Join-Path $appDir "grabdotdeck"
        foreach ($rel in $FilesToCopy) {
            $localRel = $rel -replace '/', '\'
            $src = Join-Path $CoreDir $localRel
            $dest = Join-Path $targetExtDir $localRel
            if (-not (Test-Path -LiteralPath $src)) {
                throw "Отсутствует файл GrabDotDeck: $src"
            }
            if ($rel.StartsWith("data/") -and (Test-Path -LiteralPath $dest)) {
                continue
            }
            New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
            Copy-Item -LiteralPath $src -Destination $dest -Force
        }

        $coreManifest = Get-Content -LiteralPath (Join-Path $CoreDir "manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
        $newMarker = [ordered]@{
            app                = "grabdotdeck-loader"
            grabDotDeckVersion = if ($coreManifest.version) { [string]$coreManifest.version } else { "0.0.0" }
            grabVersion        = if ($origPkg.version) { [string]$origPkg.version } else { "0.0.0" }
            originalMain       = $origMain
            backupName         = $BackupName
            installedAt        = (Get-Date).ToUniversalTime().ToString("o")
        }
        Write-Utf8NoBom (Join-Path $appDir $MarkerName) (($newMarker | ConvertTo-Json -Depth 4) + "`n")

        Write-Host ""
        Write-Host "GrabDotDeck применён к клиенту: $resDir" -ForegroundColor Green
        Write-Host "Версия клиента grab: $($origPkg.version) (оригинал сохранён как $BackupName)"
        Write-Host "Данные Lyrics Safety: $(Join-Path $targetExtDir 'data')"
        Write-Host "Запустите grab — панель Маркета откроется из интерфейса расширения."
        exit 0
    }

    if ($Action -eq "restore") {
        if ((Test-Path -LiteralPath $appDir) -and (-not $marker)) {
            throw "Папка resources\app\ не принадлежит GrabDotDeck. Откат отменён."
        }
        if (-not $marker -and -not (Test-Path -LiteralPath $backupPath)) {
            Write-Host "Инжект GrabDotDeck не установлен."
            exit 0
        }

        if (Test-Path -LiteralPath $backupPath) {
            if (Test-Path -LiteralPath $asarPath) {
                Write-Host "Обнаружен свежий app.asar — оставляю его, устаревший бэкап удаляю." -ForegroundColor Yellow
                Remove-Item -LiteralPath $backupPath -Force
            } else {
                Move-Item -LiteralPath $backupPath -Destination $asarPath -Force
            }
        }
        if (Test-Path -LiteralPath $appDir) {
            Remove-Item -LiteralPath $appDir -Recurse -Force
        }

        Write-Host ""
        Write-Host "GrabDotDeck откатан, оригинальный клиент восстановлен: $resDir" -ForegroundColor Green
        exit 0
    }
} catch {
    Write-Host ""
    Write-Host "Ошибка: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
