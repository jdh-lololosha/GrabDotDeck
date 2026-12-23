# GrabDotDeck

Неофициальный открытый прототип кастомизации и безопасных клиентских плагинов в духе Spicetify для **`grabdot.app`**; не аффилирован с авторами `grabdot.app`.  
Unofficial community theming tool for `grabdot.app` — open-source customization & client-side plugin prototype inspired by Spicetify, not affiliated with the `grabdot.app` authors.

- **Версия / Version:** `0.7.0`
- **Лицензия / License:** [MIT](./LICENSE)
- **Безопасность / Safety:** `grab+`, подписки, лимиты, куки, токены и серверное API не затрагиваются. Сетевые запросы к GitHub идут **только по явному клику** и **только** к `https://raw.githubusercontent.com/`: чистый CSS, JSON-словари для `Lyrics Safety` и превью-изображения каталога (через background script, только `png`/`jpg`/`jpeg`/`webp`, проверка MIME и magic-bytes, лимит 2 МБ, отдача через `data:` URL; без `.svg`, удалённого JavaScript и телеметрии). Релизы **не содержат** и **не модифицируют** сторонние закрытые приложения.

---

<details open>
<summary><b>🇷🇺 Русский — Установка, структура и разработка</b></summary>

### Что внутри репозитория

- **`grabdotdeck/`** — ядро: расширение Chrome (Manifest V3) и Firefox Desktop/Android 128.0+ через общий слой `GrabDotDeckWebExt`, **GitHub-маркетплейс**, **Lyrics Safety** и модули панели Marketplace. Подробнее: [`grabdotdeck/README.md`](./grabdotdeck/README.md).
- **`github-marketplace-template/`** — готовый шаблон публичного GitHub-репозитория (`marketplace.json`, `themes/*.css`, `snippets/*.css`, `previews/*`, `dictionaries/ru-twitch-safe.json`). Подробнее: [`github-marketplace-template/README.md`](./github-marketplace-template/README.md).
- **`install.ps1` / `uninstall.ps1`** — кросс-языковой CLI-установщик и деинсталлятор для Windows (автовыбор `ru`/`en`, проверка `SHA-256`, пользовательская папка `%LOCALAPPDATA%\GrabDotDeck`, без прав администратора).
- **`scripts/`** — единая проверка (`check.js`), тесты (`test.js`) и сборка релиза (`pack.js`).
- **`.github/workflows/release.yml`** — автоматическая сборка `grabdotdeck-v*.zip`, `grabdotdeck-firefox-v*.zip` и `SHA256SUMS.txt` при тегах `v*`.

### Актуальные возможности v0.7.0

- **Чистый старт:** 0 активных/предустановленных тем, плагинов и сниппетов.
- **`Lyrics Safety`** — опциональная карточка `Built-in • Safe` в Маркете, выключенная по умолчанию.
- **CSS-only удалённый каталог:** декларативные настройки `settingsSchema` (`--grabdotdeck-*`) и удалённые словари `dictionaries[]` (`ru-twitch-safe.json`) из `marketplace.json`.
- **Кросс-браузерность:** Chrome MV3 + Firefox Desktop/Android (`strict_min_version: "128.0"` для `gecko` и `gecko_android`) через `GrabDotDeckWebExt`.

### Установка CLI (Windows, без прав администратора)

#### Вариант 1: Рекомендуемый (безопасный — с проверкой SHA-256)

```powershell
# 1. Скачать установщик и файл контрольных сумм
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1" -OutFile install.ps1
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/SHA256SUMS.txt" -OutFile SHA256SUMS.txt

# 2. Сверить SHA-256 скрипта со строкой для install.ps1 в SHA256SUMS.txt
Get-FileHash .\install.ps1 -Algorithm SHA256
Get-Content .\SHA256SUMS.txt

# 3. Просмотреть скрипт (по желанию) и запустить
notepad .\install.ps1
.\install.ps1
```

#### Вариант 2: Быстрый (в стиле Spicetify CLI)

```powershell
iwr -useb "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1" -OutFile "$env:TEMP\grabdotdeck-install.ps1"; & "$env:TEMP\grabdotdeck-install.ps1"
```

> **Честная пометка о безопасности:** даже в быстром варианте скрипт сохраняется во временный файл и запускается напрямую без `Invoke-Expression`, однако проверять `SHA256SUMS.txt` перед запуском (Вариант 1) всегда надёжнее.

#### Полезные флаги и команды CLI

- `-Lang ru|en` — принудительный выбор языка.
- `-Version v0.7.0` — установка конкретного тега из GitHub Releases.
- `-InstallDir "D:\Tools\GrabDotDeck"` — своя папка установки.
- `-NoPath` — не изменять пользовательский `PATH`.
- `-Quiet` — тихий вывод.
- `-DryRun` — тестовый прогон без сети, записи файлов и изменения `PATH`.

