# GrabDotDeck Core (`v0.7.0`)

Неофициальное расширение (Chrome Manifest V3 и Firefox Desktop/Android 128.0+ через общий слой `GrabDotDeckWebExt`, чистый JS/CSS/HTML без сборщиков) и набор общих модулей кастомизации в духе Spicetify для `https://grabdot.app`.

> **Безопасность**
> - Неофициальный проект, не связанный с автором `grabdot.app` (Unofficial community theming tool for `grabdot.app`).
> - **`grab+`**, подписка, билеты, лимиты скачивания и серверное API **не затрагиваются**.
> - Не читает и не отправляет куки, токены, пароли или личные данные. Нет телеметрии, `eval`, `new Function`, `innerHTML`.
> - Внешние запросы возможны **только** по явному клику в Маркете GitHub и **только** к `https://raw.githubusercontent.com/` (`credentials: "omit"`): очищенный CSS, JSON-словари и превью-изображения каталога. Превью загружаются через background script, только `png`/`jpg`/`jpeg`/`webp`, с проверкой MIME и magic-bytes, лимитом 2 МБ и отдачей через `data:` URL; `.svg` и удалённый JS запрещены.
> - Разрешения MV3: `storage` и `host_permissions` для `https://grabdot.app/*` и `https://raw.githubusercontent.com/*`.

## Структура `grabdotdeck/`

```text
grabdotdeck/
├── manifest.json             # Манифест Manifest V3 (v0.7.0)
├── background.js             # Background proxy для безопасных превью каталога
├── popup.html / .css / .js   # Popup-меню расширения
├── content.css / content.js  # Контроллер контента для браузерной версии
├── shared/
│   ├── defaults.js           # Схема настроек, санитайзер CSS и валидатор импорта
│   ├── policy_guard.js       # Respect Guard: блокировка обхода Grab+ / биллинга
│   └── webext.js             # Общий слой GrabDotDeckWebExt (Chrome callback / Firefox Promise)
├── themes/
│   └── presets.js            # Чистый старт: 0 активных тем; 1 нейтральный пресет `default` ("По умолчанию (grab.)")
├── marketplace/
│   ├── catalog.js            # Каталог плагинов и CSS-сниппетов
│   └── github_client.js      # Клиент GitHub-маркетплейса + встроенный демо-каталог
├── plugins/
│   ├── registry.js           # Реестр плагинов (start / stop / update)
│   ├── lyrics_safety.js      # Подсветка мата и Twitch ToS (MutationObserver + TreeWalker)
│   ├── style_plugins.js      # Лёгкие визуальные плагины
│   └── example_plugin.js.txt # Шаблон для создания новых плагинов
├── desktop/
│   ├── panel.css / panel.js  # Интерфейс Marketplace в закрытом Shadow DOM
│   └── ui_snapshot.js        # Сбор анонимизированного снимка структуры UI
├── data/
│   ├── profanity_ru.json     # Тестовый шаблон словаря ненормативной лексики
│   └── tos_ru.json           # Тестовый шаблон словаря запреток Twitch (ToS)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Актуальные возможности v0.7.0

- **Чистый старт:** 0 активных/предустановленных тем, плагинов и сниппетов; в `themes/presets.js` только один нейтральный пресет `default` ("По умолчанию (grab.)").
- **`Lyrics Safety`** — опциональная карточка `Built-in • Safe` в Маркете (выключена по умолчанию).
- **CSS-only удалённый каталог:** декларативные настройки `settingsSchema` (`--grabdotdeck-*`) и удалённые словари `dictionaries[]` (`ru-twitch-safe.json`) в формате `github-marketplace-template/marketplace.json`.
- **Chrome MV3 + Firefox Desktop/Android:** `strict_min_version: "128.0"` для `gecko` и `gecko_android`; совместимость обеспечивает `GrabDotDeckWebExt`. Релиз собирает `grabdotdeck-v0.7.0.zip`, `grabdotdeck-firefox-v0.7.0.zip` и `SHA256SUMS.txt` (`files-manifest.json` лежит внутри Chrome ZIP).

## Установка локально в Chrome / Chromium

1. Откройте `chrome://extensions` (или `edge://extensions`).
2. Включите **Режим разработчика**.
3. Нажмите **Загрузить распакованное расширение** и выберите папку `grabdotdeck/`.
4. Откройте `https://grabdot.app` и нажмите на иконку **GrabDotDeck**.

## Установка локально в Firefox Desktop / Android (128.0+)

1. Скачайте `grabdotdeck-firefox-v0.7.0.zip` из релиза и распакуйте его (корень архива содержит `manifest.json`, `background.js`, `webext.js`).
2. Desktop: `about:debugging#/runtime/this-firefox` → **Загрузить временное расширение** → выберите распакованную папку. Android: установите XPI в Firefox Nightly с `xpinstall.signatures.required = false` в `about:config`.
3. Откройте `https://grabdot.app`, нажмите на иконку **GrabDotDeck** и выдайте права на `https://grabdot.app/*` и `https://raw.githubusercontent.com/*` через `GrabDotDeckWebExt`.

## Словари Lyrics Safety

Файлы `data/profanity_ru.json` и `data/tos_ru.json` содержат только безопасные тестовые слова (`тестмат`, `тесттос` и т. д.). Поддерживаются два формата:

- Объект: `{ "matchMode": "word", "words": ["слово1", "слово2"] }` (`"word"` — целые слова, `"substring"` — подстроки).
- Простой JSON-массив: `["слово1", "слово2"]`.

Удалённые словари из Маркета (`dictionaries[]`, например `ru-twitch-safe.json`) подгружаются по явному включению записи и также проходят проверку безопасного JSON-формата и размера.

После замены локальных файлов обновите расширение на `chrome://extensions` (или перезагрузите временное расширение в `about:debugging`) и перезагрузите вкладку.

## Как добавить свой плагин

1. Скопируйте `plugins/example_plugin.js.txt` в `plugins/my_plugin.js`.
2. Реализуйте `start(ctx)` и `stop(ctx)` (полный откат изменений в DOM).
3. Зарегистрируйте плагин через `globalThis.GrabDotDeckPlugins.register(...)`.
4. Подключите файл в `manifest.json` → `content_scripts[0].js` перед `content.js`.
