(() => {
  "use strict";

  const RAW_ORIGIN = "https://raw.githubusercontent.com";
  const GITHUB_ORIGIN = "https://github.com";
  const MAX_MANIFEST_BYTES = 200 * 1024;
  const MAX_CSS_BYTES = 100 * 1024;
  const MAX_README_BYTES = 64 * 1024;
  const MAX_DICTIONARY_BYTES = 128 * 1024;
  const MAX_DICTIONARY_WORDS = 2000;
  const MAX_WORD_LENGTH = 64;
  const MAX_CATALOG_ITEMS = 60;
  const REQUEST_TIMEOUT_MS = 10000;

  const PREVIEW_IMAGE_EXTS = Object.freeze([".png", ".jpg", ".jpeg", ".webp"]);
  const CSS_EXTS = Object.freeze([".css"]);
  const README_EXTS = Object.freeze([".md"]);
  const MANIFEST_EXTS = Object.freeze([".json"]);

  const REPO_PART_RE = /^[A-Za-z0-9_.-]+$/;
  const BRANCH_RE = /^[A-Za-z0-9._\-\/]{1,60}$/;
  const REL_PATH_RE = /^[A-Za-z0-9._\-\/]{1,140}$/;
  const VERSION_RE = /^[0-9]+\.[0-9]+(?:\.[0-9]+)?(?:-[A-Za-z0-9.-]+)?$/;

  function getSanitizeReport(cssText) {
    const shared = globalThis.GrabDotDeckShared;
    if (shared && typeof shared.sanitizeCssWithReport === "function") {
      return shared.sanitizeCssWithReport(cssText, MAX_CSS_BYTES);
    }
    if (shared && typeof shared.sanitizeCss === "function") {
      const css = shared.sanitizeCss(cssText, MAX_CSS_BYTES);
      return {
        css,
        policy: { ok: true, allowed: true, violations: [], sanitizedCss: css, notice: "" }
      };
    }
    // Fail-closed: без санитайзера сторонний CSS не применяется.
    return {
      css: "",
      policy: { ok: false, allowed: false, violations: [], sanitizedCss: "", notice: "Санитайзер недоступен." }
    };
  }

  function sanitizeId(raw) {
    const shared = globalThis.GrabDotDeckShared;
    if (shared && typeof shared.sanitizeRemoteId === "function") {
      return shared.sanitizeRemoteId(raw);
    }
    if (typeof raw !== "string") {
      return "";
    }
    return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 48);
  }

  function sanitizeHex(val) {
    if (typeof val !== "string") {
      return "#38261d";
    }
    const t = val.trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(t) ? t : "#38261d";
  }

  function sanitizeTags(arr) {
    if (!Array.isArray(arr)) {
      return [];
    }
    return arr
      .filter((t) => typeof t === "string" && t.trim().length > 0)
      .slice(0, 6)
      .map((t) => t.trim().slice(0, 24));
  }

  function sanitizeVersion(val) {
    if (typeof val !== "string") {
      return "";
    }
    const clean = val.trim().replace(/^v/i, "").slice(0, 20);
    return VERSION_RE.test(clean) ? clean : "";
  }

  function parseSemverParts(ver) {
    const clean = sanitizeVersion(ver);
    if (!clean) {
      return null;
    }
    const core = clean.split("-")[0];
    const nums = core.split(".").map((n) => Number.parseInt(n, 10));
    while (nums.length < 3) {
      nums.push(0);
    }
    return nums.every((n) => Number.isFinite(n)) ? nums : null;
  }

  function compareVersions(a, b) {
    const pa = parseSemverParts(a);
    const pb = parseSemverParts(b);
    if (!pa || !pb) {
      return 0;
    }
    for (let i = 0; i < 3; i += 1) {
      if (pa[i] > pb[i]) {
        return 1;
      }
      if (pa[i] < pb[i]) {
        return -1;
      }
    }
    return 0;
  }

  function isUpdateAvailable(installedVersion, catalogVersion) {
    if (!sanitizeVersion(catalogVersion)) {
      return false;
    }
    if (!sanitizeVersion(installedVersion)) {
      return true;
    }
    return compareVersions(catalogVersion, installedVersion) > 0;
  }

  function isVersionCompatible(currentVersion, minRequiredVersion) {
    if (!minRequiredVersion) {
      return true;
    }
    const cur = parseSemverParts(currentVersion);
    const min = parseSemverParts(minRequiredVersion);
    if (!cur || !min) {
      return true;
    }
    return compareVersions(currentVersion, minRequiredVersion) >= 0;
  }

  function parseRepoInput(input) {
    if (typeof input !== "string") {
      return null;
    }
    let cleaned = input.trim();
    if (!cleaned) {
      return null;
    }

    const urlMatch = cleaned.match(
      /^https?:\/\/(?:www\.)?github\.com\/([^\/\s?#]+)\/([^\/\s?#]+?)(?:\.git)?\/?(?:[?#].*)?$/i
    );
    if (urlMatch) {
      cleaned = `${urlMatch[1]}/${urlMatch[2]}`;
    } else if (/^github\.com\//i.test(cleaned)) {
      cleaned = cleaned.replace(/^github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
    }

    cleaned = cleaned.replace(/^\/+|\/+$/g, "");
    const parts = cleaned.split("/");
    if (parts.length !== 2) {
      return null;
    }
    const [owner, repo] = parts;
    if (!REPO_PART_RE.test(owner) || !REPO_PART_RE.test(repo)) {
      return null;
    }
    if (owner === "." || owner === ".." || repo === "." || repo === "..") {
      return null;
    }
    return {
      owner,
      repo,
      slug: `${owner}/${repo}`
    };
  }

  function isSafeRelativePath(relPath, allowedExts) {
    if (typeof relPath !== "string") {
      return false;
    }
    const trimmed = relPath.trim();
    if (!trimmed || trimmed.length > 140) {
      return false;
    }
    if (
      trimmed.startsWith("/") ||
      trimmed.includes("\\") ||
      trimmed.includes("?") ||
      trimmed.includes("#")
    ) {
      return false;
    }
    if (/^[a-zA-Z]+:/.test(trimmed)) {
      return false;
    }
    if (!REL_PATH_RE.test(trimmed)) {
      return false;
    }
    const segments = trimmed.split("/");
    for (const seg of segments) {
      if (!seg || seg === "." || seg === "..") {
        return false;
      }
    }
    if (Array.isArray(allowedExts) && allowedExts.length > 0) {
      const lower = trimmed.toLowerCase();
      if (!allowedExts.some((ext) => lower.endsWith(ext))) {
        return false;
      }
    }
    return true;
  }

  function getManifestBaseDir(manifestPath) {
    if (typeof manifestPath !== "string") {
      return "";
    }
    const idx = manifestPath.lastIndexOf("/");
    return idx === -1 ? "" : manifestPath.slice(0, idx);
  }

  function resolveEntryPath(manifestBaseDir, relPath, allowedExts) {
    if (!isSafeRelativePath(relPath, allowedExts)) {
      return "";
    }
    if (!manifestBaseDir) {
      return relPath.trim();
    }
    const combined = `${manifestBaseDir}/${relPath.trim()}`;
    return isSafeRelativePath(combined, allowedExts) ? combined : "";
  }

  function buildRawUrl(owner, repo, branch, relPath, allowedExts) {
    const parsedRepo = parseRepoInput(`${owner}/${repo}`);
    if (!parsedRepo) {
      throw new Error("Неверный формат репозитория (ожидается owner/repo).");
    }
    const cleanBranch = typeof branch === "string" ? branch.trim() : "main";
    if (!BRANCH_RE.test(cleanBranch) || cleanBranch.includes("..")) {
      throw new Error("Недопустимое имя ветки GitHub.");
    }
    if (!isSafeRelativePath(relPath, allowedExts)) {
      throw new Error("Недопустимый относительный путь файла.");
    }

    const encodedBranch = cleanBranch.split("/").map(encodeURIComponent).join("/");
    const encodedPath = relPath.trim().split("/").map(encodeURIComponent).join("/");
    const fullUrl = `${RAW_ORIGIN}/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/${encodedBranch}/${encodedPath}`;

    const check = new URL(fullUrl);
    if (check.origin !== RAW_ORIGIN || check.search || check.hash) {
      throw new Error("Запрещённый источник загрузки.");
    }
    return check.toString();
  }

  function buildSafePreviewUrl(source, previewImage) {
    if (!source || !source.owner || !source.repo || !previewImage) {
      return "";
    }
    try {
      return buildRawUrl(source.owner, source.repo, source.branch || "main", previewImage, PREVIEW_IMAGE_EXTS);
    } catch {
      return "";
    }
  }

  function buildGithubBlobUrl(source, relPath, allowedExts) {
    if (!source || !source.owner || !source.repo || !relPath) {
      return "";
    }
    try {
      const parsedRepo = parseRepoInput(`${source.owner}/${source.repo}`);
      const cleanBranch = typeof source.branch === "string" ? source.branch.trim() : "main";
      if (!parsedRepo || !BRANCH_RE.test(cleanBranch) || cleanBranch.includes("..")) {
        return "";
      }
      if (!isSafeRelativePath(relPath, allowedExts)) {
        return "";
      }
      const encodedBranch = cleanBranch.split("/").map(encodeURIComponent).join("/");
      const encodedPath = relPath.trim().split("/").map(encodeURIComponent).join("/");
      const url = new URL(`${GITHUB_ORIGIN}/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/blob/${encodedBranch}/${encodedPath}`);
      return url.origin === GITHUB_ORIGIN ? url.toString() : "";
    } catch {
      return "";
    }
  }

  function decodeUtf8Buffer(buffer) {
    if (typeof TextDecoder === "function") {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        throw new Error("Файл не является корректным UTF-8 текстом.");
      }
    }
    const bytes = new Uint8Array(buffer);
    let out = "";
    for (let i = 0; i < bytes.length; i += 4096) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
    }
    return out;
  }

  function byteLengthUtf8(text) {
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(text).length;
    }
    return text.length;
  }

  async function fetchTextLimited(url, maxBytes) {
    const parsed = new URL(url);
    if (parsed.origin !== RAW_ORIGIN) {
      throw new Error("Разрешены запросы только к raw.githubusercontent.com.");
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

    try {
      const response = await fetch(parsed.toString(), {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) {
        const httpErr = new Error(`GitHub вернул статус ${response.status}`);
        httpErr.status = response.status;
        throw httpErr;
      }
      if (response.url) {
        const finalUrl = new URL(response.url);
        if (finalUrl.origin !== RAW_ORIGIN) {
          throw new Error("Загрузка перенаправлена на запрещённый источник.");
        }
      }
      const lenHeader = response.headers.get("content-length");
      if (lenHeader && Number(lenHeader) > maxBytes) {
        throw new Error("Файл превышает допустимый размер.");
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > maxBytes) {
        throw new Error("Файл превышает допустимый размер.");
      }
      const text = decodeUtf8Buffer(buffer);
      if (byteLengthUtf8(text) > maxBytes) {
        throw new Error("Файл превышает допустимый размер.");
      }
      return text;
    } catch (err) {
      const webext = globalThis.GrabDotDeckWebExt;
      if (webext && typeof webext.hasHostPermission === "function") {
        let granted = true;
        try {
          granted = await webext.hasHostPermission(webext.GITHUB_RAW_ORIGIN_PATTERN);
        } catch {
          granted = true;
        }
        if (!granted) {
          const permErr = new Error(
            "Нет доступа к raw.githubusercontent.com. Откройте popup GrabDotDeck в панели браузера и нажмите «Разрешить доступ к GitHub»."
          );
          permErr.code = "HOST_PERMISSION_MISSING";
          throw permErr;
        }
      }
      throw err;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }

  function validateEntryCommon(raw, kind, allowInlineCss, source, manifestBaseDir) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const id = sanitizeId(raw.id);
    if (!id) {
      return null;
    }
    const rawCssPath = typeof raw.cssPath === "string" ? raw.cssPath.trim() : "";
    const cssPath = rawCssPath ? resolveEntryPath(manifestBaseDir, rawCssPath, CSS_EXTS) : "";
    if (rawCssPath && !cssPath) {
      return null;
    }

    const inlineCss = allowInlineCss && typeof raw.css === "string" ? raw.css : "";
    if (!cssPath && !inlineCss.trim()) {
      return null;
    }

    // previewImage: строго относительный путь внутри того же репозитория (.png, .jpg, .jpeg, .webp)
    const rawPreview = typeof raw.previewImage === "string" ? raw.previewImage.trim() : "";
    const previewImage = rawPreview ? resolveEntryPath(manifestBaseDir, rawPreview, PREVIEW_IMAGE_EXTS) : "";
    const previewImageUrl = previewImage && source ? buildSafePreviewUrl(source, previewImage) : "";

    // readmePath: опциональный безопасный .md-файл из того же репозитория
    const rawReadme = typeof raw.readmePath === "string" ? raw.readmePath.trim() : "";
    const readmePath = rawReadme ? resolveEntryPath(manifestBaseDir, rawReadme, README_EXTS) : "";

    const fullId = id.startsWith("gh_") ? id : `gh_${id}`;
    const displayName =
      kind === "theme"
        ? (typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 60) : (typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : fullId))
        : (typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : (typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 60) : fullId));

    const shared = globalThis.GrabDotDeckShared;
    const settingsSchema =
      shared && typeof shared.sanitizeSettingsSchema === "function"
        ? shared.sanitizeSettingsSchema(raw.settingsSchema)
        : [];

    const cssReport = inlineCss ? getSanitizeReport(inlineCss) : null;

    return {
      id: fullId,
      kind,
      label: displayName,
      name: displayName,
      author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim().slice(0, 40) : "GitHub",
      version: sanitizeVersion(raw.version) || "1.0.0",
      minGrabDotDeckVersion: sanitizeVersion(raw.minGrabDotDeckVersion),
      license: typeof raw.license === "string" ? raw.license.trim().slice(0, 32) : "",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "",
      swatches: Array.isArray(raw.swatches) ? raw.swatches.slice(0, 4).map(sanitizeHex) : ["#14161a", "#262a31", "#6ee7b7"],
      tags: sanitizeTags(raw.tags),
      cssPath,
      previewImage,
      previewImageUrl,
      readmePath,
      settingsSchema,
      sourceUrl: source && cssPath ? buildGithubBlobUrl(source, cssPath, CSS_EXTS) : "",
      policyStatus: cssReport ? (cssReport.policy.ok ? "passed" : "filtered") : "passed",
      policyBlockedCount: cssReport ? cssReport.policy.violations.length : 0,
      css: cssReport ? cssReport.css : "",
      source: "github"
    };
  }

  function validateDictionaryPayload(rawJson) {
    let rawWords = null;
    let matchMode = "word";
    let category = "tos";
    let version = "";

    if (Array.isArray(rawJson)) {
      rawWords = rawJson;
    } else if (rawJson && typeof rawJson === "object") {
      if (!Array.isArray(rawJson.words)) {
        throw new Error("Словарь должен содержать JSON-массив words[].");
      }
      rawWords = rawJson.words;
      if (rawJson.matchMode === "substring" || rawJson.matchMode === "word") {
        matchMode = rawJson.matchMode;
      }
      if (rawJson.category === "profanity" || rawJson.category === "tos") {
        category = rawJson.category;
      }
      if (typeof rawJson.version === "string") {
        version = sanitizeVersion(rawJson.version);
      }
    } else {
      throw new Error("Некорректный формат словаря (ожидается JSON-объект с words[]).");
    }

    const serialized = JSON.stringify(rawJson);
    if (byteLengthUtf8(serialized) > MAX_DICTIONARY_BYTES) {
      throw new Error("JSON-словарь превышает допустимый размер.");
    }

    const shared = globalThis.GrabDotDeckShared;
    let words = [];
    if (shared && typeof shared.sanitizeDictionaryWords === "function") {
      words = shared.sanitizeDictionaryWords(rawWords);
    } else {
      const seen = new Set();
      for (const item of rawWords) {
        if (typeof item !== "string") {
          continue;
        }
        const cleaned = item.replace(/[\u0000-\u001F\u007F<>]/g, "").trim();
        if (!cleaned || cleaned.length > MAX_WORD_LENGTH) {
          continue;
        }
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          words.push(cleaned);
        }
        if (words.length >= MAX_DICTIONARY_WORDS) {
          break;
        }
      }
    }

    if (!words.length) {
      throw new Error("Словарь не содержит допустимых строк в words[].");
    }

    return {
      words,
      wordCount: words.length,
      matchMode,
      category,
      version
    };
  }

  function validateDictionaryEntry(raw, allowInlineWords, source, manifestBaseDir) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const id = sanitizeId(raw.id);
    if (!id) {
      return null;
    }
    const rawJsonPath = typeof raw.jsonPath === "string" ? raw.jsonPath.trim() : "";
    const jsonPath = rawJsonPath ? resolveEntryPath(manifestBaseDir, rawJsonPath, MANIFEST_EXTS) : "";
    if (rawJsonPath && !jsonPath) {
      return null;
    }

    let inlineWords = [];
    if (allowInlineWords && Array.isArray(raw.words)) {
      try {
        inlineWords = validateDictionaryPayload({
          words: raw.words,
          matchMode: raw.matchMode,
          category: raw.category
        }).words;
      } catch {
        inlineWords = [];
      }
    }
    if (!jsonPath && !inlineWords.length) {
      return null;
    }

    const fullId = id.startsWith("gh_") ? id : `gh_${id}`;
    const displayName =
      typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim().slice(0, 60)
        : (typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 60) : fullId);

    const category = raw.category === "profanity" ? "profanity" : "tos";
    const matchMode = raw.matchMode === "substring" ? "substring" : "word";

    return {
      id: fullId,
      kind: "dictionary",
      label: displayName,
      name: displayName,
      author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim().slice(0, 40) : "GitHub",
      version: sanitizeVersion(raw.version) || "1.0.0",
      minGrabDotDeckVersion: sanitizeVersion(raw.minGrabDotDeckVersion),
      license: typeof raw.license === "string" ? raw.license.trim().slice(0, 32) : "",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "",
      swatches: Array.isArray(raw.swatches)
        ? raw.swatches.slice(0, 4).map(sanitizeHex)
        : (category === "profanity" ? ["#1a1410", "#452815", "#f59e0b"] : ["#1e1112", "#4a1d1f", "#ef4444"]),
      tags: sanitizeTags(raw.tags),
      jsonPath,
      category,
      matchMode,
      words: inlineWords,
      wordCount: inlineWords.length,
      sourceUrl: source && jsonPath ? buildGithubBlobUrl(source, jsonPath, MANIFEST_EXTS) : "",
      source: "github"
    };
  }

  function validateManifest(raw, allowInlineCss = false, source = null, manifestPath = "") {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Некорректный формат marketplace.json.");
    }
    const baseDir = getManifestBaseDir(manifestPath);

    const themes = [];
    const seenThemes = new Set();
    if (Array.isArray(raw.themes)) {
      for (const item of raw.themes) {
        const entry = validateEntryCommon(item, "theme", allowInlineCss, source, baseDir);
        if (entry && !seenThemes.has(entry.id) && themes.length < MAX_CATALOG_ITEMS) {
          seenThemes.add(entry.id);
          themes.push(entry);
        }
      }
    }

    const snippets = [];
    const seenSnippets = new Set();
    if (Array.isArray(raw.snippets)) {
      for (const item of raw.snippets) {
        const entry = validateEntryCommon(item, "snippet", allowInlineCss, source, baseDir);
        if (entry && !seenSnippets.has(entry.id) && snippets.length < MAX_CATALOG_ITEMS) {
          seenSnippets.add(entry.id);
          snippets.push(entry);
        }
      }
    }

    const dictionaries = [];
    const seenDictionaries = new Set();
    if (Array.isArray(raw.dictionaries)) {
      for (const item of raw.dictionaries) {
        const entry = validateDictionaryEntry(item, allowInlineCss, source, baseDir);
        if (entry && !seenDictionaries.has(entry.id) && dictionaries.length < MAX_CATALOG_ITEMS) {
          seenDictionaries.add(entry.id);
          dictionaries.push(entry);
        }
      }
    }

    return {
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : "GrabDotDeck GitHub Market",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 240) : "",
      themes,
      snippets,
      dictionaries
    };
  }

  async function fetchCatalog(config) {
    const parsedRepo = parseRepoInput(config && config.repo);
    if (!parsedRepo) {
      throw new Error("Укажите репозиторий в формате owner/repo.");
    }
    const branch =
      config && typeof config.branch === "string" && config.branch.trim()
        ? config.branch.trim()
        : "main";
    const manifestPath =
      config && typeof config.manifestPath === "string" && config.manifestPath.trim()
        ? config.manifestPath.trim()
        : "github-marketplace-template/marketplace.json";

    const url = buildRawUrl(parsedRepo.owner, parsedRepo.repo, branch, manifestPath, MANIFEST_EXTS);
    const rawText = await fetchTextLimited(url, MAX_MANIFEST_BYTES);

    let parsedJson;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new Error("marketplace.json содержит невалидный JSON.");
    }

    const source = {
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      slug: parsedRepo.slug,
      branch,
      manifestPath
    };

    const manifest = validateManifest(parsedJson, false, source, manifestPath);
    return {
      ...manifest,
      isDemo: false,
      source
    };
  }

  async function fetchCssWithReportForEntry(source, entry, options) {
    if (!entry || typeof entry !== "object") {
      throw new Error("Пустая карточка каталога.");
    }
    const isDemo = !!(options && options.isDemo);
    let rawCss = "";
    if (!source && isDemo && typeof entry.css === "string" && entry.css.trim()) {
      rawCss = entry.css;
    } else {
      if (!entry.cssPath || !source || !source.owner || !source.repo) {
        throw new Error("У элемента каталога нет безопасного cssPath.");
      }
      const url = buildRawUrl(source.owner, source.repo, source.branch || "main", entry.cssPath, CSS_EXTS);
      rawCss = await fetchTextLimited(url, MAX_CSS_BYTES);
    }

    const report = getSanitizeReport(rawCss);
    if (!report.css.trim()) {
      if (report.policy && !report.policy.ok) {
        throw new Error(report.policy.notice || "Policy Guard полностью заблокировал CSS.");
      }
      throw new Error("Загруженный CSS-файл пуст.");
    }
    return report;
  }

  async function fetchCssForEntry(source, entry, options) {
    const report = await fetchCssWithReportForEntry(source, entry, options);
    return report.css;
  }

  async function fetchReadmeForEntry(source, entry) {
    if (!entry || !entry.readmePath || !source || !source.owner || !source.repo) {
      throw new Error("README недоступен для этой карточки.");
    }
    const url = buildRawUrl(source.owner, source.repo, source.branch || "main", entry.readmePath, README_EXTS);
    return await fetchTextLimited(url, MAX_README_BYTES);
  }

  async function fetchDictionaryForEntry(source, entry, options) {
    if (!entry || typeof entry !== "object") {
      throw new Error("Пустая карточка словаря.");
    }
    const isDemo = !!(options && options.isDemo);
    let parsedJson;
    if (!source && isDemo && Array.isArray(entry.words) && entry.words.length > 0) {
      parsedJson = {
        words: entry.words,
        matchMode: entry.matchMode,
        category: entry.category,
        version: entry.version
      };
    } else {
      if (!entry.jsonPath || !source || !source.owner || !source.repo) {
        throw new Error("У словаря нет безопасного jsonPath.");
      }
      const url = buildRawUrl(source.owner, source.repo, source.branch || "main", entry.jsonPath, MANIFEST_EXTS);
      const rawText = await fetchTextLimited(url, MAX_DICTIONARY_BYTES);
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new Error("Файл словаря содержит невалидный JSON.");
      }
    }
    return validateDictionaryPayload(parsedJson);
  }

  function getDemoCatalog() {
    const rawDemo = {
      name: "GrabDotDeck Template Demo",
      description:
        "Локальный демо-каталог (копия официального шаблона). Работает офлайн и когда репозиторий приватный.",
      themes: [
        {
          id: "cyber_amber",
          label: "Кибер-янтарь",
          author: "GrabDotDeck Template",
          version: "1.1.0",
          minGrabDotDeckVersion: "0.7.0",
          license: "MIT",
          description:
            "Тёмный графит с тёплым янтарно-золотым акцентом для ночных стримов и долгой работы. Не затрагивает функциональность и элементы Grab+.",
          swatches: ["#0e0c0a", "#1b1713", "#f59e0b"],
          tags: ["тёмная", "янтарь", "демо"],
          settingsSchema: [
            {
              key: "accentColor",
              varName: "--grabdotdeck-accent-color",
              label: "Цвет акцента",
              type: "color",
              default: "#f59e0b"
            }
          ],
          css: "html[data-grabdotdeck-enabled][data-theme][data-room], html[data-grabdotdeck-enabled][data-theme], html[data-grabdotdeck-enabled][data-room], html[data-theme][data-room], html[data-theme], html[data-room], html { --color-pink: #0e0c0a !important; --color-pink-lo: #090806 !important; --pink-rgb: 14 12 10 !important; --f-night: #0e0c0a !important; --f-night-rgb: 14 12 10 !important; --f-d: 14 12 10 !important; --sh-rgb: 6 4 2 !important; --color-milk: #1b1713 !important; --milk-rgb: 27 23 19 !important; --f-sheet: #1b1713 !important; --color-echo: #332a21 !important; --echo-rgb: 51 42 33 !important; --color-ink: #f8ecd8 !important; --ink-rgb: 248 236 216 !important; --f-l: 248 236 216 !important; --color-hot: var(--grabdotdeck-accent-color, #f59e0b) !important; --hot-rgb: 245 158 11 !important; --hot-hi: #fbbf24 !important; --hot-lo: #d97706 !important; --color-snow: #241404 !important; --rm-page: #0e0c0a !important; --rm-page-rgb: 14 12 10 !important; --rm-bar: #28211b !important; --rm-bar-rgb: 40 33 27 !important; --rm-bar-fg: #f8ecd8 !important; --rm-hot-fg: #241404 !important; --room: radial-gradient(120% 45% at 50% -12%, rgb(245 158 11 / 0.1), rgb(245 158 11 / 0) 60%), #0e0c0a !important; }"
        },
        {
          id: "ocean_glass",
          label: "Океанское стекло",
          author: "GrabDotDeck Template",
          version: "1.1.0",
          minGrabDotDeckVersion: "0.7.0",
          license: "MIT",
          description:
            "Глубокий сине-бирюзовый фон с чистым неоново-голубым акцентом. Поддерживает читаемые контрастные подложки для текста песни.",
          swatches: ["#07131a", "#0f222d", "#38bdf8"],
          tags: ["синяя", "контраст", "демо"],
          css: "html[data-grabdotdeck-enabled][data-theme][data-room], html[data-grabdotdeck-enabled][data-theme], html[data-grabdotdeck-enabled][data-room], html[data-theme][data-room], html[data-theme], html[data-room], html { --color-pink: #07131a !important; --color-pink-lo: #040c11 !important; --pink-rgb: 7 19 26 !important; --f-night: #07131a !important; --f-night-rgb: 7 19 26 !important; --f-d: 7 19 26 !important; --sh-rgb: 2 8 12 !important; --color-milk: #0f222d !important; --milk-rgb: 15 34 45 !important; --f-sheet: #0f222d !important; --color-echo: #1d3c4d !important; --echo-rgb: 29 60 77 !important; --color-ink: #e0f2fe !important; --ink-rgb: 224 242 254 !important; --f-l: 224 242 254 !important; --color-hot: #38bdf8 !important; --hot-rgb: 56 189 248 !important; --hot-hi: #7dd3fc !important; --hot-lo: #0284c7 !important; --color-snow: #041d2b !important; --rm-page: #07131a !important; --rm-page-rgb: 7 19 26 !important; --rm-bar: #152e3c !important; --rm-bar-rgb: 21 46 60 !important; --rm-bar-fg: #e0f2fe !important; --rm-hot-fg: #041d2b !important; --room: radial-gradient(120% 45% at 50% -12%, rgb(56 189 248 / 0.11), rgb(56 189 248 / 0) 60%), #07131a !important; }"
        }
      ],
      snippets: [
        {
          id: "minimal_bar",
          name: "Тонкая панель плеера",
          author: "GrabDotDeck Template",
          version: "1.1.0",
          minGrabDotDeckVersion: "0.7.0",
          license: "MIT",
          description:
            "Делает нижнюю полосу плеера (div[data-desk-bar]) компактнее и аккуратнее, освобождая больше места для списка треков.",
          swatches: ["#14181f", "#242b38", "#6ee7b7"],
          tags: ["плеер", "компактно", "демо"],
          settingsSchema: [
            {
              key: "barHeight",
              varName: "--grabdotdeck-bar-height",
              label: "Высота плеера",
              type: "range",
              min: 58,
              max: 96,
              step: 2,
              unit: "px",
              default: 74
            },
            {
              key: "barRadius",
              varName: "--grabdotdeck-bar-radius",
              label: "Скругление углов",
              type: "range",
              min: 0,
              max: 24,
              step: 2,
              unit: "px",
              default: 14
            }
          ],
          css: "div[data-desk-bar] { min-height: var(--grabdotdeck-bar-height, 74px) !important; height: var(--grabdotdeck-bar-height, 74px) !important; border-radius: var(--grabdotdeck-bar-radius, 14px) !important; }"
        },
        {
          id: "soft_glow",
          name: "Мягкая рамка панелей",
          author: "GrabDotDeck Template",
          version: "1.1.0",
          minGrabDotDeckVersion: "0.7.0",
          license: "MIT",
          description:
            "Добавляет едва заметную акцентную обводку панелям grab. под текущую выбранную тему без снижения производительности.",
          swatches: ["#18131a", "#2e2233", "#f0b98d"],
          tags: ["стиль", "акцент", "демо"],
          css: "aside[data-desk-side], aside[data-desk-panel], div[data-desk-wall], div[data-desk-bar] { box-shadow: 0 0 0 1px rgb(var(--hot-rgb, 240 185 141) / 0.18), 0 18px 42px -28px rgb(var(--sh-rgb, 16 8 5) / 0.72) !important; }"
        }
      ],
      dictionaries: [
        {
          id: "ru_twitch_safe",
          name: "RU Twitch Safe (пример)",
          author: "GrabDotDeck Template",
          version: "1.0.0",
          minGrabDotDeckVersion: "0.7.0",
          license: "MIT",
          category: "tos",
          matchMode: "word",
          description:
            "Пример обновляемого JSON-словаря для Lyrics Safety (только безопасный массив words[], без JS).",
          tags: ["словарь", "twitch", "tos"],
          words: ["запреткадемо", "примертос", "стопсловодемо", "проверкасловаря"]
        }
      ]
    };

    const validated = validateManifest(rawDemo, true, null, "");
    return {
      ...validated,
      isDemo: true,
      source: null
    };
  }

  globalThis.GrabDotDeckGitHub = Object.freeze({
    RAW_ORIGIN,
    GITHUB_ORIGIN,
    PREVIEW_IMAGE_EXTS,
    README_EXTS,
    MAX_DICTIONARY_BYTES,
    parseRepoInput,
    isSafeRelativePath,
    compareVersions,
    isUpdateAvailable,
    isVersionCompatible,
    buildRawUrl,
    buildSafePreviewUrl,
    buildGithubBlobUrl,
    validateManifest,
    validateDictionaryPayload,
    getDemoCatalog,
    fetchCatalog,
    fetchCssForEntry,
    fetchCssWithReportForEntry,
    fetchDictionaryForEntry,
    fetchReadmeForEntry
  });
})();