После установки (в новом окне PowerShell): `grabdotdeck --version`, `grabdotdeck --status`, `grabdotdeck --update`, `grabdotdeck --uninstall` (`--keep-config` сохраняет настройки).

### Установка как браузерное расширение (Chrome MV3 / Firefox)

**Chrome / Chromium / Edge:**

1. Откройте `chrome://extensions` и включите **Режим разработчика**.
2. Нажмите **Загрузить распакованное расширение** и выберите папку `grabdotdeck/`.
3. Откройте `https://grabdot.app` и нажмите на иконку **GrabDotDeck**.

**Firefox Desktop / Android (128.0+):**

1. Скачайте `grabdotdeck-firefox-v0.7.0.zip` из релиза и распакуйте его (в корне архива лежит готовый `manifest.json`).
2. Desktop: откройте `about:debugging#/runtime/this-firefox` → **Загрузить временное расширение** → выберите распакованную папку. Android: установите XPI-пакет через `about:config` → `xpinstall.signatures.required = false` (Firefox Nightly).
3. Откройте `https://grabdot.app` и нажмите на иконку **GrabDotDeck**. Права на `https://grabdot.app/*` и `https://raw.githubusercontent.com/*` выдаются через `GrabDotDeckWebExt`.

### Локальные команды разработки

```bash
npm run check   # 17 JS, 6 JSON, 24 manifest refs, Chrome + Firefox manifests, template previews, 2 PS1 scripts & security scan
npm run test    # 42 теста: clean defaults, Policy Guard, sanitizeCss, GitHub preview/dictionary safety, cross-browser, Lyrics Safety
npm run pack    # Собрать dist/grabdotdeck-v0.7.0.zip, dist/grabdotdeck-firefox-v0.7.0.zip, dist/install.ps1, dist/uninstall.ps1 и dist/SHA256SUMS.txt
```

`files-manifest.json` (список файлов для обновления CLI) находится **внутри** `grabdotdeck-v0.7.0.zip`, а не отдельным файлом в `dist/`.

</details>

---

<details>
<summary><b>🇬🇧 English — Install, Structure & Development</b></summary>

### Repository layout

- **`grabdotdeck/`** — core: Chrome MV3 + Firefox Desktop/Android 128.0+ extension via the shared `GrabDotDeckWebExt` layer, **GitHub Marketplace**, **Lyrics Safety**, and Marketplace UI modules. See [`grabdotdeck/README.md`](./grabdotdeck/README.md).
- **`github-marketplace-template/`** — starter template for hosting your own public theme/snippet catalog on GitHub (`marketplace.json`, `themes/*.css`, `snippets/*.css`, `previews/*`, `dictionaries/ru-twitch-safe.json`). See [`github-marketplace-template/README.md`](./github-marketplace-template/README.md).
- **`install.ps1` / `uninstall.ps1`** — bilingual (RU/EN) user-scope Windows CLI installer and uninstaller (auto-detects UI culture, verifies `SHA-256`, installs to `%LOCALAPPDATA%\GrabDotDeck`, no UAC required).
- **`scripts/`** — unified verifier (`check.js`), tests (`test.js`), and zero-dependency release packager (`pack.js`).
- **`.github/workflows/release.yml`** — builds `grabdotdeck-v*.zip`, `grabdotdeck-firefox-v*.zip` and `SHA256SUMS.txt` on `v*` tags.

### What's new in v0.7.0

- **Clean start:** 0 active/pre-installed themes, plugins, or snippets.
- **`Lyrics Safety`** — optional `Built-in • Safe` card in Market, disabled by default.
- **CSS-only remote catalog:** declarative `settingsSchema` (`--grabdotdeck-*`) and remote `dictionaries[]` (`ru-twitch-safe.json`) from `marketplace.json`.
- **Cross-browser:** Chrome MV3 + Firefox Desktop/Android (`strict_min_version: "128.0"` for both `gecko` and `gecko_android`) via `GrabDotDeckWebExt`.

### CLI installation (Windows, no administrator rights)

#### Option 1: Recommended (Safe — verify SHA-256 & inspect first)

```powershell
# 1. Download installer and checksums
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1" -OutFile install.ps1
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/SHA256SUMS.txt" -OutFile SHA256SUMS.txt

# 2. Verify SHA-256 matches the install.ps1 line in SHA256SUMS.txt
Get-FileHash .\install.ps1 -Algorithm SHA256
Get-Content .\SHA256SUMS.txt

# 3. Inspect (optional) and run
notepad .\install.ps1
.\install.ps1
```

