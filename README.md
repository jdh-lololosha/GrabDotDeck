# GrabDotDeck

Unofficial community theming tool for `grabdot.app` — client-side customization & safe plugins, not affiliated with the `grabdot.app` authors.

## Quick start

### CLI (Windows, no admin rights)

```powershell
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/install.ps1" -OutFile install.ps1
Invoke-WebRequest -Uri "https://github.com/jdh-lololosha/GrabDotDeck/releases/latest/download/SHA256SUMS.txt" -OutFile SHA256SUMS.txt
Get-FileHash .\install.ps1 -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
.\install.ps1
```

Then load the unpacked extension manually: `chrome://extensions` (or `edge://extensions`) → Developer mode → Load unpacked → `%LOCALAPPDATA%\GrabDotDeck`. For Firefox use `.\install.ps1 -Browser firefox`.

### Without CLI

Download `grabdotdeck-v0.7.1.zip` (Chrome MV3) or `grabdotdeck-firefox-v0.7.1.zip` (Firefox Desktop/Android 128+) from [Releases](https://github.com/jdh-lololosha/GrabDotDeck/releases/tag/v0.7.1), unpack, and load unpacked in the browser.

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
