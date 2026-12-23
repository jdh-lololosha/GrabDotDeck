"use strict";

// Безопасный загрузчик GrabDotDeck для десктопного Electron-приложения grab.
// - НЕ изменяет оригинальный resources/_app.asar.
// - НЕ отключает contextIsolation, sandbox, nodeIntegration или CSP.
// - НЕ читает токены, куки, пароли, grab+ или серверное API.
// - Подключает только локальные темы, пользовательский CSS и плагин Lyrics Safety.

const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");

const RESOURCES_DIR = path.dirname(__dirname);
const ORIGINAL_ASAR = path.join(RESOURCES_DIR, "_app.asar");
const GRABDOTDECK_DIR = path.join(__dirname, "grabdotdeck");
const MARKER_PATH = path.join(__dirname, "grabdotdeck-loader.json");

const ALLOWED_HOSTS = new Set(["grabdot.app", "www.grabdot.app"]);

function isTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && ALLOWED_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function safeReadText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (err) {
    console.warn(`[GrabDotDeck/Loader] Cannot read ${filePath}:`, err.message);
    return "";
  }
}

function safeReadJson(filePath) {
  const raw = safeReadText(filePath);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`[GrabDotDeck/Loader] Invalid JSON in ${filePath}:`, err.message);
    return null;
  }
}

function buildInjectionBundle() {
  const contentCss = safeReadText(path.join(GRABDOTDECK_DIR, "content.css"));
  const panelCss = safeReadText(path.join(GRABDOTDECK_DIR, "desktop", "panel.css"));

  const dicts = {
    "data/profanity_ru.json": safeReadJson(path.join(GRABDOTDECK_DIR, "data", "profanity_ru.json")) || [],
    "data/tos_ru.json": safeReadJson(path.join(GRABDOTDECK_DIR, "data", "tos_ru.json")) || []
  };

  const scriptParts = [
    "shared/policy_guard.js",
  "shared/defaults.js",
    "themes/presets.js",
    "marketplace/catalog.js",
    "marketplace/github_client.js",
    "plugins/registry.js",
    "plugins/lyrics_safety.js",
    "plugins/style_plugins.js",
    "desktop/ui_snapshot.js",
    "desktop/panel.js"
  ]
    .map((rel) => safeReadText(path.join(GRABDOTDECK_DIR, rel)))
    .filter(Boolean);

  if (!scriptParts.length) {
    return null;
  }

  const jsCode = [
    "(() => {",
    '  "use strict";',
    "  if (globalThis.__GRABDOTDECK_DESKTOP_LOADED__) return;",
    `  globalThis.__GRABDOTDECK_DICTS__ = ${JSON.stringify(dicts)};`,
    `  globalThis.__GRABDOTDECK_PANEL_CSS__ = ${JSON.stringify(panelCss)};`,
    scriptParts.join("\n;\n"),
    "})();"
  ].join("\n");

  return { contentCss, jsCode };
}

