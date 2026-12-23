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
    $ruBase64 = "eyJCYW5uZXJUaXRsZSI6IkdyYWJEb3REZWNrIENMSSAtINGD0YHRgtCw0L3QvtCy0YnQuNC6ICjQv9C+0LvRjNC30L7QstCw0YLQtdC70YzRgdC60LjQuSDRgNC10LbQuNC8LCDQsdC10Lcg0L/RgNCw0LIg0LDQtNC80LjQvdC40YHRgtGA0LDRgtC+0YDQsCkiLCJEcnlSdW5CYWRnZSI6IlvQotCV0KHQotCe0JLQq9CZINCg0JXQltCY0JwgLyBEUlktUlVOXSDQpNCw0LnQu9GLINC4IFBBVEgg0LjQt9C80LXQvdGP0YLRjNGB0Y8g0L3QtSDQsdGD0LTRg9GCLiIsIlN0ZXAxIjoiWzEvNF0g0J/RgNC+0LLQtdGA0LrQsCDQvtC60YDRg9C20LXQvdC40Y8uLi4iLCJTdGVwMiI6IlsyLzRdINCf0L7QuNGB0Log0YDQtdC70LjQt9CwINC90LAgR2l0SHViICh7MH0pLi4uIiwiU3RlcDMiOiJbMy80XSDQl9Cw0LPRgNGD0LfQutCwINC4INC/0YDQvtCy0LXRgNC60LAg0LrQvtC90YLRgNC+0LvRjNC90L7QuSDRgdGD0LzQvNGLIFNIQS0yNTYuLi4iLCJTdGVwNCI6Ils0LzRdINCj0YHRgtCw0L3QvtCy0LrQsCDQsiB7MH0uLi4iLCJQc1ZlcnNpb25PayI6IlBvd2VyU2hlbGw6IHZ7MH0iLCJQc1ZlcnNpb25PbGQiOiLQotGA0LXQsdGD0LXRgtGB0Y8gUG93ZXJTaGVsbCA1LjEg0LjQu9C4INC90L7QstC10LUgKNC+0LHQvdCw0YDRg9C20LXQvdCwIHZ7MH0pLiIsIkFkbWluTm90aWNlIjoi0J/QvtC00YHQutCw0LfQutCwOiDQt9Cw0L/Rg9GB0Log0L7RgiDQuNC80LXQvdC4INCw0LTQvNC40L3QuNGB0YLRgNCw0YLQvtGA0LAg0L3QtSDRgtGA0LXQsdGD0LXRgtGB0Y8uINCj0YHRgtCw0L3QvtCy0LrQsCDQuNC00ZHRgiDQsiDQv9Cw0L/QutGDINC/0L7Qu9GM0LfQvtCy0LDRgtC10LvRjy4iLCJQcm9jUnVubmluZyI6ItCe0LHQvdCw0YDRg9C20LXQvSDQt9Cw0L/Rg9GJ0LXQvdC90YvQuSDQv9GA0L7RhtC10YHRgSBHcmFiRG90RGVjayAoezB9KS4g0JfQsNC60YDQvtC50YLQtSDQtdCz0L4g0L/QtdGA0LXQtCDRg9GB0YLQsNC90L7QstC60L7QuS4iLCJJbnZhbGlkUmVwbyI6ItCd0LXQstC10YDQvdGL0Lkg0YTQvtGA0LzQsNGCINGA0LXQv9C+0LfQuNGC0L7RgNC40Y86ICd7MH0nLiDQntC20LjQtNCw0LXRgtGB0Y8gT1dORVIvUkVQTy4iLCJQbGFjZWhvbGRlclJlcG8iOiLQn9Cw0YDQsNC80LXRgtGAIC1SZXBvINC90LUg0LfQsNC00LDQvSAo0YHQtdC50YfQsNGBICdPV05FUi9SRVBPJykuINCj0LrQsNC20LjRgtC1INGB0LLQvtC5INC/0YPQsdC70LjRh9C90YvQuSDRgNC10L/QvtC30LjRgtC+0YDQuNC5OiAuXFxpbnN0YWxsLnBzMSAtUmVwbyDQstCw0Ygt0L3QuNC6L2dyYWJkb3RkZWNrIiwiSW52YWxpZFZlcnNpb24iOiLQndC10LLQtdGA0L3Ri9C5INGE0L7RgNC80LDRgiDRgtC10LPQsCDQstC10YDRgdC40Lg6ICd7MH0nLiIsIkluc3RhbGxEaXJFbXB0eSI6ItCd0LUg0YPQtNCw0LvQvtGB0Ywg0L7Qv9GA0LXQtNC10LvQuNGC0Ywg0L/QsNC/0LrRgyDRg9GB0YLQsNC90L7QstC60LggKExPQ0FMQVBQREFUQSDQvdC1INC30LDQtNCw0L3QsCkuINCj0LrQsNC20LjRgtC1IC1JbnN0YWxsRGlyLiIsIkRpck5vdFdyaXRhYmxlIjoi0J3QtdGCINC/0YDQsNCyINC90LAg0LfQsNC/0LjRgdGMINCyINC/0LDQv9C60YMg0L/QvtC70YzQt9C+0LLQsNGC0LXQu9GPOiB7MH0iLCJBcGlDaGVja09rIjoi0JTQvtGB0YLRg9C/INC6IEdpdEh1YiBBUEkg0L/QvtC00YLQstC10YDQttC00ZHQvS4iLCJBcGlDaGVja0ZhaWwiOiLQndC1INGD0LTQsNC70L7RgdGMINC+0LHRgNCw0YLQuNGC0YzRgdGPINC6IEdpdEh1YiBBUEkgKHswfSkuINCf0YDQvtCy0LXRgNGM0YLQtSDQuNC90YLQtdGA0L3QtdGCLdGB0L7QtdC00LjQvdC10L3QuNC1INC4INC40LzRjyDRgNC10L/QvtC30LjRgtC+0YDQuNGPLiIsIkFwaUZhbGxiYWNrIjoiR2l0SHViIEFQSSDQvdC10LTQvtGB0YLRg9C/0LXQvTsg0L/QtdGA0LXRhdC+0LQg0L3QsCDQv9GA0Y/QvNC+0LkgVVJMIFNIQTI1NlNVTVMudHh0LiIsIkRyeVJ1blNraXBOZXQiOiLQn9GA0L7Qv9GD0YHQuiDRgdC10YLQtdCy0YvRhSDQt9Cw0L/RgNC+0YHQvtCyINCyINGC0LXRgdGC0L7QstC+0Lwg0YDQtdC20LjQvNC1ICgtRHJ5UnVuKS4iLCJOb1ppcEFzc2V0Ijoi0JIg0YDQtdC70LjQt9C1IHswfSDQvdC1INC90LDQudC00LXQvSBaSVAt0LDRgNGF0LjQsiBHcmFiRG90RGVjay4iLCJOb1N1bXNBc3NldCI6ItCSINGA0LXQu9C40LfQtSB7MH0g0L7RgtGB0YPRgtGB0YLQstGD0LXRgiBTSEEyNTZTVU1TLnR4dC4g0KPRgdGC0LDQvdC+0LLQutCwINC/0YDQtdGA0LLQsNC90LAg0LIg0YbQtdC70Y/RhSDQsdC10LfQvtC/0LDRgdC90L7RgdGC0LguIiwiTm9IYXNoRm9yQXNzZXQiOiLQkiBTSEEyNTZTVU1TLnR4dCDQvdC1INC90LDQudC00LXQvdCwINC60L7QvdGC0YDQvtC70YzQvdCw0Y8g0YHRg9C80LzQsCDQtNC70Y8g0YTQsNC50LvQsCAnezB9Jy4g0KPRgdGC0LDQvdC+0LLQutCwINC/0YDQtdGA0LLQsNC90LAuIiwiRm91bmRSZWxlYXNlIjoi0J3QsNC50LTQtdC9INGA0LXQu9C40Lc6IHswfSAoezF9KSIsIkRvd25sb2FkaW5nIjoi0KHQutCw0YfQuNCy0LDQvdC40LUgezB9Li4uIiwiVmVyaWZ5aW5nSGFzaCI6ItCf0YDQvtCy0LXRgNC60LAgU0hBLTI1NiDQtNC70Y8gezB9Li4uIiwiSGFzaE9rIjoiU0hBLTI1NiDRgdC+0LLQv9Cw0LTQsNC10YI6IHswfSIsIkhhc2hNaXNtYXRjaCI6ItCe0KjQmNCR0JrQkCDQkdCV0JfQntCf0JDQodCd0J7QodCi0Jg6IFNIQS0yNTYg0L3QtSDRgdC+0LLQv9Cw0LTQsNC10YIg0LTQu9GPIHswfSEg0J7QttC40LTQsNC70L7RgdGMOiB7MX0sINC/0L7Qu9GD0YfQtdC90L46IHsyfS4iLCJEcnlSdW5FeHRyYWN0Ijoi0J/Qu9Cw0L06INGA0LDRgdC/0LDQutC+0LLQsNGC0Ywg0LDRgNGF0LjQsiDQsiB7MH0gKNGB0L7RhdGA0LDQvdGP0Y8g0L/QsNC/0LrRgyBjb25maWcvKSwg0YHQvtC30LTQsNGC0YwgYmluXFxncmFiZG90ZGVjay5wczEg0LggYmluXFxncmFiZG90ZGVjay5jbWQuIiwiRHJ5UnVuUGF0aEFkZCI6ItCf0LvQsNC9OiDQtNC+0LHQsNCy0LjRgtGMIHswfSDQsiDQv9C+0LvRjNC30L7QstCw0YLQtdC70YzRgdC60LjQuSBQQVRILiIsIkRyeVJ1blBhdGhTa2lwIjoi0J/Qu9Cw0L06INC40LfQvNC10L3QtdC90LjQtSDQv9C+0LvRjNC30L7QstCw0YLQtdC70YzRgdC60L7Qs9C+IFBBVEgg0L/RgNC+0L/Rg9GJ0LXQvdC+ICgtTm9QYXRoKS4iLCJVbnNhZmVBcmNoaXZlIjoi0JDRgNGF0LjQsiDRgdC+0LTQtdGA0LbQuNGCINC90LXQsdC10LfQvtC/0LDRgdC90YvQuSDQv9GD0YLRjDogezB9LiDQoNCw0YHQv9Cw0LrQvtCy0LrQsCDQv9GA0LXRgNCy0LDQvdCwLiIsIkV4dHJhY3RpbmciOiLQoNCw0YHQv9Cw0LrQvtCy0LrQsCDQsNGA0YXQuNCy0LAuLi4iLCJQYXRoQWRkZWQiOiLQlNC+0LHQsNCy0LvQtdC90L4g0LIg0L/QvtC70YzQt9C+0LLQsNGC0LXQu9GM0YHQutC40LkgUEFUSDogezB9IiwiUGF0aEV4aXN0cyI6ItCj0LbQtSDQv9GA0LjRgdGD0YLRgdGC0LLRg9C10YIg0LIg0L/QvtC70YzQt9C+0LLQsNGC0LXQu9GM0YHQutC+0LwgUEFUSDogezB9IiwiUGF0aFNraXBwZWQiOiLQmNC30LzQtdC90LXQvdC40LUg0L/QvtC70YzQt9C+0LLQsNGC0LXQu9GM0YHQutC+0LPQviBQQVRIINC/0YDQvtC/0YPRidC10L3QviAoLU5vUGF0aCkuIiwiRG9uZVRpdGxlIjoi0KPRgdGC0LDQvdC+0LLQutCwIEdyYWJEb3REZWNrICh7MH0pINGD0YHQv9C10YjQvdC+INC30LDQstC10YDRiNC10L3QsCEiLCJEb25lSGludFRpdGxlIjoi0JHRi9GB0YLRgNGL0Lkg0YHRgtCw0YDRgiAo0L7RgtC60YDQvtC50YLQtSDQvdC+0LLQvtC1INC+0LrQvdC+IFBvd2VyU2hlbGwvVGVybWluYWwg0LTQu9GPINC+0LHQvdC+0LLQu9C10L3QuNGPIFBBVEgpOiIsIkRvbmVIaW50MSI6IiAgZ3JhYmRvdGRlY2sgLS12ZXJzaW9uICAgICDQn9C+0LrQsNC30LDRgtGMINGD0YHRgtCw0L3QvtCy0LvQtdC90L3Rg9GOINCy0LXRgNGB0LjRjiIsIkRvbmVIaW50MiI6IiAgZ3JhYmRvdGRlY2sgLS1zdGF0dXMgICAgICDQn9GA0L7QstC10YDQuNGC0Ywg0YHQvtGB0YLQvtGP0L3QuNC1INGD0YHRgtCw0L3QvtCy0LrQuCDQuCDQv9GD0YLRjCDQuiDQutC+0L3RhNC40LPQsNC8IiwiRG9uZUhpbnQzIjoiICBncmFiZG90ZGVjayAtLXVwZGF0ZSAgICAgINCf0YDQvtCy0LXRgNC40YLRjCDQuCDRg9GB0YLQsNC90L7QstC40YLRjCDQvtCx0L3QvtCy0LvQtdC90LjQtSDQuNC3IEdpdEh1YiBSZWxlYXNlcyIsIkRvbmVIaW50NCI6IiAgZ3JhYmRvdGRlY2sgLS11bmluc3RhbGwgICDQo9C00LDQu9C40YLRjCBHcmFiRG90RGVjayAo0LTQvtCx0LDQstGM0YLQtSAtS2VlcENvbmZpZywg0YfRgtC+0LHRiyDRgdC+0YXRgNCw0L3QuNGC0Ywg0L3QsNGB0YLRgNC+0LnQutC4KSIsIkRvbmVIaW50QnJvd3NlciI6IiAg0JfQsNCz0YDRg9C30LrQsCDQsiDQsdGA0LDRg9C30LXRgDogY2hyb21lOi8vZXh0ZW5zaW9ucyAo0LjQu9C4IGVkZ2U6Ly9leHRlbnNpb25zKSAtPiBEZXZlbG9wZXIgbW9kZSAtPiBMb2FkIHVucGFja2VkIC0+IHswfSIsIkNvbmZpZ0tlcHQiOiLQn9C+0LvRjNC30L7QstCw0YLQtdC70YzRgdC60LjQtSDQvdCw0YHRgtGA0L7QudC60Lgg0YHQvtGF0YDQsNC90LXQvdGLOiB7MH0iLCJFcnJvclByZWZpeCI6ItCe0YjQuNCx0LrQsDoifQ=="
    $ruJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($ruBase64))
    $ruObj = ConvertFrom-Json $ruJson
    $ru = @{}
    foreach ($p in $ruObj.psobject.Properties) { $ru[$p.Name] = $p.Value }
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
        ErrorPrefix       = "Error:"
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
            Write-Host "GrabDotDeck: CAB0=>2;5=" -ForegroundColor Green
            Write-Host "5@A8O: $ver"
            Write-Host " 5?>78B>@89: $repo"
            Write-Host "0?:0 CAB0=>2:8: $InstallRoot"
            Write-Host "0?:0 =0AB@>5:: $ConfigDir"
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
                Write-Host " 5?>78B>@89 >1=>2;5=89 =5 7040=. 5@5CAB0=>28B5 A -Repo 20H-=8:/grabdotdeck." -ForegroundColor Yellow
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
            Write-Host ">:0;L=K9 install.ps1 =5 =0945=. !:0G09B5 0:BC0;L=K9 A:@8?B 87 https://github.com/$repo/releases/latest" -ForegroundColor Yellow
        } else {
            Write-Host "Local install.ps1 not found. Download the latest script from https://github.com/$repo/releases/latest" -ForegroundColor Yellow
        }
        exit 1
    }
    { $_ -in @("--uninstall", "uninstall") } {
        if (-not (Test-Path -LiteralPath $UninstallScript)) {
            if ($lang -eq "ru") {
                Write-Host "$09; uninstall.ps1 =5 =0945= 2 $InstallRoot." -ForegroundColor Red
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
            Write-Host "A?>;L7>20=85:"
            Write-Host "  grabdotdeck --version      >:070BL 25@A8N"
            Write-Host "  grabdotdeck --status       !>AB>O=85 CAB0=>2:8 8 ?CBL : =0AB@>9:0<"
            Write-Host "  grabdotdeck --update       @>25@8BL 8 CAB0=>28BL >1=>2;5=85"
            Write-Host "  grabdotdeck --uninstall    #40;8BL GrabDotDeck (<>6=> 4>1028BL --keep-config)"
            Write-Host "  grabdotdeck apply          @8<5=8BL 8=65:B : 45A:B>?=><C grab"
            Write-Host "  grabdotdeck restore        B:0B8BL 8=65:B : >@838=0;L=><C :;85=BC"
            Write-Host "  grabdotdeck status         !>AB>O=85 8=65:B0 :;85=B0 grab"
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
