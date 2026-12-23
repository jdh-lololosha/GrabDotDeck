(() => {
  "use strict";

  /**
   * Безопасный экспортёр структуры и дизайн-системы grab. для глубокой интеграции GrabDotDeck.
   *
   * ЧТО СОБИРАЕТ:
   * - глубокое дерево DOM (до 8 уровней: теги, id, классы, role, aria-label, data-имена, размеры, стили);
   * - все CSS-переменные :root, палитру, шрифты, @font-face и доступные правила same-origin таблиц стилей;
   * - карту всех UI-ориентиров, стабильные CSS-селекторы, вкладки, кнопки, контейнеры lyrics/player/rail;
   * - векторную геометрию мелких UI-иконок (<svg> <= 64px) для визуального совпадения иконок GrabDotDeck.
   *
   * ЧТО НИКОГДА НЕ СОБИРАЕТ:
   * - cookies, токены, пароли, заголовки авторизации, localStorage / sessionStorage / IndexedDB;
   * - значения полей ввода, src/href (могут содержать подписанные ссылки или ID), email, длинные числа/токены;
   * - обложки/фото/аудио/видео и личные плейлисты/сообщения.
   */

  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "META", "LINK", "TEMPLATE"]);
  const SVG_GEOM_TAGS = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);
  const SVG_SAFE_ATTRS = new Set([
    "d",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "width",
    "height",
    "points",
    "fill",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "opacity",
    "transform"
  ]);

  function sanitizeLabel(text) {
    if (typeof text !== "string") {
      return "";
    }
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean || clean.length > 48) {
      return "";
    }
    if (
      /@|https?:\/\/|\d{5,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9_-]{24,}/i.test(
        clean
      )
    ) {
      return "";
    }
    return clean;
  }

  function sanitizePathname(rawPath) {
    if (typeof rawPath !== "string") {
      return "/";
    }
    const noQuery = rawPath.split("?")[0].split("#")[0];
    const parts = noQuery
      .split("/")
      .filter(Boolean)
      .slice(0, 8)
      .map((seg) => {
        if (
          /^\d{5,}$/.test(seg) ||
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) ||
          /^[A-Za-z0-9_-]{16,}$/.test(seg) ||
          seg.includes("@")
        ) {
          return ":id";
        }
        return seg.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
      });
    return parts.length ? `/${parts.join("/")}` : "/";
  }

  function sanitizeCssText(css) {
    if (typeof css !== "string") {
      return "";
    }
    // ??????? ???????/??????????? URL ?? CSS/????? ??????, ????? ?? ??????? ????????? ??????.
    return css
      .replace(/url\(\s*["']?\s*https?:\/\/[^"')]+["']?\s*\)/gi, "url(/* stripped */)")
      .replace(/url\(([^)]*\?[^)]*)\)/gi, "url(/* stripped */)")
      .replace(/https?:\/\/[^\s"'()<>]+/gi, "/* stripped-url */");
  }

  function describeRect(el) {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height)
    };
  }

  function describeStyle(el) {
    const cs = getComputedStyle(el);
    return {
      display: cs.display,
      position: cs.position,
      flexDirection: cs.flexDirection,
      gridTemplateColumns: cs.gridTemplateColumns !== "none" ? cs.gridTemplateColumns : undefined,
      backgroundColor: cs.backgroundColor,
      color: cs.color,
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight,
      borderRadius: cs.borderRadius,
      borderColor: cs.borderColor,
      borderWidth: cs.borderTopWidth,
      boxShadow: cs.boxShadow !== "none" ? cs.boxShadow : undefined,
      backdropFilter: cs.backdropFilter !== "none" ? cs.backdropFilter : undefined,
      padding: cs.padding,
      gap: cs.gap,
      zIndex: cs.zIndex !== "auto" ? cs.zIndex : undefined,
      overflowY: cs.overflowY !== "visible" ? cs.overflowY : undefined
    };
  }

  function buildSelectorHint(el) {
    const parts = [];
    let cur = el;
    let steps = 0;
    while (cur && cur !== document.body && steps < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && !/[A-Za-z0-9_-]{16,}|\d{5,}/.test(cur.id)) {
        part += `#${cur.id}`;
        parts.unshift(part);
        break;
      }
      const dataAttr = Array.from(cur.attributes).find(
        (a) =>
          a.name.startsWith("data-") &&
          !a.name.startsWith("data-grabdotdeck") &&
          !a.name.includes("id") &&
          a.name.length <= 28
      );
      if (dataAttr) {
        part += `[${dataAttr.name}]`;
      } else if (cur.getAttribute("role")) {
        part += `[role="${cur.getAttribute("role")}"]`;
      } else if (typeof cur.className === "string") {
        const stableClasses = cur.className
          .trim()
          .split(/\s+/)
          .filter((c) => c && c.length <= 26 && !/[:\[\]\/]/.test(c))
          .slice(0, 2);
        if (stableClasses.length) {
          part += "." + stableClasses.join(".");
        }
      }
      parts.unshift(part);
      cur = cur.parentElement;
      steps += 1;
    }
    return parts.join(" > ");
  }

  function describeElement(el, depth = 0, maxDepth = 6, maxChildren = 24, includeStyles = true) {
    if (!el || !(el instanceof Element) || SKIP_TAGS.has(el.tagName)) {
      return null;
    }
    if (el.hasAttribute("data-grabdotdeck-ui") || el.hasAttribute("data-grabdotdeck-nav-item")) {
      return null;
    }
    if (el.tagName === "svg" || el.tagName === "SVG") {
      const r = describeRect(el);
      return {
        tag: "svg",
        viewBox: el.getAttribute("viewBox") || "",
        rect: r
      };
    }

    const dataAttrNames = [];
    for (const attr of el.attributes) {
      if (attr.name.startsWith("data-") && !attr.name.startsWith("data-grabdotdeck")) {
        dataAttrNames.push(attr.name);
      }
    }

    const classes =
      typeof el.className === "string"
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 24)
        : [];

    const info = {
      tag: el.tagName.toLowerCase(),
      id: el.id && el.id.length <= 32 ? el.id : undefined,
      classes: classes.length ? classes : undefined,
      role: el.getAttribute("role") || undefined,
      ariaLabel: sanitizeLabel(el.getAttribute("aria-label") || "") || undefined,
      dataAttrs: dataAttrNames.length ? dataAttrNames.slice(0, 12) : undefined,
      rect: describeRect(el)
    };

    if (includeStyles && (depth <= 2 || el.tagName === "BUTTON" || el.tagName === "A" || el.tagName === "ASIDE" || el.tagName === "NAV")) {
      info.style = describeStyle(el);
    }

    if (el.tagName === "BUTTON" || el.tagName === "A" || el.tagName === "H1" || el.tagName === "H2") {
      const label = sanitizeLabel(el.textContent || "");
      if (label) {
        info.label = label;
      }
    }

    if (depth < maxDepth && el.children.length > 0) {
      const children = [];
      const limit = Math.min(el.children.length, maxChildren);
      for (let i = 0; i < limit; i++) {
        const child = describeElement(el.children[i], depth + 1, maxDepth, maxChildren, includeStyles);
        if (child) {
          children.push(child);
        }
      }
      if (children.length) {
        info.children = children;
      }
      if (el.children.length > limit) {
        info.moreChildren = el.children.length - limit;
      }
    }

    return info;
  }

  function collectCssVariables() {
    const vars = {};
    const rootStyle = getComputedStyle(document.documentElement);
    for (let i = 0; i < rootStyle.length; i++) {
      const name = rootStyle[i];
      if (name.startsWith("--")) {
        const val = rootStyle.getPropertyValue(name).trim();
        if (val && val.length <= 160) {
          vars[name] = val;
        }
      }
    }
    return vars;
  }

  function collectStylesheets() {
    const sheetsMeta = [];
    const cssBlocks = [];
    const fontFaces = [];
    const keyframes = [];
    const MAX_TOTAL_CSS = 450 * 1024;
    let totalLen = 0;

    for (let i = 0; i < document.styleSheets.length; i++) {
      const sheet = document.styleSheets[i];
      const meta = {
        index: i,
        disabled: Boolean(sheet.disabled),
        inline: !sheet.href,
        originSame: false,
        ruleCount: 0,
        error: null
      };
      if (sheet.href) {
        try {
          const u = new URL(sheet.href);
          meta.originSame = u.origin === location.origin;
          meta.path = u.pathname;
        } catch {
          meta.path = "";
        }
      }

      try {
        const rules = sheet.cssRules;
        meta.ruleCount = rules.length;
        const lines = [];
        for (let r = 0; r < rules.length; r++) {
          const rule = rules[r];
          if (rule.type === CSSRule.FONT_FACE_RULE) {
            fontFaces.push({
              family: rule.style.getPropertyValue("font-family").trim(),
              weight: rule.style.getPropertyValue("font-weight").trim(),
              style: rule.style.getPropertyValue("font-style").trim()
            });
          } else if (rule.type === CSSRule.KEYFRAMES_RULE && rule.name) {
            keyframes.push(rule.name);
          }

          if (totalLen < MAX_TOTAL_CSS) {
            const safeRule = sanitizeCssText(rule.cssText || "");
            if (safeRule) {
              lines.push(safeRule);
              totalLen += safeRule.length + 1;
            }
          }
        }
        if (lines.length) {
          cssBlocks.push(`/* === Sheet #${i} (${meta.path || "inline"}) === */\n` + lines.join("\n"));
        }
      } catch (err) {
        meta.error = err && err.name ? err.name : "SecurityError";
      }

      sheetsMeta.push(meta);
    }

    return {
      sheetsMeta,
      fontFaces,
      keyframes: Array.from(new Set(keyframes)),
      cssText: cssBlocks.join("\n\n"),
      truncated: totalLen >= MAX_TOTAL_CSS
    };
  }

  function collectUiIcons() {
    const out = [];
    const seen = new Set();
    const svgs = document.querySelectorAll("aside svg, nav svg, header svg, button svg");
    for (const svg of svgs) {
      if (out.length >= 60) {
        break;
      }
      if (svg.closest("[data-grabdotdeck-ui]") || svg.closest("[data-grabdotdeck-nav-item]")) {
        continue;
      }
      const r = svg.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.width > 64 || r.height > 64) {
        continue;
      }
      const btn = svg.closest("button, a");
      const label = btn ? sanitizeLabel(btn.getAttribute("aria-label") || btn.textContent || "") : "";
      const shapes = [];
      for (const child of svg.children) {
        const tag = child.tagName.toLowerCase();
        if (!SVG_GEOM_TAGS.has(tag)) {
          continue;
        }
        const attrs = {};
        for (const a of child.attributes) {
          if (SVG_SAFE_ATTRS.has(a.name)) {
            attrs[a.name] = a.value;
          }
        }
        shapes.push({ tag, attrs });
      }
      if (!shapes.length) {
        continue;
      }
      const viewBox = svg.getAttribute("viewBox") || "";
      const key = `${label}|${viewBox}|${JSON.stringify(shapes)}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push({
        label,
        viewBox,
        width: Math.round(r.width),
        height: Math.round(r.height),
        stroke: svg.getAttribute("stroke") || "",
        strokeWidth: svg.getAttribute("stroke-width") || "",
        fill: svg.getAttribute("fill") || "",
        shapes
      });
    }
    return out;
  }

  function collectLandmarksAndSelectors() {
    const dataAttrCounts = {};
    const ariaLabels = [];
    const seenAria = new Set();
    const roleCounts = {};

    const all = document.querySelectorAll("*");
    const scanLimit = Math.min(all.length, 2500);
    for (let i = 0; i < scanLimit; i++) {
      const el = all[i];
      if (el.hasAttribute("data-grabdotdeck-ui") || el.hasAttribute("data-grabdotdeck-nav-item")) {
        continue;
      }
      for (const a of el.attributes) {
        if (a.name.startsWith("data-") && !a.name.startsWith("data-grabdotdeck")) {
          dataAttrCounts[a.name] = (dataAttrCounts[a.name] || 0) + 1;
        }
      }
      const role = el.getAttribute("role");
      if (role) {
        roleCounts[role] = (roleCounts[role] || 0) + 1;
      }
      const aria = sanitizeLabel(el.getAttribute("aria-label") || "");
      if (aria && !seenAria.has(aria) && ariaLabels.length < 100) {
        seenAria.add(aria);
        ariaLabels.push({
          tag: el.tagName.toLowerCase(),
          label: aria,
          selector: buildSelectorHint(el)
        });
      }
    }

    const pickSelectors = (list) => {
      const results = [];
      const seen = new Set();
      for (const sel of list) {
        let nodes;
        try {
          nodes = document.querySelectorAll(sel);
        } catch {
          continue;
        }
        for (const el of nodes) {
          if (seen.has(el) || el.closest("[data-grabdotdeck-ui]")) {
            continue;
          }
          const r = describeRect(el);
          if (r.w === 0 && r.h === 0) {
            continue;
          }
          seen.add(el);
          results.push({
            matchedBy: sel,
            selector: buildSelectorHint(el),
            tag: el.tagName.toLowerCase(),
            ariaLabel: sanitizeLabel(el.getAttribute("aria-label") || "") || undefined,
            rect: r,
            style: describeStyle(el)
          });
          if (results.length >= 12) {
            return results;
          }
        }
      }
      return results;
    };

    return {
      totalElementsScanned: scanLimit,
      roleCounts,
      dataAttributes: Object.entries(dataAttrCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 60)
        .map(([name, count]) => ({ name, count })),
      ariaLabels,
      keyRegions: pickSelectors([
        "aside[data-desk-side]",
        "aside[data-desk-side] > nav",
        "aside[data-desk-panel]",
        "aside[data-desk-panel] .desk-scroll",
        "aside[data-desk-panel] [data-cglow]",
        "aside[data-desk-panel] video[data-own-nap]",
        "main",
        '[role="main"]',
        "header",
        "footer",
        '[role="dialog"]',
        '[role="tablist"]',
        '[class*="player" i]',
        '[data-testid*="lyric" i]',
        '[class*="lyric" i]',
        ".desk-scroll"
      ]),
      mediaElements: {
        audioCount: document.querySelectorAll("audio").length,
        videoCount: document.querySelectorAll("video").length,
        canvasCount: document.querySelectorAll("canvas").length,
        iframeCount: document.querySelectorAll("iframe").length
      }
    };
  }

  function pickUnique(selectors, limit = 5, maxDepth = 2) {
    const seen = new Set();
    const out = [];
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        if (seen.has(el) || el.hasAttribute("data-grabdotdeck-ui") || el.hasAttribute("data-grabdotdeck-nav-item")) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          continue;
        }
        seen.add(el);
        const desc = describeElement(el, 0, maxDepth, 20, true);
        if (desc) {
          out.push(desc);
        }
        if (out.length >= limit) {
          return out;
        }
      }
    }
    return out;
  }

  // Короткий снимок (обратная совместимость)
  function collectSnapshot() {
    return {
      schema: "grabdotdeck-ui-snapshot-v2",
      capturedAt: new Date().toISOString(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      pathname: sanitizePathname(location.pathname),
      bodyStyle: describeStyle(document.body),
      rootCssVariables: collectCssVariables(),
      navigation: pickUnique(["aside[data-desk-side]", "aside nav", "aside", "nav", '[role="navigation"]'], 4, 2),
      headers: pickUnique(["header", '[role="banner"]'], 3, 2),
      mainAreas: pickUnique(["main", '[role="main"]', "#root > *", "#app > *"], 4, 2),
      playerBars: pickUnique(
        ["footer", '[role="contentinfo"]', '[class*="player" i]', '[aria-label*="плеер" i]'],
        4,
        2
      ),
      lyricsContainers: pickUnique(
        ["aside[data-desk-panel] .desk-scroll", '[data-testid*="lyric" i]', "[data-lyrics]", '[class*="lyric" i]'],
        3,
        2
      )
    };
  }

  // Полный безопасный дамп UI и дизайн-системы grab.
  function collectFullDump() {
    const styles = collectStylesheets();
    const cleanPath = sanitizePathname(location.pathname);
    const safeRoute = cleanPath.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "home";
    return {
      schema: "grabdotdeck-ui-full-dump-v3",
      capturedAt: new Date().toISOString(),
      routeSlug: safeRoute.slice(0, 40),
      pathname: cleanPath,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1
      },
      title: sanitizeLabel(document.title || ""),
      themeTokens: {
        rootCssVariables: collectCssVariables(),
        bodyStyle: describeStyle(document.body),
        htmlStyle: describeStyle(document.documentElement),
        fontFaces: styles.fontFaces,
        keyframes: styles.keyframes,
        sheetsMeta: styles.sheetsMeta,
        stylesTruncated: styles.truncated
      },
      stylesCss: styles.cssText,
      selectors: collectLandmarksAndSelectors(),
      icons: collectUiIcons(),
      domTree: describeElement(document.body, 0, 7, 28, true)
    };
  }

  globalThis.GrabDotDeckUiSnapshot = Object.freeze({
    collectSnapshot,
    collectFullDump,
    sanitizePathname,
    sanitizeLabel
  });
})();
