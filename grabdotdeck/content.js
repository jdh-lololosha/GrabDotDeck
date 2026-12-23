(() => {
  "use strict";

  const shared = globalThis.GrabDotDeckShared;
  const themes = globalThis.GrabDotDeckThemes;
  const catalog = globalThis.GrabDotDeckCatalog;
  const pluginRegistry = globalThis.GrabDotDeckPlugins;
  const webext = globalThis.GrabDotDeckWebExt;

  if (!shared || !themes || !pluginRegistry) {
    console.warn("[GrabDotDeck] Core modules failed to load.");
    return;
  }

  const THEME_STYLE_ID = "grabdotdeck-theme-style";
  const SNIPPETS_STYLE_ID = "grabdotdeck-snippets-style";
  const CUSTOM_STYLE_ID = "grabdotdeck-custom-style";

  let currentSettings = shared.cloneDefaults();

  function getStyleParent() {
    return document.head || document.documentElement;
  }

  function setStyleElement(id, cssText) {
    const existing = document.getElementById(id);
    const trimmed = typeof cssText === "string" ? cssText.trim() : "";

    if (!trimmed) {
      if (existing) {
        existing.remove();
      }
      return;
    }

    if (existing) {
      if (existing.textContent !== trimmed) {
        existing.textContent = trimmed;
      }
      return;
    }

    const parent = getStyleParent();
    if (!parent) {
      return;
    }
    const styleEl = document.createElement("style");
    styleEl.id = id;
    styleEl.setAttribute("data-grabdotdeck", "1");
    styleEl.textContent = trimmed;
    parent.appendChild(styleEl);
  }

  function removeAllStyles() {
    setStyleElement(THEME_STYLE_ID, "");
    setStyleElement(SNIPPETS_STYLE_ID, "");
    setStyleElement(CUSTOM_STYLE_ID, "");
  }

  function resolveActiveThemeCss(settings) {
    const localPreset = themes.PRESETS.find((t) => t.id === settings.theme);
    if (localPreset) {
      return shared.sanitizeCss(localPreset.css, shared.MAX_REMOTE_CSS_LENGTH);
    }
    const installedThemes = (settings.github && settings.github.installedThemes) || [];
    const remoteTheme = installedThemes.find((t) => t && t.id === settings.theme);
    if (remoteTheme && typeof remoteTheme.css === "string") {
      const baseCss = shared.sanitizeCss(remoteTheme.css, shared.MAX_REMOTE_CSS_LENGTH);
      if (
        typeof shared.buildSchemaCssVars === "function" &&
        Array.isArray(remoteTheme.settingsSchema) &&
        remoteTheme.settingsSchema.length > 0
      ) {
        const varCss = shared.sanitizeCss(
          shared.buildSchemaCssVars(remoteTheme.settingsSchema, remoteTheme.settingValues),
          shared.MAX_REMOTE_CSS_LENGTH
        );
        return varCss ? `${baseCss}\n${varCss}` : baseCss;
      }
      return baseCss;
    }
    return "";
  }

  function resolveActiveSnippetsCss(settings) {
    const ghSnippets = (settings.github && settings.github.installedSnippets) || {};
    if (catalog && typeof catalog.getSnippetsCss === "function") {
      return shared.sanitizeCss(catalog.getSnippetsCss({}, ghSnippets), shared.MAX_REMOTE_CSS_LENGTH);
    }
    return "";
  }

  function applySettings(nextRawSettings) {
    currentSettings = shared.sanitizeSettings(nextRawSettings);

    if (!currentSettings.enabled) {
      document.documentElement.removeAttribute("data-grabdotdeck-enabled");
      document.documentElement.removeAttribute("data-grabdotdeck-theme");
      removeAllStyles();
      pluginRegistry.stopAll({ settings: currentSettings });
      return;
    }

    const themeCss = resolveActiveThemeCss(currentSettings);
    const snippetsCss = resolveActiveSnippetsCss(currentSettings);
    const customCss = shared.sanitizeCss(currentSettings.customCss, shared.MAX_CUSTOM_CSS_LENGTH);

    if (currentSettings.theme === "default" && !themeCss && !snippetsCss && !customCss) {
      document.documentElement.removeAttribute("data-grabdotdeck-theme");
    } else {
      document.documentElement.setAttribute("data-grabdotdeck-theme", currentSettings.theme);
    }
    document.documentElement.setAttribute("data-grabdotdeck-enabled", "1");

    setStyleElement(THEME_STYLE_ID, themeCss);
    setStyleElement(SNIPPETS_STYLE_ID, snippetsCss);
    setStyleElement(CUSTOM_STYLE_ID, customCss);

    pluginRegistry.sync(currentSettings, true, { settings: currentSettings });
  }

  function loadAndApply() {
    if (!webext || !webext.hasStorage()) {
      console.warn("[GrabDotDeck] Extension storage unavailable.");
      return;
    }
    webext
      .storageGet(shared.STORAGE_KEY)
      .then((value) => {
        applySettings(value);
      })
      .catch((err) => {
        console.warn("[GrabDotDeck] Storage read failed:", err && err.message ? err.message : err);
      });
  }

  if (webext && typeof webext.onStorageChanged === "function") {
    webext.onStorageChanged((changes, areaName) => {
      if (areaName !== "local") {
        return;
      }
      if (Object.prototype.hasOwnProperty.call(changes, shared.STORAGE_KEY)) {
        applySettings(changes[shared.STORAGE_KEY].newValue);
      }
    });
  }

  const ensureStylesPresent = () => {
    if (!currentSettings.enabled) {
      return;
    }
    setStyleElement(THEME_STYLE_ID, resolveActiveThemeCss(currentSettings));
    setStyleElement(SNIPPETS_STYLE_ID, resolveActiveSnippetsCss(currentSettings));
    setStyleElement(CUSTOM_STYLE_ID, shared.sanitizeCss(currentSettings.customCss, shared.MAX_CUSTOM_CSS_LENGTH));
    if (pluginRegistry.isRunning("lyrics_safety")) {
      const lyricsPlugin = pluginRegistry.getById("lyrics_safety");
      if (lyricsPlugin && typeof lyricsPlugin.update === "function") {
        lyricsPlugin.update(currentSettings.plugins.lyrics_safety, {
          settings: currentSettings,
          routeChanged: true
        });
      }
    }
  };
  window.addEventListener("popstate", ensureStylesPresent);
  window.addEventListener("hashchange", ensureStylesPresent);

  loadAndApply();
})();
