(() => {
  "use strict";

  /**
   * В v0.7.0 предустановленных тем нет — чистая установка оставляет родной
   * интерфейс grabdot.app без изменений. Дополнительные темы устанавливаются
   * пользователем из GrabDotDeck Market (GitHub).
   */
  const PRESETS = Object.freeze([
    {
      id: "default",
      label: "По умолчанию (grab.)",
      author: "grab.",
      description: "Родная тема grabdot.app без модификаций.",
      swatches: ["#23120a", "#38261d", "#f0b98d"],
      css: ""
    }
  ]);

  function getPresetById(id) {
    return PRESETS.find((preset) => preset.id === id) || PRESETS[0];
  }

  function getPresetCss(id) {
    return getPresetById(id).css;
  }

  globalThis.GrabDotDeckThemes = Object.freeze({
    PRESETS,
    getPresetById,
    getPresetCss
  });
})();
