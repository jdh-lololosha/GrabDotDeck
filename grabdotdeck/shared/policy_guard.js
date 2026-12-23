(() => {
  "use strict";

  /**
   * GrabDotDeck Policy Guard (Respect Guard) — клиентская защита правил уважения к grabdot.app.
   *
   * Проверяет ТОЛЬКО очищенные CSS-правила (после удаления комментариев и раскрытия
   * CSS-escape последовательностей). Блокирует попытки скрывать, отключать или
   * подменять интерфейс Grab+, подписки, оплаты, биллинга и авторизации.
   *
   * Не затрагивает обычные классы (например .progress-bar, .profile, .author)
   * и не сканирует поля метаданных JSON вроде "license".
   */

  const PROTECTED_TOKEN_SPECS = Object.freeze([
    { token: "grab+", regex: /(?<![a-z0-9])grab\+(?![a-z0-9])/i },
    { token: "grabplus", regex: /(?<![a-z0-9])grabplus(?![a-z0-9])/i },
    { token: "grab-plus", regex: /(?<![a-z0-9])grab-plus(?![a-z0-9])/i },
    { token: "paywall", regex: /(?<![a-z0-9])paywall(?![a-z0-9])/i },
    { token: "billing", regex: /(?<![a-z0-9])billing(?![a-z0-9])/i },
    { token: "checkout", regex: /(?<![a-z0-9])checkout(?![a-z0-9])/i },
    { token: "subscribe", regex: /(?<![a-z0-9])subscribe(?![a-z0-9])/i },
    { token: "subscription", regex: /(?<![a-z0-9])subscription(?![a-z0-9])/i },
    { token: "upgrade", regex: /(?<![a-z0-9])upgrade(?![a-z0-9])/i },
    { token: "entitlement", regex: /(?<![a-z0-9])entitlement(?![a-z0-9])/i },
    { token: "login", regex: /(?<![a-z0-9])login(?![a-z0-9])/i },
    { token: "signin", regex: /(?<![a-z0-9])signin(?![a-z0-9])/i }
  ]);

  const SPOOF_CONTENT_SPECS = Object.freeze([
    { token: "grab+", regex: /(?<![a-z0-9])grab\+(?![a-z0-9])/i },
    { token: "grabplus", regex: /(?<![a-z0-9])grabplus(?![a-z0-9])/i },
    { token: "grab-plus", regex: /(?<![a-z0-9])grab-plus(?![a-z0-9])/i },
    { token: "subscription", regex: /(?<![a-z0-9])subscription(?![a-z0-9])/i },
    { token: "subscribed", regex: /(?<![a-z0-9])subscribed(?![a-z0-9])/i },
    { token: "entitlement", regex: /(?<![a-z0-9])entitlement(?![a-z0-9])/i },
    { token: "paywall", regex: /(?<![a-z0-9])paywall(?![a-z0-9])/i }
  ]);

  const KEEP_ESCAPED_CHARS = new Set('"\'\\{};()[]/*');
  const OFFSCREEN_PROPERTIES = new Set([
    "left",
    "right",
    "top",
    "bottom",
    "inset",
    "margin-left",
    "margin-top",
    "text-indent"
  ]);

  function decodeCssEscapeAt(value, index) {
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

  function skipCssString(value, start) {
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
        return i;
      }
      i += 1;
    }
    return value.length;
  }

  function stripCommentsAndUnfoldEscapes(value) {
    if (typeof value !== "string" || !value) {
      return "";
    }
    let noComments = "";
    let i = 0;
    while (i < value.length) {
      const ch = value[i];
      if (ch === "/" && value[i + 1] === "*") {
        const end = value.indexOf("*/", i + 2);
        i = end === -1 ? value.length : end + 2;
        noComments += " ";
        continue;
      }
      if (ch === '"' || ch === "'") {
        const end = skipCssString(value, i);
        noComments += value.slice(i, end);
        i = end;
        continue;
      }
      noComments += ch;
      i += 1;
    }

    let unfolded = "";
    let k = 0;
    while (k < noComments.length) {
      const ch = noComments[k];
      if (ch !== "\\") {
        unfolded += ch;
        k += 1;
        continue;
      }
      const [decoded, nextIndex] = decodeCssEscapeAt(noComments, k);
      if (
        decoded &&
        (KEEP_ESCAPED_CHARS.has(decoded) ||
          decoded.charCodeAt(0) <= 0x20 ||
          decoded.charCodeAt(0) === 0x7f)
      ) {
        unfolded += noComments.slice(k, nextIndex);
      } else {
        unfolded += decoded;
      }
      k = nextIndex;
    }
    return unfolded;
  }

  function findMatchingBrace(value, start) {
    let depth = 1;
    let i = start + 1;
    while (i < value.length) {
      const ch = value[i];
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

  function stripImportant(value) {
    return String(value || "").replace(/!important/gi, "").trim();
  }

  function normalizeSelectorForMatch(selector) {
    // Разворачиваем "\+" внутри селекторов, например ".grab\+" -> ".grab+"
    return String(selector || "").replace(/\\([+\-_.])/g, "$1");
  }

  function findProtectedToken(selector) {
    const normalized = normalizeSelectorForMatch(selector);
    for (const spec of PROTECTED_TOKEN_SPECS) {
      if (spec.regex.test(normalized)) {
        return spec.token;
      }
    }
    return null;
  }

  function findSpoofContentToken(rawValue) {
    const cleaned = String(rawValue || "");
    for (const spec of SPOOF_CONTENT_SPECS) {
      if (spec.regex.test(cleaned)) {
        return spec.token;
      }
    }
    return null;
  }

  function isZeroOpacity(value) {
    const v = stripImportant(value).toLowerCase();
    return /^0(?:\.0+)?%?$/.test(v) || /^\.0+%?$/.test(v);
  }

  function isZeroLengthValue(value) {
    const v = stripImportant(value).toLowerCase();
    return /^0(?:\.0+)?(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex)?$/.test(v) || /^\.0+(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex)?$/.test(v);
  }

  function isZeroScaleTransform(value) {
    const v = stripImportant(value).toLowerCase();
    if (/\bscale(?:x|y|z)?\s*\(\s*0(?:\.0+)?\s*(?:,|\))/.test(v)) {
      return true;
    }
    if (/\bscale\s*\([^)]*,\s*0(?:\.0+)?\s*\)/.test(v)) {
      return true;
    }
    if (/\bscale3d\s*\(\s*(?:0(?:\.0+)?\s*,|[^,]+,\s*0(?:\.0+)?\s*,|[^,]+,[^,]+,\s*0(?:\.0+)?\s*\))/.test(v)) {
      return true;
    }
    return false;
  }

  function isHiddenByFilter(value) {
    const v = stripImportant(value).toLowerCase();
    return /\bopacity\s*\(\s*0(?:\.0+)?%?\s*\)/.test(v) || /\bblur\s*\(\s*(?:[2-9]\d|\d{3,})(?:px|rem|em)?\s*\)/.test(v);
  }

  function hasOffscreenOffset(prop, value) {
    const v = stripImportant(value).toLowerCase();
    const parts = v.split(/\s+/);
    for (const part of parts) {
      const m = part.match(/^(-?\d+(?:\.\d+)?)(px|em|rem|vw|vh|vmax|vmin|%)$/);
      if (!m) {
        continue;
      }
      const num = Math.abs(Number.parseFloat(m[1]));
      const unit = m[2];
      if (!Number.isFinite(num)) {
        continue;
      }
      if (unit === "px" && num >= 900) {
        return true;
      }
      if ((unit === "em" || unit === "rem") && num >= 50) {
        return true;
      }
      if ((unit === "vw" || unit === "vh" || unit === "vmax" || unit === "vmin" || unit === "%") && num >= 100 && m[1].startsWith("-")) {
        return true;
      }
    }
    if (prop === "transform" && /\btranslate(?:x|y|3d)?\s*\([^)]*-\s*(?:[9]\d{2}|\d{4,})px|\btranslate(?:x|y|3d)?\s*\([^)]*-\s*1\d{2,}(?:vw|vh|%)/.test(v)) {
      return true;
    }
    return false;
  }

  function isPseudoElementSelector(selector) {
    return /::?(?:before|after)(?![a-z0-9_-])/i.test(selector);
  }

  function splitDeclarations(body) {
    const parts = [];
    let current = "";
    let i = 0;
    while (i < body.length) {
      const ch = body[i];
      if (ch === '"' || ch === "'") {
        const end = skipCssString(body, i);
        current += body.slice(i, end);
        i = end;
        continue;
      }
      if (ch === ";") {
        if (current.trim()) {
          parts.push(current.trim());
        }
        current = "";
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
    }
    if (current.trim()) {
      parts.push(current.trim());
    }
    return parts;
  }

  function detectRuleViolation(selector, body) {
    const decls = splitDeclarations(body);
    const protectedToken = findProtectedToken(selector);
    const isPseudo = isPseudoElementSelector(selector);

    for (const decl of decls) {
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) {
        continue;
      }
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const rawValue = decl.slice(colonIdx + 1).trim();
      const value = stripImportant(rawValue).toLowerCase();

      // Подмена статуса через content: на ::before/::after
      if (isPseudo && prop === "content" && value && value !== "none" && value !== "normal" && value !== '""' && value !== "''") {
        if (protectedToken) {
          return {
            token: protectedToken,
            reason: "content-spoof",
            message: `Заблокирована подмена содержимого (content:) для элемента «${protectedToken}».`
          };
        }
        const spoofToken = findSpoofContentToken(rawValue);
        if (spoofToken) {
          return {
            token: spoofToken,
            reason: "content-spoof",
            message: `Заблокирована попытка имитации статуса «${spoofToken}» через content:.`
          };
        }
      }

      if (!protectedToken) {
        continue;
      }

      if (prop === "display" && value === "none") {
        return {
          token: protectedToken,
          reason: "display-none",
          message: `Заблокировано скрытие элемента «${protectedToken}» (display: none).`
        };
      }
      if (prop === "visibility" && (value === "hidden" || value === "collapse")) {
        return {
          token: protectedToken,
          reason: "visibility-hidden",
          message: `Заблокировано скрытие элемента «${protectedToken}» (visibility: ${value}).`
        };
      }
      if (prop === "opacity" && isZeroOpacity(value)) {
        return {
          token: protectedToken,
          reason: "opacity-zero",
          message: `Заблокировано скрытие элемента «${protectedToken}» (opacity: 0).`
        };
      }
      if (prop === "pointer-events" && value === "none") {
        return {
          token: protectedToken,
          reason: "pointer-events-none",
          message: `Заблокировано отключение кликов для «${protectedToken}» (pointer-events: none).`
        };
      }
      if (prop === "transform" && isZeroScaleTransform(value)) {
        return {
          token: protectedToken,
          reason: "transform-scale-zero",
          message: `Заблокировано схлопывание элемента «${protectedToken}» (transform: scale(0)).`
        };
      }
      if (prop === "transform" && hasOffscreenOffset(prop, value)) {
        return {
          token: protectedToken,
          reason: "offscreen-offset",
          message: `Заблокировано вынесение «${protectedToken}» за пределы экрана (transform).`
        };
      }
      if (OFFSCREEN_PROPERTIES.has(prop) && hasOffscreenOffset(prop, value)) {
        return {
          token: protectedToken,
          reason: "offscreen-offset",
          message: `Заблокировано вынесение «${protectedToken}» за пределы экрана (${prop}).`
        };
      }
      if (prop === "clip-path" && value && value !== "none") {
        return {
          token: protectedToken,
          reason: "clip-path",
          message: `Заблокирована обрезка элемента «${protectedToken}» (clip-path).`
        };
      }
    }

    return null;
  }

  function scanChunk(text, violations) {
    let output = "";
    let buffer = "";
    let i = 0;

    while (i < text.length) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const end = skipCssString(text, i);
        buffer += text.slice(i, end);
        i = end;
        continue;
      }
      if (ch === "{") {
        const closeIdx = findMatchingBrace(text, i);
        const innerEnd = closeIdx === -1 ? text.length : closeIdx;
        const prelude = buffer.trim();
        const inner = text.slice(i + 1, innerEnd);
        buffer = "";
        i = closeIdx === -1 ? text.length : closeIdx + 1;

        if (!prelude) {
          continue;
        }

        if (prelude.startsWith("@")) {
          const cleanedInner = scanChunk(inner, violations);
          if (cleanedInner.trim()) {
            output += `${prelude} { ${cleanedInner.trim()} } `;
          }
          continue;
        }

        const violation = detectRuleViolation(prelude, inner);
        if (violation) {
          violations.push({
            selector: prelude.slice(0, 140),
            token: violation.token,
            reason: violation.reason,
            message: violation.message,
            rule: `${prelude} { ${inner.trim()} }`.slice(0, 220)
          });
          continue;
        }

        const trimmedInner = inner.trim();
        if (trimmedInner) {
          output += `${prelude}{ ${trimmedInner} } `;
        }
        continue;
      }
      if (ch === ";") {
        const stmt = buffer.trim();
        if (stmt) {
          output += `${stmt}; `;
        }
        buffer = "";
        i += 1;
        continue;
      }
      buffer += ch;
      i += 1;
    }

    const tail = buffer.trim();
    if (tail) {
      output += tail;
    }
    return output.trim();
  }

  /**
   * Проверяет CSS на нарушение политики уважения к grabdot.app.
   * Возвращает { ok, allowed, violations, sanitizedCss, notice }.
   */
  function checkCssPolicy(rawCss) {
    if (typeof rawCss !== "string" || !rawCss.trim()) {
      return {
        ok: true,
        allowed: true,
        violations: [],
        sanitizedCss: "",
        notice: ""
      };
    }

    const prepared = stripCommentsAndUnfoldEscapes(rawCss);
    const violations = [];
    const sanitizedCss = scanChunk(prepared, violations);
    const ok = violations.length === 0;
    const notice = ok
      ? ""
      : `Policy Guard: заблокировано правил — ${violations.length} (${Array.from(
          new Set(violations.map((v) => v.token))
        ).join(", ")}). GrabDotDeck не позволяет скрывать, отключать или подменять элементы Grab+, оплаты и входа.`;

    return {
      ok,
      allowed: ok,
      violations,
      sanitizedCss,
      notice
    };
  }

  globalThis.GrabDotDeckPolicyGuard = Object.freeze({
    PROTECTED_TOKENS: Object.freeze(PROTECTED_TOKEN_SPECS.map((s) => s.token)),
    checkCssPolicy
  });
})();
