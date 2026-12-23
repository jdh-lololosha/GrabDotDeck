"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const extDir = path.join(root, "grabdotdeck");

const jsFiles = [
  "scripts/check.js",
  "scripts/pack.js",
  "scripts/test.js",
  "grabdotdeck/shared/webext.js",
  "grabdotdeck/shared/policy_guard.js",
  "grabdotdeck/shared/defaults.js",
  "grabdotdeck/themes/presets.js",
  "grabdotdeck/marketplace/catalog.js",
  "grabdotdeck/marketplace/github_client.js",
  "grabdotdeck/plugins/registry.js",
  "grabdotdeck/plugins/lyrics_safety.js",
  "grabdotdeck/plugins/style_plugins.js",
  "grabdotdeck/desktop/ui_snapshot.js",
  "grabdotdeck/desktop/panel.js",
  "grabdotdeck/background.js",
  "grabdotdeck/content.js",
  "grabdotdeck/popup.js"
];

const jsonFiles = [
  "package.json",
  "grabdotdeck/manifest.json",
  "grabdotdeck/data/profanity_ru.json",
  "grabdotdeck/data/tos_ru.json",
  "github-marketplace-template/marketplace.json",
  "github-marketplace-template/dictionaries/ru-twitch-safe.json"
];

// 1. JS syntax checks
for (const rel of jsFiles) {
  execFileSync(process.execPath, ["--check", path.join(root, rel)], { stdio: "inherit" });
}

// 2. JSON parse & version sync checks
const parsedJson = {};
for (const rel of jsonFiles) {
  parsedJson[rel] = JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
}
const pkgVersion = parsedJson["package.json"].version;
const manifestVersion = parsedJson["grabdotdeck/manifest.json"].version;
assert.strictEqual(pkgVersion, manifestVersion, `Version mismatch: package.json (${pkgVersion}) vs manifest.json (${manifestVersion})`);

// 3. Manifest, market.html & template reference checks
const manifest = parsedJson["grabdotdeck/manifest.json"];
const referenced = [
  manifest.action.default_popup,
  manifest.background && manifest.background.service_worker,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.content_scripts.flatMap((cs) => [...(cs.css || []), ...(cs.js || [])]),
  ...manifest.web_accessible_resources.flatMap((war) => war.resources || [])
].filter(Boolean);
for (const rel of referenced) {
  assert(fs.existsSync(path.join(extDir, rel)), `Missing manifest reference: grabdotdeck/${rel}`);
}
assert(
  manifest.background && manifest.background.service_worker === "background.js",
  "Chrome manifest must register background.service_worker = background.js"
);
for (const removed of ["market.html", "market.js", "market.css"]) {
  assert(
    !fs.existsSync(path.join(extDir, removed)),
    `Standalone ${removed} must be removed; Market lives in-page inside desktop/panel.js`
  );
}

// Validate Chrome MV3 stays clean and Firefox Desktop/Android manifest target builds correctly.
assert.strictEqual(
  manifest.browser_specific_settings,
  undefined,
  "Chrome grabdotdeck/manifest.json must not include browser_specific_settings directly"
);
const {
  FIREFOX_GECKO_ID,
  FIREFOX_MIN_VERSION,
  buildFirefoxManifest
} = require("./pack");
const firefoxManifest = buildFirefoxManifest(manifest);
assert.strictEqual(firefoxManifest.manifest_version, 3, "Firefox manifest must remain MV3");
assert.strictEqual(firefoxManifest.version, pkgVersion, "Firefox manifest version mismatch");
assert.deepStrictEqual(
  firefoxManifest.background,
  { scripts: ["background.js"] },
  "Firefox manifest must use background.scripts = ['background.js']"
);
assert.strictEqual(
  manifest.background.service_worker,
  "background.js",
  "buildFirefoxManifest must not mutate Chrome manifest background"
);
assert.strictEqual(
  firefoxManifest.browser_specific_settings.gecko.id,
  FIREFOX_GECKO_ID,
  "Firefox gecko.id mismatch"
);
assert.strictEqual(
  firefoxManifest.browser_specific_settings.gecko.strict_min_version,
  FIREFOX_MIN_VERSION,
  "Firefox gecko.strict_min_version mismatch"
);
assert.strictEqual(
  firefoxManifest.browser_specific_settings.gecko_android.strict_min_version,
  FIREFOX_MIN_VERSION,
  "Firefox gecko_android.strict_min_version mismatch"
);
assert.strictEqual(
  manifest.browser_specific_settings,
  undefined,
  "buildFirefoxManifest must not mutate Chrome manifest"
);

