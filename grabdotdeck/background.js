(() => {
  "use strict";

  /**
   * Минимальный MV3 background-скрипт для безопасной загрузки превью-изображений
   * из https://raw.githubusercontent.com/* в обход CSP страницы grabdot.app.
   *
   * Chrome MV3: регистрируется как `background.service_worker`.
   * Firefox MV3 (Desktop & Android 128+): регистрируется как `background.scripts`.
   */
  const RAW_ORIGIN = "https://raw.githubusercontent.com";
  const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB strict cap
  const REQUEST_TIMEOUT_MS = 10000;

  const ALLOWED_IMAGE_EXTS = Object.freeze([".png", ".jpg", ".jpeg", ".webp"]);
  const ALLOWED_IMAGE_MIMES = Object.freeze([
    "image/png",
    "image/jpeg",
    "image/webp"
  ]);

  const EXT_TO_MIME = Object.freeze({
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp"
  });

  function getApi() {
    if (typeof globalThis.browser === "object" && globalThis.browser) {
      return globalThis.browser;
    }
    if (typeof globalThis.chrome === "object" && globalThis.chrome) {
      return globalThis.chrome;
    }
    return null;
  }

  function validateRawImageUrl(rawUrl) {
    if (typeof rawUrl !== "string") {
      return null;
    }
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 512) {
      return null;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || parsed.origin !== RAW_ORIGIN) {
      return null;
    }
    if (parsed.search || parsed.hash || parsed.username || parsed.password) {
      return null;
    }
    const decodedSegments = parsed.pathname.split("/").filter(Boolean);
    if (decodedSegments.length < 4) {
      return null;
    }
    for (const seg of decodedSegments) {
      let decoded = seg;
      try {
        decoded = decodeURIComponent(seg);
      } catch {
        return null;
      }
      if (!decoded || decoded === "." || decoded === ".." || decoded.includes("\\")) {
        return null;
      }
    }
    const lowerPath = parsed.pathname.toLowerCase();
    const matchedExt = ALLOWED_IMAGE_EXTS.find((ext) => lowerPath.endsWith(ext));
    if (!matchedExt) {
      return null;
    }
    return {
      url: parsed.toString(),
      expectedMime: EXT_TO_MIME[matchedExt]
    };
  }

  function isAllowedImageMime(contentTypeHeader, expectedMime) {
    const clean = typeof contentTypeHeader === "string"
      ? contentTypeHeader.split(";")[0].trim().toLowerCase()
      : "";
    if (!clean) {
      return expectedMime;
    }
    if (ALLOWED_IMAGE_MIMES.includes(clean)) {
      return clean;
    }
    // raw.githubusercontent.com иногда отдаёт application/octet-stream для бинарных изображений.
    if (clean === "application/octet-stream" || clean === "binary/octet-stream") {
      return expectedMime;
    }
    return "";
  }

  function hasValidImageMagicBytes(bytes, mime) {
    if (!bytes || bytes.length < 12) {
      return false;
    }
    if (mime === "image/png") {
      return (
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    }
    if (mime === "image/jpeg") {
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mime === "image/webp") {
      // RIFF....WEBP
      return (
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    }
    return false;
  }

  function bytesToBase64(bytes) {
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  async function hasGitHubHostPermission() {
    const api = getApi();
    if (!api || !api.permissions || typeof api.permissions.contains !== "function") {
      return true;
    }
    try {
      const req = { origins: [`${RAW_ORIGIN}/*`] };
      if (typeof globalThis.browser === "object" && globalThis.browser) {
        return Boolean(await api.permissions.contains(req));
      }
      return await new Promise((resolve) => {
        try {
          api.permissions.contains(req, (granted) => {
            if (api.runtime && api.runtime.lastError) {
              resolve(true);
              return;
            }
            resolve(Boolean(granted));
          });
        } catch {
          resolve(true);
        }
      });
    } catch {
      return true;
    }
  }

  async function fetchPreviewImageDataUrl(rawUrl) {
    const checked = validateRawImageUrl(rawUrl);
    if (!checked) {
      return { ok: false, error: "Недопустимый URL превью-изображения.", code: "INVALID_URL" };
    }

    const permitted = await hasGitHubHostPermission();
    if (!permitted) {
      return {
        ok: false,
        error: "Нет разрешения на доступ к raw.githubusercontent.com. Откройте popup GrabDotDeck в панели браузера.",
        code: "HOST_PERMISSION_MISSING"
      };
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

    try {
      const response = await fetch(checked.url, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) {
        return { ok: false, error: `GitHub вернул статус ${response.status}.`, code: "HTTP_ERROR" };
      }
      if (response.url) {
        const finalUrl = new URL(response.url);
        if (finalUrl.origin !== RAW_ORIGIN) {
          return { ok: false, error: "Загрузка перенаправлена на запрещённый источник.", code: "BAD_REDIRECT" };
        }
      }
      const lenHeader = response.headers.get("content-length");
      if (lenHeader && Number(lenHeader) > MAX_IMAGE_BYTES) {
        return { ok: false, error: "Изображение превышает лимит 2 МБ.", code: "TOO_LARGE" };
      }

      const resolvedMime = isAllowedImageMime(response.headers.get("content-type"), checked.expectedMime);
      if (!resolvedMime) {
        return { ok: false, error: "Недопустимый MIME-тип изображения.", code: "INVALID_MIME" };
      }

      const buffer = await response.arrayBuffer();
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
        return { ok: false, error: "Изображение пусто или превышает лимит 2 МБ.", code: "TOO_LARGE" };
      }

      const bytes = new Uint8Array(buffer);
      if (!hasValidImageMagicBytes(bytes, resolvedMime)) {
        return { ok: false, error: "Содержимое файла не соответствует заявленному формату изображения.", code: "INVALID_SIGNATURE" };
      }

      const dataUrl = `data:${resolvedMime};base64,${bytesToBase64(bytes)}`;
      return { ok: true, dataUrl, mime: resolvedMime, bytes: bytes.byteLength };
    } catch (err) {
      const stillPermitted = await hasGitHubHostPermission();
      if (!stillPermitted) {
        return {
          ok: false,
          error: "Нет разрешения на доступ к raw.githubusercontent.com. Откройте popup GrabDotDeck в панели браузера.",
          code: "HOST_PERMISSION_MISSING"
        };
      }
      return {
        ok: false,
        error: err && err.message ? err.message : "Не удалось загрузить изображение.",
        code: "FETCH_ERROR"
      };
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }

  function handleMessage(message, _sender, sendResponse) {
    if (!message || typeof message !== "object") {
      return undefined;
    }
    if (message.type === "grabdotdeck:fetchPreviewImage") {
      const promise = fetchPreviewImageDataUrl(message.url);
      if (typeof globalThis.browser === "object" && globalThis.browser) {
        return promise;
      }
      promise.then(
        (res) => sendResponse(res),
        (err) => sendResponse({ ok: false, error: err && err.message ? err.message : "Fetch failed." })
      );
      return true;
    }
    return undefined;
  }

  const api = getApi();
  if (api && api.runtime && api.runtime.onMessage && typeof api.runtime.onMessage.addListener === "function") {
    api.runtime.onMessage.addListener(handleMessage);
  }

  globalThis.GrabDotDeckBackground = Object.freeze({
    RAW_ORIGIN,
    MAX_IMAGE_BYTES,
    ALLOWED_IMAGE_EXTS,
    ALLOWED_IMAGE_MIMES,
    validateRawImageUrl,
    isAllowedImageMime,
    hasValidImageMagicBytes,
    fetchPreviewImageDataUrl,
    handleMessage
  });
})();
