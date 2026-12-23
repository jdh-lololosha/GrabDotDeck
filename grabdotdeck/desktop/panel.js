(() => {
  "use strict";

  if (globalThis.__GRABDOTDECK_DESKTOP_LOADED__) {
    return;
  }
  globalThis.__GRABDOTDECK_DESKTOP_LOADED__ = true;

  const shared = globalThis.GrabDotDeckShared;
  const themes = globalThis.GrabDotDeckThemes;
  const catalog = globalThis.GrabDotDeckCatalog;
  const pluginRegistry = globalThis.GrabDotDeckPlugins;
  const snapshotApi = globalThis.GrabDotDeckUiSnapshot;
  const githubApi = globalThis.GrabDotDeckGitHub;
  const webext = globalThis.GrabDotDeckWebExt;

  if (!shared || !themes || !catalog || !pluginRegistry) {
    console.warn("[GrabDotDeck/Desktop] Core modules missing.");
    return;
  }

  const DESKTOP_STORAGE_KEY = "__grabdotdeck_settings_v1__";
  const THEME_STYLE_ID = "grabdotdeck-theme-style";
  const SNIPPETS_STYLE_ID = "grabdotdeck-snippets-style";
  const CUSTOM_STYLE_ID = "grabdotdeck-custom-style";
  const NAV_ITEM_ATTR = "data-grabdotdeck-nav-item";
  const CURRENT_VERSION = webext && typeof webext.getManifestVersion === "function"
    ? webext.getManifestVersion()
    : "0.7.0";
  const DEFAULT_STATUS = "Локальный режим · CSS-only Market · Respect Guard";

  const hasChromeStorage = Boolean(webext && webext.hasStorage());
  const hasRuntimeApi = Boolean(webext && webext.hasRuntime());

  let currentSettings = shared.cloneDefaults();
  let activeTab = "market";
  let marketFilter = "all";
  let searchQuery = "";
  let cssSaveTimer = null;
  let statusTimer = null;
  let resetConfirmTimer = null;
  let isConfirmingReset = false;
  let navObserver = null;
  let navInjectTimer = null;
  let dockOpen = false;
  let nativeSideBound = null;
  let dockResizeObserver = null;
  let dockObservedEl = null;
  let githubCatalog = null;
  let githubLoading = false;
  let githubBusyId = "";
  let githubUpdatingAll = false;
  let githubError = "";
  let githubNotice = "";
  let githubNotFound = false;
  let githubAutoLoadAttempted = false;
  let sourceDrawerOpen = false;
  let policyNotice = "";
  let hostPermMissing = false;
  let detailItem = null;
  const previewDataUrlCache = new Map();
  const previewInflight = new Map();
  const readmeCache = new Map();
  let lastOpenMarketTs = 0;

  function loadSettings(cb) {
    if (hasChromeStorage) {
      webext
        .storageGet(shared.STORAGE_KEY)
        .then((val) => {
          currentSettings = shared.sanitizeSettings(val);
          cb(currentSettings);
        })
        .catch(() => {
          currentSettings = shared.cloneDefaults();
          cb(currentSettings);
        });
      return;
    }
    try {
      const raw = localStorage.getItem(DESKTOP_STORAGE_KEY);
      currentSettings = shared.sanitizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
      currentSettings = shared.cloneDefaults();
    }
    cb(currentSettings);
  }

  function persistSettings(next) {
    const clean = shared.sanitizeSettings(next);
    currentSettings = clean;
    if (hasChromeStorage) {
      webext.storageSet({ [shared.STORAGE_KEY]: clean });
      return true;
    }
    try {
      localStorage.setItem(DESKTOP_STORAGE_KEY, JSON.stringify(clean));
      return true;
    } catch {
      return false;
    }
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
    const parent = document.head || document.documentElement;
    if (!parent) {
      return;
    }
    const styleEl = document.createElement("style");
    styleEl.id = id;
    styleEl.setAttribute("data-grabdotdeck", "1");
    styleEl.textContent = trimmed;
    parent.appendChild(styleEl);
  }

  function applySettings(nextRaw) {
    currentSettings = shared.sanitizeSettings(nextRaw);

    if (!currentSettings.enabled) {
      document.documentElement.removeAttribute("data-grabdotdeck-enabled");
      document.documentElement.removeAttribute("data-grabdotdeck-theme");
      setStyleElement(THEME_STYLE_ID, "");
      setStyleElement(SNIPPETS_STYLE_ID, "");
      setStyleElement(CUSTOM_STYLE_ID, "");
      pluginRegistry.stopAll({ settings: currentSettings });
      return;
    }

    const localPreset = themes.PRESETS.find((t) => t.id === currentSettings.theme);
    let themeCss = localPreset ? localPreset.css : "";
    if (!localPreset) {
      const ghThemes = (currentSettings.github && currentSettings.github.installedThemes) || [];
      const remoteTheme = ghThemes.find((t) => t && t.id === currentSettings.theme);
      themeCss = remoteTheme && typeof remoteTheme.css === "string" ? remoteTheme.css : "";
      if (
        remoteTheme &&
        typeof shared.buildSchemaCssVars === "function" &&
        Array.isArray(remoteTheme.settingsSchema) &&
        remoteTheme.settingsSchema.length > 0
      ) {
        const varCss = shared.buildSchemaCssVars(remoteTheme.settingsSchema, remoteTheme.settingValues);
        if (varCss) {
          themeCss = `${themeCss}\n${varCss}`;
        }
      }
    }
    themeCss = shared.sanitizeCss(themeCss, shared.MAX_REMOTE_CSS_LENGTH);

    const ghSnippets = (currentSettings.github && currentSettings.github.installedSnippets) || {};
    const snippetsCss = shared.sanitizeCss(
      catalog.getSnippetsCss({}, ghSnippets),
      shared.MAX_REMOTE_CSS_LENGTH
    );
    const customCss = shared.sanitizeCss(currentSettings.customCss, shared.MAX_CUSTOM_CSS_LENGTH);

    document.documentElement.setAttribute("data-grabdotdeck-enabled", "1");
    if (currentSettings.theme === "default" && !themeCss && !snippetsCss && !customCss) {
      document.documentElement.removeAttribute("data-grabdotdeck-theme");
    } else {
      document.documentElement.setAttribute("data-grabdotdeck-theme", currentSettings.theme);
    }

    setStyleElement(THEME_STYLE_ID, themeCss);
    setStyleElement(SNIPPETS_STYLE_ID, snippetsCss);
    setStyleElement(CUSTOM_STYLE_ID, customCss);
    pluginRegistry.sync(currentSettings, true, { settings: currentSettings });
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "className") {
          node.className = v;
        } else if (k === "textContent") {
          node.textContent = v;
        } else if (k === "checked" || k === "disabled" || k === "hidden" || k === "spellcheck") {
          node[k] = Boolean(v);
        } else if (v !== undefined && v !== null && v !== "") {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child) {
          node.appendChild(child);
        }
      }
    }
    return node;
  }

  function createMarketIcon(size = 20) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const rects = [
      { x: 3.5, y: 3.5, w: 7, h: 7, r: 2 },
      { x: 13.5, y: 3.5, w: 7, h: 7, r: 2 },
      { x: 3.5, y: 13.5, w: 7, h: 7, r: 2 },
      { x: 13.5, y: 13.5, w: 7, h: 7, r: 3.5 }
    ];
    for (const cfg of rects) {
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(cfg.x));
      rect.setAttribute("y", String(cfg.y));
      rect.setAttribute("width", String(cfg.w));
      rect.setAttribute("height", String(cfg.h));
      rect.setAttribute("rx", String(cfg.r));
      svg.appendChild(rect);
    }
    return svg;
  }

  function buildSwitch(title, checked, onChange) {
    const input = el("input", { type: "checkbox", checked });
    input.addEventListener("change", () => onChange(input.checked));
    const label = el("label", { className: "switch", title }, [
      input,
      el("span", { className: "switch-track" })
    ]);
    return { label, input };
  }

  function downloadJsonFile(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getGrabPanels() {
    const leftRail = document.querySelector("aside[data-desk-side]");
    const leftNav = leftRail
      ? leftRail.querySelector(":scope > nav") || leftRail.querySelector("nav")
      : document.querySelector("aside nav");
    const rightPanel = document.querySelector("aside[data-desk-panel]");
    const centerWall = document.querySelector("div[data-desk-wall]");
    return { leftRail, leftNav, rightPanel, centerWall };
  }

  function createNativeRailButton(navContainer, onClick, onHover) {
    const sample = navContainer.querySelector("button");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute(NAV_ITEM_ATTR, "1");
    btn.setAttribute("aria-label", "GrabDotDeck — Market и настройки");

    if (sample && typeof sample.className === "string" && sample.className.trim()) {
      btn.className = sample.className;
    }

    btn.style.position = "relative";
    btn.style.display = "grid";
    btn.style.placeItems = "center";
    btn.style.width = "48px";
    btn.style.height = "48px";
    btn.style.margin = "0 auto";
    btn.style.borderRadius = "10px";
    btn.style.border = "none";
    btn.style.cursor = "pointer";
    btn.style.background = "transparent";
    btn.style.color = "rgb(var(--ink-rgb, 243 217 196) / 0.72)";
    btn.style.transition = "transform 160ms ease, background-color 160ms ease, color 160ms ease";

    btn.appendChild(createMarketIcon(22));

    btn.addEventListener("mouseenter", () => {
      if (!btn.hasAttribute("data-grabdotdeck-active")) {
        btn.style.background = "rgb(var(--milk-rgb, 56 38 29) / 0.45)";
        btn.style.color = "var(--color-ink, #f3d9c4)";
        btn.style.transform = "scale(1.05)";
      }
      onHover(btn, true);
    });
    btn.addEventListener("mouseleave", () => {
      if (!btn.hasAttribute("data-grabdotdeck-active")) {
        btn.style.background = "transparent";
        btn.style.color = "rgb(var(--ink-rgb, 243 217 196) / 0.72)";
        btn.style.transform = "scale(1)";
      }
      onHover(btn, false);
    });
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });

    return btn;
  }

  function loadPanelCss(styleEl) {
    if (typeof globalThis.__GRABDOTDECK_PANEL_CSS__ === "string" && globalThis.__GRABDOTDECK_PANEL_CSS__.trim()) {
      styleEl.textContent = globalThis.__GRABDOTDECK_PANEL_CSS__;
      return;
    }
    if (hasRuntimeApi) {
      fetch(webext.getURL("desktop/panel.css"))
        .then((res) => (res.ok ? res.text() : ""))
        .then((css) => {
          if (css) {
            styleEl.textContent = css;
          }
        })
        .catch(() => {
          // ignore css load errors
        });
    }
  }

  function mountUi() {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", mountUi, { once: true });
      return;
    }

    const host = el("div", { "data-grabdotdeck-ui": "1" });
    const shadow = host.attachShadow({ mode: "closed" });

    const styleEl = document.createElement("style");
    loadPanelCss(styleEl);
    shadow.appendChild(styleEl);

    const fab = el("button", {
      type: "button",
      className: "fab",
      title: "Открыть GrabDotDeck Market (Ctrl+Shift+G)",
      hidden: true
    }, [
      el("span", { className: "fab-dot", "aria-hidden": "true" }),
      el("span", { textContent: "GrabDotDeck" })
    ]);

    const railTip = el("div", { className: "rail-tip", hidden: true, textContent: "GrabDotDeck" });
    const marketDock = el("section", {
      className: "market-dock",
      hidden: true,
      role: "dialog",
      "aria-label": "GrabDotDeck Market"
    });

    const detailOverlay = el("div", { className: "detail-overlay", hidden: true });
    const detailCard = el("div", { className: "detail-card" });
    detailOverlay.appendChild(detailCard);

    function updateRailTip(btn, visible) {
      if (!visible || !btn) {
        railTip.hidden = true;
        return;
      }
      const r = btn.getBoundingClientRect();
      railTip.style.left = `${Math.round(r.right + 12)}px`;
      railTip.style.top = `${Math.round(r.top + r.height / 2 - 15)}px`;
      railTip.hidden = false;
    }

    function bindDockResizeObserver(targetEl) {
      if (typeof ResizeObserver !== "function" || !targetEl || dockObservedEl === targetEl) {
        return;
      }
      if (dockResizeObserver) {
        dockResizeObserver.disconnect();
      }
      dockObservedEl = targetEl;
      dockResizeObserver = new ResizeObserver(() => {
        if (dockOpen) {
          positionDock();
        }
      });
      dockResizeObserver.observe(targetEl);
    }

    function positionDock() {
      const expandForMarket = activeTab === "market";
      marketDock.classList.toggle("is-market-wide", expandForMarket);

      if (expandForMarket) {
        // Просторный Spicetify-style Market поверх grabdot.app без открытия отдельной вкладки.
        marketDock.classList.add("is-modal");
        return;
      }

      const { leftRail, rightPanel, centerWall } = getGrabPanels();
      if (centerWall) {
        const cr = centerWall.getBoundingClientRect();
        if (cr.width > 220 && cr.height > 180) {
          marketDock.classList.remove("is-modal");
          marketDock.style.top = `${Math.max(0, Math.round(cr.top))}px`;
          marketDock.style.left = `${Math.max(0, Math.round(cr.left))}px`;
          marketDock.style.right = `${Math.max(0, Math.round(window.innerWidth - cr.right))}px`;
          marketDock.style.bottom = `${Math.max(0, Math.round(window.innerHeight - cr.bottom))}px`;
          bindDockResizeObserver(centerWall);
          return;
        }
      }

      if (!leftRail) {
        marketDock.classList.add("is-modal");
        return;
      }
      marketDock.classList.remove("is-modal");
      bindDockResizeObserver(leftRail);

      const lr = leftRail.getBoundingClientRect();
      const gap = 12;
      let right = 16;
      if (rightPanel) {
        const rr = rightPanel.getBoundingClientRect();
        if (rr.width > 40 && rr.left > lr.right + 300) {
          right = Math.round(window.innerWidth - rr.left + gap);
        }
      }

      marketDock.style.top = `${Math.max(12, Math.round(lr.top))}px`;
      marketDock.style.left = `${Math.round(lr.right + gap)}px`;
      marketDock.style.right = `${right}px`;
      marketDock.style.bottom = `${Math.max(12, Math.round(window.innerHeight - lr.bottom))}px`;
    }

    const searchInput = el("input", {
      type: "search",
      className: "search",
      placeholder: "Поиск в Market…"
    });

    const masterSwitch = buildSwitch("Включить или выключить GrabDotDeck", true, (checked) => {
      const next = { ...currentSettings, enabled: checked };
      persistSettings(next);
      applySettings(next);
      syncChromeState();
      setStatus(checked ? "GrabDotDeck включён" : "GrabDotDeck выключен", "ok");
    });

    const closeBtn = el("button", {
      type: "button",
      className: "icon-btn",
      title: "Вернуться в grab. (Esc)",
      "aria-label": "Закрыть GrabDotDeck",
      textContent: "×"
    });

    const header = el("header", { className: "header" }, [
      el("div", { className: "brand" }, [
        el("span", { className: "brand-mark", "aria-hidden": "true" }, [createMarketIcon(19)]),
        el("div", null, [
          el("h2", { className: "brand-title", textContent: `GrabDotDeck v${CURRENT_VERSION}` }),
          el("p", { className: "brand-sub", textContent: "GitHub CSS-only Market · Respect Guard" })
        ])
      ]),
      el("div", { className: "header-controls" }, [
        searchInput,
        el("div", { className: "master-pill" }, [
          el("span", { textContent: "Активно" }),
          masterSwitch.label
        ]),
        closeBtn
      ])
    ]);

    const TAB_DEFS = [
      { id: "market", label: "Market" },
      { id: "css", label: "Свой CSS" },
      { id: "settings", label: "Настройки" }
    ];

    const tabButtons = new Map();
    const tabsBar = el("nav", { className: "tabs", "aria-label": "Разделы GrabDotDeck" });
    for (const def of TAB_DEFS) {
      const btn = el("button", { type: "button", className: "tab", textContent: def.label });
      btn.addEventListener("click", () => {
        activeTab = def.id;
        if (dockOpen) {
          positionDock();
        }
        renderContent();
      });
      tabButtons.set(def.id, btn);
      tabsBar.appendChild(btn);
    }

    const content = el("div", { className: "content" });
    const statusText = el("span", { className: "status", textContent: DEFAULT_STATUS });
    const footer = el("footer", { className: "footer" }, [
      statusText,
      el("span", { textContent: "Ctrl+Shift+G / F9 — открыть · Esc — закрыть" })
    ]);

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
        }, 2800);
      }
    }

    function matchesSearch(haystack) {
      const q = searchQuery.trim().toLowerCase();
      return !q || haystack.toLowerCase().includes(q);
    }

    function requestPreviewDataUrl(safeUrl) {
      if (!safeUrl || !webext || typeof webext.sendMessage !== "function") {
        return Promise.resolve(null);
      }
      if (previewDataUrlCache.has(safeUrl)) {
        return Promise.resolve(previewDataUrlCache.get(safeUrl));
      }
      if (previewInflight.has(safeUrl)) {
        return previewInflight.get(safeUrl);
      }
      const promise = webext
        .sendMessage({ type: "grabdotdeck:fetchPreviewImage", url: safeUrl })
        .then((res) => {
          previewInflight.delete(safeUrl);
          if (res && res.ok && typeof res.dataUrl === "string" && res.dataUrl.startsWith("data:image/")) {
            previewDataUrlCache.set(safeUrl, res.dataUrl);
            return res.dataUrl;
          }
          if (res && res.code === "HOST_PERMISSION_MISSING") {
            hostPermMissing = true;
          }
          previewDataUrlCache.set(safeUrl, "");
          return "";
        })
        .catch(() => {
          previewInflight.delete(safeUrl);
          previewDataUrlCache.set(safeUrl, "");
          return "";
        });
      previewInflight.set(safeUrl, promise);
      return promise;
    }

    function buildPreviewEl(item) {
      const colors = Array.isArray(item.swatches) && item.swatches.length ? item.swatches : ["#1a1d24", "#262b35", "#6ee7b7"];
      const makeFallback = () => {
        const fb = el("div", { className: "preview-fallback" });
        fb.style.background = `linear-gradient(135deg, ${colors[0]} 0%, ${colors[1] || colors[0]} 60%, ${colors[2] || "#6ee7b7"} 100%)`;
        for (const c of colors.slice(0, 4)) {
          const sw = el("span", { className: "swatch" });
          sw.style.backgroundColor = c;
          fb.appendChild(sw);
        }
        return fb;
      };

      const slot = makeFallback();
      const safeUrl = item.previewImageUrl || "";
      if (!safeUrl) {
        return slot;
      }

      const mountImg = (dataUrl) => {
        if (!dataUrl) {
          return;
        }
        const img = el("img", {
          className: "preview-img",
          src: dataUrl,
          alt: `Превью: ${item.label || item.name}`
        });
        img.addEventListener("error", () => {
          slot.replaceChildren(makeFallback());
          slot.style.padding = "";
        });
        slot.style.padding = "0";
        slot.style.background = "transparent";
        slot.replaceChildren(img);
      };

      if (previewDataUrlCache.has(safeUrl)) {
        const cached = previewDataUrlCache.get(safeUrl);
        if (cached) {
          mountImg(cached);
        }
        return slot;
      }

      requestPreviewDataUrl(safeUrl).then((dataUrl) => {
        if (dataUrl && slot.isConnected) {
          mountImg(dataUrl);
        }
      });
      return slot;
    }

    function appendInlineMarkdown(parent, line) {
      const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
      let last = 0;
      let match;
      while ((match = pattern.exec(line)) !== null) {
        if (match.index > last) {
          parent.appendChild(document.createTextNode(line.slice(last, match.index)));
        }
        const token = match[0];
        if (token.startsWith("`") && token.endsWith("`")) {
          parent.appendChild(el("code", { textContent: token.slice(1, -1) }));
        } else if (token.startsWith("**") && token.endsWith("**")) {
          parent.appendChild(el("strong", { textContent: token.slice(2, -2) }));
        }
        last = match.index + token.length;
      }
      if (last < line.length) {
        parent.appendChild(document.createTextNode(line.slice(last)));
      }
    }

    function renderSafeMarkdown(container, markdownText) {
      container.replaceChildren();
      const lines = String(markdownText || "").replace(/\r\n/g, "\n").split("\n");
      let inCode = false;
      let codeBuf = [];
      let listEl = null;

      const flushList = () => {
        if (listEl) {
          container.appendChild(listEl);
          listEl = null;
        }
      };

      for (const rawLine of lines) {
        if (rawLine.trim().startsWith("```")) {
          flushList();
          if (inCode) {
            container.appendChild(el("pre", null, [el("code", { textContent: codeBuf.join("\n") })]));
            codeBuf = [];
            inCode = false;
          } else {
            inCode = true;
          }
          continue;
        }
        if (inCode) {
          codeBuf.push(rawLine);
          continue;
        }
        const line = rawLine.trim();
        if (!line) {
          flushList();
          continue;
        }
        if (line.startsWith("### ")) {
          flushList();
          container.appendChild(el("h4", { textContent: line.slice(4) }));
        } else if (line.startsWith("## ") || line.startsWith("# ")) {
          flushList();
          container.appendChild(el("h3", { textContent: line.replace(/^#+\s+/, "") }));
        } else if (/^[-*]\s+/.test(line)) {
          if (!listEl) {
            listEl = el("ul");
          }
          const li = el("li");
          appendInlineMarkdown(li, line.replace(/^[-*]\s+/, ""));
          listEl.appendChild(li);
        } else {
          flushList();
          const p = el("p");
          appendInlineMarkdown(p, line);
          container.appendChild(p);
        }
      }
      flushList();
      if (inCode && codeBuf.length) {
        container.appendChild(el("pre", null, [el("code", { textContent: codeBuf.join("\n") })]));
      }
    }

    function getMarketItems() {
      const ghState = currentSettings.github || {};
      const themeMap = new Map();
      for (const t of ghState.installedThemes || []) {
        themeMap.set(t.id, t);
      }
      const snipMap = ghState.installedSnippets || {};
      const dictMap = ghState.installedDictionaries || {};
      const seen = new Set();
      const out = [];

      const withUpdateFlag = (entry) => {
        if (!entry || !entry.installedItem || !entry.fromCatalog || entry.kind === "builtin") {
          return { ...entry, hasUpdate: false };
        }
        const hasUpdate = Boolean(
          githubApi &&
            typeof githubApi.isUpdateAvailable === "function" &&
            githubApi.isUpdateAvailable(entry.installedItem.version, entry.version)
        );
        return { ...entry, hasUpdate };
      };

      if (githubCatalog) {
        for (const t of githubCatalog.themes || []) {
          seen.add(t.id);
          out.push(withUpdateFlag({ ...t, kind: "theme", installedItem: themeMap.get(t.id) || null, fromCatalog: true }));
        }
        for (const s of githubCatalog.snippets || []) {
          seen.add(s.id);
          out.push(withUpdateFlag({ ...s, kind: "snippet", installedItem: snipMap[s.id] || null, fromCatalog: true }));
        }
        for (const d of githubCatalog.dictionaries || []) {
          seen.add(d.id);
          out.push(withUpdateFlag({ ...d, kind: "dictionary", installedItem: dictMap[d.id] || null, fromCatalog: true }));
        }
      }
      for (const t of themeMap.values()) {
        if (!seen.has(t.id)) {
          const source = t.sourceRepo && githubApi ? { owner: t.sourceRepo.split("/")[0], repo: t.sourceRepo.split("/")[1], branch: t.sourceBranch || "main" } : null;
          out.push({
            ...t,
            kind: "theme",
            name: t.label,
            previewImageUrl: source && t.previewImage ? githubApi.buildSafePreviewUrl(source, t.previewImage) : "",
            sourceUrl: source && t.cssPath ? githubApi.buildGithubBlobUrl(source, t.cssPath, [".css"]) : "",
            installedItem: t,
            fromCatalog: false,
            hasUpdate: false
          });
        }
      }
      for (const s of Object.values(snipMap)) {
        if (!seen.has(s.id)) {
          const source = s.sourceRepo && githubApi ? { owner: s.sourceRepo.split("/")[0], repo: s.sourceRepo.split("/")[1], branch: s.sourceBranch || "main" } : null;
          out.push({
            ...s,
            kind: "snippet",
            label: s.name,
            previewImageUrl: source && s.previewImage ? githubApi.buildSafePreviewUrl(source, s.previewImage) : "",
            sourceUrl: source && s.cssPath ? githubApi.buildGithubBlobUrl(source, s.cssPath, [".css"]) : "",
            installedItem: s,
            fromCatalog: false,
            hasUpdate: false
          });
        }
      }
      for (const d of Object.values(dictMap)) {
        if (!seen.has(d.id)) {
          const source = d.sourceRepo && githubApi ? { owner: d.sourceRepo.split("/")[0], repo: d.sourceRepo.split("/")[1], branch: d.sourceBranch || "main" } : null;
          out.push({
            ...d,
            kind: "dictionary",
            label: d.name,
            sourceUrl: source && d.jsonPath ? githubApi.buildGithubBlobUrl(source, d.jsonPath, [".json"]) : "",
            installedItem: d,
            fromCatalog: false,
            hasUpdate: false
          });
        }
      }

      // Опциональные встроенные утилиты отображаются как неустановленные карточки внутри Market.
      for (const p of catalog.PLUGINS || []) {
        const pluginState = (currentSettings.plugins && currentSettings.plugins[p.id]) || { enabled: false };
        const isInstalled = Boolean(pluginState.enabled);
        out.push({
          ...p,
          kind: "builtin",
          label: p.name,
          builtInSafe: true,
          installedItem: isInstalled ? { ...pluginState, enabled: true } : null,
          fromCatalog: true,
          hasUpdate: false
        });
      }

      return out;
    }

    function updateItemSettingValue(item, key, nextValue) {
      const ghState = currentSettings.github || {};
      const schema =
        (item.installedItem && Array.isArray(item.installedItem.settingsSchema) && item.installedItem.settingsSchema.length
          ? item.installedItem.settingsSchema
          : item.settingsSchema) || [];
      const prevVals = (item.installedItem && item.installedItem.settingValues) || {};
      const cleanVals = shared.sanitizeSettingValues(schema, { ...prevVals, [key]: nextValue });

      if (item.kind === "theme") {
        const nextThemes = (ghState.installedThemes || []).map((t) =>
          t.id === item.id ? { ...t, settingsSchema: schema, settingValues: cleanVals } : t
        );
        const next = { ...currentSettings, github: { ...ghState, installedThemes: nextThemes } };
        persistSettings(next);
        applySettings(next);
      } else if (item.kind === "snippet") {
        const existing = (ghState.installedSnippets || {})[item.id];
        if (!existing) return;
        const next = {
          ...currentSettings,
          github: {
            ...ghState,
            installedSnippets: {
              ...(ghState.installedSnippets || {}),
              [item.id]: { ...existing, settingsSchema: schema, settingValues: cleanVals }
            }
          }
        };
        persistSettings(next);
        applySettings(next);
      }
      setStatus("Настройки применены", "ok");
    }

    function resetItemSettingValues(item) {
      const ghState = currentSettings.github || {};
      const schema =
        (item.installedItem && Array.isArray(item.installedItem.settingsSchema) && item.installedItem.settingsSchema.length
          ? item.installedItem.settingsSchema
          : item.settingsSchema) || [];
      const defaults = shared.sanitizeSettingValues(schema, {});
      if (item.kind === "theme") {
        const nextThemes = (ghState.installedThemes || []).map((t) =>
          t.id === item.id ? { ...t, settingsSchema: schema, settingValues: defaults } : t
        );
        const next = { ...currentSettings, github: { ...ghState, installedThemes: nextThemes } };
        persistSettings(next);
        applySettings(next);
      } else if (item.kind === "snippet") {
        const existing = (ghState.installedSnippets || {})[item.id];
        if (!existing) return;
        const next = {
          ...currentSettings,
          github: {
            ...ghState,
            installedSnippets: {
              ...(ghState.installedSnippets || {}),
              [item.id]: { ...existing, settingsSchema: schema, settingValues: defaults }
            }
          }
        };
        persistSettings(next);
        applySettings(next);
      }
      setStatus("Параметры сброшены", "ok");
    }

    function buildSchemaControls(item, compact, onAfterChange) {
      const installed = item.installedItem;
      if (!installed || (item.kind !== "theme" && item.kind !== "snippet")) {
        return null;
      }
      const rawSchema =
        Array.isArray(installed.settingsSchema) && installed.settingsSchema.length
          ? installed.settingsSchema
          : item.settingsSchema;
      const schema = shared.sanitizeSettingsSchema(rawSchema);
      if (!schema.length) {
        return null;
      }
      const values = shared.sanitizeSettingValues(schema, installed.settingValues);
      const wrap = el("div", { className: `schema-box${compact ? " is-compact" : ""}` });

      const resetBtn = el("button", {
        type: "button",
        className: "schema-reset-btn",
        textContent: "Сброс"
      });
      resetBtn.addEventListener("click", () => {
        resetItemSettingValues(item);
        if (onAfterChange) onAfterChange();
      });

      wrap.appendChild(
        el("div", { className: "schema-head" }, [
          el("span", { textContent: "Параметры темы" }),
          resetBtn
        ])
      );

      for (const field of schema) {
        const row = el("div", { className: "schema-row" });
        const label = el("label", { className: "schema-label", textContent: field.label });
        row.appendChild(label);

        if (field.type === "color") {
          const input = el("input", { type: "color", className: "schema-color" });
          input.value = values[field.key] || field.default;
          const valSpan = el("span", { className: "schema-val", textContent: input.value });
          input.addEventListener("input", () => {
            valSpan.textContent = input.value;
            updateItemSettingValue(item, field.key, input.value);
          });
          row.appendChild(el("div", { className: "schema-control" }, [valSpan, input]));
        } else if (field.type === "range") {
          const input = el("input", {
            type: "range",
            className: "schema-range",
            min: String(field.min),
            max: String(field.max),
            step: String(field.step)
          });
          input.value = String(values[field.key]);
          const valSpan = el("span", {
            className: "schema-val",
            textContent: `${input.value}${field.unit || ""}`
          });
          input.addEventListener("input", () => {
            valSpan.textContent = `${input.value}${field.unit || ""}`;
            updateItemSettingValue(item, field.key, Number(input.value));
          });
          row.appendChild(el("div", { className: "schema-control" }, [input, valSpan]));
        } else if (field.type === "toggle") {
          const sw = buildSwitch(field.label, Boolean(values[field.key]), (checked) => {
            updateItemSettingValue(item, field.key, checked);
            if (onAfterChange) onAfterChange();
          });
          row.appendChild(sw.label);
        } else if (field.type === "select") {
          const sel = el("select", { className: "schema-select" });
          for (const opt of field.options || []) {
            const optEl = el("option", { value: opt.value, textContent: opt.label });
            if (opt.value === values[field.key]) {
              optEl.selected = true;
            }
            sel.appendChild(optEl);
          }
          sel.addEventListener("change", () => {
            updateItemSettingValue(item, field.key, sel.value);
            if (onAfterChange) onAfterChange();
          });
          row.appendChild(sel);
        }
        wrap.appendChild(row);
      }
      return wrap;
    }

    async function applyInstallOrUpdate(item, isUpdate) {
      const isDemoCatalog = Boolean(githubCatalog && githubCatalog.isDemo);
      if (!githubCatalog || !githubApi || (!githubCatalog.source && !isDemoCatalog)) {
        throw new Error("Каталог не загружен.");
      }
      const ghState = currentSettings.github || shared.cloneDefaults().github;
      const sourceRepo = githubCatalog.source ? githubCatalog.source.slug : "";
      const sourceBranch = githubCatalog.source ? githubCatalog.source.branch : "main";

      if (item.kind === "dictionary") {
        const payload = await githubApi.fetchDictionaryForEntry(
          githubCatalog.source,
          item,
          { isDemo: isDemoCatalog }
        );
        const prev = (ghState.installedDictionaries || {})[item.id];
        const valid = shared.sanitizeRemoteDictionary({
          ...item,
          words: payload.words,
          matchMode: payload.matchMode || item.matchMode,
          category: payload.category || item.category,
          version: payload.version || item.version,
          enabled: isUpdate && prev ? Boolean(prev.enabled) : true,
          sourceRepo,
          sourceBranch
        });
        if (!valid) {
          throw new Error("Словарь не прошёл проверку безопасности.");
        }
        const next = {
          ...currentSettings,
          github: {
            ...ghState,
            installedDictionaries: { ...(ghState.installedDictionaries || {}), [valid.id]: valid }
          }
        };
        persistSettings(next);
        applySettings(next);
        return `Словарь «${valid.name}» ${isUpdate ? "обновлён" : "установлен"} (${valid.wordCount} сл.)`;
      }

      const report = await githubApi.fetchCssWithReportForEntry(
        githubCatalog.source,
        item,
        { isDemo: isDemoCatalog }
      );
      if (report.policy && !report.policy.ok) {
        policyNotice = report.policy.notice;
      }

      if (item.kind === "theme") {
        const prev = (ghState.installedThemes || []).find((t) => t.id === item.id);
        const valid = shared.sanitizeRemoteTheme({
          ...item,
          css: report.css,
          sourceRepo,
          sourceBranch,
          settingsSchema: item.settingsSchema,
          settingValues: isUpdate && prev ? prev.settingValues : undefined,
          policyStatus: report.policy.ok ? "passed" : "filtered",
          policyBlockedCount: report.policy.violations.length
        });
        if (!valid) {
          throw new Error("CSS темы не прошёл проверку.");
        }
        const next = {
          ...currentSettings,
          theme: isUpdate ? currentSettings.theme : valid.id,
          github: {
            ...ghState,
            installedThemes: [...(ghState.installedThemes || []).filter((t) => t.id !== valid.id), valid]
          }
        };
        persistSettings(next);
        applySettings(next);
        return `Тема «${valid.label}» ${isUpdate ? "обновлена до v" + valid.version : "установлена"}`;
      }

      const prev = (ghState.installedSnippets || {})[item.id];
      const valid = shared.sanitizeRemoteSnippet({
        ...item,
        css: report.css,
        enabled: isUpdate && prev ? Boolean(prev.enabled) : true,
        sourceRepo,
        sourceBranch,
        settingsSchema: item.settingsSchema,
        settingValues: isUpdate && prev ? prev.settingValues : undefined,
        policyStatus: report.policy.ok ? "passed" : "filtered",
        policyBlockedCount: report.policy.violations.length
      });
      if (!valid) {
        throw new Error("CSS сниппета не прошёл проверку.");
      }
      const next = {
        ...currentSettings,
        github: {
          ...ghState,
          installedSnippets: { ...(ghState.installedSnippets || {}), [valid.id]: valid }
        }
      };
      persistSettings(next);
      applySettings(next);
      return `Сниппет «${valid.name}» ${isUpdate ? "обновлён до v" + valid.version : "установлен"}`;
    }

    async function updateAllMarketItems() {
      const outdated = getMarketItems().filter((i) => i.hasUpdate);
      if (!outdated.length || githubUpdatingAll) {
        return;
      }
      githubUpdatingAll = true;
      githubError = "";
      policyNotice = "";
      renderContent();
      let updatedCount = 0;
      const errors = [];
      try {
        for (const item of outdated) {
          try {
            await applyInstallOrUpdate(item, true);
            updatedCount += 1;
          } catch (err) {
            errors.push(`${item.label || item.name}: ${err && err.message ? err.message : "ошибка"}`);
          }
        }
        if (updatedCount > 0) {
          githubNotice = `Обновлено элементов: ${updatedCount}.`;
          setStatus(`Обновлено: ${updatedCount}`, "ok");
        }
        if (errors.length) {
          githubError = errors.join(" · ");
        }
      } finally {
        githubUpdatingAll = false;
        renderContent();
      }
    }

    function formatLyricsDiagnosticsText(isEnabled) {
      if (!isEnabled) {
        return { text: "Выключено", state: "off" };
      }
      const lsApi = globalThis.GrabDotDeckLyricsSafety;
      if (!lsApi || typeof lsApi.getDiagnostics !== "function") {
        return { text: "Активно • Диагностика недоступна", state: "warn" };
      }
      const s = lsApi.getDiagnostics();
      if (!s.active) {
        return { text: "Активно • Ожидание запуска…", state: "warn" };
      }
      if (!s.rootFound) {
        return { text: "Активно • Контейнер лирики не найден", state: "warn" };
      }
      const base = `Активно • Строк: ${s.lines} • Токенов: ${s.tokens} • Подсвечено: ${s.matched}`;
      if (!s.profanity && !s.tos && s.customWordsCount === 0) {
        return { text: `${base} (включите фильтры или добавьте свои слова)`, state: "warn" };
      }
      return { text: base, state: s.matched > 0 ? "ok" : "idle" };
    }

    function buildLyricsDiagBar(isEnabled) {
      const info = formatLyricsDiagnosticsText(isEnabled);
      return el("div", {
        className: `ls-diag is-${info.state}`,
        textContent: info.text
      });
    }

    function openDetail(item) {
      detailItem = item;
      detailCard.replaceChildren();
      const closeDetailBtn = el("button", {
        type: "button",
        className: "icon-btn",
        "aria-label": "Закрыть детали",
        textContent: "×"
      });
      closeDetailBtn.addEventListener("click", () => {
        detailItem = null;
        detailOverlay.hidden = true;
      });

      const compatible = githubApi
        ? githubApi.isVersionCompatible(CURRENT_VERSION, item.minGrabDotDeckVersion)
        : true;
      const blockedCount = (item.installedItem && item.installedItem.policyBlockedCount) || item.policyBlockedCount || 0;
      const kindLabel = item.kind === "builtin"
        ? "Built-in • Safe"
        : item.kind === "dictionary"
          ? `Словарь · ${item.category === "profanity" ? "Мат" : "Twitch ToS"}`
          : (item.kind === "theme" ? "Тема" : "Сниппет");

      const versionText = item.hasUpdate && item.installedItem
        ? `v${item.installedItem.version || "1.0.0"} → v${item.version || "1.0.0"}`
        : `v${item.version || "1.0.0"}`;

      const metaGrid = el("div", { className: "detail-meta-grid" }, [
        el("div", { className: "meta-cell" }, [
          el("span", { textContent: item.hasUpdate ? "Доступно обновление" : "Версия" }),
          el("strong", { textContent: versionText })
        ]),
        el("div", { className: "meta-cell" }, [
          el("span", { textContent: "Мин. GrabDotDeck" }),
          el("strong", {
            textContent: item.minGrabDotDeckVersion
              ? `v${item.minGrabDotDeckVersion}${compatible ? " (OK)" : " (обновите)"}`
              : "Любая v0.6+"
          })
        ]),
        el("div", { className: "meta-cell" }, [
          el("span", {
            textContent: item.kind === "builtin"
              ? "Статус"
              : (item.kind === "dictionary" ? "Формат" : "Respect Guard")
          }),
          el("strong", {
            textContent: item.kind === "builtin"
              ? "Built-in • Safe"
              : item.kind === "dictionary"
                ? `JSON · ${(item.installedItem && item.installedItem.wordCount) || item.wordCount || "?"} сл.`
                : (blockedCount > 0 ? `Отфильтровано: ${blockedCount}` : "CSS-only · OK")
          })
        ])
      ]);
      if (item.license) {
        metaGrid.appendChild(
          el("div", { className: "meta-cell" }, [
            el("span", { textContent: "Лицензия" }),
            el("strong", { textContent: item.license })
          ])
        );
      }

      const body = el("div", { className: "detail-body" }, [
        el("div", { className: "preview-wrap detail-preview" }, [buildPreviewEl(item)]),
        metaGrid,
        el("p", { className: "card-desc", textContent: item.description || "Без описания." })
      ]);

      const schemaControls = buildSchemaControls(item, false, () => {
        const refreshed = getMarketItems().find((x) => x.id === item.id);
        if (refreshed) openDetail(refreshed);
      });
      if (schemaControls) {
        body.appendChild(schemaControls);
      }

      if (item.kind === "builtin" && item.id === "lyrics_safety") {
        const ls = currentSettings.plugins.lyrics_safety;
        const diagEl = buildLyricsDiagBar(ls.enabled);
        body.appendChild(diagEl);

        const refreshDetail = (nextSettings) => {
          persistSettings(nextSettings);
          applySettings(nextSettings);
          renderContent();
          openDetail({
            ...item,
            installedItem: nextSettings.plugins.lyrics_safety.enabled ? nextSettings.plugins.lyrics_safety : null
          });
        };

        const profSwitch = buildSwitch("Подсвечивать мат", Boolean(ls.profanity), (checked) => {
          const next = {
            ...currentSettings,
            plugins: { ...currentSettings.plugins, lyrics_safety: { ...ls, profanity: checked } }
          };
          refreshDetail(next);
        });
        const tosSwitch = buildSwitch("Запретки Twitch (ToS)", Boolean(ls.tos), (checked) => {
          const next = {
            ...currentSettings,
            plugins: { ...currentSettings.plugins, lyrics_safety: { ...ls, tos: checked } }
          };
          refreshDetail(next);
        });

        const customWordsInput = el("textarea", {
          className: "ls-custom-input",
          rows: "2",
          spellcheck: false,
          placeholder: "Например: слово1, слово2 (по одному или через запятую)"
        });
        customWordsInput.value = Array.isArray(ls.customWords) ? ls.customWords.join(", ") : "";
        const saveCustomWordsBtn = el("button", {
          type: "button",
          className: "btn",
          textContent: "Применить слова"
        });
        saveCustomWordsBtn.addEventListener("click", () => {
          const parsedWords = shared.sanitizeSettings({
            plugins: { lyrics_safety: { customWords: customWordsInput.value } }
          }).plugins.lyrics_safety.customWords;
          const next = {
            ...currentSettings,
            plugins: {
              ...currentSettings.plugins,
              lyrics_safety: { ...ls, customWords: parsedWords }
            }
          };
          refreshDetail(next);
          setStatus(`Своих слов: ${parsedWords.length}`, "ok");
        });

        const refreshDiagBtn = el("button", {
          type: "button",
          className: "btn",
          textContent: "Обновить статус"
        });
        refreshDiagBtn.addEventListener("click", () => {
          if (globalThis.GrabDotDeckLyricsSafety && typeof globalThis.GrabDotDeckLyricsSafety.applyHighlights === "function") {
            globalThis.GrabDotDeckLyricsSafety.applyHighlights();
          }
          openDetail({
            ...item,
            installedItem: currentSettings.plugins.lyrics_safety.enabled ? currentSettings.plugins.lyrics_safety : null
          });
        });

        const installedDicts = Object.values((currentSettings.github && currentSettings.github.installedDictionaries) || {});
        const activeDicts = installedDicts.filter((d) => d && d.enabled);
        const totalRemoteWords = activeDicts.reduce((sum, d) => sum + (d.wordCount || (d.words ? d.words.length : 0)), 0);
        const openDictsBtn = el("button", { type: "button", className: "btn", textContent: "Открыть словари" });
        openDictsBtn.addEventListener("click", () => {
          marketFilter = "dictionaries";
          detailItem = null;
          detailOverlay.hidden = true;
          renderContent();
        });
        body.appendChild(
          el("div", { className: `suboptions${ls.enabled ? "" : " is-disabled"}` }, [
            el("div", { className: "subrow" }, [
              el("span", { className: "sublabel" }, [el("span", { className: "dot dot-prof" }), el("span", { textContent: "Подсвечивать мат" })]),
              profSwitch.label
            ]),
            el("div", { className: "subrow" }, [
              el("span", { className: "sublabel" }, [el("span", { className: "dot dot-tos" }), el("span", { textContent: "Запретки Twitch (ToS)" })]),
              tosSwitch.label
            ])
          ])
        );
        body.appendChild(
          el("div", { className: "suboptions" }, [
            el("span", { className: "field-label", textContent: "Свои слова для проверки (подсвечиваются сразу)" }),
            customWordsInput,
            el("div", { className: "btn-group" }, [saveCustomWordsBtn, refreshDiagBtn])
          ])
        );
        body.appendChild(
          el("div", { className: "suboptions" }, [
            el("div", { className: "subrow" }, [
              el("span", { textContent: `Удалённые словари: активных ${activeDicts.length} / ${installedDicts.length} (${totalRemoteWords} сл.)` }),
              openDictsBtn
            ])
          ])
        );
      }

      if (item.tags && item.tags.length) {
        const tagsWrap = el("div", { className: "tags" });
        for (const t of item.tags) {
          tagsWrap.appendChild(el("span", { className: "tag", textContent: t }));
        }
        body.appendChild(tagsWrap);
      }

      if (item.readmePath && githubCatalog && githubCatalog.source && githubApi && item.fromCatalog) {
        const readmeBox = el("div", { className: "readme-box" }, [
          el("p", { textContent: "Загрузка README из GitHub…" })
        ]);
        body.appendChild(readmeBox);
        const cacheKey = `${githubCatalog.source.slug}@${githubCatalog.source.branch}:${item.readmePath}`;
        if (readmeCache.has(cacheKey)) {
          renderSafeMarkdown(readmeBox, readmeCache.get(cacheKey));
        } else {
          githubApi
            .fetchReadmeForEntry(githubCatalog.source, item)
            .then((md) => {
              readmeCache.set(cacheKey, md);
              if (detailItem && detailItem.id === item.id) {
                renderSafeMarkdown(readmeBox, md);
              }
            })
            .catch(() => {
              if (detailItem && detailItem.id === item.id) {
                readmeBox.replaceChildren(el("p", { textContent: "Не удалось загрузить README." }));
              }
            });
        }
      }

      const footBtns = el("div", { className: "btn-group" });
      if (item.sourceUrl && item.sourceUrl.startsWith("https://github.com/")) {
        footBtns.appendChild(
          el("a", {
            className: "btn",
            href: item.sourceUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            textContent: "Исходник на GitHub"
          })
        );
      }
      detailCard.appendChild(
        el("div", { className: "header" }, [
          el("div", null, [
            el("h3", { className: "card-title detail-title", textContent: item.label || item.name }),
            el("p", { className: "card-meta", textContent: `${item.author || "GitHub"} · v${item.version || "1.0.0"} · ${kindLabel}` })
          ]),
          closeDetailBtn
        ])
      );
      detailCard.appendChild(body);
      detailCard.appendChild(el("div", { className: "footer" }, [footBtns, renderMarketAction(item)]));
      detailOverlay.hidden = false;
    }

    function renderMarketAction(item) {
      const group = el("div", { className: "btn-group" });

      if (item.kind === "builtin") {
        const pluginState = (currentSettings.plugins && currentSettings.plugins[item.id]) || { enabled: false };
        const isEnabled = Boolean(pluginState.enabled);
        const btn = el("button", {
          type: "button",
          className: `btn${isEnabled ? " btn-danger" : " btn-primary"}`,
          textContent: isEnabled ? "Отключить" : "Включить"
        });
        btn.addEventListener("click", () => {
          const nextPluginState = { ...pluginState, enabled: !isEnabled };
          if (item.id === "lyrics_safety" && !isEnabled && !pluginState.profanity && !pluginState.tos) {
            // При первом включении Lyrics Safety сразу активируем оба режима, чтобы подсветка заработала без лишнего клика.
            nextPluginState.profanity = true;
            nextPluginState.tos = true;
          }
          const next = {
            ...currentSettings,
            plugins: {
              ...currentSettings.plugins,
              [item.id]: nextPluginState
            }
          };
          persistSettings(next);
          applySettings(next);
          const refreshedItem = { ...item, installedItem: nextPluginState.enabled ? nextPluginState : null };
          renderContent();
          if (detailItem && detailItem.id === item.id && !detailOverlay.hidden) {
            openDetail(refreshedItem);
          }
          if (item.id === "lyrics_safety" && nextPluginState.enabled) {
            setTimeout(() => {
              renderContent();
              if (detailItem && detailItem.id === item.id && !detailOverlay.hidden) {
                openDetail(refreshedItem);
              }
            }, 180);
          }
          setStatus(`${item.label}: ${!isEnabled ? "включён" : "выключен"}`, "ok");
        });
        group.appendChild(btn);
        return group;
      }

      const ghState = currentSettings.github || { installedThemes: [], installedSnippets: {}, installedDictionaries: {} };
      const isBusy = githubBusyId === item.id || githubUpdatingAll;
      const isDemoCatalog = Boolean(githubCatalog && githubCatalog.isDemo);
      const active = item.kind === "theme"
        ? currentSettings.theme === item.id
        : Boolean(item.installedItem && item.installedItem.enabled);

      if (!item.installedItem) {
        const installBtn = el("button", {
          type: "button",
          className: "btn btn-primary",
          textContent: isBusy ? "…" : "Установить",
          disabled: isBusy || !item.fromCatalog || !githubCatalog
        });
        installBtn.addEventListener("click", async () => {
          if (!githubCatalog || !githubApi || (!githubCatalog.source && !isDemoCatalog)) {
            return;
          }
          githubBusyId = item.id;
          githubError = "";
          policyNotice = "";
          renderContent();
          try {
            const msg = await applyInstallOrUpdate(item, false);
            setStatus(msg, "ok");
          } catch (err) {
            githubError = err && err.message ? err.message : "Ошибка установки.";
          } finally {
            githubBusyId = "";
            detailOverlay.hidden = true;
            renderContent();
          }
        });
        group.appendChild(installBtn);
        return group;
      }

      if (item.hasUpdate) {
        const updateBtn = el("button", {
          type: "button",
          className: "btn btn-primary",
          textContent: isBusy ? "…" : "Обновить",
          disabled: isBusy
        });
        updateBtn.addEventListener("click", async () => {
          githubBusyId = item.id;
          githubError = "";
          policyNotice = "";
          renderContent();
          try {
            const msg = await applyInstallOrUpdate(item, true);
            setStatus(msg, "ok");
          } catch (err) {
            githubError = err && err.message ? err.message : "Ошибка обновления.";
          } finally {
            githubBusyId = "";
            detailOverlay.hidden = true;
            renderContent();
          }
        });
        group.appendChild(updateBtn);
      }

      const delBtn = el("button", { type: "button", className: "btn btn-danger", textContent: "Удалить" });
      delBtn.addEventListener("click", () => {
        if (item.kind === "theme") {
          const next = {
            ...currentSettings,
            theme: currentSettings.theme === item.id ? "default" : currentSettings.theme,
            github: {
              ...ghState,
              installedThemes: (ghState.installedThemes || []).filter((t) => t.id !== item.id)
            }
          };
          persistSettings(next);
          applySettings(next);
        } else if (item.kind === "dictionary") {
          const copy = { ...(ghState.installedDictionaries || {}) };
          delete copy[item.id];
          const next = { ...currentSettings, github: { ...ghState, installedDictionaries: copy } };
          persistSettings(next);
          applySettings(next);
        } else {
          const copy = { ...(ghState.installedSnippets || {}) };
          delete copy[item.id];
          const next = { ...currentSettings, github: { ...ghState, installedSnippets: copy } };
          persistSettings(next);
          applySettings(next);
        }
        detailOverlay.hidden = true;
        renderContent();
        setStatus("Удалено", "ok");
      });
      group.appendChild(delBtn);

      const toggleBtn = el("button", {
        type: "button",
        className: `btn${active || item.hasUpdate ? "" : " btn-primary"}`,
        textContent: active ? (item.kind === "theme" ? "Снять" : "Выкл") : (item.kind === "theme" ? "Применить" : "Вкл")
      });
      toggleBtn.addEventListener("click", () => {
        if (item.kind === "theme") {
          const next = { ...currentSettings, theme: active ? "default" : item.id };
          persistSettings(next);
          applySettings(next);
        } else if (item.kind === "dictionary") {
          const next = {
            ...currentSettings,
            github: {
              ...ghState,
              installedDictionaries: {
                ...(ghState.installedDictionaries || {}),
                [item.id]: { ...item.installedItem, enabled: !active }
              }
            }
          };
          persistSettings(next);
          applySettings(next);
        } else {
          const next = {
            ...currentSettings,
            github: {
              ...ghState,
              installedSnippets: {
                ...(ghState.installedSnippets || {}),
                [item.id]: { ...item.installedItem, enabled: !active }
              }
            }
          };
          persistSettings(next);
          applySettings(next);
        }
        detailOverlay.hidden = true;
        renderContent();
        setStatus("Обновлено", "ok");
      });
      group.appendChild(toggleBtn);
      return group;
    }

    function resolveEffectiveGithubSource(ghState) {
      const def = shared.DEFAULT_GITHUB_SOURCE;
      const repo = ghState.repo || def.repo;
      const branch = ghState.branch || def.branch;
      let manifestPath = ghState.manifestPath || def.manifestPath;
      // Миграция устаревшего корневого marketplace.json на путь официального шаблона.
      if (repo === def.repo && manifestPath === "marketplace.json") {
        manifestPath = def.manifestPath;
      }
      return { repo, branch, manifestPath };
    }

    async function loadMarketCatalog(rawRepo, rawBranch, rawManifestPath) {
      if (!githubApi) {
        githubError = "Модуль github_client.js не загружен.";
        renderContent();
        return;
      }
      const def = shared.DEFAULT_GITHUB_SOURCE;
      const parsed = githubApi.parseRepoInput((rawRepo || def.repo).trim());
      if (!parsed) {
        githubError = "Укажите репозиторий в формате owner/repo.";
        renderContent();
        return;
      }
      const branch = (rawBranch || def.branch).trim() || def.branch;
      const manifestPath = (rawManifestPath || def.manifestPath).trim() || def.manifestPath;
      const ghState = currentSettings.github || shared.cloneDefaults().github;

      githubLoading = true;
      githubError = "";
      githubNotice = "";
      githubNotFound = false;
      hostPermMissing = false;
      renderContent();
      try {
        const loaded = await githubApi.fetchCatalog({ repo: parsed.slug, branch, manifestPath });
        githubCatalog = loaded;
        persistSettings({ ...currentSettings, github: { ...ghState, repo: parsed.slug, branch, manifestPath } });
        const dictCount = Array.isArray(loaded.dictionaries) ? loaded.dictionaries.length : 0;
        githubNotice = `Загружено из ${parsed.slug}: тем ${loaded.themes.length}, сниппетов ${loaded.snippets.length}, словарей ${dictCount}.`;
        sourceDrawerOpen = false;
      } catch (err) {
        if (err && err.code === "HOST_PERMISSION_MISSING") {
          hostPermMissing = true;
          githubError = err.message;
        } else if (err && err.status === 404) {
          githubNotFound = true;
          githubError = "Репозиторий не найден или он приватный — откройте доступ к репо или используйте демо-каталог";
        } else {
          githubError = err && err.message ? err.message : "Не удалось загрузить каталог.";
        }
      } finally {
        githubLoading = false;
        renderContent();
      }
    }

    function activateDemoCatalog() {
      if (!githubApi || typeof githubApi.getDemoCatalog !== "function") {
        return;
      }
      githubCatalog = githubApi.getDemoCatalog();
      githubError = "";
      githubNotFound = false;
      githubNotice = "Загружен локальный демо-каталог (копия шаблона GrabDotDeck). Можно устанавливать темы и сниппеты без интернета.";
      sourceDrawerOpen = false;
      renderContent();
    }

    function renderMarketTab() {
      const ghState = currentSettings.github || shared.cloneDefaults().github;
      const def = shared.DEFAULT_GITHUB_SOURCE;
      const effectiveSource = resolveEffectiveGithubSource(ghState);

      const allMarketItems = getMarketItems();
      const outdatedCount = allMarketItems.filter((i) => i.hasUpdate).length;

      const filtersRow = el("div", { className: "market-filters" });
      for (const f of [
        { id: "all", label: "Все" },
        { id: "themes", label: "Темы" },
        { id: "snippets", label: "Сниппеты" },
        { id: "dictionaries", label: "Словари" },
        { id: "builtin", label: "Built-in" },
        { id: "installed", label: "Установленные" }
      ]) {
        const pill = el("button", {
          type: "button",
          className: `filter-pill${marketFilter === f.id ? " is-active" : ""}`,
          textContent: f.label
        });
        pill.addEventListener("click", () => {
          marketFilter = f.id;
          renderContent();
        });
        filtersRow.appendChild(pill);
      }

      if (outdatedCount > 0) {
        const updateAllBtn = el("button", {
          type: "button",
          className: "btn btn-primary update-all-btn",
          textContent: githubUpdatingAll ? "Обновление…" : `Обновить все (${outdatedCount})`,
          disabled: githubUpdatingAll
        });
        updateAllBtn.addEventListener("click", updateAllMarketItems);
        filtersRow.appendChild(updateAllBtn);
      }

      const sourceToggleBtn = el("button", {
        type: "button",
        className: `filter-pill source-toggle-btn${sourceDrawerOpen ? " is-active" : ""}`,
        "aria-expanded": sourceDrawerOpen ? "true" : "false",
        textContent: sourceDrawerOpen ? "Источник ▴" : "Источник ▾"
      });
      sourceToggleBtn.addEventListener("click", () => {
        sourceDrawerOpen = !sourceDrawerOpen;
        renderContent();
      });
      filtersRow.appendChild(sourceToggleBtn);
      content.appendChild(filtersRow);

      if (sourceDrawerOpen) {
        const repoInput = el("input", { type: "text", className: "input", placeholder: def.repo, spellcheck: false });
        repoInput.value = effectiveSource.repo;
        const branchInput = el("input", { type: "text", className: "input", placeholder: def.branch, spellcheck: false });
        branchInput.value = effectiveSource.branch;
        const pathInput = el("input", { type: "text", className: "input", placeholder: def.manifestPath, spellcheck: false });
        pathInput.value = effectiveSource.manifestPath;

        const loadBtn = el("button", {
          type: "button",
          className: "btn btn-primary",
          textContent: githubLoading ? "Загрузка…" : "Загрузить каталог",
          disabled: githubLoading
        });
        loadBtn.addEventListener("click", () => {
          loadMarketCatalog(repoInput.value, branchInput.value, pathInput.value);
        });

        const demoBtn = el("button", {
          type: "button",
          className: "btn",
          textContent: "Демо-каталог"
        });
        demoBtn.addEventListener("click", activateDemoCatalog);

        const saveSourceBtn = el("button", { type: "button", className: "btn", textContent: "Сохранить источник" });
        saveSourceBtn.addEventListener("click", () => {
          if (!githubApi) return;
          const parsed = githubApi.parseRepoInput(repoInput.value.trim());
          if (!parsed) {
            githubError = "Укажите корректный owner/repo для сохранения.";
            renderContent();
            return;
          }
          const branch = branchInput.value.trim() || def.branch;
          const manifestPath = pathInput.value.trim() || def.manifestPath;
          const candidate = shared.sanitizeGithubSource({ repo: parsed.slug, branch, manifestPath, label: parsed.slug });
          if (!candidate) {
            githubError = "Недопустимый путь манифеста или ветка.";
            renderContent();
            return;
          }
          const nextSources = [...(ghState.sources || []), candidate];
          persistSettings({ ...currentSettings, github: { ...ghState, sources: nextSources } });
          githubError = "";
          githubNotice = `Источник ${candidate.repo} сохранён.`;
          renderContent();
        });

        const sourcesBar = el("div", { className: "saved-sources" });
        const allSources = [
          { ...def, label: "Официальный шаблон (GrabDotDeck)", isDefault: true },
          ...(ghState.sources || []).map((s) => ({ ...s, isDefault: false }))
        ];
        for (const src of allSources) {
          const chipBtn = el("button", { type: "button", className: "source-chip-btn", textContent: src.label });
          chipBtn.addEventListener("click", () => {
            loadMarketCatalog(src.repo, src.branch, src.manifestPath);
          });
          const chip = el("span", { className: "source-chip" }, [chipBtn]);
          if (!src.isDefault) {
            const del = el("button", { type: "button", className: "source-chip-del", "aria-label": "Удалить источник", textContent: "×" });
            del.addEventListener("click", () => {
              const nextSources = (ghState.sources || []).filter(
                (s) => !(s.repo === src.repo && s.branch === src.branch && s.manifestPath === src.manifestPath)
              );
              persistSettings({ ...currentSettings, github: { ...ghState, sources: nextSources } });
              renderContent();
            });
            chip.appendChild(del);
          }
          sourcesBar.appendChild(chip);
        }

        content.appendChild(
          el("article", { className: "card source-card" }, [
            el("div", { className: "form-grid" }, [
              el("label", { className: "field" }, [el("span", { className: "field-label", textContent: "Репозиторий (owner/repo)" }), repoInput]),
              el("label", { className: "field" }, [el("span", { className: "field-label", textContent: "Ветка" }), branchInput]),
              el("label", { className: "field" }, [el("span", { className: "field-label", textContent: "Манифест" }), pathInput])
            ]),
            el("div", { className: "btn-group" }, [loadBtn, demoBtn, saveSourceBtn]),
            sourcesBar
          ])
        );
      }

      if (hostPermMissing) {
        content.appendChild(
          el("div", {
            className: "notice is-warn",
            textContent: "Для Firefox: откройте popup GrabDotDeck в панели браузера и нажмите «Разрешить доступ к GitHub», чтобы загружать каталоги и превью с raw.githubusercontent.com."
          })
        );
      }
      if (policyNotice) {
        content.appendChild(el("div", { className: "notice is-warn", textContent: policyNotice }));
      }
      if (githubError) {
        const noticeChildren = [el("span", { className: "notice-text", textContent: githubError })];
        if (!githubCatalog || githubNotFound) {
          const demoCta = el("button", {
            type: "button",
            className: "btn btn-primary",
            textContent: "Загрузить демо-каталог"
          });
          demoCta.addEventListener("click", activateDemoCatalog);
          noticeChildren.push(demoCta);
        }
        content.appendChild(el("div", { className: "notice is-error notice-row" }, noticeChildren));
      } else if (githubLoading) {
        content.appendChild(el("div", { className: "notice", textContent: `Загрузка каталога из ${effectiveSource.repo}…` }));
      } else if (githubNotice) {
        content.appendChild(el("div", { className: "notice is-ok", textContent: githubNotice }));
      }

      const items = allMarketItems.filter((item) => {
        if (marketFilter === "themes" && item.kind !== "theme") return false;
        if (marketFilter === "snippets" && item.kind !== "snippet") return false;
        if (marketFilter === "dictionaries" && item.kind !== "dictionary") return false;
        if (marketFilter === "builtin" && item.kind !== "builtin") return false;
        if (marketFilter === "installed" && !item.installedItem) return false;
        return matchesSearch([item.label, item.name, item.author, item.description, item.category, ...(item.tags || [])].join(" "));
      });

      if (!items.length) {
        content.appendChild(
          el("div", {
            className: "empty",
            textContent: marketFilter === "installed"
              ? "Установленных элементов пока нет (чистый старт)."
              : "Ничего не найдено."
          })
        );
        return;
      }

      const grid = el("div", { className: "grid market-grid" });
      for (const item of items) {
        const active = item.kind === "theme"
          ? currentSettings.theme === item.id
          : Boolean(item.installedItem && item.installedItem.enabled);

        const previewBtn = el("button", { type: "button", className: "preview-wrap" }, [buildPreviewEl(item)]);
        previewBtn.addEventListener("click", () => openDetail(item));

        const titleBtn = el("button", { type: "button", className: "card-title-btn", textContent: item.label || item.name });
        titleBtn.addEventListener("click", () => openDetail(item));

        const filteredCount = (item.installedItem && item.installedItem.policyBlockedCount) || item.policyBlockedCount || 0;
        const guardBadge = item.kind === "builtin"
          ? el("span", { className: "guard-badge is-builtin", textContent: "Built-in • Safe" })
          : item.kind === "dictionary"
            ? el("span", { className: "guard-badge is-dict", textContent: "JSON • Words" })
            : el("span", {
                className: `guard-badge${filteredCount > 0 ? " is-filtered" : ""}`,
                textContent: filteredCount > 0 ? `Guard: -${filteredCount}` : "Respect Guard"
              });

        const badgesWrap = el("div", { className: "card-badges" }, [guardBadge]);
        if (item.hasUpdate) {
          badgesWrap.appendChild(el("span", { className: "guard-badge is-update", textContent: "Обновить" }));
        }

        const kindText = item.kind === "builtin"
          ? "Встроенная утилита"
          : item.kind === "dictionary"
            ? `Словарь · ${(item.installedItem && item.installedItem.wordCount) || item.wordCount || "JSON"} сл.`
            : (item.kind === "theme" ? "Тема" : "Сниппет");

        const versionMeta = item.hasUpdate && item.installedItem
          ? `v${item.installedItem.version || "1.0.0"} → v${item.version || "1.0.0"}`
          : `v${item.version || "1.0.0"}`;

        const tagsWrap = item.tags && item.tags.length ? el("div", { className: "tags" }) : null;
        if (tagsWrap) {
          for (const tag of item.tags.slice(0, 4)) {
            tagsWrap.appendChild(el("span", { className: "tag", textContent: tag }));
          }
        }

        const inlineSchema = marketFilter === "installed"
          ? buildSchemaControls(item, true, () => renderContent())
          : null;
        const cardDiag = item.kind === "builtin" && item.id === "lyrics_safety"
          ? buildLyricsDiagBar(active)
          : null;

        grid.appendChild(
          el("article", { className: `card${active ? " is-selected" : ""}` }, [
            previewBtn,
            el("div", { className: "card-head" }, [titleBtn, badgesWrap]),
            el("p", { className: "card-meta", textContent: `${item.author || "GitHub"} · ${versionMeta} · ${kindText}` }),
            el("p", { className: "card-desc", textContent: item.description || "Без описания." }),
            cardDiag,
            inlineSchema,
            tagsWrap,
            el("div", { className: "card-foot" }, [
              el("span", { className: "card-meta", textContent: active ? "Активно" : (item.installedItem ? "Установлено" : "Доступно") }),
              renderMarketAction(item)
            ])
          ])
        );
      }
      content.appendChild(grid);
    }

    function renderCssTab() {
      const counter = el("span", { className: "card-meta", textContent: `${currentSettings.customCss.length} / ${shared.MAX_CUSTOM_CSS_LENGTH}` });
      const guardBox = el("div", { className: "notice is-warn", hidden: !policyNotice, textContent: policyNotice });
      const editor = el("textarea", {
        className: "css-editor",
        spellcheck: false,
        placeholder: "/* Проверяется Policy Guard и применяется сразу */\n:root { --color-hot: #6ee7b7; }"
      });
      editor.value = currentSettings.customCss;

      editor.addEventListener("input", () => {
        if (editor.value.length > shared.MAX_CUSTOM_CSS_LENGTH) {
          editor.value = editor.value.slice(0, shared.MAX_CUSTOM_CSS_LENGTH);
        }
        counter.textContent = `${editor.value.length} / ${shared.MAX_CUSTOM_CSS_LENGTH}`;
        if (cssSaveTimer !== null) {
          clearTimeout(cssSaveTimer);
        }
        cssSaveTimer = setTimeout(() => {
          cssSaveTimer = null;
          const report = shared.sanitizeCssWithReport(editor.value, shared.MAX_CUSTOM_CSS_LENGTH);
          policyNotice = report.policy && !report.policy.ok ? report.policy.notice : "";
          guardBox.hidden = !policyNotice;
          guardBox.textContent = policyNotice;
          const next = { ...currentSettings, customCss: report.css };
          persistSettings(next);
          applySettings(next);
          setStatus(policyNotice ? "Применено (часть правил заблокирована)" : "CSS применён", "ok");
        }, 280);
      });

      const clearBtn = el("button", { type: "button", className: "btn", textContent: "Очистить CSS" });
      clearBtn.addEventListener("click", () => {
        if (cssSaveTimer !== null) {
          clearTimeout(cssSaveTimer);
          cssSaveTimer = null;
        }
        editor.value = "";
        policyNotice = "";
        guardBox.hidden = true;
        counter.textContent = `0 / ${shared.MAX_CUSTOM_CSS_LENGTH}`;
        const next = { ...currentSettings, customCss: "" };
        persistSettings(next);
        applySettings(next);
        setStatus("CSS очищен", "ok");
      });

      content.appendChild(el("div", { className: "row-between" }, [
        el("span", { className: "card-desc", textContent: "Сохраняется локально и проверяется Policy Guard." }),
        el("div", { className: "btn-group" }, [counter, clearBtn])
      ]));
      content.appendChild(guardBox);
      content.appendChild(editor);
    }

    function renderSettingsTab() {
      const exportBtn = el("button", { type: "button", className: "btn", textContent: "Экспорт JSON" });
      const importBtn = el("button", { type: "button", className: "btn", textContent: "Импорт JSON" });
      const resetBtn = el("button", { type: "button", className: "btn btn-danger", textContent: "Сбросить всё" });
      const importInput = el("input", { type: "file", accept: "application/json,.json", hidden: true });

      exportBtn.addEventListener("click", () => {
        downloadJsonFile("grabdotdeck-settings.json", {
          app: "grabdotdeck",
          schemaVersion: 2,
          settings: shared.sanitizeSettings(currentSettings)
        });
        setStatus("Экспортировано", "ok");
      });
      importBtn.addEventListener("click", () => {
        importInput.value = "";
        importInput.click();
      });
      importInput.addEventListener("change", async () => {
        const file = importInput.files && importInput.files[0];
        if (!file || file.size > 250 * 1024) {
          setStatus("Ошибка файла", "error");
          return;
        }
        try {
          const parsed = JSON.parse(await file.text());
          const candidate = parsed && parsed.settings ? parsed.settings : parsed;
          if (!shared.isValidImportPayload(candidate)) {
            setStatus("Неверный формат JSON", "error");
            return;
          }
          const clean = shared.sanitizeSettings(candidate);
          persistSettings(clean);
          applySettings(clean);
          syncChromeState();
          renderContent();
          setStatus("Импортировано", "ok");
        } catch {
          setStatus("Ошибка чтения JSON", "error");
        }
      });
      resetBtn.addEventListener("click", () => {
        if (!isConfirmingReset) {
          isConfirmingReset = true;
          resetBtn.textContent = "Точно сбросить?";
          resetBtn.classList.add("is-confirming");
          resetConfirmTimer = setTimeout(() => {
            isConfirmingReset = false;
            resetBtn.textContent = "Сбросить всё";
            resetBtn.classList.remove("is-confirming");
          }, 3500);
          return;
        }
        if (resetConfirmTimer !== null) clearTimeout(resetConfirmTimer);
        isConfirmingReset = false;
        const defaults = shared.cloneDefaults();
        persistSettings(defaults);
        applySettings(defaults);
        syncChromeState();
        renderContent();
        setStatus("Сброшено (чистый старт)", "ok");
      });

      const snapshotBtn = el("button", { type: "button", className: "btn", textContent: "Краткий снимок (JSON)" });
      snapshotBtn.addEventListener("click", () => {
        if (!snapshotApi) return;
        downloadJsonFile("grab-ui-snapshot.json", snapshotApi.collectSnapshot());
        setStatus("Снимок сохранён", "ok");
      });
      const fullDumpBtn = el("button", { type: "button", className: "btn btn-primary", textContent: "Полный дамп UI (JSON)" });
      fullDumpBtn.addEventListener("click", () => {
        if (!snapshotApi || !snapshotApi.collectFullDump) return;
        const dump = snapshotApi.collectFullDump();
        downloadJsonFile(`grab-ui-full-${dump.routeSlug}.json`, dump);
        setStatus("Дамп сохранён", "ok");
      });

      content.appendChild(el("article", { className: "card" }, [
        el("h3", { className: "card-title", textContent: "Резервная копия" }),
        el("div", { className: "btn-group" }, [exportBtn, importBtn, resetBtn, importInput])
      ]));
      content.appendChild(el("article", { className: "card" }, [
        el("h3", { className: "card-title", textContent: "Анонимизированный снимок UI" }),
        el("p", { className: "card-desc", textContent: "Пути, query-параметры и личные метки очищаются автоматически." }),
        el("div", { className: "btn-group" }, [fullDumpBtn, snapshotBtn])
      ]));
    }

    function renderContent() {
      for (const [id, btn] of tabButtons.entries()) {
        btn.classList.toggle("is-active", id === activeTab);
      }
      searchInput.hidden = activeTab === "css" || activeTab === "settings";
      content.classList.toggle("is-disabled", !currentSettings.enabled);
      content.replaceChildren();

      if (activeTab === "market") renderMarketTab();
      else if (activeTab === "css") renderCssTab();
      else if (activeTab === "settings") renderSettingsTab();
    }

    function syncChromeState() {
      masterSwitch.input.checked = currentSettings.enabled;
      fab.classList.toggle("is-off", !currentSettings.enabled);
      content.classList.toggle("is-disabled", !currentSettings.enabled);
    }

    function setMarketplaceOpen(open) {
      dockOpen = open;
      marketDock.hidden = !open;
      const navItem = document.querySelector(`[${NAV_ITEM_ATTR}="1"]`);
      if (navItem) {
        if (open) {
          navItem.setAttribute("data-grabdotdeck-active", "1");
          navItem.style.background = "rgb(var(--hot-rgb, 240 185 141) / 0.18)";
          navItem.style.color = "var(--color-hot, #f0b98d)";
        } else {
          navItem.removeAttribute("data-grabdotdeck-active");
          navItem.style.background = "transparent";
          navItem.style.color = "rgb(var(--ink-rgb, 243 217 196) / 0.72)";
          navItem.style.transform = "scale(1)";
        }
      }
      if (open) {
        positionDock();
        if (activeTab === "market" && !githubCatalog && !githubAutoLoadAttempted && !githubLoading) {
          githubAutoLoadAttempted = true;
          const src = resolveEffectiveGithubSource(currentSettings.github || shared.cloneDefaults().github);
          loadMarketCatalog(src.repo, src.branch, src.manifestPath);
          return;
        }
        renderContent();
      }
    }

    function toggleMarketplace() {
      setMarketplaceOpen(!dockOpen);
    }

    function bindRailAutoClose(leftRail) {
      if (!leftRail || nativeSideBound === leftRail) return;
      nativeSideBound = leftRail;
      leftRail.addEventListener("click", (event) => {
        if (!dockOpen) return;
        const target = event.target;
        if (target instanceof Element && target.closest(`[${NAV_ITEM_ATTR}]`)) return;
        if (target instanceof Element && target.closest("button, a")) setMarketplaceOpen(false);
      });
    }

    function ensureNativeNavItem() {
      const { leftRail, leftNav } = getGrabPanels();
      if (leftRail) bindRailAutoClose(leftRail);
      const existing = document.querySelector(`[${NAV_ITEM_ATTR}="1"]`);
      if (existing && document.body.contains(existing)) {
        fab.hidden = true;
        if (dockOpen) positionDock();
        return;
      }
      if (leftNav) {
        leftNav.appendChild(createNativeRailButton(leftNav, toggleMarketplace, updateRailTip));
        fab.hidden = true;
        if (dockOpen) positionDock();
      } else {
        fab.hidden = false;
      }
    }

    function scheduleNavCheck() {
      if (navInjectTimer !== null) clearTimeout(navInjectTimer);
      navInjectTimer = setTimeout(() => {
        navInjectTimer = null;
        ensureNativeNavItem();
      }, 220);
    }

    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      renderContent();
    });
    closeBtn.addEventListener("click", () => setMarketplaceOpen(false));
    fab.addEventListener("click", toggleMarketplace);
    detailOverlay.addEventListener("click", (e) => {
      if (e.target === detailOverlay) {
        detailItem = null;
        detailOverlay.hidden = true;
      }
    });

    window.addEventListener("resize", () => {
      if (dockOpen) positionDock();
    });
    window.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyG") {
        event.preventDefault();
        toggleMarketplace();
      } else if (event.code === "F9") {
        event.preventDefault();
        toggleMarketplace();
      } else if (event.code === "Escape") {
        if (!detailOverlay.hidden) {
          detailItem = null;
          detailOverlay.hidden = true;
        } else if (dockOpen) {
          setMarketplaceOpen(false);
        }
      }
    });

    marketDock.appendChild(header);
    marketDock.appendChild(el("div", { className: "tabs-wrap" }, [tabsBar]));
    marketDock.appendChild(content);
    marketDock.appendChild(footer);
    marketDock.appendChild(detailOverlay);
    shadow.appendChild(fab);
    shadow.appendChild(railTip);
    shadow.appendChild(marketDock);
    document.body.appendChild(host);

    loadSettings((initial) => {
      applySettings(initial);
      syncChromeState();
      ensureNativeNavItem();
    });

    if (webext && typeof webext.onMessage === "function") {
      webext.onMessage((message, _sender, sendResponse) => {
        if (message && message.type === "grabdotdeck:openMarket") {
          activeTab = typeof message.tab === "string" ? message.tab : "market";
          setMarketplaceOpen(true);
          if (typeof sendResponse === "function") {
            sendResponse({ ok: true });
          }
          return undefined;
        }
        return undefined;
      });
    }

    if (webext && typeof webext.onStorageChanged === "function") {
      webext.onStorageChanged((changes, area) => {
        if (area !== "local") {
          return;
        }
        if (Object.prototype.hasOwnProperty.call(changes, shared.STORAGE_KEY)) {
          applySettings(changes[shared.STORAGE_KEY].newValue);
          syncChromeState();
          if (dockOpen) renderContent();
        }
        if (
          webext.OPEN_MARKET_REQUEST_KEY &&
          Object.prototype.hasOwnProperty.call(changes, webext.OPEN_MARKET_REQUEST_KEY)
        ) {
          const req = changes[webext.OPEN_MARKET_REQUEST_KEY].newValue;
          if (req && typeof req.ts === "number" && req.ts > lastOpenMarketTs && Date.now() - req.ts < 10000) {
            lastOpenMarketTs = req.ts;
            activeTab = typeof req.tab === "string" ? req.tab : "market";
            setMarketplaceOpen(true);
          }
        }
      });
    }

    navObserver = new MutationObserver(scheduleNavCheck);
    navObserver.observe(document.body, { childList: true, subtree: true });
  }

  mountUi();
})();