function attachGrabDotDeckHooks() {
  app.on("web-contents-created", (_event, wc) => {
    let cssInjected = false;

    const injectIfTarget = () => {
      if (wc.isDestroyed()) {
        return;
      }
      let currentUrl = "";
      try {
        currentUrl = wc.getURL();
      } catch {
        return;
      }
      if (!isTargetUrl(currentUrl)) {
        return;
      }

      const bundle = buildInjectionBundle();
      if (!bundle) {
        return;
      }

      if (!cssInjected && bundle.contentCss) {
        cssInjected = true;
        wc.insertCSS(bundle.contentCss).catch(() => {
          cssInjected = false;
        });
      }

      wc.executeJavaScript(bundle.jsCode, true).catch((err) => {
        console.warn("[GrabDotDeck/Loader] Injection failed:", err.message);
      });
    };

    function readAsarFileIndex(asarPath) {
      const fd = fs.openSync(asarPath, "r");
      try {
        const sizeBuf = Buffer.alloc(16);
        fs.readSync(fd, sizeBuf, 0, 16, 0);
        const headerSize = sizeBuf.readUInt32LE(12);
        const headerBuf = Buffer.alloc(headerSize);
        fs.readSync(fd, headerBuf, 0, headerSize, 16);
        const header = JSON.parse(headerBuf.toString("utf8"));
        const files = [];
        const walk = (node, prefix) => {
          if (!node || !node.files) return;
          for (const [name, entry] of Object.entries(node.files)) {
            if (name === "node_modules") {
              files.push({ path: `${prefix}${name}/`, type: "dir", skipped: true });
              continue;
            }
            const next = `${prefix}${name}`;
            if (entry.files) {
              walk(entry, `${next}/`);
            } else {
              files.push({ path: next, size: entry.size || 0 });
            }
          }
        };
        walk(header, "");
        return files;
      } catch {
        return [];
      } finally {
        fs.closeSync(fd);
      }
    }

    // Горячие клавиши разработчика GrabDotDeck:
    // - F12 / Ctrl+Shift+I: открыть или закрыть DevTools внутри grab.exe
    // - Ctrl+Shift+D: сохранить полный анонимизированный дамп UI в Desktop\grab-ui-dump\
    wc.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") {
        return;
      }
      let currentUrl = "";
      try {
        currentUrl = wc.getURL();
      } catch {
        return;
      }
      if (!isTargetUrl(currentUrl)) {
        return;
      }

      const isDevToolsKey =
        input.code === "F12" ||
        ((input.control || input.meta) && input.shift && input.code === "KeyI");
      if (isDevToolsKey) {
        event.preventDefault();
        wc.toggleDevTools();
        return;
      }

      if ((input.control || input.meta) && input.shift && input.code === "KeyD") {
        event.preventDefault();
        wc.executeJavaScript(
          "globalThis.GrabDotDeckUiSnapshot ? (globalThis.GrabDotDeckUiSnapshot.collectFullDump ? globalThis.GrabDotDeckUiSnapshot.collectFullDump() : globalThis.GrabDotDeckUiSnapshot.collectSnapshot()) : null",
          true
        )
          .then((dump) => {
            if (!dump) {
              return;
            }
            const outDir = path.join(app.getPath("desktop"), "grab-ui-dump");
            fs.mkdirSync(outDir, { recursive: true });

            const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
            const routeSlug = dump.routeSlug || "screen";
            const layoutName = `layout-${routeSlug}-${stamp}.json`;

            if (dump.themeTokens) {
              fs.writeFileSync(
                path.join(outDir, "theme-tokens.json"),
                JSON.stringify(dump.themeTokens, null, 2),
                "utf8"
              );
            }
            if (typeof dump.stylesCss === "string" && dump.stylesCss.length > 0) {
              fs.writeFileSync(path.join(outDir, "styles.css"), dump.stylesCss, "utf8");
            }
            if (dump.selectors) {
              fs.writeFileSync(
                path.join(outDir, "selectors.json"),
                JSON.stringify(dump.selectors, null, 2),
                "utf8"
              );
            }
            if (Array.isArray(dump.icons)) {
              fs.writeFileSync(
                path.join(outDir, "icons.json"),
                JSON.stringify(dump.icons, null, 2),
                "utf8"
              );
            }
            fs.writeFileSync(
              path.join(outDir, layoutName),
              JSON.stringify(
                {
                  schema: dump.schema,
                  capturedAt: dump.capturedAt,
                  pathname: dump.pathname,
                  viewport: dump.viewport,
                  title: dump.title,
                  domTree: dump.domTree || dump
                },
                null,
                2
              ),
              "utf8"
            );
            fs.writeFileSync(
              path.join(outDir, "desktop-shell.json"),
              JSON.stringify(
                {
                  grabVersion: app.getVersion(),
                  electronVersion: process.versions.electron || "",
                  chromeVersion: process.versions.chrome || "",
                  nodeVersion: process.versions.node || "",
                  platform: process.platform,
                  arch: process.arch,
                  asarFiles: fs.existsSync(ORIGINAL_ASAR) ? readAsarFileIndex(ORIGINAL_ASAR) : []
                },
                null,
                2
              ),
              "utf8"
            );
            fs.writeFileSync(
              path.join(outDir, "README.txt"),
              [
                "Полный анонимизированный дамп интерфейса grab. для GrabDotDeck.",
                "Не содержит cookies, токены, пароли, localStorage, email или личные плейлисты.",
                "Нажимайте Ctrl+Shift+D на разных экранах (Главная, Медиатека, Друзья, Текст, Очередь) —",
                "каждый снимок добавит отдельный layout-*.json в эту папку.",
                "Откройте DevTools в любой момент: F12 или Ctrl+Shift+I."
              ].join("\r\n"),
              "utf8"
            );

            const msg = `Дамп сохранён: Desktop\\grab-ui-dump (${layoutName})`;
            return wc.executeJavaScript(
              `if (globalThis.__GRABDOTDECK_SHOW_TOAST__) globalThis.__GRABDOTDECK_SHOW_TOAST__(${JSON.stringify(msg)});`,
              true
            );
          })
          .catch((err) => {
            console.warn("[GrabDotDeck/Loader] Full dump failed:", err.message);
          });
      }
    });

    wc.on("did-finish-load", () => {
      cssInjected = false;
      injectIfTarget();
    });

    wc.on("did-navigate-in-page", () => {
      injectIfTarget();
    });
  });
}

function startOriginalApp() {
  let originalMain = "src/main.js";
  const marker = safeReadJson(MARKER_PATH);
  if (marker && typeof marker.originalMain === "string" && marker.originalMain.trim()) {
    originalMain = marker.originalMain.trim();
  }

  if (!fs.existsSync(ORIGINAL_ASAR)) {
    throw new Error(`[GrabDotDeck/Loader] Original archive not found: ${ORIGINAL_ASAR}`);
  }

  require(path.join(ORIGINAL_ASAR, originalMain));
}

attachGrabDotDeckHooks();
startOriginalApp();
