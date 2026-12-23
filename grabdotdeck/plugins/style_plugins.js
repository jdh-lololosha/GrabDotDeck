(() => {
  "use strict";

  const registry = globalThis.GrabDotDeckPlugins;
  if (!registry) {
    return;
  }

  // Дублирующие сниппеты style-плагины (focus_lyrics, compact_mode, dim_distractions)
  // удалены в v0.7.0 — оформление и сниппеты теперь устанавливаются только через GitHub Market.
  registry.register({
    id: "keyboard_hints",
    name: "Подсказка клавиш",
    description: "Компактная подсказка по горячим клавишам GrabDotDeck.",
    enabled: false,
    _el: null,
    start() {
      if (this._el || !document.body) {
        return;
      }
      const badge = document.createElement("div");
      badge.setAttribute("data-grabdotdeck-plugin-ui", "keyboard_hints");
      badge.textContent = "GrabDotDeck: Ctrl+Shift+G / F9 — панель · Esc — закрыть";
      badge.style.position = "fixed";
      badge.style.left = "14px";
      badge.style.bottom = "14px";
      badge.style.zIndex = "2147483640";
      badge.style.padding = "5px 10px";
      badge.style.borderRadius = "8px";
      badge.style.fontSize = "11px";
      badge.style.fontFamily =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif';
      badge.style.background = "rgba(16, 17, 20, 0.88)";
      badge.style.color = "#a7f3d0";
      badge.style.border = "1px solid rgba(110, 231, 183, 0.3)";
      badge.style.pointerEvents = "none";
      document.body.appendChild(badge);
      this._el = badge;
    },
    stop() {
      if (this._el) {
        this._el.remove();
        this._el = null;
      }
    }
  });
})();