const tmplDir = path.join(root, "github-marketplace-template");
const tmplManifest = parsedJson["github-marketplace-template/marketplace.json"];
const allowedImgExts = [".png", ".jpg", ".jpeg", ".webp"];
for (const bucket of ["themes", "snippets"]) {
  for (const item of tmplManifest[bucket] || []) {
    assert(
      fs.existsSync(path.join(tmplDir, item.cssPath)),
      `Missing template CSS: github-marketplace-template/${item.cssPath}`
    );
    if (item.previewImage) {
      const ext = path.extname(item.previewImage).toLowerCase();
      assert(allowedImgExts.includes(ext), `Disallowed previewImage extension: ${item.previewImage}`);
      assert(
        fs.existsSync(path.join(tmplDir, item.previewImage)),
        `Missing template previewImage: github-marketplace-template/${item.previewImage}`
      );
    }
    if (item.readmePath) {
      assert(item.readmePath.toLowerCase().endsWith(".md"), `readmePath must be .md: ${item.readmePath}`);
      assert(
        fs.existsSync(path.join(tmplDir, item.readmePath)),
        `Missing template readmePath: github-marketplace-template/${item.readmePath}`
      );
    }
    if (Array.isArray(item.settingsSchema)) {
      for (const field of item.settingsSchema) {
        assert(
          ["color", "range", "toggle", "select"].includes(field.type),
          `Invalid settingsSchema type: ${field.type}`
        );
        assert(
          /^--grabdotdeck-[a-z0-9-]{1,40}$/.test(field.varName),
          `settingsSchema varName must start with --grabdotdeck-: ${field.varName}`
        );
      }
    }
  }
}
for (const dict of tmplManifest.dictionaries || []) {
  assert(dict.jsonPath && dict.jsonPath.toLowerCase().endsWith(".json"), `dictionary jsonPath must be .json: ${dict.jsonPath}`);
  const fullDictPath = path.join(tmplDir, dict.jsonPath);
  assert(fs.existsSync(fullDictPath), `Missing template dictionary: github-marketplace-template/${dict.jsonPath}`);
  const parsedDict = JSON.parse(fs.readFileSync(fullDictPath, "utf8"));
  assert(Array.isArray(parsedDict.words) && parsedDict.words.length > 0, `Template dictionary ${dict.jsonPath} must contain non-empty words[]`);
}

