(() => {
  "use strict";

  /**
   * Кроссбраузерная обёртка над WebExtension API для Chrome MV3,
   * Firefox Desktop MV3 (128+) и Firefox for Android MV3 (128+).
   *
   * Поддерживает как Promise-интерфейс (`browser.*`), так и callback-интерфейс
   * (`chrome.*`), плюс безопасную проверку/запрос host-разрешений.
   */
  const GITHUB_RAW_ORIGIN_PATTERN = "https://raw.githubusercontent.com/*";

  function getApi() {
    if (typeof globalThis.browser === "object" && globalThis.browser) {
      return globalThis.browser;
    }
    if (typeof globalThis.chrome === "object" && globalThis.chrome) {
      return globalThis.chrome;
    }
    return null;
  }

  function hasStorage() {
    const api = getApi();
    return Boolean(api && api.storage && api.storage.local);
  }

  function hasRuntime() {
    const api = getApi();
    return Boolean(api && api.runtime && typeof api.runtime.getURL === "function");
  }

  function getLastErrorMessage() {
    const api = getApi();
    const err = api && api.runtime && api.runtime.lastError;
    return err && typeof err.message === "string" ? err.message : "";
  }

  function invokeMaybePromise(fn, args) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      const fail = (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      try {
        // Firefox `browser.*` возвращает Promise без callback-аргумента.
        if (typeof globalThis.browser === "object" && globalThis.browser) {
          const maybePromise = fn(...args);
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then(done, fail);
            return;
          }
          done(maybePromise);
          return;
        }

        // Chrome `chrome.*`: передаём callback и проверяем runtime.lastError.
        const result = fn(...args, (value) => {
          const errMsg = getLastErrorMessage();
          if (errMsg) {
            fail(new Error(errMsg));
          } else {
            done(value);
          }
        });
        if (result && typeof result.then === "function") {
          result.then(done, fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  }

  async function storageGet(key) {
    const api = getApi();
    if (!api || !api.storage || !api.storage.local) {
      return undefined;
    }
    const result = await invokeMaybePromise(
      api.storage.local.get.bind(api.storage.local),
      [key]
    );
    if (result && typeof result === "object") {
      return Object.prototype.hasOwnProperty.call(result, key) ? result[key] : undefined;
    }
    return undefined;
  }

  async function storageSet(items) {
    const api = getApi();
    if (!api || !api.storage || !api.storage.local) {
      return { ok: false, error: "storage unavailable" };
    }
    try {
      await invokeMaybePromise(api.storage.local.set.bind(api.storage.local), [items]);
      return { ok: true, error: "" };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  function onStorageChanged(listener) {
    const api = getApi();
    if (
      api &&
      api.storage &&
      api.storage.onChanged &&
      typeof api.storage.onChanged.addListener === "function" &&
      typeof listener === "function"
    ) {
      api.storage.onChanged.addListener(listener);
      return true;
    }
    return false;
  }

  function getURL(relPath) {
    const api = getApi();
    if (api && api.runtime && typeof api.runtime.getURL === "function") {
      return api.runtime.getURL(relPath);
    }
    return relPath;
  }

  function getManifestVersion() {
    const api = getApi();
    try {
      if (api && api.runtime && typeof api.runtime.getManifest === "function") {
        const m = api.runtime.getManifest();
        if (m && typeof m.version === "string" && m.version) {
          return m.version;
        }
      }
    } catch {
      // ignore
    }
    return "0.7.0";
  }

  async function openTab(url) {
    const api = getApi();
    if (api && api.tabs && typeof api.tabs.create === "function") {
      try {
        await invokeMaybePromise(api.tabs.create.bind(api.tabs), [{ url }]);
        return true;
      } catch {
        // fallback below
      }
    }
    try {
      globalThis.location.href = url;
      return true;
    } catch {
      return false;
    }
  }

  function canRequestPermissions() {
    const api = getApi();
    return Boolean(
      api &&
        api.permissions &&
        typeof api.permissions.contains === "function" &&
        typeof api.permissions.request === "function"
    );
  }

  async function hasHostPermission(originPattern = GITHUB_RAW_ORIGIN_PATTERN) {
    const api = getApi();
    if (!api || !api.permissions || typeof api.permissions.contains !== "function") {
      // В content scripts API permissions недоступен — полагаемся на попытку fetch.
      return true;
    }
    try {
      const granted = await invokeMaybePromise(
        api.permissions.contains.bind(api.permissions),
        [{ origins: [originPattern] }]
      );
      return Boolean(granted);
    } catch {
      return true;
    }
  }

  async function requestHostPermission(originPattern = GITHUB_RAW_ORIGIN_PATTERN) {
    const api = getApi();
    if (!api || !api.permissions || typeof api.permissions.request !== "function") {
      return false;
    }
    try {
      const granted = await invokeMaybePromise(
        api.permissions.request.bind(api.permissions),
        [{ origins: [originPattern] }]
      );
      return Boolean(granted);
    } catch {
      return false;
    }
  }

  async function queryActiveTab() {
    const api = getApi();
    if (!api || !api.tabs || typeof api.tabs.query !== "function") {
      return null;
    }
    try {
      const tabs = await invokeMaybePromise(api.tabs.query.bind(api.tabs), [
        { active: true, currentWindow: true }
      ]);
      return Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null;
    } catch {
      return null;
    }
  }

  async function sendTabMessage(tabId, message) {
    const api = getApi();
    if (!api || !api.tabs || typeof api.tabs.sendMessage !== "function" || typeof tabId !== "number") {
      return { ok: false, error: "tabs.sendMessage unavailable" };
    }
    try {
      const response = await invokeMaybePromise(api.tabs.sendMessage.bind(api.tabs), [
        tabId,
        message
      ]);
      return { ok: true, response };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  async function sendMessage(message) {
    const api = getApi();
    if (!api || !api.runtime || typeof api.runtime.sendMessage !== "function") {
      return null;
    }
    try {
      return await invokeMaybePromise(api.runtime.sendMessage.bind(api.runtime), [message]);
    } catch {
      return null;
    }
  }

  function onMessage(listener) {
    const api = getApi();
    if (
      api &&
      api.runtime &&
      api.runtime.onMessage &&
      typeof api.runtime.onMessage.addListener === "function" &&
      typeof listener === "function"
    ) {
      api.runtime.onMessage.addListener(listener);
      return true;
    }
    return false;
  }

  function isGrabdotUrl(rawUrl) {
    if (typeof rawUrl !== "string") {
      return false;
    }
    try {
      const u = new URL(rawUrl);
      return u.protocol === "https:" && u.hostname === "grabdot.app";
    } catch {
      return false;
    }
  }

  const OPEN_MARKET_REQUEST_KEY = "grabdotdeck_open_market_request_v1";

  globalThis.GrabDotDeckWebExt = Object.freeze({
    GITHUB_RAW_ORIGIN_PATTERN,
    OPEN_MARKET_REQUEST_KEY,
    getApi,
    hasStorage,
    hasRuntime,
    storageGet,
    storageSet,
    onStorageChanged,
    getURL,
    getManifestVersion,
    openTab,
    queryActiveTab,
    sendTabMessage,
    sendMessage,
    onMessage,
    isGrabdotUrl,
    canRequestPermissions,
    hasHostPermission,
    requestHostPermission
  });
})();
