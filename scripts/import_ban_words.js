"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const https = require("https");

const ROOT = path.resolve(__dirname, "..");
const SOURCE_URL = "https://raw.githubusercontent.com/bars38/Russian_ban_words/master/words.txt";
const SOURCE_REPO = "https://github.com/bars38/Russian_ban_words";
const DICTIONARY_VERSION = "1.1.0";
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;

// Консервативные корни для отдельного списка потенциально policy-sensitive слов.
// Twitch не публикует исчерпывающий список запрещённых slurs; это локальная
// эвристика, а не официальная классификация и не предсказание санкции.
const TOS_ROOTS = Object.freeze([
  "пидор",
  "пидар",
  "пидарас",
  "педераст",
  "педик",
  "педрил",
  "гомик",
  "гомосек",
  "даун",
  "аутист",
  "ниггер",
  "нигер",
  "негр",
  "nigger",
  "nigga",
  "куколд",
  "чурк",
  "хач",
  "хохол",
  "хохл",
  "жид",
  "москал"
]);

// Добавляем общеупотребительные формы, если их нет в upstream-списке.
const TOS_EXTRA_WORDS = Object.freeze([
  "пидор",
  "пидорас",
  "пидарас",
  "пидар",
  "педик",
  "педрила",
  "педераст",
  "гомик",
  "гомосек",
  "даун",
  "аутист",
  "ниггер",
  "нигер",
  "негр",
  "nigger",
  "nigga",
  "куколд",
  "чурка",
  "хач",
  "хохол",
  "жид",
  "москаль"
]);

const PROFANITY_EXTRA_WORDS = Object.freeze([
  "нахуй",
  "похуй",
  "дохуя",
  "охуеть",
  "пиздец",
  "пизда",
  "заебись",
  "ебать",
  "блядь",
  "блять",
  "мудак",
  "говно",
  "сука"
]);

function normalizeWord(value) {
  if (typeof value !== "string") return "";
  const raw = value
    .normalize("NFC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .trim();
  if (!raw || /[\u0000-\u001F<>]/.test(raw)) return "";

  const cleaned = raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

  // Источник — словарь отдельных слов: не принимаем фразы, HTML и разделители.
  if (!cleaned || cleaned.length > 64) return "";
  if (!/^[\p{L}\p{N}]+$/u.test(cleaned)) return "";
  return cleaned;
}

function parseSourceWords(text) {
  const words = new Set();
  let discarded = 0;
  for (const rawLine of String(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const word = normalizeWord(rawLine);
    if (!word) {
      if (rawLine.trim()) discarded += 1;
      continue;
    }
    words.add(word);
  }
  return { words: Array.from(words).sort(), discarded };
}

function isPotentialTosWord(word) {
  return TOS_ROOTS.some((root) => word.startsWith(root));
}

function buildDictionaries(sourceWords) {
  const profanity = new Set();
  const tos = new Set();

  for (const raw of sourceWords || []) {
    const word = normalizeWord(raw);
    if (!word) continue;
    (isPotentialTosWord(word) ? tos : profanity).add(word);
  }

  for (const raw of TOS_EXTRA_WORDS) {
    const word = normalizeWord(raw);
    if (word) tos.add(word);
  }
  for (const raw of PROFANITY_EXTRA_WORDS) {
    const word = normalizeWord(raw);
    if (word && !tos.has(word)) profanity.add(word);
  }

  // Категории взаимоисключающие: потенциальные ToS-триггеры не дублируются в мате.
  for (const word of tos) profanity.delete(word);

  const profanityWords = Array.from(profanity).sort((a, b) => a.localeCompare(b, "ru"));
  const tosWords = Array.from(tos).sort((a, b) => a.localeCompare(b, "ru"));
  validateDictionaries(profanityWords, tosWords);

  return { profanityWords, tosWords };
}

function validateDictionaries(profanityWords, tosWords) {
  const validateList = (label, words) => {
    assert(Array.isArray(words), `${label}: words must be an array`);
    assert(words.length > 0, `${label}: words must not be empty`);
    assert.strictEqual(new Set(words).size, words.length, `${label}: duplicate words found`);
    for (const word of words) {
      assert.strictEqual(normalizeWord(word), word, `${label}: unnormalized item ${JSON.stringify(word)}`);
    }
  };

  validateList("profanity", profanityWords);
  validateList("tos", tosWords);

  const profanitySet = new Set(profanityWords);
  for (const word of tosWords) {
    assert(!profanitySet.has(word), `word is present in both categories: ${word}`);
  }
  for (const word of ["нахуй", "похуй", "пиздец", "заебись", "блять"]) {
    assert(profanitySet.has(word), `expected common profanity word missing: ${word}`);
  }
  for (const word of ["пидор", "даун", "аутист", "ниггер", "nigger", "куколд", "хохол"]) {
    assert(tosWords.includes(word), `expected potential ToS trigger missing: ${word}`);
  }
}

function downloadText(urlString, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlString);
    } catch (error) {
      reject(new Error(`Некорректный URL источника: ${error.message}`));
      return;
    }

    if (url.protocol !== "https:" || url.hostname !== "raw.githubusercontent.com") {
      reject(new Error(`Разрешён только HTTPS raw.githubusercontent.com, получено: ${url.origin}`));
      return;
    }

    const request = https.get(
      url,
      {
        headers: {
          "User-Agent": "GrabDotDeck-BanWords-Importer/1.0",
          Accept: "text/plain"
        }
      },
      (response) => {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location || redirectsLeft <= 0) {
            reject(new Error("Источник вернул слишком много перенаправлений или Location отсутствует."));
            return;
          }
          const nextUrl = new URL(location, url);
          if (nextUrl.hostname !== "raw.githubusercontent.com" || nextUrl.protocol !== "https:") {
            reject(new Error(`Отклонено небезопасное перенаправление: ${nextUrl.origin}`));
            return;
          }
          downloadText(nextUrl.toString(), redirectsLeft - 1).then(resolve, reject);
          return;
        }

        if (status !== 200) {
          response.resume();
          reject(new Error(`Не удалось скачать словарь: HTTP ${status}`));
          return;
        }

        const chunks = [];
        let totalBytes = 0;
        response.on("data", (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_SOURCE_BYTES) {
            request.destroy(new Error(`Источник превышает лимит ${MAX_SOURCE_BYTES} байт.`));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, ""));
          } catch (error) {
            reject(new Error(`Ошибка чтения UTF-8: ${error.message}`));
          }
        });
        response.on("error", reject);
      }
    );

    request.setTimeout(15000, () => request.destroy(new Error("Истекло время ожидания загрузки словаря (15 с).")));
    request.on("error", reject);
  });
}

