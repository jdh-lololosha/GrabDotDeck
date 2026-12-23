(() => {
  "use strict";

  /**
   * В v0.7.0 единым источником тем и CSS-сниппетов является GitHub Market.
   * Встроенные локальные плагины строго opt-in (выключены по умолчанию).
   */
  const PLUGINS = Object.freeze([
    {
      id: "lyrics_safety",
      name: "Lyrics Safety",
      author: "GrabDotDeck · Built-in",
      version: "0.3.0",
      minGrabDotDeckVersion: "0.7.0",
      category: "Built-in • Safe",
      license: "MIT",
      builtInSafe: true,
      swatches: ["#1a1410", "#452815", "#f59e0b"],
      description:
        "Опциональная локальная подсветка ненормативной лексики и потенциальных запреток Twitch (ToS) в тексте песни. По умолчанию выключен.",
      tags: ["built-in", "текст", "twitch", "opt-in"],
      hasOptions: true
    }
  ]);

  // Предзагруженных сниппетов нет — все сниппеты приходят из GitHub Market.
  const SNIPPETS = Object.freeze([]);

  function getSnippetsCss(_snippetFlags, remoteSnippetsMap) {
    const parts = [];
    const shared = globalThis.GrabDotDeckShared;
    if (remoteSnippetsMap && typeof remoteSnippetsMap === "object") {
      for (const snip of Object.values(remoteSnippetsMap)) {
        if (snip && snip.enabled && typeof snip.css === "string" && snip.css.trim()) {
          const clean =
            shared && typeof shared.sanitizeCss === "function"
              ? shared.sanitizeCss(snip.css, shared.MAX_REMOTE_CSS_LENGTH)
              : snip.css;
          if (clean.trim()) {
            parts.push(clean);
          }
          if (
            shared &&
            typeof shared.buildSchemaCssVars === "function" &&
            Array.isArray(snip.settingsSchema) &&
            snip.settingsSchema.length > 0
          ) {
            const varCss = shared.buildSchemaCssVars(snip.settingsSchema, snip.settingValues);
            if (varCss) {
              parts.push(shared.sanitizeCss(varCss, shared.MAX_REMOTE_CSS_LENGTH));
            }
          }
        }
      }
    }
    return parts.join("\n");
  }

  globalThis.GrabDotDeckCatalog = Object.freeze({
    PLUGINS,
    SNIPPETS,
    getSnippetsCss
  });
})();
