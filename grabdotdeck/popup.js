(() => {
  "use strict";

  const shared = globalThis.GrabDotDeckShared;
  const themes = globalThis.GrabDotDeckThemes;
  const webext = globalThis.GrabDotDeckWebExt;

  const masterToggle = document.getElementById("master-toggle");
  const controlsBody = document.getElementById("controls-body");
  const permissionCard = document.getElementById("permission-card");
  const grantGithubBtn = document.getElementById("grant-github-btn");
  const openMarketBtn = document.getElementById("open-market-btn");
  const marketHint = document.getElementById("market-hint");
  const themeSelect = document.getElementById("theme-select");
  const themeDescription = document.getElementById("theme-description");
  const snippetsCount = document.getElementById("snippets-count");
  const customCssInput = document.getElementById("custom-css");
  const clearCssBtn = document.getElementById("clear-css-btn");
  const cssCount = document.getElementById("css-count");
  const policyWarning = document.getElementById("policy-warning");
  const pluginLyricsToggle = document.getElementById("plugin-lyrics-toggle");
  const lyricsSubcontrols = document.getElementById("lyrics-subcontrols");
  const profanityToggle = document.getElementById("toggle-profanity");
  const tosToggle = document.getElementById("toggle-tos");
  const exportBtn = document.getElementById("export-btn");
  const importBtn = document.getElementById("import-btn");
  const importFileInput = document.getElementById("import-file");
  const resetBtn = document.getElementById("reset-btn");
  const statusText = document.getElementById("status-text");

  const DEFAULT_STATUS = "Только локально · без телеметрии";
  let currentSettings = shared.cloneDefaults();
  let cssSaveTimer = null;
  let statusTimer = null;
  let resetConfirmTimer = null;
  let isConfirmingReset = false;

  function setStatus(message, tone = "neutral") {
    statusText.textContent = message;
    statusText.classList.remove("is-ok", "is-error");
    if (tone === "ok") {
      statusText.classList.add("is-ok");
    } else if (tone === "error") {
      statusText.classList.add("is-error");
    }

    if (statusTimer !== null) {
      clearTimeout(statusTimer);
    }
    if (message !== DEFAULT_STATUS) {
      statusTimer = setTimeout(() => {
        statusText.textContent = DEFAULT_STATUS;
        statusText.classList.remove("is-ok", "is-error");
        statusTimer = null;
      }, 2600);
    }
  }

  function showPolicyNotice(notice) {
    if (!policyWarning) {
      return;
    }
    if (!notice) {
      policyWarning.hidden = true;
      policyWarning.textContent = "";
      return;
    }
    policyWarning.hidden = false;
    policyWarning.textContent = notice;
  }

  function getAvailableThemes(settings) {
    const installed = (settings.github && settings.github.installedThemes) || [];
    return [
      ...themes.PRESETS.map((p) => ({
        id: p.id,
        label: p.label,
        description: p.description,
        isRemote: false
      })),
      ...installed.map((t) => ({
        id: t.id,
        label: `${t.label} (Market)`,
        description: t.description || `Установлено из GitHub (${t.author || "Market"}).`,
        isRemote: true
      }))
    ];
  }

  function populateThemes(settings) {
    const list = getAvailableThemes(settings);
    themeSelect.replaceChildren();
    for (const preset of list) {
      const option = document.createElement("option");
      option.value = preset.id;
      option.textContent = preset.label;
      themeSelect.appendChild(option);
    }
    return list;
  }

  function updateCssMeta() {
    const length = customCssInput.value.length;
    cssCount.textContent = `${length} / ${shared.MAX_CUSTOM_CSS_LENGTH}`;
    clearCssBtn.disabled = length === 0;
  }

  function render(settings) {
    currentSettings = shared.sanitizeSettings(settings);

    masterToggle.checked = currentSettings.enabled;
    controlsBody.classList.toggle("is-disabled", !currentSettings.enabled);

    const availableThemes = populateThemes(currentSettings);
    themeSelect.value = availableThemes.some((t) => t.id === currentSettings.theme)
      ? currentSettings.theme
      : "default";
    const selectedTheme = availableThemes.find((t) => t.id === themeSelect.value) || availableThemes[0];
    themeDescription.textContent = selectedTheme ? selectedTheme.description : "";

    const installedSnippets = Object.values(
      (currentSettings.github && currentSettings.github.installedSnippets) || {}
    );
    const activeSnippets = installedSnippets.filter((s) => s && s.enabled).length;
    snippetsCount.textContent = `${activeSnippets} / ${installedSnippets.length} сниппетов`;

    if (customCssInput.value !== currentSettings.customCss) {
      customCssInput.value = currentSettings.customCss;
    }
    updateCssMeta();

    const ls = currentSettings.plugins.lyrics_safety;
    pluginLyricsToggle.checked = ls.enabled;
    lyricsSubcontrols.classList.toggle("is-disabled", !ls.enabled);
    profanityToggle.checked = ls.profanity;
    tosToggle.checked = ls.tos;
  }

  function saveSettings(nextSettings, toastMessage = "Сохранено") {
    const clean = shared.sanitizeSettings(nextSettings);
    currentSettings = clean;
    if (!webext || !webext.hasStorage()) {
      setStatus("Хранилище недоступно", "error");
      return;
    }
    webext.storageSet({ [shared.STORAGE_KEY]: clean }).then((res) => {
      if (!res || !res.ok) {
        setStatus("Ошибка сохранения", "error");
        return;
      }
      if (toastMessage) {
        setStatus(toastMessage, "ok");
      }
    });
  }

  function saveCustomCss(rawCss, toastMessage) {
    const report = shared.sanitizeCssWithReport(rawCss, shared.MAX_CUSTOM_CSS_LENGTH);
    showPolicyNotice(report.policy && !report.policy.ok ? report.policy.notice : "");
    const next = { ...currentSettings, customCss: report.css };
    if (customCssInput.value !== report.css) {
      customCssInput.value = report.css;
      updateCssMeta();
    }
    saveSettings(
      next,
      report.policy && !report.policy.ok ? "Применено (часть правил заблокирована)" : toastMessage
    );
  }

  function resetConfirmState() {
    isConfirmingReset = false;
    resetBtn.textContent = "Сбросить всё";
    resetBtn.classList.remove("is-confirming");
    if (resetConfirmTimer !== null) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
  }

  function showMarketHint(text) {
    if (!marketHint) {
      return;
    }
    if (!text) {
      marketHint.hidden = true;
      marketHint.textContent = "";
      return;
    }
    marketHint.hidden = false;
    marketHint.textContent = text;
  }

  async function refreshHostPermissionUi() {
    if (!permissionCard || !webext || typeof webext.hasHostPermission !== "function") {
      if (permissionCard) {
        permissionCard.hidden = true;
      }
      return true;
    }
    const granted = await webext.hasHostPermission(webext.GITHUB_RAW_ORIGIN_PATTERN);
    permissionCard.hidden = granted;
    return granted;
  }

  async function handleGrantGithubPermission() {
    if (!webext || typeof webext.requestHostPermission !== "function") {
      return;
    }
    if (grantGithubBtn) {
      grantGithubBtn.disabled = true;
    }
    try {
      const granted = await webext.requestHostPermission(webext.GITHUB_RAW_ORIGIN_PATTERN);
      if (permissionCard) {
        permissionCard.hidden = granted;
      }
      setStatus(
        granted ? "Доступ к GitHub разрешён" : "Доступ к GitHub не выдан",
        granted ? "ok" : "error"
      );
    } finally {
      if (grantGithubBtn) {
        grantGithubBtn.disabled = false;
      }
    }
  }

  async function openInPageMarket() {
    showMarketHint("");
    if (!webext) {
      showMarketHint("Откройте grabdot.app и нажмите иконку GrabDotDeck в панели сайта (или Ctrl+Shift+G).");
      return;
    }

    const activeTab = await webext.queryActiveTab();
    if (!activeTab) {
      showMarketHint("Перейдите на вкладку grabdot.app, чтобы открыть встроенный Market поверх сайта.");
      setStatus("Откройте grabdot.app", "error");
      return;
    }
    if (typeof activeTab.url === "string" && activeTab.url && !webext.isGrabdotUrl(activeTab.url)) {
      showMarketHint("Перейдите на вкладку grabdot.app, чтобы открыть встроенный Market поверх сайта.");
      setStatus("Откройте grabdot.app", "error");
      return;
    }

    const sent = await webext.sendTabMessage(activeTab.id, {
      type: "grabdotdeck:openMarket",
      tab: "market"
    });
    if (sent && sent.ok) {
      setStatus("Market открыт на странице", "ok");
      try {
        window.close();
      } catch {
        // ignore if popup cannot close
      }
      return;
    }

    // Резервный сигнал через storage.local только если мы уверены, что вкладка — grabdot.app.
    if (webext.hasStorage() && webext.isGrabdotUrl(activeTab.url)) {
      await webext.storageSet({
        [webext.OPEN_MARKET_REQUEST_KEY]: {
          ts: Date.now(),
          tab: "market"
        }
      });
      setStatus("Команда отправлена на grabdot.app", "ok");
      try {
        window.close();
      } catch {
        // ignore
      }
      return;
    }

    showMarketHint("Откройте grabdot.app (или обновите вкладку) и нажмите Ctrl+Shift+G.");
  }

  function bindEvents() {
    if (grantGithubBtn) {
      grantGithubBtn.addEventListener("click", handleGrantGithubPermission);
    }
    if (openMarketBtn) {
      openMarketBtn.addEventListener("click", openInPageMarket);
    }

    masterToggle.addEventListener("change", () => {
      const next = { ...currentSettings, enabled: masterToggle.checked };
      render(next);
      saveSettings(next, next.enabled ? "GrabDotDeck включён" : "GrabDotDeck выключен");
    });

    themeSelect.addEventListener("change", () => {
      const next = { ...currentSettings, theme: themeSelect.value };
      render(next);
      saveSettings(next, "Тема применена");
    });

    customCssInput.addEventListener("input", () => {
      if (customCssInput.value.length > shared.MAX_CUSTOM_CSS_LENGTH) {
        customCssInput.value = customCssInput.value.slice(0, shared.MAX_CUSTOM_CSS_LENGTH);
      }
      updateCssMeta();

      if (cssSaveTimer !== null) {
        clearTimeout(cssSaveTimer);
      }
      cssSaveTimer = setTimeout(() => {
        cssSaveTimer = null;
        saveCustomCss(customCssInput.value, "CSS применён");
      }, 280);
    });

    customCssInput.addEventListener("blur", () => {
      if (cssSaveTimer !== null) {
        clearTimeout(cssSaveTimer);
        cssSaveTimer = null;
        saveCustomCss(customCssInput.value, "CSS сохранён");
      }
    });

    clearCssBtn.addEventListener("click", () => {
      if (cssSaveTimer !== null) {
        clearTimeout(cssSaveTimer);
        cssSaveTimer = null;
      }
      customCssInput.value = "";
      showPolicyNotice("");
      const next = { ...currentSettings, customCss: "" };
      render(next);
      saveSettings(next, "CSS очищен");
    });

    pluginLyricsToggle.addEventListener("change", () => {
      const next = {
        ...currentSettings,
        plugins: {
          ...currentSettings.plugins,
          lyrics_safety: {
            ...currentSettings.plugins.lyrics_safety,
            enabled: pluginLyricsToggle.checked
          }
        }
      };
      render(next);
      saveSettings(
        next,
        pluginLyricsToggle.checked ? "Lyrics Safety включён" : "Lyrics Safety выключен"
      );
    });

    profanityToggle.addEventListener("change", () => {
      const next = {
        ...currentSettings,
        plugins: {
          ...currentSettings.plugins,
          lyrics_safety: {
            ...currentSettings.plugins.lyrics_safety,
            profanity: profanityToggle.checked
          }
        }
      };
      render(next);
      saveSettings(next, "Сохранено");
    });

    tosToggle.addEventListener("change", () => {
      const next = {
        ...currentSettings,
        plugins: {
          ...currentSettings.plugins,
          lyrics_safety: {
            ...currentSettings.plugins.lyrics_safety,
            tos: tosToggle.checked
          }
        }
      };
      render(next);
      saveSettings(next, "Сохранено");
    });

    exportBtn.addEventListener("click", () => {
      try {
        const exportPayload = {
          app: "grabdotdeck",
          schemaVersion: 2,
          settings: shared.sanitizeSettings(currentSettings)
        };
        const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
          type: "application/json"
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "grabdotdeck-settings.json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Настройки экспортированы", "ok");
      } catch {
        setStatus("Не удалось экспортировать", "error");
      }
    });

    importBtn.addEventListener("click", () => {
      importFileInput.value = "";
      importFileInput.click();
    });

    importFileInput.addEventListener("change", async () => {
      const file = importFileInput.files && importFileInput.files[0];
      if (!file) {
        return;
      }
      if (file.size > 250 * 1024) {
        setStatus("Файл слишком большой", "error");
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const candidate =
          parsed && typeof parsed === "object" && parsed.settings && typeof parsed.settings === "object"
            ? parsed.settings
            : parsed;

        if (!shared.isValidImportPayload(candidate)) {
          setStatus("Неверный формат JSON", "error");
          return;
        }
        const cssReport =
          typeof candidate.customCss === "string"
            ? shared.sanitizeCssWithReport(candidate.customCss, shared.MAX_CUSTOM_CSS_LENGTH)
            : null;
        if (cssReport && cssReport.policy && !cssReport.policy.ok) {
          showPolicyNotice(cssReport.policy.notice);
        } else {
          showPolicyNotice("");
        }
        const clean = shared.sanitizeSettings(candidate);
        render(clean);
        saveSettings(clean, "Настройки импортированы");
      } catch {
        setStatus("Ошибка чтения JSON", "error");
      }
    });

    resetBtn.addEventListener("click", () => {
      if (!isConfirmingReset) {
        isConfirmingReset = true;
        resetBtn.textContent = "Точно сбросить?";
        resetBtn.classList.add("is-confirming");
        resetConfirmTimer = setTimeout(resetConfirmState, 3500);
        return;
      }

      if (cssSaveTimer !== null) {
        clearTimeout(cssSaveTimer);
        cssSaveTimer = null;
      }
      resetConfirmState();
      showPolicyNotice("");
      const defaults = shared.cloneDefaults();
      render(defaults);
      saveSettings(defaults, "Настройки сброшены");
    });

    if (webext && typeof webext.onStorageChanged === "function") {
      webext.onStorageChanged((changes, areaName) => {
        if (areaName === "local" && Object.prototype.hasOwnProperty.call(changes, shared.STORAGE_KEY)) {
          render(changes[shared.STORAGE_KEY].newValue);
        }
      });
    }
  }

  function init() {
    bindEvents();
    refreshHostPermissionUi();

    if (!webext || !webext.hasStorage()) {
      render(shared.cloneDefaults());
      return;
    }
    webext
      .storageGet(shared.STORAGE_KEY)
      .then((value) => {
        render(value);
      })
      .catch(() => {
        setStatus("Ошибка чтения хранилища", "error");
        render(shared.cloneDefaults());
      });
  }

  init();
})();
