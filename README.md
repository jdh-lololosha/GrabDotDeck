Вот обновлённый `README.md` — версия поднята до `v0.7.2`, однострочная команда установки сохранена:

```markdown
# GrabDotDeck

Unofficial community theming tool for `grabdot.app` — client-side customization & safe plugins, not affiliated with the `grabdot.app` authors.

## Quick start

### CLI (Windows, no admin rights)

```powershell
iwr -useb https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1 | iex
```

Then load the unpacked extension manually: `chrome://extensions` (or `edge://extensions`) → Developer mode → Load unpacked → `%LOCALAPPDATA%\GrabDotDeck`. For Firefox use `.\install.ps1 -Browser firefox`.

### Desktop client (`grab.exe`, Spicetify-style)

1. `.\install.ps1` — install the CLI.
2. `grabdotdeck apply` — inject styles, Market UI and safe local plugins into `grab-desktop` (original `app.asar` kept as `_app.asar`).
3. `grabdotdeck restore` — restore the original client (`grabdotdeck status` shows current state).

Close `grab.exe` (including tray) before `apply`/`restore`. Only CSS/UI/local settings are injected; no Grab+ bypass, no Electron isolation changes.

### Without CLI

Download `grabdotdeck-v0.7.2.zip` (Chrome MV3) or `grabdotdeck-firefox-v0.7.2.zip` (Firefox Desktop/Android 128+) from [Releases](https://github.com/jdh-lololosha/GrabDotDeck/releases/tag/v0.7.2), unpack, and load unpacked in the browser.

## Features & limits

- Chrome MV3 + Firefox Desktop/Android 128.0+.
- Clean start: 0 pre-installed themes, plugins, or snippets.
- In-page Market: CSS-only themes/snippets and JSON dictionaries from GitHub, fetched on explicit click.
- No remote JS, no telemetry; no access to cookies, tokens, or private APIs.
- **Respect the Author / No Grab+ Bypass**: no unlocking `Grab+`, billing, or subscription limits.

## Docs

- [Core extension & plugins](./grabdotdeck/README.md)
- [Marketplace template](./github-marketplace-template/README.md)
- [MIT License](./LICENSE)