#### Option 2: Quick (Spicetify-style PowerShell)

```powershell
iwr -useb "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1" -OutFile "$env:TEMP\grabdotdeck-install.ps1"; & "$env:TEMP\grabdotdeck-install.ps1"
```

> **Security note:** even the quick command writes to a temp file and runs without `Invoke-Expression`, but downloading and verifying `SHA256SUMS.txt` first (Option 1) is always safer.

#### CLI flags & commands

- `-Lang en|ru`, `-Version v0.7.0`, `-InstallDir <path>`, `-NoPath`, `-Quiet`, `-DryRun`.
- Commands: `grabdotdeck --version`, `grabdotdeck --status`, `grabdotdeck --update`, `grabdotdeck --uninstall` (add `--keep-config` to preserve settings).

### Chrome MV3 / Firefox extension install

**Chrome / Chromium / Edge:**

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `grabdotdeck/` folder.
3. Visit `https://grabdot.app` and open the **GrabDotDeck** popup.

**Firefox Desktop / Android (128.0+):**

1. Download and unpack `grabdotdeck-firefox-v0.7.0.zip` from the release (the archive root already contains `manifest.json`).
2. Desktop: open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick the unpacked folder. Android: install the XPI via `about:config` → `xpinstall.signatures.required = false` (Firefox Nightly).
3. Visit `https://grabdot.app` and open the **GrabDotDeck** popup. Host permissions for `https://grabdot.app/*` and `https://raw.githubusercontent.com/*` are granted through `GrabDotDeckWebExt`.

### Local development commands

```bash
npm run check   # 17 JS, 6 JSON, 24 manifest refs, Chrome + Firefox manifests, template previews, 2 PS1 scripts & security scan
npm run test    # 42 tests: clean defaults, Policy Guard, sanitizeCss, GitHub preview/dictionary safety, cross-browser, Lyrics Safety
npm run pack    # Build dist/grabdotdeck-v0.7.0.zip, dist/grabdotdeck-firefox-v0.7.0.zip, dist/install.ps1, dist/uninstall.ps1 and dist/SHA256SUMS.txt
```

`files-manifest.json` (the CLI update file list) lives **inside** `grabdotdeck-v0.7.0.zip`, not as a separate file in `dist/`.

</details>

---

### Проверка `.ps1` на Windows / PowerShell Verification

```powershell
foreach ($f in @(".\install.ps1", ".\uninstall.ps1")) {
    $tokens = $null; $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $f), [ref]$tokens, [ref]$errors)
    if ($errors.Count -gt 0) { $errors | Format-List } else { "$f — OK" }
}
.\install.ps1 -DryRun -NoPath -InstallDir "$env:TEMP\grabdotdeck-test" -Lang ru
.\uninstall.ps1 -DryRun -InstallDir "$env:TEMP\grabdotdeck-test" -KeepConfig
```

---

## Политика уважения к автору / Author Respect Policy

GrabDotDeck — независимый некоммерческий проект для визуальной кастомизации интерфейса и локальных утилит. Мы уважаем труд создателя `grabdot.app` и придерживаемся строгих границ:

- **Никакого обхода Grab+ и платных функций.** Запрещено предлагать, принимать в PR или распространять способы разблокировки `Grab+`, подмены лицензий, флагов подписки или ограничений аккаунта.
- **Никакого вмешательства в биллинг, авторизацию и приватные API.** GrabDotDeck не читает и не изменяет куки, токены, платёжные сценарии, запросы авторизации или закрытые серверные эндпоинты.
- **Только клиентская кастомизация UI.** Удалённые каталоги содержат исключительно чистый CSS, JSON-словари и безопасные превью-изображения (без `.svg` и удалённого JS), загружаемые по явному действию пользователя без телеметрии.
- **По требованию автора.** Если какой-либо элемент проекта нарушает интересы или правила `grabdot.app`, спорный функционал будет оперативно удалён по обращению автора.

---

GrabDotDeck is an independent, non-commercial UI customization project. We respect the indie creator of `grabdot.app` and strictly enforce the following boundaries:

- **No Grab+ or paywall bypasses.** Any code, PR, theme, or snippet attempting to unlock `Grab+`, spoof subscription/license state, or bypass account limits is strictly forbidden.
- **No tampering with billing, auth, or private APIs.** GrabDotDeck never accesses cookies, tokens, payment flows, authentication headers, or private backend endpoints.
- **UI & local utilities only.** Remote marketplace entries are limited to sanitized CSS, JSON dictionaries, and safe preview images (no `.svg`, no remote JS), fetched only on explicit user action, with zero telemetry.
- **Takedown & collaboration.** If any feature conflicts with `grabdot.app` policies, maintainers will promptly remove or adjust it upon request from the author.
