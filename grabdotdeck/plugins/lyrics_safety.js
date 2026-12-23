(() => {
  "use strict";

  // Реальные контейнеры текста песни в grabdot.app (Next.js / React, десктоп и мобилка)
  const LYRICS_ROOT_SELECTORS = Object.freeze([
    ".lyr-room",
    ".lyr",
    ".lyr-mask",
    "[data-player] .lyr",
    "[data-words]",
    "[data-flow-full]",
    "[data-desk-panel]",
    "aside[data-desk-panel]"
  ]);

  // Целевые элементы со строками/блоками текста песни внутри корневых контейнеров
  const LYRICS_TEXT_SELECTORS = Object.freeze([
    ".lyr-line",
    ".lyr-deep",
    ".lyr-mean",
    "[data-words]",
    ".lyr-mask",
    ".lyr-room"
  ]);

  // Синхронизированные строки и токены слов в мобильном/десктопном плеере grabdot.app
  const LINE_SELECTORS = "[data-i], [data-st], [data-d], .lyr-line";
  const TOKEN_ATTR_SELECTOR = "[data-t]";
  const TOKEN_STATE_ATTR = "data-grabdotdeck-lyric-state";

  // Дополнительный резервный поиск по семантическим атрибутам (если в будущем разметка изменится)
  const FALLBACK_ROOT_SELECTORS = Object.freeze([
    '[data-testid*="lyric" i]',
    "[data-lyrics]",
    '[aria-label*="lyric" i]',
    '[aria-label*="текст" i]'
  ]);

  const LYRICS_ROOT_COMBINED = LYRICS_ROOT_SELECTORS.join(", ");
  const LYRICS_TEXT_COMBINED = LYRICS_TEXT_SELECTORS.join(", ");

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEXTAREA",
    "INPUT",
    "SELECT",
    "OPTION",
    "BUTTON",
    "SVG",
    "CODE",
    "PRE",
    "HEAD",
    "NAV",
    "HEADER",
    "FOOTER"
  ]);

  // Никогда не трогаем интерфейс GrabDotDeck, элементы управления плеером/текстом, навигацию и Grab+ / оплаты
  const EXCLUDED_CLOSEST_SELECTOR = [
    "[data-grabdotdeck-ui]",
    "[data-grabdotdeck-nav-item]",
    "button.lyr-back",
    ".lyr-asks",
    "nav",
    "header",
    "footer",
    '[role="navigation"]',
    '[role="banner"]',
    "[data-paywall]",
    "[data-grab-plus]",
    "[data-billing]",
    '[class*="grab-plus" i]',
    '[class*="grabplus" i]',
    '[class*="paywall" i]',
    '[class*="billing" i]',
    '[class*="checkout" i]',
    '[class*="subscri" i]',
    '[class*="upgrade" i]',
    "input",
    "textarea",
    "select",
    "button",
    "[contenteditable='true']"
  ].join(", ");

  const MARK_ATTR = "data-grabdotdeck-lyric-mark";
  const LEGACY_MARK_ATTR = "data-grabdotdeck-mark";
  const HIGHLIGHT_NAME_WARN = "grabdotdeck-lyrics-warn";
  const HIGHLIGHT_NAME_TOS = "grabdotdeck-lyrics-tos";
  const HIGHLIGHT_STYLE_ID = "grabdotdeck-lyrics-highlight-style";
  const HIGHLIGHT_STYLE_CSS = [
    "::highlight(grabdotdeck-lyrics-warn) {",
    "  background-color: rgba(245, 158, 11, 0.92);",
    "  color: #140b00;",
    "  -webkit-text-fill-color: #140b00;",
    "  text-decoration: underline solid #78350f 2px;",
    "}",
    "::highlight(grabdotdeck-lyrics-tos) {",
    "  background-color: rgba(239, 68, 68, 0.94);",
    "  color: #ffffff;",
    "  -webkit-text-fill-color: #ffffff;",
    "  text-decoration: underline solid #fef2f2 2px;",
    "}",
    "[data-grabdotdeck-lyric-state] {",
    "  opacity: 1 !important;",
    "  border-radius: 5px !important;",
    "  padding: 0 3px !important;",
    "  font-weight: 700 !important;",
    "  box-decoration-break: clone;",
    "  -webkit-box-decoration-break: clone;",
    "}",
    '[data-grabdotdeck-lyric-state="warn"] {',
    "  background-color: rgba(245, 158, 11, 0.94) !important;",
    "  color: #140b00 !important;",
    "  -webkit-text-fill-color: #140b00 !important;",
    "  box-shadow: 0 0 0 1px rgba(120, 53, 15, 0.7), 0 1px 4px rgba(0, 0, 0, 0.35) !important;",
    "}",
    '[data-grabdotdeck-lyric-state="tos"] {',
    "  background-color: rgba(239, 68, 68, 0.96) !important;",
    "  color: #ffffff !important;",
    "  -webkit-text-fill-color: #ffffff !important;",
    "  box-shadow: 0 0 0 1px rgba(254, 226, 226, 0.75), 0 1px 4px rgba(0, 0, 0, 0.4) !important;",
    "}",
    '[data-grabdotdeck-lyric-state="both"] {',
    "  background: linear-gradient(90deg, rgba(245, 158, 11, 0.96) 0%, rgba(239, 68, 68, 0.98) 100%) !important;",
    "  color: #ffffff !important;",
    "  -webkit-text-fill-color: #ffffff !important;",
    "  box-shadow: 0 0 0 1px rgba(254, 243, 199, 0.8), 0 1px 5px rgba(0, 0, 0, 0.45) !important;",
    "}"
  ].join("\n");

  const DEBOUNCE_MS = 140;

  let bodyObserver = null;
  let containerObservers = [];
  let observedRoots = new Set();
  let routeHandler = null;
  let rafId = null;
  let rafFallbackTimer = null;
  let scanTimer = null;
  let isActive = false;
  let isApplying = false;
  let dictsPromise = null;

  let config = {
    enabled: false,
    profanity: false,
    tos: false,
    customWords: []
  };

  // Built-in profanity ("мат") — Russian vulgar roots/forms
  const MAT_WORDS = ["аборт","анус","беспезды","бздун","бздюх","блудилище","бля","бляд","блядво","блядеха","бляди","блядина","блядистка","блядище","блядки","блядование","блядовать","блядовитый","блядовозка","блядолиз","блядоход","блядский","блядство","блядствовать","блядун","блядь","блядюга","блядюра","блядюшка","блядюшник","блять","бордель","вагина","вафлист","вжопить","вжопиться","вздрачивание","вздрачивать","вздрачиваться","вздрочить","вздрочиться","вздрючивание","вздрючивать","вздрючить","взъебка","взъебнуть","взъебщик","вислозадая","влагалище","вхуйнуть","вхуйнуться","вхуя","вхуякать","вхуякаться","вхуякивать","вхуякиваться","вхуякнуть","вхуякнуться","вхуяривание","вхуяривать","вхуяриваться","вхуярить","вхуяриться","вхуячивание","вхуячивать","вхуячиваться","вхуячить","вхуячиться","вхуяшивать","вхуяшиваться","вхуяшить","вхуяшиться","въебать","въебаться","въебашивать","въебашиваться","въебашить","въебашиться","въебенивать","въебениваться","въебенить","въебениться","выблядок","выебанный","выебат","выебать","выебаться","высераться","высрать","высраться","выссать","выссаться","выссереть","говнецо","говнистый","говниться","говно","говновоз","говнодав","говноеб","говноед","говномер","говномес","говносерка","говнюк","голожопая","гондон","гонорея","давалка","двужопник","дерьмо","дерьмовый","дерьмоед","дилдо","додрочить","додрочиться","доебать","доебаться","доебенивать","доебениваться","доебенить","доебениться","долбоеб","допиздить","допиздиться","допиздоболивать","допиздоболиваться","допиздоболиться","допиздовать","допиздоваться","допиздовывать","допиздовываться","допиздохать","допиздохаться","допиздохивать","допиздохиваться","допиздошивать","допиздошиваться","допиздошить","допиздошиться","допиздюкать","допиздюкаться","допиздюкивать","допиздюкиваться","допиздюливать","допиздюливаться","допиздюлить","допиздюлиться","допиздюривать","допиздюриваться","допиздюрить","допиздюриться","допиздюхать","допиздюхаться","допиздюхивать","допиздюхиваться","допиздякать","допиздякаться","допиздякивать","допиздякиваться","допиздяривать","допиздяриваться","допиздярить","допиздяриться","допиздяхать","допиздяхаться","допиздяхивать","допиздяхиваться","допиздячивать","допиздячиваться","допиздячить","допиздячиться","допиздяшивать","допиздяшиваться","допиздяшить","допиздяшиться","допизживать","дотрахать","дотрахаться","дохуйнуть","дохуя","дохуякать","дохуякаться","дохуякивать","дохуякиваться","дохуяривать","дохуяриваться","дохуярить","дохуяриться","дохуячивать","дохуячиваться","дохуячить","дохуячиться","дрисня","дристать","дристун","дроченье","дрочилыцик","дрочить","дрочиться","дрочка","дрючить","дрючиться","дурак","дуроеб","ебало","ебальник","ебальные","ебальный","ебанатик","ебанашка","ебанутый","ебануть","ебануться","ебат","ебать","ебатьс","ебаться","ебитесь","ебло","еблом","еблысь","ебля","ебнуть","ебнуться","ебня","ебучий","жирнозадый","жопа","жопастая","жопенци","жопища","жопка","жопник","жопоеб","жопой","жополиз","жополизание","жопоногий","жопочка","жопочник","жопство","жопу","забздеть","заблядовать","заблядоваться","задница","задрачивать","задрачиваться","задроченный","задрочить","задрочиться","задрючить","задрючиться","заебанный","заебательская","заебать","заебаться","заебашивать","заебашиваться","заебашить","заебашиться","заебенивать","заебениваться","заебенить","заебениться","заебись","заебла","залупа","залупаться","залупенить","залупень","залупистый","залупить","залупляться","залупу","запиздарить","запизденелый","запизденная","запиздить","запиздиться","запиздоболивать","запиздоболиваться","запиздоболить","запиздоболиться","запиздовать","запиздоваться","запиздовывать","запиздовываться","запиздохать","запиздошивать","запиздошиваться","запиздошить","запиздошиться","запиздюкать","запиздюкаться","запиздюкивать","запиздюкиваться","запиздюливать","запиздюливаться","запиздюлить","запиздюлиться","запиздюривать","запиздюриваться","запиздюрить","запиздюриться","запиздюхать","запиздюхаться","запиздюхивать","запиздюхиваться","запиздючивать","запиздючиваться","запиздючить","запиздючиться","засранец","засранка","засранный","засратый","засрать","засраться","зассать","затраханный","затрахать","затрахаться","затрахивать","затрахиваться","захуить","захуйнуть","захуйнуться","захуякать","захуякаться","захуякивать","захуякиваться","захуяривать","захуяриваться","захуярить","захуяриться","захуячивать","захуячиваться","захуячить","захуячиться","захуяшивать","захуяшиваться","захуяшить","захуяшиться","злоебучий","издрочиться","измандить","измандиться","измандовать","измандоваться","измандовывать","измандовываться","изъеб","изъебать","изъебаться","изъебашивать","изъебашиваться","изъебашить","изъебашиться","изъебенивать","изъебениваться","изъебенить","изъебениться","испиздеться","испиздить","испражнение","испражняться","исхуякать","исхуякаться","исхуякивать","исхуякиваться","исхуяривать","исхуярить","исхуяриться","какать","какашка","кастрат","кастрировать","клитор","клоака","кнахт","кончить","косоебить","косоебиться","кривохуй","курва","курвиный","лахудра","лох","лохматка","лохудра","манда","мандавоха","мандавошка","мандить","мандиться","мандоватая","мандовать","мандохать","мандохаться","мандохивать","мандохиваться","мандошить","мастурбатор","минет","минетить","минетка","минетчик","минетчица","мозгоеб","мозгоебатель","мозгоебать","мозгоебка","мокрожопый","мокропиздая","моча","мочиться","мудак","мудашвили","мудила","мудило","мудильщик","мудистый","мудить","мудоеб","набздеть","наблядоваться","надристать","надроченный","надрочивать","надрочить","надрочиться","наебанный","наебать","наебаться","наебка","наебнуть","наебнуться","наебщик","наебывать","наебываться","наебыш","накакать","накакаться","накакивать","напиздить","напиздошить","напиздюрить","напиздюриться","насрать","насраться","нассать","нассаться","натрахать","натрахаться","натрахивать","натрахиваться","нахуй","нахуякать","нахуякаться","нахуякивать","нахуякиваться","нахуяривать","нахуяриваться","нахуярить","нахуяриться","нахуячивать","нахуячиваться","нахуячить","нахуячиться","нахуяшить","недоебанный","недоносок","неебущий","нищеебство","обдристанный","обдристать","обдрочиться","обосранец","обосранная","обосраный","обосрать","обосраться","обоссанец","обоссаный","обоссать","обоссаться","обоссывать","обоссываться","обпиздить","обпиздиться","обпиздовать","обпиздоваться","обпиздовывать","обпиздовываться","обпиздохать","обпиздохаться","обпиздохивать","обпиздохиваться","обпиздошить","обтрахать","обтрахаться","обтрахивать","обтрахиваться","обхуярить","обхуяриться","обхуячить","объебать","объебаться","объебенить","объебешь","объебнуть","объебон","одинхуй","однапизда","однохуйственно","оебать","оебашивать","оебашить","оебенивать","оебенить","оебыват","опедерастить","опизденеть","опизденно","опизденный","опиздеть","опиздить","остоебенило","остоебенить","остоебеть","остопиздело","остопиздеть","остохуело","остохуеть","отдрачивать","отдрачиваться","отдрочить","отдрочиться","отпиздить","отпиздошить","отпиздяшивание","отпиздяшивать","отпиздяшиваться","отпиздяшить","отпиздяшиться","отсасывать","отсасываться","отсосать","отсосаться","оттраханная","оттрахать","оттрахаться","оттрахивать","оттрахиваться","отхерачить","отхуякать","отхуякаться","отхуякивать","отхуякиваться","отхуяривать","отхуяриваться","отхуярить","отхуяриться","отхуячивать","отхуячиваться","отхуячить","отхуячиться","отхуяшивать","отхуяшиваться","отхуяшить","отхуяшиться","отъебать","отъебашивание","отъебашивать","отъебашиваться","отъебашить","отъебенивать","отъебениваться","отъебенить","отъебениться","отъебись","отъебнуть","отъебывание","отъебывать","отъебываться","отьебаться","отьебашиться","отьебенивание","отьебись","отьебнуться","охуевать","охуевающий","охуевший","охуение","охуенно","охуенные","охуеть","охуительно","охуительный","охуякать","охуякаться","охуякивать","охуякиваться","охуякнуть","охуякнуться","охуяривать","охуяриваться","охуярить","охуяриться","охуячивать","охуячиваться","охуячить","охуячиться","охуяшивать","охуяшиваться","охуяшить","охуяшиться","очко","падла","падлюка","пежить","пенис","пердеж","пердеть","перднуть","пердун","перебздеть","передрачивать","передрочить","передрочиться","переебаться","переебашить","перетрахать","перетрахаться","перетрахивать","перетрахиваться","перехуйнуть","перехуйнуться","перехуякать","перехуякаться","перехуякивать","перехуякиваться","перехуякнуть","перехуякнуться","перехуяривать","перехуяриваться","перехуярить","перехуяриться","перехуячивать","перехуячить","перехуячиться","пизда","пизданутая","пиздануть","пиздануться","пиздато","пизденка","пизденочка","пизденыш","пиздень","пиздеть","пиздец","пиздища","пиздобол","пиздовать","пиздолиз","пиздомол","пиздосос","пиздоход","пиздуй","пиздун","пиздюга","пиздюк","пиздюкать","пиздюкаться","пиздюлей","пиздюли","пиздюлина","пиздюшка","пиздякать","пиздятина","пиздятиной","пиздячий","писька","писюлек","плоскозадая","поблудить","поблядовать","поблядушка","подосрать","подосраться","подоссать","подпиздить","подпиздовать","подпиздоваться","подпиздовывать","подпиздовываться","подпиздохать","подпиздохаться","подпиздохивать","подпиздохиваться","подпиздошивать","подпиздошить","подпиздошиться","подпиздякать","подпиздякаться","подпиздякивать","подпиздякиваться","подпиздяривать","подпиздяриваться","подпиздярить","подпиздяриться","подпиздяхать","подпиздяхаться","подпиздяхивать","подпиздяхиваться","подпиздячивать","подпиздячиваться","подпиздячить","подпиздячиться","подпиздяшивать","подпиздяшиваться","подпиздяшить","подпиздяшиться","подристывать","подрочить","подсирать","подхуякать","подхуякаться","подхуякивать","подхуякиваться","подхуякнуть","подхуякнуться","подхуяривать","подхуяриваться","подхуярить","подхуяриться","подхуячивать","подхуячиваться","подхуячиться","подхуяшивать","подхуяшиваться","подхуяшить","подхуяшиться","подъеб","подъебать","подъебаться","подъебашить","подъебка","подъебнуть","подъебывать","подъябывать","поебанный","поебать","поебаться","поебень","поебистика","поебон","поебончик","поебочка","поебывать","поебываться","попердеть","попердеться","попердывать","попизденная","попиздеть","попиздистее","попиздить","попиздиться","попиздоболивать","попиздоболиваться","попиздоболить","попиздоболиться","попиздоватей","попиздовать","попиздоваться","попиздовывать","попиздовываться","попиздохать","попиздохаться","попиздохивать","попиздохиваться","попиздошивать","попиздошиваться","попиздошить","попиздошиться","попиздюкать","попиздюкаться","попиздюкивать","попиздюкиваться","попиздюливать","попиздюливаться","попиздюлить","попиздюлиться","попиздюривать","попиздюриваться","попиздюрить","попиздюриться","попиздюхать","попиздюхаться","попиздюхивать","попиздюхиваться","попиздякать","попиздякаться","попиздякивать","попиздякиваться","попиздяривать","попиздяриваться","попиздярить","попиздяриться","попиздяхать","попиздяхаться","попиздяхивать","попиздяхиваться","попиздячивать","попиздячиваться","попиздячить","попиздячиться","попиздяшивать","попиздяшиваться","попиздяшить","попиздяшиться","попизживать","попизживаться","потаскун","потаскуха","потраханная","потрахать","потрахаться","потрахивать","потрахиваться","похер","похуист","похуй","похуякать","похуякаться","похуякивать","похуякиваться","похуяривать","похуяриваться","похуярить","похуяриться","похуячивать","похуячиваться","похуячить","похуячиться","похуяшивать","похуяшиваться","похуяшить","похуяшиться","поц","пошмариться","поябывать","приебать","приебаться","приебашивать","приебашиваться","приебашить","приебашиться","приебенивать","приебениваться","приебенить","приебениться","приебехать","приебехаться","приебехивать","приебехиваться","приебистый","приебуривать","приебуриваться","приебурить","приебуриться","приебывать","приебываться","прижопить","прижопывать","прикинуть","примавдовывать","примандехать","примандехаться","примандехивать","примандехиваться","примандить","примандиться","примандовать","примандоваться","примандовываться","примандохать","примандохаться","примандохивать","примандохиваться","примандошивать","примандошиваться","примандошить","примандошиться","примандюкать","примандюкаться","примандюкивать","примандюкиваться","примандюливать","примандюливаться","примандюлить","примандюлиться","примандюривать","примандюриваться","примандюрить","примандюриться","примандякать","примандякаться","примандякивать","примандякиваться","примандяривать","примандяриваться","примандярить","примандяриться","примандяхать","примандяхаться","примандяхивать","примандяхиваться","примандячивать","примандячиваться","примандячить","примандячиться","примандяшивать","примандяшиваться","примандяшить","примандяшиться","примудохать","примудохаться","примудохивать","примудохиваться","припизденный","припиздень","припиздить","припиздиться","припиздовать","припиздоваться","припиздовывать","припиздовываться","припиздохать","припиздохаться","припиздохивать","припиздохиваться","припиздошивать","припиздошиваться","припиздошить","припиздошиться","припиздронивать","припиздрониваться","припиздронить","припиздрониться","припиздывать","припиздываться","припиздюкать","припиздюкаться","припиздюкивать","припиздюкиваться","припиздюливать","припиздюливаться","припиздюлить","припиздюлиться","припиздюривать","припиздюриваться","припиздюрить","припиздюриться","припиздюхать","припиздюхаться","припиздюхивать","припиздюхиваться","припиздякать","припиздякаться","припиздякивать","припиздякиваться","припиздяривать","припиздяриваться","припиздярить","припиздяриться","припиздяхать","припиздяхаться","припиздяхивать","припиздяхиваться","припиздячивать","припиздячиваться","припиздячить","припиздячиться","припиздяшивать","припиздяшиваться","припиздяшить","припиздяшиться","припизживать","припизживаться","притрахаться","прихуеть","прихуякать","прихуякаться","прихуякивать","прихуякиваться","прихуяривать","прихуяриваться","прихуярить","прихуяриться","прихуячивать","прихуячиваться","прихуячить","прихуячиться","прихуяшивать","прихуяшиваться","прихуяшить","прихуяшиться","проблядовать","проблядушка","проблядь","продрачивать","продрачиваться","продрочить","продрочиться","проебать","проебаться","проебашивать","проебашиваться","проебашить","проебашиться","проебенить","проебениться","проебывать","проебываться","пропиздить","пропиздиться","пропиздоболивать","пропиздоболиваться","пропиздоболить","пропиздоболиться","пропиздовать","пропиздоваться","пропиздовывать","пропиздовываться","пропиздон","пропиздохать","пропиздохаться","пропиздохивать","пропиздохиваться","пропиздошивать","пропиздошиваться","пропиздошить","пропиздошиться","пропиздюкать","пропиздюкаться","пропиздюкивать","пропиздюкиваться","пропиздюливать","пропиздюливаться","пропиздюлить","пропиздюлиться","пропиздюривать","пропиздюриваться","пропиздюрить","пропиздюриться","пропиздюхать","пропиздюхаться","пропиздюхивать","пропиздюхиваться","пропиздякать","пропиздякаться","пропиздякивать","пропиздякиваться","пропиздяривать","пропиздяриваться","пропиздярить","пропиздяриться","пропиздяхать","пропиздяхивать","пропиздяхиваться","пропиздячивать","пропиздячиваться","пропиздячить","пропиздячиться","пропиздяшивать","пропиздяшиваться","пропиздяшить","пропиздяшиться","пропизживать","пропизживаться","прохуякать","прохуякаться","прохуякивать","прохуякиваться","прохуяривать","прохуяриваться","прохуярить","прохуяриться","прохуячивать","прохуячиваться","прохуячить","прохуячиться","прохуяшивать","прохуяшиваться","прохуяшить","прохуяшиться","разблядоваться","раздрочить","раздрочиться","раззалупаться","разнохуйственно","разъебать","разъебаться","разъебашивать","разъебашиваться","разъебашить","разъебашиться","разъебенивать","разъебениваться","разъебенить","разъебениться","распиздить","распиздиться","распиздовать","распиздоваться","распиздовывать","распиздовываться","распиздон","распиздохать","распиздохаться","распиздохивать","распиздохиваться","распиздошивать","распиздошиваться","распиздошить","распиздошиться","распиздяй","расхуяривать","расхуяриваться","расхуярить","расхуяриться","расхуячивать","расхуячиваться","расхуячить","расхуячиться","сдрочить","сестроеб","сифилитик","сифилюга","скурвиться","смандить","смандиться","спам","сперматозавр","спиздеть","стерва","стервоза","сука","суки","сукин","сукины","суходрочка","суходрочкой","сучара","сучий","сучка","сучье","схуякать","схуякаться","схуякивать","схуякиваться","схуяривать","схуяриваться","схуярить","схуяриться","схуячивать","схуячить","схуячиться","съебать","съебаться","съебашивать","съебашиваться","съебашить","съебашиться","съебенивать","съебенить","съебениться","съебывать","съебываться","тварь","толстожопый","толстозадая","торчило","траханье","трахать","трахаться","трахнуть","трахнуться","трепак","триппер","ублюдок","уебать","уебашивать","уебашить","уебенить","уебище","уебывать","уебываться","уебыш","усраться","усрачка","уссать","уссаться","ухуякать","ухуякаться","ухуякивать","ухуякиваться","ухуяривать","ухуяриваться","ухуярить","ухуяриться","ухуячивать","ухуячиваться","ухуячить","ухуячиться","ухуяшивать","ухуяшиваться","ухуяшить","ухуяшиться","фаллос","фекал","фекалии","фекалий","хер","херами","херня","херов","херовина","хрен","хреново","хреновое","хреновый","худоебина","хуебень","хуев","хуева","хуевато","хуеватый","хуевина","хуево","хуевый","хуеглот","хуегрыз","хуедрыга","хуек","хуемудрие","хуемыслие","хуеньки","хуеплет","хуесос","хуета","хуетень","хуец","хуечек","хуи","хуила","хуило","хуиный","хуистый","хуишко","хуище","хуй","хуйло","хуйнуть","хуйню","хуйня","хуйство","хули","хуюживать","хуюживаться","хуюжить","хуюжиться","хуюшки","хуя","хуяк","хуякать","хуями","хуярить","хуяриться","хуястый","хуячий","хуячить","хуячиться","хуяшить","целка","целку","целочка","черножопые","чернозадый","член","шалава","шлюха","шмара","шмарить","шмариться","spam"];

  // Twitch ToS stopwords (prefix / suffix / root forms)
  const TOS_PATTERNS = ["аутист","гомик","гомосек","даун","жид","куколд","москаль","негр","ниггер","нигер","педераст","педерастина","педерастический","педерастия","педик","педрила","педрило","пидар","пидарас","пидарасы","пидор","пидорас","хач","хохол","чурка","nigga","nigger"];

  let baseDicts = {
    profanity: { words: [...MAT_WORDS], matchMode: "word", regex: null },
    tos: { words: [...TOS_PATTERNS], matchMode: "word", regex: null }
  };

  let remoteDictEntries = [];

  let dicts = {
    profanity: { wordRegex: null, substringRegex: null, wordCount: 0 },
    tos: { wordRegex: null, substringRegex: null, wordCount: 0 },
    custom: { wordRegex: null, substringRegex: null, wordCount: 0 }
  };

  let lastStats = {
    active: false,
    enabled: false,
    profanity: false,
    tos: false,
    rootFound: false,
    roots: 0,
    lines: 0,
    tokens: 0,
    matched: 0,
    mode: "token-attr",
    dictionaryWords: 0,
    customWordsCount: 0
  };

  function hasAnyRegex() {
    return Boolean(
      dicts.profanity.wordRegex ||
        dicts.profanity.substringRegex ||
        dicts.tos.wordRegex ||
        dicts.tos.substringRegex ||
        dicts.custom.wordRegex
    );
  }

  function hasActiveMatchers() {
    const profActive = config.profanity && Boolean(dicts.profanity.wordRegex || dicts.profanity.substringRegex);
    const tosActive = config.tos && Boolean(dicts.tos.wordRegex || dicts.tos.substringRegex);
    const customActive = Boolean(dicts.custom.wordRegex);
    return profActive || tosActive || customActive;
  }

  function sanitizeCustomWordsList(raw) {
    if (Array.isArray(raw)) {
      const seen = new Set();
      const out = [];
      for (const item of raw) {
        if (typeof item !== "string") continue;
        const cleaned = item.replace(/[\u0000-\u001F\u007F<>]/g, "").trim();
        if (!cleaned || cleaned.length > 64) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(cleaned);
        if (out.length >= 500) break;
      }
      return out;
    }
    if (typeof raw === "string") {
      return sanitizeCustomWordsList(raw.split(/[\r\n,;]+/));
    }
    return [];
  }

  function rebuildCompiledDicts() {
    const buckets = {
      profanity: { word: new Set(), substring: new Set() },
      tos: { word: new Set(), substring: new Set() },
      custom: new Set()
    };

    const addWords = (category, matchMode, words) => {
      const cat = category === "profanity" ? "profanity" : "tos";
      const mode = matchMode === "substring" ? "substring" : "word";
      for (const w of words || []) {
        if (typeof w === "string" && w.trim()) {
          buckets[cat][mode].add(w.trim().replace(/[\u0401\u0451]/g, "\u0435"));
        }
      }
    };

    addWords("profanity", baseDicts.profanity.matchMode, baseDicts.profanity.words);
    addWords("tos", baseDicts.tos.matchMode, baseDicts.tos.words);

    for (const remote of remoteDictEntries) {
      if (remote && remote.enabled && Array.isArray(remote.words)) {
        addWords(remote.category, remote.matchMode, remote.words);
      }
    }

    for (const w of config.customWords || []) {
      if (typeof w === "string" && w.trim()) {
        buckets.custom.add(w.trim().replace(/[\u0401\u0451]/g, "\u0435"));
      }
    }

    const toSortedRegex = (set, mode) => {
      const sorted = Array.from(set).sort((a, b) => b.length - a.length);
      return buildRegex(sorted, mode);
    };

    dicts = {
      profanity: {
        wordRegex: toSortedRegex(buckets.profanity.word, "word"),
        substringRegex: toSortedRegex(buckets.profanity.substring, "substring"),
        wordCount: buckets.profanity.word.size + buckets.profanity.substring.size
      },
      tos: {
        wordRegex: toSortedRegex(buckets.tos.word, "word"),
        substringRegex: toSortedRegex(buckets.tos.substring, "substring"),
        wordCount: buckets.tos.word.size + buckets.tos.substring.size
      },
      custom: {
        wordRegex: toSortedRegex(buckets.custom, "word"),
        substringRegex: null,
        wordCount: buckets.custom.size
      }
    };
  }

  function syncRemoteDictionariesFromContext(ctx) {
    const map =
      ctx &&
      ctx.settings &&
      ctx.settings.github &&
      ctx.settings.github.installedDictionaries;
    if (!map || typeof map !== "object") {
      remoteDictEntries = [];
    } else {
      remoteDictEntries = Object.values(map).filter(
        (d) => d && d.enabled && Array.isArray(d.words) && d.words.length > 0
      );
    }
    rebuildCompiledDicts();
  }

  function isElementNode(node) {
    return Boolean(node && node.nodeType === 1);
  }

  function isTextNode(node) {
    return Boolean(node && node.nodeType === 3);
  }

  function supportsCssHighlights() {
    return Boolean(
      globalThis.CSS &&
        globalThis.CSS.highlights &&
        typeof globalThis.CSS.highlights.set === "function" &&
        typeof globalThis.CSS.highlights.delete === "function" &&
        typeof globalThis.Highlight === "function" &&
        typeof globalThis.Range === "function"
    );
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function parseDictionaryJson(payload) {
    let rawList = [];
    let matchMode = "word";

    if (Array.isArray(payload)) {
      rawList = payload;
    } else if (payload && typeof payload === "object") {
      if (Array.isArray(payload.words)) {
        rawList = payload.words;
      } else if (Array.isArray(payload.terms)) {
        rawList = payload.terms;
      } else if (Array.isArray(payload.patterns)) {
        rawList = payload.patterns;
      }
      if (payload.matchMode === "substring" || payload.matchMode === "word") {
        matchMode = payload.matchMode;
      }
    }

    const unique = new Set();
    for (const item of rawList) {
      if (typeof item === "string") {
        const cleaned = item.trim();
        if (cleaned.length > 0) {
          unique.add(cleaned);
        }
      }
    }

    // Длинные фразы/слова ставим раньше коротких для корректного приоритета совпадений.
    const words = Array.from(unique).sort((a, b) => b.length - a.length);
    return {
      words,
      matchMode,
      regex: buildRegex(words, matchMode)
    };
  }

  function buildRegex(words, matchMode) {
    if (!words.length) {
      return null;
    }
    const alternation = words.map(w => escapeRegExp(w).replace(/[её]/gi, '[её]')).join("|");
    try {
      if (matchMode === "substring") {
        return new RegExp(alternation, "giu");
      }
      // Unicode-границы корректно работают и с кириллицей, и с латиницей.
      return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternation})(?![\\p{L}\\p{N}_])`, "giu");
    } catch (err) {
      console.warn("[GrabDotDeck/LyricsSafety] Failed to compile dictionary regex:", err);
      return null;
    }
  }

  async function loadLocalJson(relativePath) {
    if (
      globalThis.__GRABDOTDECK_DICTS__ &&
      typeof globalThis.__GRABDOTDECK_DICTS__ === "object" &&
      Object.prototype.hasOwnProperty.call(globalThis.__GRABDOTDECK_DICTS__, relativePath)
    ) {
      return globalThis.__GRABDOTDECK_DICTS__[relativePath];
    }
    try {
      const webext = globalThis.GrabDotDeckWebExt;
      const url =
        webext && typeof webext.getURL === "function"
          ? webext.getURL(relativePath)
          : relativePath;
      const response = await fetch(url);
      if (!response.ok) {
        return null;
      }
      return await response.json();
    } catch (err) {
      console.warn(`[GrabDotDeck/LyricsSafety] Could not load ${relativePath}:`, err);
      return null;
    }
  }

  function ensureDictionariesLoaded() {
    if (!dictsPromise) {
      dictsPromise = Promise.all([
        loadLocalJson("data/profanity_ru.json"),
        loadLocalJson("data/tos_ru.json")
      ]).then(([profanityJson, tosJson]) => {
        baseDicts = {
          profanity: parseDictionaryJson(profanityJson),
          tos: parseDictionaryJson(tosJson)
        };
        rebuildCompiledDicts();
      });
    }
    return dictsPromise;
  }

  function safeClosest(el, selector) {
    if (!el || typeof el.closest !== "function") {
      return null;
    }
    try {
      return el.closest(selector);
    } catch (_err) {
      return null;
    }
  }

  function safeMatches(el, selector) {
    if (!el || typeof el.matches !== "function") {
      return false;
    }
    try {
      return el.matches(selector);
    } catch (_err) {
      return false;
    }
  }

  function safeQueryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== "function") {
      return [];
    }
    try {
      return Array.from(root.querySelectorAll(selector));
    } catch (_err) {
      return [];
    }
  }

  function isExcludedElement(el) {
    if (!isElementNode(el)) {
      return true;
    }
    if (SKIP_TAGS.has(el.tagName)) {
      return true;
    }
    if (el.isContentEditable) {
      return true;
    }
    if (safeClosest(el, EXCLUDED_CLOSEST_SELECTOR)) {
      return true;
    }
    return false;
  }

  function dedupeOutermost(elements) {
    const matched = new Set(elements);
    return Array.from(matched).filter((node) => {
      let parent = node.parentElement;
      while (parent) {
        if (matched.has(parent)) {
          return false;
        }
        parent = parent.parentElement;
      }
      return true;
    });
  }

  /**
   * Находит корневые контейнеры текста песни на grabdot.app:
   * .lyr-room, [data-words], [data-flow-full], [data-desk-panel]
   * а также предков любых встретившихся элементов .lyr-line.
   */
  function findLyricsRoots(scope) {
    const root = scope || document;
    const matched = new Set();

    const selectors = [...LYRICS_ROOT_SELECTORS, ...FALLBACK_ROOT_SELECTORS];
    for (const selector of selectors) {
      for (const el of safeQueryAll(root, selector)) {
        if (isElementNode(el) && !isExcludedElement(el)) {
          matched.add(el);
        }
      }
    }

    // Если .lyr-line или синхронизированные строки [data-i]/[data-st]/[data-d] смонтированы без известной обёртки — берём ближайший контейнер.
    for (const line of safeQueryAll(root, LINE_SELECTORS)) {
      if (!isElementNode(line) || isExcludedElement(line)) {
        continue;
      }
      const nearestRoot =
        safeClosest(line, LYRICS_ROOT_COMBINED) ||
        (line.parentElement && !isExcludedElement(line.parentElement)
          ? line.parentElement
          : line);
      if (isElementNode(nearestRoot) && !isExcludedElement(nearestRoot)) {
        matched.add(nearestRoot);
      }
    }

    return dedupeOutermost(matched);
  }

  /**
   * Возвращает целевые текстовые контейнеры внутри найденных корней:
   * приоритетно .lyr-line, .lyr-deep, .lyr-mean, [data-words], .lyr-room,
   * чтобы не сканировать посторонний UI внутри [data-desk-panel].
   */
  function findLyricsContainers(scope) {
    const roots = findLyricsRoots(scope);
    if (!roots.length) {
      return [];
    }

    const targets = new Set();
    for (const root of roots) {
      let foundNested = false;
      for (const selector of LYRICS_TEXT_SELECTORS) {
        if (safeMatches(root, selector) && !isExcludedElement(root)) {
          targets.add(root);
          foundNested = true;
          continue;
        }
        for (const el of safeQueryAll(root, selector)) {
          if (isElementNode(el) && !isExcludedElement(el)) {
            targets.add(el);
            foundNested = true;
          }
        }
      }
      // Если корень — [data-flow-full] или резервный контейнер без вложенных .lyr-*, сканируем сам корень.
      if (!foundNested) {
        targets.add(root);
      }
    }

    return dedupeOutermost(targets);
  }

  function collectMatchesFromRegex(rawRanges, regex, isProfanity, isTos) {
    if (!regex) {
      return;
    }
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(textBufferForMatch)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      rawRanges.push({
        start: match.index,
        end: match.index + match[0].length,
        profanity: isProfanity,
        tos: isTos
      });
    }
  }

  let textBufferForMatch = "";

  function collectMatches(text) {
    const rawRanges = [];
    textBufferForMatch = String(text).replace(/[Ёё]/g, "е");

    if (config.profanity) {
      collectMatchesFromRegex(rawRanges, dicts.profanity.wordRegex, true, false);
      collectMatchesFromRegex(rawRanges, dicts.profanity.substringRegex, true, false);
    }

    if (config.tos) {
      collectMatchesFromRegex(rawRanges, dicts.tos.wordRegex, false, true);
      collectMatchesFromRegex(rawRanges, dicts.tos.substringRegex, false, true);
    }

    if (dicts.custom && dicts.custom.wordRegex) {
      collectMatchesFromRegex(rawRanges, dicts.custom.wordRegex, true, false);
    }

    if (!rawRanges.length) {
      return [];
    }

    rawRanges.sort((a, b) => a.start - b.start || b.end - a.end);

    const merged = [];
    for (const range of rawRanges) {
      const last = merged[merged.length - 1];
      if (!last || range.start >= last.end) {
        merged.push({ ...range });
      } else {
        last.end = Math.max(last.end, range.end);
        last.profanity = last.profanity || range.profanity;
        last.tos = last.tos || range.tos;
      }
    }
    return merged;
  }

  function shouldSkipTextNode(textNode, allowExistingMarkCheck) {
    if (!textNode || !textNode.nodeValue || !textNode.nodeValue.trim()) {
      return true;
    }
    const parent = textNode.parentElement;
    if (!parent || isExcludedElement(parent)) {
      return true;
    }
    if (allowExistingMarkCheck && safeClosest(parent, `[${MARK_ATTR}], [${LEGACY_MARK_ATTR}]`)) {
      return true;
    }
    return false;
  }

  function collectTextNodes(container, allowExistingMarkCheck) {
    const walker = document.createTreeWalker(
      container,
      typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4
    );
    const textNodes = [];
    let current = walker.nextNode();
    while (current) {
      if (!shouldSkipTextNode(current, allowExistingMarkCheck)) {
        textNodes.push(current);
      }
      current = walker.nextNode();
    }
    return textNodes;
  }

  function ensureHighlightStyle() {
    if (document.getElementById(HIGHLIGHT_STYLE_ID)) {
      return;
    }
    const parent = document.head || document.documentElement;
    if (!parent) {
      return;
    }
    const styleEl = document.createElement("style");
    styleEl.id = HIGHLIGHT_STYLE_ID;
    styleEl.setAttribute("data-grabdotdeck", "1");
    styleEl.textContent = HIGHLIGHT_STYLE_CSS;
    parent.appendChild(styleEl);
  }

  function clearCssHighlights() {
    if (globalThis.CSS && globalThis.CSS.highlights) {
      try {
        globalThis.CSS.highlights.delete(HIGHLIGHT_NAME_WARN);
        globalThis.CSS.highlights.delete(HIGHLIGHT_NAME_TOS);
      } catch (_err) {
        // ignore if unsupported
      }
    }
  }

  function removeHighlightStyle() {
    const existing = document.getElementById(HIGHLIGHT_STYLE_ID);
    if (existing) {
      existing.remove();
    }
  }

  function createMarkElement(sliceText, isProfanity, isTos) {
    const mark = document.createElement("mark");
    mark.setAttribute(MARK_ATTR, "1");

    if (isProfanity && isTos) {
      mark.className = "grabdotdeck-mark grabdotdeck-mark-both";
      mark.setAttribute("data-grabdotdeck-kind", "both");
      mark.title = "GrabDotDeck: совпадение в словарях ненормативной лексики и Twitch ToS";
    } else if (isTos) {
      mark.className = "grabdotdeck-mark grabdotdeck-mark-tos";
      mark.setAttribute("data-grabdotdeck-kind", "tos");
      mark.title = "GrabDotDeck: потенциальное запрещённое слово (Twitch ToS)";
    } else {
      mark.className = "grabdotdeck-mark grabdotdeck-mark-profanity";
      mark.setAttribute("data-grabdotdeck-kind", "profanity");
      mark.title = "GrabDotDeck: ненормативная лексика (проверка для детских каналов)";
    }

    mark.textContent = sliceText;
    return mark;
  }

  function highlightTextNodeFallback(textNode) {
    const text = textNode.nodeValue;
    const ranges = collectMatches(text);
    if (!ranges.length) {
      return false;
    }
    const parent = textNode.parentNode;
    if (!parent) {
      return false;
    }

    const fragment = document.createDocumentFragment();
    let cursor = 0;

    for (const range of ranges) {
      if (range.start > cursor) {
        fragment.appendChild(document.createTextNode(text.slice(cursor, range.start)));
      }
      fragment.appendChild(
        createMarkElement(text.slice(range.start, range.end), range.profanity, range.tos)
      );
      cursor = range.end;
    }

    if (cursor < text.length) {
      fragment.appendChild(document.createTextNode(text.slice(cursor)));
    }

    parent.replaceChild(fragment, textNode);
    return true;
  }

  function unwrapAllMarks() {
    const marks = safeQueryAll(document, `mark[${MARK_ATTR}], mark[${LEGACY_MARK_ATTR}]`);
    if (!marks.length) {
      return;
    }
    const parentsToNormalize = new Set();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) {
        continue;
      }
      parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
      parentsToNormalize.add(parent);
    }
    for (const parent of parentsToNormalize) {
      try {
        parent.normalize();
      } catch (_err) {
        // Игнорируем отсоединённые узлы
      }
    }
  }

  function clearTokenStates() {
    const markedTokens = safeQueryAll(document, `[${TOKEN_STATE_ATTR}]`);
    for (const el of markedTokens) {
      if (typeof el.removeAttribute === "function") {
        el.removeAttribute(TOKEN_STATE_ATTR);
      }
    }
  }

  function mergeTokenState(tokenEl, isProfanity, isTos) {
    const prev = tokenEl.getAttribute ? tokenEl.getAttribute(TOKEN_STATE_ATTR) : "";
    const hadProf = prev === "warn" || prev === "both";
    const hadTos = prev === "tos" || prev === "both";
    const nextProf = hadProf || Boolean(isProfanity);
    const nextTos = hadTos || Boolean(isTos);
    const nextState = nextProf && nextTos ? "both" : (nextTos ? "tos" : "warn");
    if (prev !== nextState && typeof tokenEl.setAttribute === "function") {
      tokenEl.setAttribute(TOKEN_STATE_ATTR, nextState);
    }
    return prev ? 0 : 1;
  }

  function getDirectTextSegments(rootEl) {
    // Собираем текстовые узлы в порядке документа, пропуская исключённые поддеревья.
    const segments = [];
    const walk = (node) => {
      if (!node) return;
      if (isTextNode(node)) {
        const val = node.nodeValue || "";
        if (val.length === 0) return;
        const parent = node.parentElement;
        if (!parent || isExcludedElement(parent)) return;
        const token = safeClosest(parent, TOKEN_ATTR_SELECTOR);
        segments.push({ node, text: val, token });
        return;
      }
      if (!isElementNode(node) || isExcludedElement(node)) return;
      const children = node.childNodes || node.children || [];
      for (const child of Array.from(children)) {
        walk(child);
      }
    };
    walk(rootEl);
    return segments;
  }

  function highlightTokenLine(lineEl, seenTokens, highlightedTokenSet) {
    const segments = getDirectTextSegments(lineEl);
    if (!segments.length) {
      return 0;
    }

    let lineText = "";
    const mapped = [];
    for (const seg of segments) {
      if (seg.token) {
        seenTokens.add(seg.token);
      }
      const start = lineText.length;
      lineText += seg.text;
      mapped.push({ start, end: lineText.length, token: seg.token });
    }

    const matches = collectMatches(lineText);
    if (!matches.length) {
      return 0;
    }

    let added = 0;
    for (const m of matches) {
      for (const part of mapped) {
        if (!part.token) continue;
        if (part.end > m.start && part.start < m.end) {
          added += mergeTokenState(part.token, m.profanity, m.tos);
          highlightedTokenSet.add(part.token);
        }
      }
    }
    return added;
  }

  function applyTokenHighlights(roots, containers) {
    clearTokenStates();
    const lineSet = new Set();
    for (const root of roots) {
      if (safeMatches(root, LINE_SELECTORS) && !isExcludedElement(root)) {
        lineSet.add(root);
      }
      for (const lineEl of safeQueryAll(root, LINE_SELECTORS)) {
        if (isElementNode(lineEl) && !isExcludedElement(lineEl)) {
          lineSet.add(lineEl);
        }
      }
    }

    const allTokenSet = new Set();
    for (const root of roots) {
      for (const tok of safeQueryAll(root, TOKEN_ATTR_SELECTOR)) {
        if (isElementNode(tok) && !isExcludedElement(tok)) {
          allTokenSet.add(tok);
        }
      }
    }

    const highlightedTokenSet = new Set();
    let matchedCount = 0;
    const processedLineTokens = new Set();

    // 1. Сканируем строки [data-i], [data-st], [data-d], .lyr-line (поддерживает слова, разбитые между несколькими [data-t]).
    for (const lineEl of dedupeOutermost(lineSet)) {
      const hasToken = safeQueryAll(lineEl, TOKEN_ATTR_SELECTOR).length > 0;
      if (!hasToken) {
        continue;
      }
      matchedCount += highlightTokenLine(lineEl, processedLineTokens, highlightedTokenSet);
    }

    // 2. Одиночные [data-t] вне строк, если такие встретятся.
    for (const tok of allTokenSet) {
      if (processedLineTokens.has(tok)) {
        continue;
      }
      const text = tok.textContent || "";
      if (!text.trim()) {
        continue;
      }
      const matches = collectMatches(text);
      if (!matches.length) {
        continue;
      }
      let anyProf = false;
      let anyTos = false;
      for (const m of matches) {
        anyProf = anyProf || m.profanity;
        anyTos = anyTos || m.tos;
      }
      matchedCount += mergeTokenState(tok, anyProf, anyTos);
      highlightedTokenSet.add(tok);
    }

    // 3. Также проверяем не-токеновые текстовые узлы (например, .lyr-line без [data-t]).
    const nonTokenContainers = containers.filter((c) => {
      if (safeClosest(c, TOKEN_ATTR_SELECTOR)) return false;
      return true;
    });

    return {
      lines: lineSet.size,
      tokens: allTokenSet.size,
      matchedTokens: matchedCount,
      nonTokenContainers
    };
  }

  function applyWithDomFallback(containers) {
    unwrapAllMarks();
    let matched = 0;
    for (const container of containers) {
      const textNodes = collectTextNodes(container, true).filter(
        (n) => !safeClosest(n.parentElement, TOKEN_ATTR_SELECTOR)
      );
      for (const textNode of textNodes) {
        const ranges = collectMatches(textNode.nodeValue);
        if (ranges.length && highlightTextNodeFallback(textNode)) {
          matched += ranges.length;
        }
      }
    }
    return matched;
  }

  function countRangesWithCssHighlights(containers) {
    clearCssHighlights();
    ensureHighlightStyle();

    const warnRanges = [];
    const tosRanges = [];
    let matched = 0;

    for (const container of containers) {
      const textNodes = collectTextNodes(container, false).filter(
        (n) => !safeClosest(n.parentElement, TOKEN_ATTR_SELECTOR)
      );
      for (const textNode of textNodes) {
        const text = textNode.nodeValue;
        const matches = collectMatches(text);
        if (!matches.length) {
          continue;
        }
        matched += matches.length;
        for (const m of matches) {
          try {
            const range = new globalThis.Range();
            range.setStart(textNode, m.start);
            range.setEnd(textNode, m.end);
            warnRanges.push(range);
            if (m.tos) {
              tosRanges.push(range);
            }
          } catch (_err) {
            // Узел мог успеть отсоединиться во время обновления React
          }
        }
      }
    }

    if (warnRanges.length > 0) {
      const warnHighlight = new globalThis.Highlight(...warnRanges);
      if ("priority" in warnHighlight) {
        warnHighlight.priority = 1;
      }
      globalThis.CSS.highlights.set(HIGHLIGHT_NAME_WARN, warnHighlight);
    }

    if (tosRanges.length > 0) {
      const tosHighlight = new globalThis.Highlight(...tosRanges);
      if ("priority" in tosHighlight) {
        tosHighlight.priority = 2;
      }
      globalThis.CSS.highlights.set(HIGHLIGHT_NAME_TOS, tosHighlight);
    }

    return matched;
  }

  function updateStats(partial) {
    lastStats = {
      active: isActive,
      enabled: Boolean(config.enabled || isActive),
      profanity: Boolean(config.profanity),
      tos: Boolean(config.tos),
      rootFound: false,
      roots: 0,
      lines: 0,
      tokens: 0,
      matched: 0,
      mode: supportsCssHighlights() ? "css-highlights" : "dom-mark",
      dictionaryWords: (dicts.profanity.wordCount || 0) + (dicts.tos.wordCount || 0),
      customWordsCount: dicts.custom.wordCount || 0,
      ...partial
    };
  }

  function applyHighlights() {
    if (!isActive || isApplying) {
      return;
    }
    isApplying = true;
    try {
      const useCssHighlights = supportsCssHighlights();
      const roots = findLyricsRoots(document);

      let lineCount = 0;
      let tokenCount = 0;
      if (roots.length) {
        const lSet = new Set();
        const tSet = new Set();
        for (const r of roots) {
          if (safeMatches(r, LINE_SELECTORS) && !isExcludedElement(r)) lSet.add(r);
          for (const l of safeQueryAll(r, LINE_SELECTORS)) {
            if (isElementNode(l) && !isExcludedElement(l)) lSet.add(l);
          }
          for (const t of safeQueryAll(r, TOKEN_ATTR_SELECTOR)) {
            if (isElementNode(t) && !isExcludedElement(t)) tSet.add(t);
          }
        }
        lineCount = lSet.size;
        tokenCount = tSet.size;
      }

      if (!hasAnyRegex() || !hasActiveMatchers()) {
        clearCssHighlights();
        clearTokenStates();
        unwrapAllMarks();
        if (!useCssHighlights && tokenCount === 0) {
          removeHighlightStyle();
        }
        updateStats({
          rootFound: roots.length > 0,
          roots: roots.length,
          lines: lineCount,
          tokens: tokenCount,
          matched: 0,
          mode: tokenCount > 0 ? "token-attr" : (useCssHighlights ? "css-highlights" : "dom-mark")
        });
        return;
      }

      const containers = findLyricsContainers(document);
      if (!roots.length || !containers.length) {
        clearCssHighlights();
        clearTokenStates();
        unwrapAllMarks();
        updateStats({
          rootFound: false,
          roots: 0,
          lines: 0,
          tokens: 0,
          matched: 0
        });
        return;
      }

      ensureHighlightStyle();
      const tokenResult = applyTokenHighlights(roots, containers);
      let textMatched = 0;

      if (useCssHighlights) {
        unwrapAllMarks();
        textMatched = countRangesWithCssHighlights(tokenResult.nonTokenContainers);
      } else {
        clearCssHighlights();
        textMatched = applyWithDomFallback(tokenResult.nonTokenContainers);
      }

      updateStats({
        rootFound: true,
        roots: roots.length,
        lines: tokenResult.lines,
        tokens: tokenResult.tokens,
        matched: tokenResult.matchedTokens + textMatched,
        mode: tokenResult.tokens > 0 ? "token-attr" : (useCssHighlights ? "css-highlights" : "dom-mark")
      });
    } finally {
      isApplying = false;
    }
  }

  function isOwnNode(node) {
    if (!isElementNode(node)) {
      return false;
    }
    if (
      node.id === HIGHLIGHT_STYLE_ID ||
      node.hasAttribute(MARK_ATTR) ||
      node.hasAttribute(LEGACY_MARK_ATTR) ||
      node.hasAttribute("data-grabdotdeck-ui")
    ) {
      return true;
    }
    return false;
  }

  function isOwnMutation(mutation) {
    if (!mutation) {
      return true;
    }
    const target = mutation.target;
    if (isElementNode(target)) {
      if (
        safeClosest(target, `[${MARK_ATTR}], [${LEGACY_MARK_ATTR}], [data-grabdotdeck-ui]`) ||
        target.id === HIGHLIGHT_STYLE_ID
      ) {
        return true;
      }
    } else if (isTextNode(target) && target.parentElement) {
      if (
        safeClosest(
          target.parentElement,
          `[${MARK_ATTR}], [${LEGACY_MARK_ATTR}], [data-grabdotdeck-ui]`
        )
      ) {
        return true;
      }
    }

    if (mutation.type === "childList") {
      const added = mutation.addedNodes ? Array.from(mutation.addedNodes) : [];
      const removed = mutation.removedNodes ? Array.from(mutation.removedNodes) : [];
      const changed = added.concat(removed);
      if (changed.length > 0 && changed.every(isOwnNode)) {
        return true;
      }
    }
    return false;
  }

  function mutationTouchesLyrics(mutation) {
    if (!mutation || mutation.type !== "childList") {
      return false;
    }
    const checkNode = (node) => {
      if (!isElementNode(node) || isOwnNode(node)) {
        return false;
      }
      if (
        safeMatches(node, LYRICS_ROOT_COMBINED) ||
        safeMatches(node, ".lyr, .lyr-mask, .lyr-line, .lyr-deep, .lyr-mean, [data-i], [data-st], [data-d], [data-t]")
      ) {
        return true;
      }
      if (
        typeof node.querySelector === "function" &&
        node.querySelector(".lyr-room, .lyr, .lyr-mask, .lyr-line, [data-i], [data-st], [data-d], [data-t], [data-player] .lyr, [data-words], [data-flow-full], [data-desk-panel]")
      ) {
        return true;
      }
      return false;
    };

    const added = mutation.addedNodes ? Array.from(mutation.addedNodes) : [];
    const removed = mutation.removedNodes ? Array.from(mutation.removedNodes) : [];
    return added.some(checkNode) || removed.some(checkNode);
  }

  function scheduleScan() {
    if (!isActive) {
      return;
    }
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
    }
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (isActive) {
        applyHighlights();
      }
    }, DEBOUNCE_MS);
  }

  function scheduleDiscoveryFrame() {
    if (!isActive || rafId !== null || rafFallbackTimer !== null) {
      return;
    }
    const run = () => {
      rafId = null;
      rafFallbackTimer = null;
      if (!isActive) {
        return;
      }
      syncScopedObservers();
      applyHighlights();
    };
    if (typeof globalThis.requestAnimationFrame === "function") {
      rafId = globalThis.requestAnimationFrame(run);
    } else {
      rafFallbackTimer = setTimeout(run, 16);
    }
  }

  function disconnectScopedObservers() {
    for (const obs of containerObservers) {
      try {
        obs.disconnect();
      } catch (_err) {
        // ignore disconnected observers
      }
    }
    containerObservers = [];
    observedRoots = new Set();
  }

  function syncScopedObservers() {
    const roots = findLyricsRoots(document);
    const nextSet = new Set(roots);

    const sameSet =
      nextSet.size === observedRoots.size &&
      roots.every((r) => observedRoots.has(r));
    if (sameSet) {
      return;
    }

    disconnectScopedObservers();
    observedRoots = nextSet;

    if (typeof MutationObserver !== "function") {
      return;
    }

    for (const root of roots) {
      const scoped = new MutationObserver((mutations) => {
        if (!isActive || isApplying) {
          return;
        }
        const hasExternalChange = mutations.some((m) => !isOwnMutation(m));
        if (hasExternalChange) {
          scheduleScan();
        }
      });
      scoped.observe(root, {
        childList: true,
        subtree: true,
        characterData: true
      });
      containerObservers.push(scoped);
    }
  }

  function startObserver() {
    stopObserver();
    if (!document.body || typeof MutationObserver !== "function") {
      return;
    }

    // Привязываемся к уже смонтированным контейнерам текста песни (если они есть)
    syncScopedObservers();

    // Лёгкий наблюдатель за монтированием/размонтированием контейнеров в Next.js SPA (throttled через rAF)
    bodyObserver = new MutationObserver((mutations) => {
      if (!isActive || isApplying) {
        return;
      }
      let shouldCheck = false;
      for (const m of mutations) {
        if (isOwnMutation(m)) {
          continue;
        }
        if (mutationTouchesLyrics(m)) {
          shouldCheck = true;
          break;
        }
      }
      if (shouldCheck) {
        scheduleDiscoveryFrame();
      }
    });
    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    if (!routeHandler) {
      routeHandler = () => {
        if (isActive) {
          scheduleDiscoveryFrame();
        }
      };
      window.addEventListener("popstate", routeHandler);
      window.addEventListener("hashchange", routeHandler);
    }
  }

  function stopObserver() {
    if (bodyObserver) {
      bodyObserver.disconnect();
      bodyObserver = null;
    }
    disconnectScopedObservers();
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === "function") {
      globalThis.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (rafFallbackTimer !== null) {
      clearTimeout(rafFallbackTimer);
      rafFallbackTimer = null;
    }
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (routeHandler && !isActive) {
      window.removeEventListener("popstate", routeHandler);
      window.removeEventListener("hashchange", routeHandler);
      routeHandler = null;
    }
  }

  const lyricsSafetyPlugin = {
    id: "lyrics_safety",
    name: "Lyrics Safety",
    description:
      "Опциональная локальная подсветка ненормативной лексики и потенциальных запреток Twitch (ToS) в тексте песни.",
    enabled: false,

    update(nextSettings, ctx) {
      if (ctx) {
        syncRemoteDictionariesFromContext(ctx);
      }
      if (!nextSettings || typeof nextSettings !== "object") {
        return;
      }
      config = {
        enabled: typeof nextSettings.enabled === "boolean" ? nextSettings.enabled : config.enabled,
        profanity: typeof nextSettings.profanity === "boolean" ? nextSettings.profanity : config.profanity,
        tos: typeof nextSettings.tos === "boolean" ? nextSettings.tos : config.tos,
        customWords: Object.prototype.hasOwnProperty.call(nextSettings, "customWords")
          ? sanitizeCustomWordsList(nextSettings.customWords)
          : config.customWords
      };
      rebuildCompiledDicts();
      if (isActive) {
        ensureDictionariesLoaded().then(() => {
          if (isActive) {
            if (ctx) {
              syncRemoteDictionariesFromContext(ctx);
            } else {
              rebuildCompiledDicts();
            }
            syncScopedObservers();
            applyHighlights();
          }
        });
      }
    },

    async start(ctx) {
      isActive = true;
      if (ctx) {
        syncRemoteDictionariesFromContext(ctx);
      }
      await ensureDictionariesLoaded();
      if (!isActive) {
        return;
      }
      if (ctx) {
        syncRemoteDictionariesFromContext(ctx);
      }
      if (document.body) {
        startObserver();
        applyHighlights();
      } else {
        document.addEventListener(
          "DOMContentLoaded",
          () => {
            if (isActive) {
              startObserver();
              applyHighlights();
            }
          },
          { once: true }
        );
      }
    },

    stop() {
      isActive = false;
      stopObserver();
      isApplying = true;
      try {
        clearCssHighlights();
        clearTokenStates();
        removeHighlightStyle();
        unwrapAllMarks();
        updateStats({
          active: false,
          enabled: false,
          rootFound: false,
          roots: 0,
          lines: 0,
          tokens: 0,
          matched: 0
        });
      } finally {
        isApplying = false;
      }
    }
  };

  function getActiveDictionaryStats() {
    return {
      remoteCount: remoteDictEntries.length,
      profanityWords: dicts.profanity.wordCount || 0,
      tosWords: dicts.tos.wordCount || 0,
      customWords: dicts.custom.wordCount || 0
    };
  }

  function getDiagnostics() {
    return { ...lastStats };
  }

  globalThis.GrabDotDeckLyricsSafety = Object.freeze({
    LYRICS_ROOT_SELECTORS,
    LYRICS_TEXT_SELECTORS,
    LINE_SELECTORS,
    TOKEN_ATTR_SELECTOR,
    TOKEN_STATE_ATTR,
    HIGHLIGHT_NAME_WARN,
    HIGHLIGHT_NAME_TOS,
    HIGHLIGHT_STYLE_ID,
    MARK_ATTR,
    findLyricsRoots,
    findLyricsContainers,
    isExcludedElement,
    supportsCssHighlights,
    getActiveDictionaryStats,
    getDiagnostics,
    applyHighlights,
    startObserver,
    stopObserver
  });

  if (globalThis.GrabDotDeckPlugins) {
    globalThis.GrabDotDeckPlugins.register(lyricsSafetyPlugin);
  }
})();
