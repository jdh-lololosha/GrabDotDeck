(() => {
  "use strict";

  const STORAGE_KEY = "grabdotdeckSettings";
  const MAX_CUSTOM_CSS_LENGTH = 50000;
  const MAX_REMOTE_CSS_LENGTH = 100000;
  const MAX_DICTIONARY_BYTES = 128 * 1024;
  const MAX_DICTIONARY_WORDS = 2000;
  const MAX_WORD_LENGTH = 64;
  const MAX_SCHEMA_FIELDS = 16;
  const MAX_INSTALLED_REMOTE = 30;

  const DEFAULT_GITHUB_SOURCE = Object.freeze({
    repo: "jdh-lololosha/GrabDotDeck",
    branch: "main",
    manifestPath: "github-marketplace-template/marketplace.json"
  });

  const ALLOWED_THEMES = Object.freeze([
    "default"
  ]);

  const ALLOWED_SNIPPETS = Object.freeze([]);

  function cloneDefaults() {
    return {
      enabled: true,
      theme: "default",
      customCss: "",
      snippets: {},
      plugins: {
        lyrics_safety: {
          enabled: false,
          profanity: false,
          tos: false,
          customWords: []
        },
        keyboard_hints: {
          enabled: false
        }
      },
      github: {
        repo: DEFAULT_GITHUB_SOURCE.repo,
        branch: DEFAULT_GITHUB_SOURCE.branch,
        manifestPath: DEFAULT_GITHUB_SOURCE.manifestPath,
        sources: [],
        installedThemes: [],
        installedSnippets: {},
        installedDictionaries: {}
      }
    };
  }

  function sanitizeRemoteId(value) {
    if (typeof value !== "string") {
      return "";
    }
    const clean = value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return clean.slice(0, 48);
  }

  // Структурные символы CSS: если \XXXXXX декодируется в один из них,
  // escape остаётся нетронутым, чтобы раскрытие escape не могло создать
  // новые строки, комментарии, блоки или селекторы-атрибуты.
  const KEEP_ESCAPED_CHARS = new Set('"\'\\{};()[]/*');
  // Разрешённые блочные at-правила; всё остальное (@import, @font-face,
  // @namespace, @charset, @document и пр.) удаляется целиком.
  const ALLOWED_AT_RULES = new Set([
    "media",
    "supports",
    "keyframes",
    "-webkit-keyframes",
    "-moz-keyframes",
    "layer",
    "container",
    "property"
  ]);
  const BLOCKED_PROPERTIES = new Set(["behavior", "-moz-binding"]);
  const OVERLAY_GEOMETRY_PROPERTIES = new Set([
    "position",
    "z-index",
    "inset",
    "top",
    "left",
    "right",
    "bottom"
  ]);
  const OVERLAY_Z_INDEX_LIMIT = 10000;
  const FULLSCREEN_SIZE_VALUES = new Set([
    "100%",
    "100vw",
    "100vh",
    "100vmax",
    "100vmin",
    "100dvw",
    "100dvh",
    "100svw",
    "100svh",
    "100lvw",
    "100lvh"
  ]);

  function decodeCssEscapeAt(value, index) {
    // value[index] === "\\". Возвращает [символ, следующая позиция].
    const rest = value.slice(index + 1, index + 8);
    const hexMatch = rest.match(/^[0-9a-fA-F]{1,6}/);
    if (hexMatch) {
      let consumed = 1 + hexMatch[0].length;
      const after = value.slice(index + consumed);
      if (/^\r\n/.test(after)) {
        consumed += 2;
      } else if (/^[ \t\r\n\f]/.test(after)) {
        consumed += 1;
      }
      let codePoint = Number.parseInt(hexMatch[0], 16);
      if (!Number.isFinite(codePoint) || codePoint === 0 || codePoint > 0x10ffff) {
        codePoint = 0xfffd;
      }
      return [String.fromCodePoint(codePoint), index + consumed];
    }
    const next = value[index + 1];
    if (next === undefined) {
      return ["\\", index + 1];
    }
    if (next === "\n" || next === "\r" || next === "\f") {
      return ["", index + (next === "\r" && value[index + 2] === "\n" ? 3 : 2)];
    }
    return [next, index + 2];
  }

  // Разворачивает CSS-escape ДО всех проверок: "\40import" и "e\78pression("
  // превращаются в "@import" и "expression(" и блокируются. Экраны структурных
  // символов сохраняются, поэтому раскрытие не может создать новый синтаксис.
  function unfoldCssEscapes(value) {
    let out = "";
    let i = 0;
    while (i < value.length) {
      const ch = value[i];
      if (ch !== "\\") {
        out += ch;
        i += 1;
        continue;
      }
      const [decoded, nextIndex] = decodeCssEscapeAt(value, i);
      if (decoded && (KEEP_ESCAPED_CHARS.has(decoded) || decoded.charCodeAt(0) <= 0x20 || decoded.charCodeAt(0) === 0x7f)) {
        out += value.slice(i, nextIndex);
      } else {
        out += decoded;
      }
      i = nextIndex;
    }
    return out;
  }

  function skipCssString(value, start) {
    // value[start] — открывающая кавычка. Возвращает индекс после конца строки.
    const quote = value[start];
    let i = start + 1;
    while (i < value.length) {
      const ch = value[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) {
        return i + 1;
      }
      if (ch === "\n" || ch === "\r") {
        return i; // незакрытая строка обрывается переводом строки
      }
      i += 1;
    }
    return value.length;
  }

  function findMatchingBrace(value, start) {
    let depth = 1;
    let i = start + 1;
    while (i < value.length) {
      const ch = value[i];
      if (ch === "/" && value[i + 1] === "*") {
        const end = value.indexOf("*/", i + 2);
        i = end === -1 ? value.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        i = skipCssString(value, i);
        continue;
      }
      if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          return i;
        }
      }
      i += 1;
    }
    return -1;
  }

  function removeFunctionCalls(segment, namePattern) {
    let out = segment;
    for (let guard = 0; guard < 500; guard += 1) {
      const match = out.match(namePattern);
      if (!match) {
        break;
      }
      const openIdx = match.index + match[0].length - 1;
      let depth = 1;
      let k = openIdx + 1;
      while (k < out.length && depth > 0) {
        if (out[k] === "(") {
          depth += 1;
        } else if (out[k] === ")") {
          depth -= 1;
        }
        k += 1;
      }
      out = out.slice(0, match.index) + out.slice(k);
    }
    return out;
  }

  // Удаляет url(...), expression(...), javascript:, vbscript: и data:
  // только ВНЕ строковых литералов (содержимое строк CSS инертно).
  function scrubDangerousText(segment) {
    let out = removeFunctionCalls(segment, /\burl\s*\(/i);
    out = removeFunctionCalls(out, /\bexpression\s*\(/i);
    out = out.replace(/\b(?:java|vb)script\s*:/gi, "");
    out = out.replace(/\bdata\s*:/gi, "");
    return out;
  }

  function mapNonStringSegments(text, mapper) {
    let out = "";
    let i = 0;
    while (i < text.length) {
      if (text[i] === '"' || text[i] === "'") {
        const end = skipCssString(text, i);
        out += text.slice(i, end);
        i = end;
        continue;
      }
      let j = i;
      while (j < text.length && text[j] !== '"' && text[j] !== "'") {
        j += 1;
      }
      out += mapper(text.slice(i, j));
      i = j;
    }
    return out;
  }

  function stripImportant(value) {
    return value.replace(/!important/gi, "").trim();
  }

  function isZeroLength(value) {
    return /^-?0(?:\.0+)?(?:px|%|em|rem|vw|vh|vmax|vmin|ch|ex)?$/i.test(value.trim());
  }

  function isFullscreenSize(value) {
    return FULLSCREEN_SIZE_VALUES.has(stripImportant(value).toLowerCase());
  }

  function isInsetZero(value) {
    return stripImportant(value).split(/\s+/).every((part) => isZeroLength(part));
  }

  function parseZIndex(value) {
    const match = stripImportant(value).match(/^-?\d+$/);
    return match ? Number.parseInt(match[0], 10) : Number.NaN;
  }

  function splitDeclarations(text) {
    const parts = [];
    let current = "";
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const end = skipCssString(text, i);
        current += text.slice(i, end);
        i = end;
        continue;
      }
      if (ch === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        i = end === -1 ? text.length : end + 2;
        current += " ";
        continue;
      }
      if (ch === ";") {
        parts.push(current);
        current = "";
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
    }
    if (current.trim()) {
      parts.push(current);
    }
    return parts;
  }

  function sanitizeDeclarations(text) {
    const kept = [];
    const props = new Map();
    for (const decl of splitDeclarations(text)) {
      if (decl.includes("{") || decl.includes("}")) {
        continue; // вложенные блоки внутри объявлений отбрасываем
      }
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) {
        const scrubbed = mapNonStringSegments(decl, scrubDangerousText).trim();
        if (scrubbed) {
          kept.push(scrubbed);
        }
        continue;
      }
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      if (!prop || BLOCKED_PROPERTIES.has(prop)) {
        continue; // behavior:, -moz-binding и пустые свойства
      }
      const value = mapNonStringSegments(decl.slice(colonIdx + 1), scrubDangerousText).trim();
      if (!value) {
        continue;
      }
      props.set(prop, stripImportant(value).toLowerCase());
      kept.push(`${prop}: ${value}`);
    }

    // Опасный полноэкранный оверлей: position: fixed/absolute + огромный
    // z-index ИЛИ покрытие всего экрана. Нейтрализуем только геометрию,
    // сохраняя цвета и остальные стили темы.
    const position = props.has("position") ? props.get("position") : "";
    if (position === "fixed" || position === "absolute") {
      const zIndex = props.has("z-index") ? parseZIndex(String(props.get("z-index"))) : Number.NaN;
      const topish = props.has("inset")
        ? isInsetZero(String(props.get("inset")))
        : props.has("top") && isZeroLength(String(props.get("top")));
      const leftish = props.has("inset")
        ? isInsetZero(String(props.get("inset")))
        : props.has("left") && isZeroLength(String(props.get("left")));
      const fullW =
        (props.has("width") && isFullscreenSize(String(props.get("width")))) ||
        (props.has("min-width") && isFullscreenSize(String(props.get("min-width"))));
      const fullH =
        (props.has("height") && isFullscreenSize(String(props.get("height")))) ||
        (props.has("min-height") && isFullscreenSize(String(props.get("min-height"))));
      const hugeZ = !Number.isNaN(zIndex) && zIndex >= OVERLAY_Z_INDEX_LIMIT;
      if (hugeZ || (topish && leftish && fullW && fullH)) {
        return kept
          .filter((line) => !OVERLAY_GEOMETRY_PROPERTIES.has(line.slice(0, line.indexOf(":")).trim()))
          .join("; ");
      }
    }
    return kept.join("; ");
  }

  function isDangerousSelector(selector) {
    // Атрибутные селекторы по значениям полей ввода (CSS-эксфильтрация значений).
    if (/\binput\s*\[\s*['"]?\s*value/i.test(selector)) {
      return true;
    }
    return /\[\s*['"]?\s*value\s*(?:[\^$*|~]?=)/i.test(selector);
  }

  function sanitizeRuleBlock(rawPrelude, inner, closed) {
    const prelude = mapNonStringSegments(rawPrelude, scrubDangerousText);
    const selector = prelude.trim();
    if (!selector) {
      return "";
    }
    if (selector.startsWith("@")) {
      const nameMatch = selector.match(/^@([-A-Za-z0-9]*)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : "";
      if (!ALLOWED_AT_RULES.has(name)) {
        return ""; // @import, @font-face, @namespace и прочие — блокируются целиком
      }
      const cleanedInner = sanitizeCssChunk(inner);
      return `${selector} {${cleanedInner ? ` ${cleanedInner}` : ""}${closed ? " }" : ""}`;
    }
    if (isDangerousSelector(selector)) {
      return "";
    }
    const decls = sanitizeDeclarations(inner);
    if (!decls) {
      return "";
    }
    return `${selector}{ ${decls} }`;
  }

  function sanitizeStatementText(text) {
    const trimmed = text.trim();
    if (!trimmed) {
      return "";
    }
    if (trimmed.startsWith("@")) {
      const nameMatch = trimmed.match(/^@([-A-Za-z0-9]*)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : "";
      return name === "layer" ? trimmed : "";
    }
    const scrubbed = mapNonStringSegments(text, scrubDangerousText);
    return scrubbed.trim() ? scrubbed : "";
  }

  function sanitizeCssChunk(cssText) {
    let result = "";
    let buffer = "";
    let i = 0;
    const n = cssText.length;
    while (i < n) {
      const ch = cssText[i];
      if (ch === "/" && cssText[i + 1] === "*") {
        const end = cssText.indexOf("*/", i + 2);
        i = end === -1 ? n : end + 2;
        buffer += " "; // комментарий корректно схлопывается в один пробел
        continue;
      }
      if (ch === '"' || ch === "'") {
        const end = skipCssString(cssText, i);
        buffer += cssText.slice(i, end);
        i = end;
        continue;
      }
      if (ch === "{") {
        const closeIdx = findMatchingBrace(cssText, i);
        const innerEnd = closeIdx === -1 ? n : closeIdx;
        const block = sanitizeRuleBlock(buffer, cssText.slice(i + 1, innerEnd), closeIdx !== -1);
        if (block) {
          result += block + " ";
        }
        buffer = "";
        i = closeIdx === -1 ? n : closeIdx + 1;
        continue;
      }
      if (ch === "}") {
        buffer = ""; // лишняя закрывающая скобка — сбрасываем буфер
        i += 1;
        continue;
      }
      if (ch === ";") {
        const stmt = sanitizeStatementText(buffer);
        if (stmt) {
          result += stmt + "; ";
        }
        buffer = "";
        i += 1;
        continue;
      }
      buffer += ch;
      i += 1;
    }
    if (buffer.trim()) {
      const stmt = sanitizeStatementText(buffer);
      if (stmt) {
        result += stmt;
      }
    }
    return result.trim();
  }

  function sanitizeCssWithReport(value, maxLen = MAX_REMOTE_CSS_LENGTH) {
    if (typeof value !== "string") {
      return {
        css: "",
        policy: { ok: true, allowed: true, violations: [], sanitizedCss: "", notice: "" }
      };
    }
    const limited = value.slice(0, maxLen).replace(/\0/g, "\uFFFD");
    const unfolded = unfoldCssEscapes(limited);
    const cleaned = sanitizeCssChunk(unfolded).slice(0, maxLen);

    const guard = globalThis.GrabDotDeckPolicyGuard;
    if (guard && typeof guard.checkCssPolicy === "function") {
      const policy = guard.checkCssPolicy(cleaned);
      return {
        css: policy.sanitizedCss.slice(0, maxLen),
        policy
      };
    }
    return {
      css: cleaned,
      policy: { ok: true, allowed: true, violations: [], sanitizedCss: cleaned, notice: "" }
    };
  }

  function sanitizeCss(value, maxLen = MAX_REMOTE_CSS_LENGTH) {
    return sanitizeCssWithReport(value, maxLen).css;
  }

  function sanitizeHexColor(val) {
    if (typeof val !== "string") {
      return "#38261d";
    }
    const t = val.trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(t) ? t : "#38261d";
  }

  function sanitizePolicyStatus(val) {
    return val === "passed" || val === "filtered" || val === "blocked" ? val : "passed";
  }

  const SAFE_VAR_NAME_RE = /^--grabdotdeck-[a-z0-9-]{1,40}$/;
  const SAFE_FIELD_KEY_RE = /^[a-z0-9_-]{1,32}$/;
  const SAFE_UNITS = new Set(["", "px", "%", "em", "rem", "deg", "s", "ms", "vw", "vh"]);
  const SAFE_CSS_TOKEN_RE = /^[#a-zA-Z0-9.,%+\-\s]{1,48}$/;
  const FORBIDDEN_CSS_VALUE_RE = /(?:url|expression|javascript|vbscript|data|important|@|;|\{|\}|\(|\)|\\|\/\*|\*\/|:|"|'|\r|\n|<|>)/i;

  function sanitizeSafeCssToken(val, fallback) {
    if (typeof val !== "string") {
      return fallback;
    }
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 48) {
      return fallback;
    }
    if (FORBIDDEN_CSS_VALUE_RE.test(trimmed)) {
      return fallback;
    }
    if (!SAFE_CSS_TOKEN_RE.test(trimmed)) {
      return fallback;
    }
    return trimmed;
  }

  function sanitizeSettingField(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const key = typeof raw.key === "string" ? raw.key.trim().toLowerCase() : "";
    const varName = typeof raw.varName === "string" ? raw.varName.trim().toLowerCase() : "";
    if (!SAFE_FIELD_KEY_RE.test(key) || !SAFE_VAR_NAME_RE.test(varName)) {
      return null;
    }
    const type = typeof raw.type === "string" ? raw.type.trim().toLowerCase() : "";
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 48) : key;

    if (type === "color") {
      const def = typeof raw.default === "string" && /^#[0-9a-fA-F]{3,8}$/.test(raw.default.trim())
        ? raw.default.trim()
        : "#f59e0b";
      return { key, varName, label, type: "color", default: def };
    }

    if (type === "range") {
      const min = Number(raw.min);
      const max = Number(raw.max);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
        return null;
      }
      const rawStep = Number(raw.step);
      const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
      const unit = typeof raw.unit === "string" && SAFE_UNITS.has(raw.unit.trim()) ? raw.unit.trim() : "";
      const rawDef = Number(raw.default);
      const clampedDef = Number.isFinite(rawDef) ? Math.min(max, Math.max(min, rawDef)) : min;
      return { key, varName, label, type: "range", min, max, step, unit, default: clampedDef };
    }

    if (type === "toggle") {
      const onValue = sanitizeSafeCssToken(raw.onValue, "1");
      const offValue = sanitizeSafeCssToken(raw.offValue, "0");
      return { key, varName, label, type: "toggle", onValue, offValue, default: Boolean(raw.default) };
    }

    if (type === "select") {
      if (!Array.isArray(raw.options) || raw.options.length === 0) {
        return null;
      }
      const options = [];
      const seenVals = new Set();
      for (const opt of raw.options) {
        if (!opt || typeof opt !== "object" || Array.isArray(opt)) {
          continue;
        }
        const value = sanitizeSafeCssToken(opt.value, "");
        if (!value || seenVals.has(value)) {
          continue;
        }
        const optLabel = typeof opt.label === "string" && opt.label.trim() ? opt.label.trim().slice(0, 40) : value;
        seenVals.add(value);
        options.push({ label: optLabel, value });
        if (options.length >= 12) {
          break;
        }
      }
      if (!options.length) {
        return null;
      }
      const rawDef = typeof raw.default === "string" ? raw.default.trim() : "";
      const def = options.some((o) => o.value === rawDef) ? rawDef : options[0].value;
      return { key, varName, label, type: "select", options, default: def };
    }

    return null;
  }

  function sanitizeSettingsSchema(rawSchema) {
    if (!Array.isArray(rawSchema)) {
      return [];
    }
    const out = [];
    const seenKeys = new Set();
    const seenVars = new Set();
    for (const rawField of rawSchema) {
      const field = sanitizeSettingField(rawField);
      if (!field || seenKeys.has(field.key) || seenVars.has(field.varName)) {
        continue;
      }
      seenKeys.add(field.key);
      seenVars.add(field.varName);
      out.push(field);
      if (out.length >= MAX_SCHEMA_FIELDS) {
        break;
      }
    }
    return out;
  }

  function sanitizeSettingValue(field, rawValue) {
    if (!field) {
      return undefined;
    }
    if (field.type === "color") {
      if (typeof rawValue === "string" && /^#[0-9a-fA-F]{3,8}$/.test(rawValue.trim())) {
        return rawValue.trim();
      }
      return field.default;
    }
    if (field.type === "range") {
      const num = Number(rawValue);
      if (!Number.isFinite(num)) {
        return field.default;
      }
      const clamped = Math.min(field.max, Math.max(field.min, num));
      return clamped;
    }
    if (field.type === "toggle") {
      return typeof rawValue === "boolean" ? rawValue : field.default;
    }
    if (field.type === "select") {
      if (typeof rawValue === "string" && field.options.some((o) => o.value === rawValue.trim())) {
        return rawValue.trim();
      }
      return field.default;
    }
    return field.default;
  }

  function sanitizeSettingValues(schema, rawValues) {
    const cleanSchema = sanitizeSettingsSchema(schema);
    const out = {};
    const src = rawValues && typeof rawValues === "object" && !Array.isArray(rawValues) ? rawValues : {};
    for (const field of cleanSchema) {
      const hasVal = Object.prototype.hasOwnProperty.call(src, field.key);
      out[field.key] = hasVal ? sanitizeSettingValue(field, src[field.key]) : field.default;
    }
    return out;
  }

  function formatCssVarValue(field, val) {
    const safeVal = sanitizeSettingValue(field, val);
    if (field.type === "color") {
      return /^#[0-9a-fA-F]{3,8}$/.test(String(safeVal)) ? String(safeVal) : "";
    }
    if (field.type === "range") {
      if (!Number.isFinite(Number(safeVal))) {
        return "";
      }
      const unit = SAFE_UNITS.has(field.unit) ? field.unit : "";
      return `${Number(safeVal)}${unit}`;
    }
    if (field.type === "toggle") {
      return sanitizeSafeCssToken(safeVal ? field.onValue : field.offValue, "");
    }
    if (field.type === "select") {
      return sanitizeSafeCssToken(String(safeVal), "");
    }
    return "";
  }

  function buildSchemaCssVars(schema, rawValues) {
    const cleanSchema = sanitizeSettingsSchema(schema);
    if (!cleanSchema.length) {
      return "";
    }
    const decls = [];
    const safeValues = sanitizeSettingValues(cleanSchema, rawValues);
    for (const field of cleanSchema) {
      if (!SAFE_VAR_NAME_RE.test(field.varName)) {
        continue;
      }
      const formatted = formatCssVarValue(field, safeValues[field.key]);
      if (!formatted || FORBIDDEN_CSS_VALUE_RE.test(formatted)) {
        continue;
      }
      decls.push(`${field.varName}: ${formatted} !important;`);
    }
    if (!decls.length) {
      return "";
    }
    return `html[data-grabdotdeck-enabled], :root { ${decls.join(" ")} }`;
  }

  function sanitizeDictionaryWords(rawWords) {
    if (!Array.isArray(rawWords)) {
      return [];
    }
    const seen = new Set();
    const out = [];
    for (const item of rawWords) {
      if (typeof item !== "string") {
        continue;
      }
      const cleaned = item.replace(/[\u0000-\u001F\u007F<>]/g, "").trim();
      if (!cleaned || cleaned.length > MAX_WORD_LENGTH) {
        continue;
      }
      const key = cleaned.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push(cleaned);
      if (out.length >= MAX_DICTIONARY_WORDS) {
        break;
      }
    }
    return out;
  }

  function sanitizeRemoteDictionary(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const id = sanitizeRemoteId(raw.id);
    if (!id) {
      return null;
    }
    const fullId = id.startsWith("gh_") ? id : `gh_${id}`;
    const words = sanitizeDictionaryWords(raw.words);
    if (!words.length) {
      return null;
    }
    const category = raw.category === "profanity" ? "profanity" : "tos";
    const matchMode = raw.matchMode === "substring" ? "substring" : "word";
    return {
      id: fullId,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : fullId,
      author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim().slice(0, 40) : "GitHub",
      version: typeof raw.version === "string" && raw.version.trim() ? raw.version.trim().slice(0, 20) : "1.0.0",
      minGrabDotDeckVersion: typeof raw.minGrabDotDeckVersion === "string" ? raw.minGrabDotDeckVersion.trim().slice(0, 20) : "",
      license: typeof raw.license === "string" ? raw.license.trim().slice(0, 32) : "",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "",
      tags: Array.isArray(raw.tags)
        ? raw.tags.filter((t) => typeof t === "string" && t.trim()).slice(0, 6).map((t) => t.trim().slice(0, 24))
        : [],
      jsonPath: typeof raw.jsonPath === "string" ? raw.jsonPath.trim().slice(0, 140) : "",
      sourceRepo: typeof raw.sourceRepo === "string" ? raw.sourceRepo.trim().slice(0, 120) : "",
      sourceBranch: typeof raw.sourceBranch === "string" ? raw.sourceBranch.trim().slice(0, 60) : "main",
      category,
      matchMode,
      enabled: Boolean(raw.enabled),
      words,
      wordCount: words.length,
      source: "github"
    };
  }

  function sanitizeGithubSource(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const repo = typeof raw.repo === "string" ? raw.repo.trim().slice(0, 120) : "";
    if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      return null;
    }
    const branch =
      typeof raw.branch === "string" && /^[A-Za-z0-9._\-\/]{1,60}$/.test(raw.branch.trim()) && !raw.branch.includes("..")
        ? raw.branch.trim()
        : "main";
    const manifestPath =
      typeof raw.manifestPath === "string" &&
      /^[A-Za-z0-9._\-\/]{1,140}$/.test(raw.manifestPath.trim()) &&
      !raw.manifestPath.includes("..") &&
      raw.manifestPath.trim().toLowerCase().endsWith(".json")
        ? raw.manifestPath.trim()
        : DEFAULT_GITHUB_SOURCE.manifestPath;
    return {
      repo,
      branch,
      manifestPath,
      label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 48) : repo
    };
  }

  function sanitizeRemoteTheme(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const id = sanitizeRemoteId(raw.id);
    if (!id) {
      return null;
    }
    const fullId = id.startsWith("gh_") ? id : `gh_${id}`;
    const report = sanitizeCssWithReport(raw.css, MAX_REMOTE_CSS_LENGTH);
    if (!report.css.trim()) {
      return null;
    }
    const swatches = Array.isArray(raw.swatches)
      ? raw.swatches.slice(0, 4).map(sanitizeHexColor)
      : ["#14161a", "#262a31", "#6ee7b7"];
    return {
      id: fullId,
      label: typeof raw.label === "string" ? raw.label.trim().slice(0, 60) : fullId,
      author: typeof raw.author === "string" ? raw.author.trim().slice(0, 40) : "GitHub",
      version: typeof raw.version === "string" ? raw.version.trim().slice(0, 20) : "1.0.0",
      minGrabDotDeckVersion: typeof raw.minGrabDotDeckVersion === "string" ? raw.minGrabDotDeckVersion.trim().slice(0, 20) : "",
      license: typeof raw.license === "string" ? raw.license.trim().slice(0, 32) : "",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "",
      tags: Array.isArray(raw.tags)
        ? raw.tags.filter((t) => typeof t === "string" && t.trim()).slice(0, 6).map((t) => t.trim().slice(0, 24))
        : [],
      swatches,
      cssPath: typeof raw.cssPath === "string" ? raw.cssPath.trim().slice(0, 140) : "",
      previewImage: typeof raw.previewImage === "string" ? raw.previewImage.trim().slice(0, 140) : "",
      readmePath: typeof raw.readmePath === "string" ? raw.readmePath.trim().slice(0, 140) : "",
      sourceRepo: typeof raw.sourceRepo === "string" ? raw.sourceRepo.trim().slice(0, 120) : "",
      sourceBranch: typeof raw.sourceBranch === "string" ? raw.sourceBranch.trim().slice(0, 60) : "main",
      settingsSchema: sanitizeSettingsSchema(raw.settingsSchema),
      settingValues: sanitizeSettingValues(raw.settingsSchema, raw.settingValues),
      policyStatus: sanitizePolicyStatus(report.policy.ok ? raw.policyStatus || "passed" : "filtered"),
      policyBlockedCount: Math.max(
        Number.isFinite(raw.policyBlockedCount) ? Math.floor(raw.policyBlockedCount) : 0,
        report.policy.violations.length
      ),
      css: report.css,
      source: "github"
    };
  }

  function sanitizeRemoteSnippet(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const id = sanitizeRemoteId(raw.id);
    if (!id) {
      return null;
    }
    const fullId = id.startsWith("gh_") ? id : `gh_${id}`;
    const report = sanitizeCssWithReport(raw.css, MAX_REMOTE_CSS_LENGTH);
    if (!report.css.trim()) {
      return null;
    }
    return {
      id: fullId,
      name: typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : fullId,
      author: typeof raw.author === "string" ? raw.author.trim().slice(0, 40) : "GitHub",
      version: typeof raw.version === "string" ? raw.version.trim().slice(0, 20) : "1.0.0",
      minGrabDotDeckVersion: typeof raw.minGrabDotDeckVersion === "string" ? raw.minGrabDotDeckVersion.trim().slice(0, 20) : "",
      license: typeof raw.license === "string" ? raw.license.trim().slice(0, 32) : "",
      description: typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "",
      tags: Array.isArray(raw.tags)
        ? raw.tags.filter((t) => typeof t === "string" && t.trim()).slice(0, 6).map((t) => t.trim().slice(0, 24))
        : [],
      cssPath: typeof raw.cssPath === "string" ? raw.cssPath.trim().slice(0, 140) : "",
      previewImage: typeof raw.previewImage === "string" ? raw.previewImage.trim().slice(0, 140) : "",
      readmePath: typeof raw.readmePath === "string" ? raw.readmePath.trim().slice(0, 140) : "",
      sourceRepo: typeof raw.sourceRepo === "string" ? raw.sourceRepo.trim().slice(0, 120) : "",
      sourceBranch: typeof raw.sourceBranch === "string" ? raw.sourceBranch.trim().slice(0, 60) : "main",
      settingsSchema: sanitizeSettingsSchema(raw.settingsSchema),
      settingValues: sanitizeSettingValues(raw.settingsSchema, raw.settingValues),
      policyStatus: sanitizePolicyStatus(report.policy.ok ? raw.policyStatus || "passed" : "filtered"),
      policyBlockedCount: Math.max(
        Number.isFinite(raw.policyBlockedCount) ? Math.floor(raw.policyBlockedCount) : 0,
        report.policy.violations.length
      ),
      enabled: Boolean(raw.enabled),
      css: report.css,
      source: "github"
    };
  }

  function sanitizeSettings(raw) {
    const clean = cloneDefaults();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return clean;
    }

    if (typeof raw.enabled === "boolean") {
      clean.enabled = raw.enabled;
    }

    if (typeof raw.customCss === "string") {
      clean.customCss = sanitizeCss(raw.customCss, MAX_CUSTOM_CSS_LENGTH);
    }

    if (raw.plugins && typeof raw.plugins === "object" && !Array.isArray(raw.plugins)) {
      const ls = raw.plugins.lyrics_safety;
      if (ls && typeof ls === "object" && !Array.isArray(ls)) {
        if (typeof ls.enabled === "boolean") {
          clean.plugins.lyrics_safety.enabled = ls.enabled;
        }
        if (typeof ls.profanity === "boolean") {
          clean.plugins.lyrics_safety.profanity = ls.profanity;
        }
        if (typeof ls.tos === "boolean") {
          clean.plugins.lyrics_safety.tos = ls.tos;
        }
        if (Array.isArray(ls.customWords)) {
          clean.plugins.lyrics_safety.customWords = sanitizeDictionaryWords(ls.customWords).slice(0, 500);
        } else if (typeof ls.customWords === "string") {
          const splitWords = ls.customWords.split(/[\r\n,;]+/);
          clean.plugins.lyrics_safety.customWords = sanitizeDictionaryWords(splitWords).slice(0, 500);
        }
      }
      const kh = raw.plugins.keyboard_hints;
      if (kh && typeof kh === "object" && !Array.isArray(kh) && typeof kh.enabled === "boolean") {
        clean.plugins.keyboard_hints.enabled = kh.enabled;
      }
    }

    if (raw.github && typeof raw.github === "object" && !Array.isArray(raw.github)) {
      if (typeof raw.github.repo === "string") {
        clean.github.repo = raw.github.repo.trim().slice(0, 120);
      }
      if (typeof raw.github.branch === "string" && /^[A-Za-z0-9._\-\/]{1,60}$/.test(raw.github.branch.trim()) && !raw.github.branch.includes("..")) {
        clean.github.branch = raw.github.branch.trim();
      }
      if (typeof raw.github.manifestPath === "string" && /^[A-Za-z0-9._\-\/]{1,140}$/.test(raw.github.manifestPath.trim()) && !raw.github.manifestPath.includes("..")) {
        clean.github.manifestPath = raw.github.manifestPath.trim();
      }
      if (Array.isArray(raw.github.sources)) {
        const seenSources = new Set();
        for (const s of raw.github.sources) {
          const valid = sanitizeGithubSource(s);
          const key = valid ? `${valid.repo}@${valid.branch}:${valid.manifestPath}` : "";
          if (valid && !seenSources.has(key) && clean.github.sources.length < 15) {
            seenSources.add(key);
            clean.github.sources.push(valid);
          }
        }
      }
      if (Array.isArray(raw.github.installedThemes)) {
        const seen = new Set();
        for (const t of raw.github.installedThemes) {
          const valid = sanitizeRemoteTheme(t);
          if (valid && !seen.has(valid.id) && clean.github.installedThemes.length < MAX_INSTALLED_REMOTE) {
            seen.add(valid.id);
            clean.github.installedThemes.push(valid);
          }
        }
      }
      if (raw.github.installedSnippets && typeof raw.github.installedSnippets === "object" && !Array.isArray(raw.github.installedSnippets)) {
        let count = 0;
        for (const val of Object.values(raw.github.installedSnippets)) {
          const valid = sanitizeRemoteSnippet(val);
          if (valid && count < MAX_INSTALLED_REMOTE) {
            clean.github.installedSnippets[valid.id] = valid;
            count += 1;
          }
        }
      }
      if (raw.github.installedDictionaries && typeof raw.github.installedDictionaries === "object" && !Array.isArray(raw.github.installedDictionaries)) {
        let count = 0;
        for (const val of Object.values(raw.github.installedDictionaries)) {
          const valid = sanitizeRemoteDictionary(val);
          if (valid && count < MAX_INSTALLED_REMOTE) {
            clean.github.installedDictionaries[valid.id] = valid;
            count += 1;
          }
        }
      }
    }

    const validRemoteThemeIds = clean.github.installedThemes.map((t) => t.id);
    if (typeof raw.theme === "string") {
      if (ALLOWED_THEMES.includes(raw.theme) || validRemoteThemeIds.includes(raw.theme)) {
        clean.theme = raw.theme;
      }
    }

    return clean;
  }

  function isValidImportPayload(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return false;
    }
    const hasKnownKey =
      Object.prototype.hasOwnProperty.call(raw, "enabled") ||
      Object.prototype.hasOwnProperty.call(raw, "theme") ||
      Object.prototype.hasOwnProperty.call(raw, "customCss") ||
      Object.prototype.hasOwnProperty.call(raw, "snippets") ||
      Object.prototype.hasOwnProperty.call(raw, "plugins") ||
      Object.prototype.hasOwnProperty.call(raw, "github");
    if (!hasKnownKey) {
      return false;
    }
    if (
      Object.prototype.hasOwnProperty.call(raw, "enabled") &&
      typeof raw.enabled !== "boolean"
    ) {
      return false;
    }
    if (
      Object.prototype.hasOwnProperty.call(raw, "customCss") &&
      typeof raw.customCss !== "string"
    ) {
      return false;
    }
    if (
      Object.prototype.hasOwnProperty.call(raw, "theme") &&
      typeof raw.theme !== "string"
    ) {
      return false;
    }
    return true;
  }

  globalThis.GrabDotDeckShared = Object.freeze({
    STORAGE_KEY,
    MAX_CUSTOM_CSS_LENGTH,
    MAX_REMOTE_CSS_LENGTH,
    MAX_DICTIONARY_BYTES,
    MAX_DICTIONARY_WORDS,
    DEFAULT_GITHUB_SOURCE,
    ALLOWED_THEMES,
    ALLOWED_SNIPPETS,
    cloneDefaults,
    sanitizeSettings,
    sanitizeCss,
    sanitizeCssWithReport,
    sanitizeGithubSource,
    sanitizeRemoteId,
    sanitizeRemoteTheme,
    sanitizeRemoteSnippet,
    sanitizeRemoteDictionary,
    sanitizeDictionaryWords,
    sanitizeSettingsSchema,
    sanitizeSettingValue,
    sanitizeSettingValues,
    buildSchemaCssVars,
    isValidImportPayload
  });
})();