// 4. Static security scan across grabdotdeck/ JS files
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function walkJs(dir) {
  let out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walkJs(full));
    else if (ent.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const forbiddenJs = [
  /\beval\s*\(/,
  /\bnew\s+Function\b/,
  /\.innerHTML\b/,
  /\.outerHTML\b/,
  /\.insertAdjacentHTML\b/,
  /document\.write\b/,
  /document\.cookie\b/,
  /window\.(alert|confirm|prompt|open)\b/
];

for (const file of walkJs(extDir)) {
  const code = stripComments(fs.readFileSync(file, "utf8"));
  for (const re of forbiddenJs) {
    assert(!re.test(code), `Forbidden pattern ${re} in ${path.relative(root, file)}`);
  }
  assert(!code.includes("market.html"), `Stale market.html reference in ${path.relative(root, file)}`);
  const urls = code.match(/https?:\/\/[^\s"'`)]+/g) || [];
  for (const u of urls) {
    const allowed =
      u.startsWith("https://grabdot.app") ||
      u.startsWith("http://www.w3.org/2000/svg") ||
      (file.endsWith("github_client.js") && (u.startsWith("https://raw.githubusercontent.com") || u.startsWith("https://github.com"))) ||
      (file.endsWith("background.js") && u.startsWith("https://raw.githubusercontent.com")) ||
      (file.endsWith("webext.js") && u.startsWith("https://raw.githubusercontent.com")) ||
      (file.endsWith("panel.js") && u.startsWith("https://github.com/"));
    assert(allowed, `Unexpected URL ${u} in ${path.relative(root, file)}`);
  }
}

const panelCode = fs.readFileSync(path.join(extDir, "desktop", "panel.js"), "utf8");
assert(!panelCode.includes("РџР»Р°РіРёРЅС‹ (opt-in)"), "Separate 'РџР»Р°РіРёРЅС‹ (opt-in)' tab must be removed from desktop/panel.js");
assert(!panelCode.includes("renderPluginsTab"), "renderPluginsTab must be removed from desktop/panel.js");
assert(panelCode.includes("getDemoCatalog"), "desktop/panel.js must integrate getDemoCatalog() fallback");
assert(
  panelCode.includes("DEFAULT_GITHUB_SOURCE") && panelCode.includes("resolveEffectiveGithubSource"),
  "desktop/panel.js must use shared.DEFAULT_GITHUB_SOURCE via resolveEffectiveGithubSource"
);

const defaultsCode = fs.readFileSync(path.join(extDir, "shared", "defaults.js"), "utf8");
assert(
  defaultsCode.includes('manifestPath: "github-marketplace-template/marketplace.json"'),
  "shared/defaults.js must default manifestPath to github-marketplace-template/marketplace.json"
);
const githubClientCode = fs.readFileSync(path.join(extDir, "marketplace", "github_client.js"), "utf8");
assert(
  githubClientCode.includes('"github-marketplace-template/marketplace.json"'),
  "marketplace/github_client.js must default manifestPath to github-marketplace-template/marketplace.json"
);

// 5. PowerShell installer/uninstaller static checks (UTF-8 BOM, CRLF, PS5.1 safety, i18n parity)
const psFiles = ["install.ps1", "uninstall.ps1"];
const forbiddenPs = [
  [/\bInvoke-Expression\b/i, "Invoke-Expression"],
  [/(?<![A-Za-z0-9_])iex(?![A-Za-z0-9_])/i, "iex alias"],
  [/grab\.exe/i, "grab.exe reference"],
  [/app\.asar/i, "app.asar reference"],
  [/HKLM:|LocalMachine/i, "machine registry write"],
  [/-Verb\s+RunAs/i, "UAC elevation"],
  [/\?\?/, "PS7 null-coalescing"],
  [/\?\./, "PS7 null-conditional"]
];

for (const rel of psFiles) {
  const raw = fs.readFileSync(path.join(root, rel));
  const hasBom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  if (rel === "install.ps1") {
    assert(!hasBom, `${rel}: must NOT have UTF-8 BOM so iwr | iex works`);
  } else {
    assert(hasBom, `${rel}: missing UTF-8 BOM`);
  }
  const text = (hasBom ? raw.slice(3) : raw).toString("utf8");
  assert(!text.replace(/\r\n/g, "").includes("\n"), `${rel}: non-CRLF line ending found`);

  const lines = text.split(/\r\n/);
  let inHs = false;
  let codeLines = [];
  for (const line of lines) {
    const s = line.trim();
    if (inHs) {
      if (s === "'@") inHs = false;
      continue;
    }
    if (s.endsWith("@'")) {
      inHs = true;
      continue;
    }
    if (s.startsWith("#")) continue;
    codeLines.push(line);
  }
  assert(!inHs, `${rel}: unclosed here-string`);
  const codeOnly = codeLines.join("\n");
  for (const [re, label] of forbiddenPs) {
    assert(!re.test(codeOnly), `${rel}: forbidden ${label}`);
  }
  assert.strictEqual((codeOnly.match(/\{/g) || []).length, (codeOnly.match(/\}/g) || []).length, `${rel}: unbalanced {}`);
  assert.strictEqual((codeOnly.match(/\(/g) || []).length, (codeOnly.match(/\)/g) || []).length, `${rel}: unbalanced ()`);

  const ruMatch = text.match(/\$ru = @\{([\s\S]*?)\r?\n    \}/);
  const enMatch = text.match(/\$en = @\{([\s\S]*?)\r?\n    \}/);
  assert(ruMatch && enMatch, `${rel}: missing RU/EN localization tables`);
  const getKeys = (block) => [...block.matchAll(/^\s*([A-Za-z0-9_]+)\s*=/gm)].map((m) => m[1]).sort();
  assert.strictEqual(JSON.stringify(getKeys(ruMatch[1])), JSON.stringify(getKeys(enMatch[1])), `${rel}: RU/EN key mismatch`);
}

// 5b. Desktop injector (Spicetify-style): BOM/CRLF, safety, and CLI wiring
const patcherPs1 = path.join(root, "desktop-patcher", "patch.ps1");
const patcherRaw = fs.readFileSync(patcherPs1);
assert(patcherRaw[0] === 0xef && patcherRaw[1] === 0xbb && patcherRaw[2] === 0xbf, "desktop-patcher/patch.ps1: missing UTF-8 BOM");
const patcherText = patcherRaw.slice(3).toString("utf8");
assert(!patcherText.replace(/\r\n/g, "").includes("\n"), "desktop-patcher/patch.ps1: non-CRLF line ending found");
const patcherForbidden = forbiddenPs.filter(([, label]) => label !== "grab.exe reference" && label !== "app.asar reference");
for (const [re, label] of patcherForbidden) {
  assert(!re.test(patcherText), `desktop-patcher/patch.ps1: forbidden ${label}`);
}
const loaderCode = fs.readFileSync(path.join(root, "desktop-patcher", "loader.js"), "utf8");
for (const token of ["grabdotdeck-loader.json", "_app.asar", "web-contents-created", "insertCSS", "executeJavaScript", "GRABDOTDECK_DIR"]) {
  assert(loaderCode.includes(token), `desktop-patcher/loader.js missing expected token: ${token}`);
}
assert(
  !/contextIsolation\s*:\s*false|nodeIntegration\s*:\s*true|sandbox\s*:\s*false/.test(loaderCode),
  "desktop-patcher/loader.js must not weaken Electron isolation"
);
const wrapperCode = fs.readFileSync(path.join(root, "install.ps1"), "utf8");
for (const token of ["desktop-patcher\\patch.ps1", '"apply", "restore", "status"']) {
  assert(wrapperCode.includes(token), `install.ps1 CLI wrapper missing expected token: ${token}`);
}

// 6. GitHub Actions release workflow sanity check
const wfPath = path.join(root, ".github", "workflows", "release.yml");
const wf = fs.readFileSync(wfPath, "utf8");
for (const token of ["node scripts/pack.js", "SHA256SUMS.txt", "install.ps1", "uninstall.ps1", "softprops/action-gh-release@v2"]) {
  assert(wf.includes(token), `release.yml missing expected token: ${token}`);
}

// 7. Confirm hygiene files exist
for (const hygiene of [".gitignore", ".gitattributes", "LICENSE"]) {
  assert(fs.existsSync(path.join(root, hygiene)), `Missing hygiene file: ${hygiene}`);
}

console.log(
  `GrabDotDeck v${pkgVersion} check passed: ${jsFiles.length} JS files, ${jsonFiles.length} JSON files, ${referenced.length} manifest refs, Chrome + Firefox manifests (in-page Market + background image proxy), template previews, ${psFiles.length} PS1 scripts & security scan OK.`
);