function writeJson(relativePath, payload) {
  const fullPath = path.join(ROOT, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return fullPath;
}

function makeLocalDictionary({ id, name, category, words, description }) {
  return {
    id,
    name,
    version: DICTIONARY_VERSION,
    category,
    matchMode: "word",
    description,
    source: SOURCE_REPO,
    words
  };
}

function runSelfTests() {
  assert.strictEqual(normalizeWord("  ЁЛКА!  "), "елка");
  assert.strictEqual(normalizeWord("\u200Bпиздец\uFEFF"), "пиздец");
  assert.strictEqual(normalizeWord("слово/слово"), "");
  assert.strictEqual(normalizeWord("<script>"), "");

  const result = buildDictionaries([
    "нахуй",
    "похуй",
    "ПИДОР",
    "пидорас",
    "ДАУН",
    "слово",
    "Ёж",
    "слово"
  ]);
  assert(result.tosWords.includes("пидор"));
  assert(result.tosWords.includes("даун"));
  assert(result.profanityWords.includes("нахуй"));
  assert(result.profanityWords.includes("елка") === false);
  assert(result.profanityWords.includes("еж"));
  assert(!result.profanityWords.includes("пидор"));

  console.log("import_ban_words.js self-test: PASS");
}

async function main() {
  if (process.argv.includes("--self-test")) {
    runSelfTests();
    return;
  }

  console.log(`Загрузка источника: ${SOURCE_URL}`);
  const text = await downloadText(SOURCE_URL);
  const parsed = parseSourceWords(text);
  if (parsed.words.length < 100) {
    throw new Error(`В источнике неожиданно мало слов: ${parsed.words.length}. Файлы не изменены.`);
  }

  const { profanityWords, tosWords } = buildDictionaries(parsed.words);
  const sourceSet = new Set(parsed.words);
  const sourceTosCount = parsed.words.filter(isPotentialTosWord).length;

  const profanityJson = makeLocalDictionary({
    id: "ru_profanity",
    name: "RU Profanity & Vulgar Words",
    category: "profanity",
    words: profanityWords,
    description: "Локальная подсветка грубой, обсценной и сексуально-вульгарной лексики. Основано на публичном словаре Russian_ban_words; список может включать спорные или контекстно нейтральные термины."
  });
  const tosJson = makeLocalDictionary({
    id: "ru_twitch_potential_tos",
    name: "RU Potential Twitch Policy Triggers",
    category: "tos",
    words: tosWords,
    description: "Эвристический список потенциально чувствительных slurs/оскорблений. Не является официальным списком Twitch и не определяет нарушение автоматически: учитывайте контекст. В Community Guidelines Twitch отдельно описано исключение для неоскорбительного использования slurs в песнях."
  });
  const marketplaceJson = {
    id: "ru_twitch_safe",
    name: "RU Twitch Policy Warnings",
    version: DICTIONARY_VERSION,
    category: "tos",
    matchMode: "word",
    description: "Эвристическая подсветка потенциально чувствительных слов. Не официальный список Twitch; совпадение не означает автоматическое нарушение, контекст важен.",
    source: SOURCE_REPO,
    words: tosWords
  };

  const outputs = [
    writeJson("grabdotdeck/data/profanity_ru.json", profanityJson),
    writeJson("grabdotdeck/data/tos_ru.json", tosJson),
    writeJson("github-marketplace-template/dictionaries/ru-twitch-safe.json", marketplaceJson)
  ];

  console.log("Импорт завершён.");
  console.log(`Строк источника: ${text.split(/\r?\n/).length}`);
  console.log(`Уникальных слов источника: ${parsed.words.length}`);
  console.log(`Потенциальные ToS-триггеры из источника: ${sourceTosCount}`);
  console.log(`Итоговый словарь ToS (с добавленными формами): ${tosWords.length}`);
  console.log(`Итоговый словарь мата/грубой лексики: ${profanityWords.length}`);
  console.log(`Добавлено ToS-форм вне источника: ${tosWords.filter((word) => !sourceSet.has(word)).length}`);
  console.log(`Добавлено обычных форм вне источника: ${profanityWords.filter((word) => !sourceSet.has(word)).length}`);
  console.log("Созданы/обновлены файлы:");
  for (const output of outputs) console.log(` - ${path.relative(ROOT, output)}`);
  console.log("Режим матчинга: word (целое слово, Unicode-границы; без опасного поиска коротких корней в подстроке). ");
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[import_ban_words] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  normalizeWord,
  parseSourceWords,
  isPotentialTosWord,
  buildDictionaries,
  validateDictionaries,
  downloadText,
  runSelfTests
};
