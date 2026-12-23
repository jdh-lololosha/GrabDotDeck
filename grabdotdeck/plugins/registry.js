(() => {
  "use strict";

  /**
   * Внутренний реестр клиентских плагинов GrabDotDeck.
   *
   * Контракт плагина:
   * {
   *   id: string,                    // уникальный идентификатор
   *   name: string,                  // человекочитаемое имя
   *   description: string,           // краткое описание
   *   enabled: boolean,              // состояние по умолчанию / текущее
   *   start(ctx): void | Promise,    // запуск плагина
   *   stop(ctx): void | Promise,     // полная остановка и откат изменений DOM
   *   update?(settings, ctx): void   // опциональное обновление настроек на лету
   * }
   */
  const plugins = new Map();
  const runningIds = new Set();

  function register(plugin) {
    if (!plugin || typeof plugin !== "object") {
      throw new TypeError("GrabDotDeck plugin must be an object");
    }
    if (typeof plugin.id !== "string" || !plugin.id.trim()) {
      throw new TypeError("GrabDotDeck plugin must have a non-empty string id");
    }
    if (typeof plugin.start !== "function" || typeof plugin.stop !== "function") {
      throw new TypeError(`GrabDotDeck plugin "${plugin.id}" must implement start() and stop()`);
    }
    if (plugins.has(plugin.id)) {
      return plugins.get(plugin.id);
    }

    const entry = {
      id: plugin.id,
      name: typeof plugin.name === "string" ? plugin.name : plugin.id,
      description: typeof plugin.description === "string" ? plugin.description : "",
      enabled: Boolean(plugin.enabled),
      start: plugin.start.bind(plugin),
      stop: plugin.stop.bind(plugin),
      update: typeof plugin.update === "function" ? plugin.update.bind(plugin) : null
    };

    plugins.set(entry.id, entry);
    return entry;
  }

  function getAll() {
    return Array.from(plugins.values());
  }

  function getById(id) {
    return plugins.get(id) || null;
  }

  function isRunning(id) {
    return runningIds.has(id);
  }

  function safeStart(entry, pluginSettings, ctx) {
    if (runningIds.has(entry.id)) {
      if (entry.update) {
        try {
          entry.update(pluginSettings, ctx);
        } catch (err) {
          console.warn(`[GrabDotDeck] Error updating plugin "${entry.id}":`, err);
        }
      }
      return;
    }

    try {
      entry.enabled = true;
      if (entry.update) {
        entry.update(pluginSettings, ctx);
      }
      const result = entry.start(ctx);
      runningIds.add(entry.id);
      if (result && typeof result.catch === "function") {
        result.catch((err) => {
          runningIds.delete(entry.id);
          console.warn(`[GrabDotDeck] Async error starting plugin "${entry.id}":`, err);
        });
      }
    } catch (err) {
      runningIds.delete(entry.id);
      console.warn(`[GrabDotDeck] Error starting plugin "${entry.id}":`, err);
    }
  }

  function safeStop(entry, ctx) {
    if (!runningIds.has(entry.id)) {
      entry.enabled = false;
      return;
    }

    try {
      entry.enabled = false;
      entry.stop(ctx);
    } catch (err) {
      console.warn(`[GrabDotDeck] Error stopping plugin "${entry.id}":`, err);
    } finally {
      runningIds.delete(entry.id);
    }
  }

  /**
   * Синхронизирует состояние всех зарегистрированных плагинов с текущими настройками.
   */
  function sync(settings, masterEnabled, ctx = {}) {
    const pluginConfigs =
      settings && settings.plugins && typeof settings.plugins === "object"
        ? settings.plugins
        : {};

    for (const entry of plugins.values()) {
      const cfg = pluginConfigs[entry.id] || {};
      const shouldRun = Boolean(masterEnabled) && (typeof cfg.enabled === "boolean" ? cfg.enabled : entry.enabled);

      if (shouldRun) {
        safeStart(entry, cfg, ctx);
      } else {
        safeStop(entry, ctx);
      }
    }
  }

  function stopAll(ctx = {}) {
    for (const entry of plugins.values()) {
      safeStop(entry, ctx);
    }
  }

  globalThis.GrabDotDeckPlugins = Object.freeze({
    register,
    getAll,
    getById,
    isRunning,
    sync,
    stopAll
  });
})();
