"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const sandbox = vm.createContext({
  console,
  URL,
  TextEncoder,
  TextDecoder,
  location: { pathname: "/" },
  window: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 },
  document: { documentElement: {}, body: {}, styleSheets: [], querySelectorAll: () => [] },
  getComputedStyle: () => ({ length: 0 })
});

function loadScript(relPath) {
  vm.runInContext(
    fs.readFileSync(path.join(root, relPath), "utf8"),
    sandbox,
    { filename: relPath }
  );
}

loadScript("grabdotdeck/shared/policy_guard.js");
loadScript("grabdotdeck/shared/defaults.js");
loadScript("grabdotdeck/themes/presets.js");
loadScript("grabdotdeck/marketplace/catalog.js");
loadScript("grabdotdeck/marketplace/github_client.js");
loadScript("grabdotdeck/desktop/ui_snapshot.js");

const policyGuard = sandbox.GrabDotDeckPolicyGuard;
const shared = sandbox.GrabDotDeckShared;
const themes = sandbox.GrabDotDeckThemes;
const catalog = sandbox.GrabDotDeckCatalog;
const github = sandbox.GrabDotDeckGitHub;
const snapshot = sandbox.GrabDotDeckUiSnapshot;

assert.ok(policyGuard && typeof policyGuard.checkCssPolicy === "function", "GrabDotDeckPolicyGuard.checkCssPolicy missing");
assert.ok(shared && typeof shared.sanitizeCss === "function", "GrabDotDeckShared.sanitizeCss missing");
assert.ok(github && typeof github.validateManifest === "function", "GrabDotDeckGitHub.validateManifest missing");

const sanitizeCss = shared.sanitizeCss;
const checkCssPolicy = policyGuard.checkCssPolicy;
let passed = 0;

async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ok - ${name}`);
}

function assertBlocked(css, tokens) {
  const out = sanitizeCss(css);
  for (const token of tokens) {
    assert.ok(
      !out.toLowerCase().includes(token.toLowerCase()),
      `expected "${token}" to be removed, got: ${JSON.stringify(out)}`
    );
  }
  return out;
}

function assertKept(css, tokens) {
  const out = sanitizeCss(css);
  for (const token of tokens) {
    assert.ok(
      out.includes(token),
      `expected "${token}" to survive, got: ${JSON.stringify(out)}`
    );
  }
  return out;
}

(async () => {
  console.log("v0.7.1 clean defaults (zero pre-installed plugins/themes/snippets)");

  await check("cloneDefaults has zero active plugins, themes, or snippets", () => {
    const def = shared.cloneDefaults();
    assert.strictEqual(def.theme, "default");
    assert.strictEqual(def.customCss, "");
    assert.strictEqual(Object.keys(def.snippets).length, 0);
    assert.strictEqual(def.plugins.lyrics_safety.enabled, false);
    assert.strictEqual(def.plugins.lyrics_safety.profanity, false);
    assert.strictEqual(def.plugins.lyrics_safety.tos, false);
    assert.strictEqual(def.plugins.keyboard_hints.enabled, false);
    assert.strictEqual(def.github.repo, "jdh-lololosha/GrabDotDeck");
    assert.strictEqual(def.github.branch, "main");
    assert.strictEqual(def.github.manifestPath, "github-marketplace-template/marketplace.json");
    assert.strictEqual(shared.sanitizeGithubSource({ repo: "owner/repo" }).manifestPath, "github-marketplace-template/marketplace.json");
    assert.strictEqual(themes.PRESETS.length, 1);
    assert.strictEqual(themes.PRESETS[0].id, "default");
    assert.strictEqual(themes.PRESETS[0].css, "");
    assert.strictEqual(catalog.SNIPPETS.length, 0);
    assert.strictEqual(catalog.PLUGINS.length, 1);
    assert.strictEqual(catalog.PLUGINS[0].id, "lyrics_safety");
    assert.strictEqual(catalog.PLUGINS[0].builtInSafe, true);
    assert.strictEqual(catalog.PLUGINS[0].category, "Built-in • Safe");
  });

  console.log("Policy Guard (Respect Guard)");

  await check("blocks hiding grab+ / paywall / billing / checkout / subscription / login", () => {
    const samples = [
      '.grab\\+ { display: none !important; }',
      '.grabplus { visibility: hidden; }',
      '.grab-plus-banner { opacity: 0; }',
      '[data-paywall] { pointer-events: none; }',
      '#billing { transform: scale(0); }',
      '.checkout-modal { left: -9999px; }',
      '.subscribe-cta { clip-path: inset(100%); }',
      '.subscription { opacity: 0.0; }',
      '.upgrade-btn { display: none; }',
      '.entitlement-box { visibility: collapse; }',
      '.login-wall { display: none; }',
      '#signin { opacity: 0%; }'
    ];
    for (const css of samples) {
      const res = checkCssPolicy(css);
      assert.strictEqual(res.ok, false, `expected violation for: ${css}`);
      assert.ok(res.violations.length >= 1, `expected at least 1 violation for: ${css}`);
      assert.strictEqual(res.sanitizedCss.trim(), "", `expected rule stripped for: ${css}`);
    }
  });

  await check("blocks CSS-escaped selectors and comment bypass attempts", () => {
    const escaped = ".pay\\77 all { /* safe */ di\\73play: none; }";
    const res = shared.sanitizeCssWithReport(escaped);
    assert.strictEqual(res.policy.ok, false);
    assert.strictEqual(res.css.trim(), "");
  });

  await check("blocks pseudo-element content spoofing", () => {
    const r1 = checkCssPolicy('.grab-plus::after { content: "Active"; }');
    assert.strictEqual(r1.ok, false);
    const r2 = checkCssPolicy('.badge::before { content: "Grab+ Unlocked"; }');
    assert.strictEqual(r2.ok, false);
    const r3 = checkCssPolicy('.status::after { content: "Subscribed"; }');
    assert.strictEqual(r3.ok, false);
  });

  await check("avoids false positives on .progress-bar, .profile, .author, and ordinary styling", () => {
    const safeCss = [
      ".progress-bar { width: 50%; background: #6ee7b7; }",
      ".profile { display: none; }",
      ".author { opacity: 0.7; }",
      ".grab-card { padding: 12px; border-radius: 10px; }",
      ".login-page { color: #e5e9f0; }",
      "/* license: MIT */ :root { --color-hot: #f59e0b; }"
    ].join("\n");
    const res = checkCssPolicy(safeCss);
    assert.strictEqual(res.ok, true, `unexpected violations: ${JSON.stringify(res.violations)}`);
    assert.strictEqual(res.violations.length, 0);
  });

  await check("filters violating rule while preserving valid theme CSS", () => {
    const mixed = ":root { --color-hot: #f59e0b; }\n.paywall { display: none; }";
    const report = shared.sanitizeCssWithReport(mixed);
    assert.strictEqual(report.policy.ok, false);
    assert.ok(report.css.includes("--color-hot: #f59e0b"));
    assert.ok(!report.css.includes("paywall"));
  });

  console.log("sanitizeCss: dangerous constructs are blocked");

  await check("/*x*/@import", () => {
    assertBlocked('/*x*/@import url("https://evil.tld/a.css");', ["@import", "evil.tld"]);
  });
  await check("\\40import (CSS-escaped @import)", () => {
    assertBlocked("\\40import url(https://evil.tld/a.css);", ["import", "evil.tld"]);
  });
  await check("e\\78pression()", () => {
    assertBlocked("div { width: e\\78pression(alert(1)); }", ["expression"]);
  });
  await check("url(https://evil.tld/a)", () => {
    assertBlocked("div { background: url(https://evil.tld/a); }", ["url(", "evil.tld"]);
  });
  await check("url(data:...)", () => {
    assertBlocked("div { background: url(data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=); }", ["url(", "data:"]);
  });
  await check('input[value^="a"] selector', () => {
    assertBlocked('input[value^="a"] { background: red; }', ["input", "background"]);
  });
  await check("escaped input selector in\\70ut[value]", () => {
    assertBlocked("in\\70ut[value] { color: red; }", ["input", "color"]);
  });
  await check("@font-face", () => {
    assertBlocked("@font-face { font-family: x; src: url(https://evil.tld/f.woff2); }", ["@font-face", "evil.tld"]);
  });
  await check("@namespace", () => {
    assertBlocked("@namespace svg url(http://www.w3.org/2000/svg);", ["@namespace"]);
  });
  await check("behavior: and -moz-binding", () => {
    assertBlocked("div { behavior: url(#default#time2); -moz-binding: url(https://evil.tld/x.xml); }", ["behavior", "-moz-binding"]);
  });
  await check("javascript: in value", () => {
    assertBlocked("div { background: javascript:alert(1); }", ["javascript:"]);
  });

  console.log("sanitizeCss: valid CSS & idempotence");

  await check("theme variables, @media, and comment-lookalike strings survive", () => {
    assertKept(":root { --color-hot: #6ee7b7; }", ["--color-hot: #6ee7b7"]);
    assertKept("@media (max-width: 600px) { .a { color: red; } }", ["@media", "color: red"]);
    assertKept('p::before { content: "/* not a comment */"; }', ['content: "/* not a comment */"']);
  });
  await check("fullscreen fixed overlay is neutralized", () => {
    const out = sanitizeCss("#ov { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 2147483647; background: #000; }");
    assert.ok(!out.includes("position"));
    assert.ok(!out.includes("z-index"));
    assert.ok(out.includes("background: #000"));
  });
  await check("idempotence with Policy Guard", () => {
    const sample = ":root { --color-hot: #6ee7b7; }\n.paywall { display: none; }\n.progress-bar { width: 80%; }";
    const once = sanitizeCss(sample);
    const twice = sanitizeCss(once);
    assert.strictEqual(twice, once);
  });

  console.log("github_client: previewImage, readmePath & manifest safety");

  await check("validateManifest allows safe previewImage (.png/.jpg/.jpeg/.webp) and readmePath (.md), rejects .svg/URLs/traversal", () => {
    const source = { owner: "jdh-lololosha", repo: "GrabDotDeck", slug: "jdh-lololosha/GrabDotDeck", branch: "main" };
    const manifest = github.validateManifest(
      {
        themes: [
          {
            id: "ok_theme",
            label: "OK",
            license: "MIT",
            minGrabDotDeckVersion: "0.7.1",
            cssPath: "themes/ok.css",
            previewImage: "previews/ok.png",
            readmePath: "docs/ok.md"
          },
          {
            id: "svg_theme",
            label: "SVG",
            cssPath: "themes/svg.css",
            previewImage: "previews/bad.svg",
            readmePath: "docs/bad.html"
          },
          {
            id: "url_theme",
            label: "URL",
            cssPath: "themes/url.css",
            previewImage: "https://evil.tld/img.png",
            readmePath: "../secret.md"
          }
        ],
        snippets: [
          { id: "inline_snip", name: "Inline", css: "a { color: red; }" }
        ]
      },
      false,
      source,
      "github-marketplace-template/marketplace.json"
    );

    assert.strictEqual(manifest.themes.length, 3);
    assert.strictEqual(manifest.snippets.length, 0, "inline css must be dropped for remote catalogs");

    const okTheme = manifest.themes.find((t) => t.id === "gh_ok_theme");
    assert.strictEqual(okTheme.previewImage, "github-marketplace-template/previews/ok.png");
    assert.ok(okTheme.previewImageUrl.startsWith("https://raw.githubusercontent.com/jdh-lololosha/GrabDotDeck/main/"));
    assert.strictEqual(okTheme.readmePath, "github-marketplace-template/docs/ok.md");
    assert.strictEqual(okTheme.license, "MIT");
    assert.strictEqual(okTheme.minGrabDotDeckVersion, "0.7.1");

    const svgTheme = manifest.themes.find((t) => t.id === "gh_svg_theme");
    assert.strictEqual(svgTheme.previewImage, "");
    assert.strictEqual(svgTheme.previewImageUrl, "");
    assert.strictEqual(svgTheme.readmePath, "");

    const urlTheme = manifest.themes.find((t) => t.id === "gh_url_theme");
    assert.strictEqual(urlTheme.previewImage, "");
    assert.strictEqual(urlTheme.readmePath, "");
  });

  await check("isVersionCompatible compares semver correctly", () => {
    assert.strictEqual(github.isVersionCompatible("0.7.1", "0.7.1"), true);
    assert.strictEqual(github.isVersionCompatible("0.7.2", "0.7.1"), true);
    assert.strictEqual(github.isVersionCompatible("0.6.9", "0.7.1"), false);
    assert.strictEqual(github.isVersionCompatible("0.7.1", ""), true);
  });

  await check("fetchCssForEntry rejects remote entries without cssPath", async () => {
    let threw = false;
    try {
      await github.fetchCssForEntry({ owner: "o", repo: "r", branch: "main" }, { id: "gh_x", css: "a{}" });
    } catch {
      threw = true;
    }
    assert.ok(threw);
  });

  await check("getDemoCatalog returns valid template themes & snippets with Policy Guard OK", async () => {
    const demo = github.getDemoCatalog();
    assert.strictEqual(demo.isDemo, true);
    assert.strictEqual(demo.source, null);
    assert.strictEqual(demo.themes.map((t) => t.id).join(","), "gh_cyber_amber,gh_ocean_glass");
    assert.strictEqual(demo.snippets.map((s) => s.id).join(","), "gh_minimal_bar,gh_soft_glow");
    for (const item of [...demo.themes, ...demo.snippets]) {
      assert.ok(item.css.trim().length > 0, `expected non-empty CSS for ${item.id}`);
      const report = await github.fetchCssWithReportForEntry(null, item, { isDemo: true });
      assert.strictEqual(report.policy.ok, true, `expected Policy Guard OK for ${item.id}`);
      assert.ok(report.css.trim().length > 0);
    }
  });

  await check("fetchCatalog attaches HTTP status 404 on missing or private repository", async () => {
    const prevFetch = sandbox.fetch;
    sandbox.fetch = async () => ({
      ok: false,
      status: 404,
      url: "https://raw.githubusercontent.com/jdh-lololosha/GrabDotDeck/main/github-marketplace-template/marketplace.json",
      headers: { get: () => null }
    });
    let caught = null;
    try {
      await github.fetchCatalog({ repo: "jdh-lololosha/GrabDotDeck", branch: "main" });
    } catch (err) {
      caught = err;
    } finally {
      sandbox.fetch = prevFetch;
    }
    assert.ok(caught, "expected fetchCatalog to throw on 404");
    assert.strictEqual(caught.status, 404);
  });

  await check("isSafeRelativePath blocks traversal, query, and .svg for preview images", () => {
    assert.ok(!github.isSafeRelativePath("../evil.css", [".css"]));
    assert.ok(!github.isSafeRelativePath("previews/a.svg", github.PREVIEW_IMAGE_EXTS));
    assert.ok(!github.isSafeRelativePath("https://evil.tld/a.png", github.PREVIEW_IMAGE_EXTS));
    assert.ok(!github.isSafeRelativePath("a.png?x=1", github.PREVIEW_IMAGE_EXTS));
    assert.ok(github.isSafeRelativePath("previews/cyber_amber.webp", github.PREVIEW_IMAGE_EXTS));
    assert.ok(github.isSafeRelativePath("docs/info.md", github.README_EXTS));
  });

  await check("ui_snapshot sanitizes pathname IDs and private labels", () => {
    assert.strictEqual(
      snapshot.sanitizePathname("/playlist/123456789/user@example.com?token=abc"),
      "/playlist/:id/:id"
    );
    assert.strictEqual(
      snapshot.sanitizePathname("/track/550e8400-e29b-41d4-a716-446655440000"),
      "/track/:id"
    );
    assert.strictEqual(snapshot.sanitizeLabel("user@example.com"), "");
    assert.strictEqual(snapshot.sanitizeLabel("Playlist"), "Playlist");
  });

  console.log("cross-browser: Firefox manifest & GrabDotDeckWebExt compatibility");

  const {
    FIREFOX_GECKO_ID,
    FIREFOX_MIN_VERSION,
    buildFirefoxManifest,
    collectFirefoxEntries
  } = require("./pack");

  await check("buildFirefoxManifest injects gecko & gecko_android and converts background.scripts without mutating Chrome manifest", () => {
    const chromeManifest = JSON.parse(
      fs.readFileSync(path.join(root, "grabdotdeck", "manifest.json"), "utf8")
    );
    assert.strictEqual(chromeManifest.browser_specific_settings, undefined);
    assert.strictEqual(chromeManifest.background.service_worker, "background.js");

    const fxManifest = buildFirefoxManifest(chromeManifest);
    assert.strictEqual(fxManifest.manifest_version, 3);
    assert.strictEqual(fxManifest.version, chromeManifest.version);
    assert.deepStrictEqual(fxManifest.background, { scripts: ["background.js"] });
    assert.deepStrictEqual(fxManifest.browser_specific_settings, {
      gecko: {
        id: FIREFOX_GECKO_ID,
        strict_min_version: FIREFOX_MIN_VERSION
      },
      gecko_android: {
        strict_min_version: FIREFOX_MIN_VERSION
      }
    });
    assert.strictEqual(chromeManifest.browser_specific_settings, undefined);
    assert.strictEqual(chromeManifest.background.service_worker, "background.js");
  });

  await check("collectFirefoxEntries places generated manifest.json, background.js, and webext.js at archive root (no market.html)", () => {
    const chromeManifest = JSON.parse(
      fs.readFileSync(path.join(root, "grabdotdeck", "manifest.json"), "utf8")
    );
    const entries = collectFirefoxEntries(chromeManifest);
    const names = entries.map((e) => e.name);
    assert.ok(names.includes("manifest.json"), "manifest.json must be at zip root");
    assert.ok(names.includes("background.js"), "background.js must be at zip root");
    assert.ok(names.includes("shared/webext.js"), "shared/webext.js must be at zip root");
    assert.ok(!names.includes("market.html"), "market.html must not be packaged");
    assert.ok(!names.includes("market.js"), "market.js must not be packaged");
    assert.ok(!names.some((n) => n.startsWith("grabdotdeck/")), "entries must not be nested under grabdotdeck/");

    const manifestEntry = entries.find((e) => e.name === "manifest.json");
    const parsedFx = JSON.parse(manifestEntry.content.toString("utf8"));
    assert.strictEqual(parsedFx.browser_specific_settings.gecko.id, FIREFOX_GECKO_ID);
    assert.strictEqual(parsedFx.browser_specific_settings.gecko_android.strict_min_version, "128.0");
    assert.deepStrictEqual(parsedFx.background, { scripts: ["background.js"] });
  });

  await check("GrabDotDeckWebExt works with Chrome callback API and surfaces runtime.lastError", async () => {
    const store = {};
    let nextLastError = null;
    const chromeCtx = vm.createContext({
      console,
      URL,
      chrome: {
        runtime: {
          get lastError() {
            return nextLastError;
          },
          getURL: (p) => `chrome-extension://id/${p}`,
          getManifest: () => ({ version: "0.7.1" }),
          sendMessage: (msg, cb) => cb({ echoed: msg.type })
        },
        tabs: {
          query: (_q, cb) => cb([{ id: 42, url: "https://grabdot.app/?app=1" }]),
          sendMessage: (tabId, msg, cb) => cb({ tabId, type: msg.type })
        },
        storage: {
          local: {
            get: (key, cb) => cb({ [key]: store[key] }),
            set: (items, cb) => {
              if (!nextLastError) {
                Object.assign(store, items);
              }
              cb();
            }
          },
          onChanged: { addListener: () => {} }
        },
        permissions: {
          contains: (_req, cb) => cb(true),
          request: (_req, cb) => cb(true)
        }
      }
    });
    vm.runInContext(
      fs.readFileSync(path.join(root, "grabdotdeck/shared/webext.js"), "utf8"),
      chromeCtx
    );
    const w = chromeCtx.GrabDotDeckWebExt;
    assert.strictEqual(w.hasStorage(), true);
    assert.strictEqual(w.getURL("desktop/panel.css"), "chrome-extension://id/desktop/panel.css");
    assert.strictEqual(w.getManifestVersion(), "0.7.1");
    assert.strictEqual(w.isGrabdotUrl("https://grabdot.app/?app=1"), true);
    assert.strictEqual(w.isGrabdotUrl("https://grabdot.app.evil.tld/"), false);

    const activeTab = await w.queryActiveTab();
    assert.strictEqual(activeTab.id, 42);
    const tabRes = await w.sendTabMessage(42, { type: "grabdotdeck:openMarket" });
    assert.strictEqual(tabRes.ok, true);
    assert.strictEqual(tabRes.response.type, "grabdotdeck:openMarket");

    const okSet = await w.storageSet({ grabdotdeck_settings_v1: { enabled: true } });
    assert.strictEqual(okSet.ok, true);
    const got = await w.storageGet("grabdotdeck_settings_v1");
    assert.deepStrictEqual(got, { enabled: true });

    nextLastError = { message: "quota exceeded" };
    const failSet = await w.storageSet({ grabdotdeck_settings_v1: { enabled: false } });
    assert.strictEqual(failSet.ok, false);
    assert.strictEqual(failSet.error, "quota exceeded");
    nextLastError = null;

    assert.strictEqual(await w.hasHostPermission(), true);
    assert.strictEqual(await w.requestHostPermission(), true);
  });

  await check("GrabDotDeckWebExt works with Firefox Promise API and host permission grant flow", async () => {
    const store = {};
    let permGranted = false;
    const fxCtx = vm.createContext({
      console,
      URL,
      browser: {
        runtime: {
          getURL: (p) => `moz-extension://uuid/${p}`,
          getManifest: () => ({ version: "0.7.1" }),
          sendMessage: async (msg) => ({ ok: true, type: msg.type })
        },
        tabs: {
          query: async () => [{ id: 7, url: "https://grabdot.app/?app=1" }],
          sendMessage: async (tabId, msg) => ({ tabId, type: msg.type })
        },
        storage: {
          local: {
            get: async (key) => ({ [key]: store[key] }),
            set: async (items) => {
              Object.assign(store, items);
            }
          },
          onChanged: { addListener: () => {} }
        },
        permissions: {
          contains: async () => permGranted,
          request: async () => {
            permGranted = true;
            return true;
          }
        }
      }
    });
    vm.runInContext(
      fs.readFileSync(path.join(root, "grabdotdeck/shared/webext.js"), "utf8"),
      fxCtx
    );
    const w = fxCtx.GrabDotDeckWebExt;
    assert.strictEqual(w.getURL("desktop/panel.css"), "moz-extension://uuid/desktop/panel.css");
    assert.strictEqual(w.canRequestPermissions(), true);
    assert.strictEqual(await w.hasHostPermission(), false);
    assert.strictEqual(await w.requestHostPermission(), true);
    assert.strictEqual(await w.hasHostPermission(), true);

    const setRes = await w.storageSet({ grabdotdeck_settings_v1: { theme: "default" } });
    assert.strictEqual(setRes.ok, true);
    const val = await w.storageGet("grabdotdeck_settings_v1");
    assert.deepStrictEqual(val, { theme: "default" });
  });

  await check("background.js validates raw GitHub image URLs, MIME, magic bytes, 2MB cap, and returns safe data: URL", async () => {
    const validPng = Buffer.from(
      fs.readFileSync(path.join(root, "github-marketplace-template/previews/cyber_amber.png"))
    );
    let permGranted = true;
    let mockResponse = null;

    const bgCtx = vm.createContext({
      console,
      URL,
      Uint8Array,
      btoa: (bin) => Buffer.from(bin, "binary").toString("base64"),
      setTimeout,
      clearTimeout,
      fetch: async () => mockResponse,
      browser: {
        runtime: {
          onMessage: { addListener: () => {} }
        },
        permissions: {
          contains: async () => permGranted
        }
      }
    });
    vm.runInContext(
      fs.readFileSync(path.join(root, "grabdotdeck/background.js"), "utf8"),
      bgCtx
    );
    const bg = bgCtx.GrabDotDeckBackground;

    assert.ok(bg.validateRawImageUrl("https://raw.githubusercontent.com/jdh-lololosha/GrabDotDeck/main/previews/cyber_amber.png"));
    assert.ok(bg.validateRawImageUrl("https://raw.githubusercontent.com/o/r/main/a.webp"));
    assert.strictEqual(bg.validateRawImageUrl("https://raw.githubusercontent.com/o/r/main/bad.svg"), null);
    assert.strictEqual(bg.validateRawImageUrl("https://evil.tld/a.png"), null);
    assert.strictEqual(bg.validateRawImageUrl("https://raw.githubusercontent.com/o/r/main/../secret.png"), null);
    assert.strictEqual(bg.validateRawImageUrl("https://raw.githubusercontent.com/o/r/main/a.png?x=1"), null);

    // Valid PNG -> data:image/png;base64,...
    mockResponse = {
      ok: true,
      url: "https://raw.githubusercontent.com/jdh-lololosha/GrabDotDeck/main/github-marketplace-template/previews/cyber_amber.png",
      headers: { get: (k) => (k === "content-type" ? "image/png" : String(validPng.byteLength)) },
      arrayBuffer: async () => validPng.buffer.slice(validPng.byteOffset, validPng.byteOffset + validPng.byteLength)
    };
    const okImg = await bg.fetchPreviewImageDataUrl(mockResponse.url);
    assert.strictEqual(okImg.ok, true);
    assert.ok(okImg.dataUrl.startsWith("data:image/png;base64,"));

    // Spoofed SVG/HTML bytes disguised as .png -> rejected
    const fakeBytes = Buffer.from("<svg><script>alert(1)</script></svg>");
    mockResponse = {
      ok: true,
      url: "https://raw.githubusercontent.com/o/r/main/fake.png",
      headers: { get: (k) => (k === "content-type" ? "image/png" : String(fakeBytes.byteLength)) },
      arrayBuffer: async () => fakeBytes.buffer.slice(fakeBytes.byteOffset, fakeBytes.byteOffset + fakeBytes.byteLength)
    };
    const badSig = await bg.fetchPreviewImageDataUrl(mockResponse.url);
    assert.strictEqual(badSig.ok, false);
    assert.strictEqual(badSig.code, "INVALID_SIGNATURE");

    // Wrong MIME -> rejected
    mockResponse = {
      ok: true,
      url: "https://raw.githubusercontent.com/o/r/main/wrong.png",
      headers: { get: (k) => (k === "content-type" ? "image/svg+xml" : "100") },
      arrayBuffer: async () => validPng.buffer.slice(validPng.byteOffset, validPng.byteOffset + validPng.byteLength)
    };
    const badMime = await bg.fetchPreviewImageDataUrl(mockResponse.url);
    assert.strictEqual(badMime.ok, false);
    assert.strictEqual(badMime.code, "INVALID_MIME");

    // Too large (> 2 MB) -> rejected
    mockResponse = {
      ok: true,
      url: "https://raw.githubusercontent.com/o/r/main/huge.png",
      headers: { get: (k) => (k === "content-type" ? "image/png" : String(bg.MAX_IMAGE_BYTES + 1)) },
      arrayBuffer: async () => new ArrayBuffer(0)
    };
    const tooLarge = await bg.fetchPreviewImageDataUrl(mockResponse.url);
    assert.strictEqual(tooLarge.ok, false);
    assert.strictEqual(tooLarge.code, "TOO_LARGE");

    // Missing Firefox host permission -> HOST_PERMISSION_MISSING
    permGranted = false;
    const noPerm = await bg.fetchPreviewImageDataUrl("https://raw.githubusercontent.com/o/r/main/ok.png");
    assert.strictEqual(noPerm.ok, false);
    assert.strictEqual(noPerm.code, "HOST_PERMISSION_MISSING");
  });

  console.log("lyrics_safety: grabdot.app containers, CSS.highlights & fallback");

  function createMiniDom() {
    function makeEl(tagName, attrs = {}, children = []) {
      const node = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: attrs.id || "",
        className: attrs.className || "",
        attrs: { ...attrs },
        children: [],
        parentElement: null,
        parentNode: null,
        textContent: "",
        style: {},
        isContentEditable: attrs.contenteditable === "true",
        hasAttribute(name) {
          return Object.prototype.hasOwnProperty.call(this.attrs, name);
        },
        getAttribute(name) {
          return this.attrs[name] || null;
        },
        setAttribute(name, val) {
          this.attrs[name] = String(val);
          if (name === "id") this.id = String(val);
          if (name === "class") this.className = String(val);
        },
        removeAttribute(name) {
          delete this.attrs[name];
          if (name === "id") this.id = "";
          if (name === "class") this.className = "";
        },
        get childNodes() {
          return this.children;
        },
        appendChild(child) {
          if (child && child.nodeType === 11) {
            for (const c of [...child.children]) {
              this.appendChild(c);
            }
            return child;
          }
          child.parentElement = this;
          child.parentNode = this;
          this.children.push(child);
          return child;
        },
        replaceChild(newNode, oldNode) {
          const idx = this.children.indexOf(oldNode);
          if (idx === -1) return oldNode;
          if (newNode && newNode.nodeType === 11) {
            const inserted = [...newNode.children];
            for (const c of inserted) {
              c.parentElement = this;
              c.parentNode = this;
            }
            this.children.splice(idx, 1, ...inserted);
          } else {
            newNode.parentElement = this;
            newNode.parentNode = this;
            this.children.splice(idx, 1, newNode);
          }
          oldNode.parentElement = null;
          oldNode.parentNode = null;
          return oldNode;
        },
        remove() {
          if (!this.parentNode) return;
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
          this.parentNode = null;
          this.parentElement = null;
        },
        normalize() {
          // merge adjacent text nodes
          for (let i = 0; i < this.children.length - 1; ) {
            const a = this.children[i];
            const b = this.children[i + 1];
            if (a.nodeType === 3 && b.nodeType === 3) {
              a.nodeValue += b.nodeValue;
              this.children.splice(i + 1, 1);
            } else {
              i += 1;
            }
          }
        },
        matches(selectorList) {
          return selectorList.split(",").some((raw) => {
            const sel = raw.trim();
            if (!sel) return false;
            if (sel === "*") return true;
            if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
            if (sel === "[data-words]") return this.hasAttribute("data-words");
            if (sel === "[data-flow-full]") return this.hasAttribute("data-flow-full");
            if (sel === "[data-desk-panel]") return this.hasAttribute("data-desk-panel");
            if (sel === "[data-i]") return this.hasAttribute("data-i");
            if (sel === "[data-st]") return this.hasAttribute("data-st");
            if (sel === "[data-d]") return this.hasAttribute("data-d");
            if (sel === "[data-t]") return this.hasAttribute("data-t");
            if (sel === "[data-grabdotdeck-lyric-state]") return this.hasAttribute("data-grabdotdeck-lyric-state");
            if (sel === "aside[data-desk-panel]") return this.tagName === "ASIDE" && this.hasAttribute("data-desk-panel");
            if (sel === "[data-player] .lyr") {
              return this.className.split(/\s+/).includes("lyr") && Boolean(this.parentElement && this.parentElement.closest("[data-player]"));
            }
            if (sel === "[data-player]") return this.hasAttribute("data-player");
            if (sel === "button.lyr-back") {
              return this.tagName === "BUTTON" && this.className.split(/\s+/).includes("lyr-back");
            }
            if (sel === "[data-lyrics]") return this.hasAttribute("data-lyrics");
            if (sel === "[data-grabdotdeck-ui]") return this.hasAttribute("data-grabdotdeck-ui");
            if (sel === "[data-grabdotdeck-nav-item]") return this.hasAttribute("data-grabdotdeck-nav-item");
            if (sel === "[data-grabdotdeck-lyric-mark]") return this.hasAttribute("data-grabdotdeck-lyric-mark");
            if (sel === "[data-grabdotdeck-mark]") return this.hasAttribute("data-grabdotdeck-mark");
            if (sel === "mark[data-grabdotdeck-lyric-mark]") return this.tagName === "MARK" && this.hasAttribute("data-grabdotdeck-lyric-mark");
            if (sel === "mark[data-grabdotdeck-mark]") return this.tagName === "MARK" && this.hasAttribute("data-grabdotdeck-mark");
            if (sel === "[data-paywall]") return this.hasAttribute("data-paywall");
            if (sel === "[data-grab-plus]") return this.hasAttribute("data-grab-plus");
            if (sel === "[data-billing]") return this.hasAttribute("data-billing");
            if (sel === "[contenteditable='true']") return this.isContentEditable;
            if (sel === '[role="navigation"]') return this.getAttribute("role") === "navigation";
            if (sel === '[role="banner"]') return this.getAttribute("role") === "banner";
            if (sel.includes('class*="grab-plus"')) return /grab-plus/i.test(this.className);
            if (sel.includes('class*="grabplus"')) return /grabplus/i.test(this.className);
            if (sel.includes('class*="paywall"')) return /paywall/i.test(this.className);
            if (sel.includes('class*="billing"')) return /billing/i.test(this.className);
            if (sel.includes('class*="checkout"')) return /checkout/i.test(this.className);
            if (sel.includes('class*="subscri"')) return /subscri/i.test(this.className);
            if (sel.includes('class*="upgrade"')) return /upgrade/i.test(this.className);
            if (sel.includes('data-testid*="lyric"')) return /lyric/i.test(this.getAttribute("data-testid") || "");
            if (sel.includes('aria-label*="lyric"')) return /lyric/i.test(this.getAttribute("aria-label") || "");
            if (sel.includes('aria-label*="текст"')) return /текст/i.test(this.getAttribute("aria-label") || "");
            return this.tagName === sel.toUpperCase();
          });
        },
        closest(selectorList) {
          let cur = this;
          while (cur && cur.nodeType === 1) {
            if (cur.matches(selectorList)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelectorAll(selectorList) {
          const out = [];
          const walk = (n) => {
            for (const c of n.children || []) {
              if (c.nodeType === 1) {
                if (c.matches(selectorList)) out.push(c);
                walk(c);
              }
            }
          };
          walk(this);
          return out;
        },
        querySelector(selectorList) {
          return this.querySelectorAll(selectorList)[0] || null;
        }
      };
      for (const ch of children) {
        node.appendChild(typeof ch === "string" ? makeText(ch) : ch);
      }
      return node;
    }

    function makeText(val) {
      return {
        nodeType: 3,
        nodeValue: val,
        parentElement: null,
        parentNode: null
      };
    }

    const head = makeEl("head");
    const body = makeEl("body");
    const doc = {
      head,
      body,
      documentElement: makeEl("html", {}, [head, body]),
      createElement: (tag) => makeEl(tag),
      createTextNode: (val) => makeText(val),
      createDocumentFragment: () => ({
        nodeType: 11,
        children: [],
        appendChild(c) {
          this.children.push(c);
          return c;
        }
      }),
      getElementById(id) {
        const all = this.documentElement.querySelectorAll("*");
        return all.find((n) => n.id === id) || null;
      },
      querySelectorAll(sel) {
        return this.documentElement.querySelectorAll(sel);
      },
      querySelector(sel) {
        return this.documentElement.querySelector(sel);
      },
      addEventListener() {},
      createTreeWalker(root) {
        const list = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.nodeType === 3) list.push(c);
            else walk(c);
          }
        };
        walk(root);
        let idx = -1;
        return {
          nextNode() {
            idx += 1;
            return idx < list.length ? list[idx] : null;
          }
        };
      }
    };
    return { doc, makeEl, makeText };
  }

  await check("Lyrics Safety matches .lyr-room, .lyr-line, [data-flow-full], [data-words], excludes GrabDotDeck UI & Grab+", async () => {
    const { doc, makeEl } = createMiniDom();
    const lyrLine = makeEl("div", { className: "lyr-line" }, ["текст с тестом"]);
    const lyrDeep = makeEl("div", { className: "lyr-deep" }, ["перевод строки"]);
    const lyrMean = makeEl("div", { className: "lyr-mean" }, ["смысл"]);
    const lyrRoom = makeEl("section", { className: "lyr-room" }, [lyrLine, lyrDeep, lyrMean]);
    const flowWords = makeEl("div", { "data-words": "" }, ["караоке слово"]);
    const flowFull = makeEl("div", { "data-flow-full": "" }, [flowWords]);
    const grabdotdeckPanel = makeEl("div", { "data-grabdotdeck-ui": "1" }, [
      makeEl("div", { className: "lyr-line" }, ["не трогать UI"])
    ]);
    const paywallBox = makeEl("div", { className: "paywall-card" }, [
      makeEl("div", { className: "lyr-line" }, ["Grab+ защита"])
    ]);
    const header = makeEl("header", {}, [
      makeEl("div", { className: "lyr-line" }, ["шапка"])
    ]);
    doc.body.appendChild(lyrRoom);
    doc.body.appendChild(flowFull);
    doc.body.appendChild(grabdotdeckPanel);
    doc.body.appendChild(paywallBox);
    doc.body.appendChild(header);

    const lsCtx = vm.createContext({
      console,
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      NodeFilter: { SHOW_TEXT: 4 },
      setTimeout,
      clearTimeout,
      __GRABDOTDECK_DICTS__: {
        "data/profanity_ru.json": { words: ["тестом"], matchMode: "word" },
        "data/tos_ru.json": { words: ["слово"], matchMode: "word" }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/registry.js"), "utf8"), lsCtx);
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/lyrics_safety.js"), "utf8"), lsCtx);

    const ls = lsCtx.GrabDotDeckLyricsSafety;
    const roots = ls.findLyricsRoots(doc);
    assert.strictEqual(roots.length, 2, "expected .lyr-room and [data-flow-full] roots only");
    assert.ok(roots.includes(lyrRoom));
    assert.ok(roots.includes(flowFull));

    const containers = ls.findLyricsContainers(doc);
    assert.ok(containers.includes(lyrRoom));
    assert.ok(containers.includes(flowWords));
    assert.ok(!containers.some((el) => el.closest("[data-grabdotdeck-ui]")));
    assert.ok(!containers.some((el) => el.closest(".paywall-card")));
    assert.ok(!containers.some((el) => el.closest("header")));

    // DOM fallback (no CSS.highlights in lsCtx)
    const plugin = lsCtx.GrabDotDeckPlugins.getById("lyrics_safety");
    plugin.update({ enabled: true, profanity: true, tos: true });
    await plugin.start();

    const marks = doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]");
    assert.strictEqual(marks.length, 2, "expected fallback marks for profanity and tos words");
    assert.strictEqual(marks[0].getAttribute("data-grabdotdeck-kind"), "profanity");
    assert.strictEqual(marks[1].getAttribute("data-grabdotdeck-kind"), "tos");

    plugin.stop();
    assert.strictEqual(doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]").length, 0, "stop() must unwrap fallback marks");
  });

  await check("Lyrics Safety prefers CSS.highlights API without mutating React DOM nodes", async () => {
    const { doc, makeEl } = createMiniDom();
    const lineNode = makeEl("div", { className: "lyr-line" }, ["строка тест и бан"]);
    doc.body.appendChild(lineNode);

    const highlightMap = new Map();
    class FakeRange {
      setStart(node, offset) {
        this.startContainer = node;
        this.startOffset = offset;
      }
      setEnd(node, offset) {
        this.endContainer = node;
        this.endOffset = offset;
      }
    }
    class FakeHighlight {
      constructor(...ranges) {
        this.ranges = ranges;
        this.priority = 0;
      }
    }

    const lsCtx = vm.createContext({
      console,
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      NodeFilter: { SHOW_TEXT: 4 },
      Range: FakeRange,
      Highlight: FakeHighlight,
      CSS: { highlights: highlightMap },
      setTimeout,
      clearTimeout,
      __GRABDOTDECK_DICTS__: {
        "data/profanity_ru.json": { words: ["тест"], matchMode: "word" },
        "data/tos_ru.json": { words: ["бан"], matchMode: "word" }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/registry.js"), "utf8"), lsCtx);
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/lyrics_safety.js"), "utf8"), lsCtx);

    const plugin = lsCtx.GrabDotDeckPlugins.getById("lyrics_safety");
    plugin.update({ enabled: true, profanity: true, tos: true });
    await plugin.start();

    assert.strictEqual(lsCtx.GrabDotDeckLyricsSafety.supportsCssHighlights(), true);
    assert.strictEqual(doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]").length, 0, "React text node must not be replaced when CSS.highlights is supported");
    assert.strictEqual(lineNode.children.length, 1, "DOM children count must stay untouched");
    assert.ok(highlightMap.has("grabdotdeck-lyrics-warn"));
    assert.strictEqual(highlightMap.get("grabdotdeck-lyrics-warn").ranges.length, 2);
    assert.ok(highlightMap.has("grabdotdeck-lyrics-tos"));
    assert.strictEqual(highlightMap.get("grabdotdeck-lyrics-tos").ranges.length, 1);

    const styleEl = doc.getElementById("grabdotdeck-lyrics-highlight-style");
    assert.ok(styleEl && styleEl.textContent.includes("::highlight(grabdotdeck-lyrics-warn)"));
    assert.ok(styleEl.textContent.includes("background-color:") && styleEl.textContent.includes("-webkit-text-fill-color:"));

    plugin.stop();
    assert.strictEqual(highlightMap.size, 0, "stop() must clear CSS.highlights");
    assert.strictEqual(doc.getElementById("grabdotdeck-lyrics-highlight-style"), null, "stop() must remove injected highlight style");
  });

  await check("Lyrics Safety scans [data-player] .lyr and .lyr-mask while skipping button.lyr-back and .lyr-asks", async () => {
    const { doc, makeEl } = createMiniDom();
    const backBtn = makeEl("button", { className: "lyr-back" }, ["тест кнопка"]);
    const asksBox = makeEl("div", { className: "lyr-asks" }, ["тест вопрос"]);
    const maskLine = makeEl("div", { className: "lyr-line" }, ["строка тест в маске"]);
    const lyrMask = makeEl("div", { className: "lyr-mask" }, [maskLine]);
    const lyrRoot = makeEl("div", { className: "lyr" }, [backBtn, lyrMask, asksBox]);
    const player = makeEl("div", { "data-player": "1" }, [lyrRoot]);
    doc.body.appendChild(player);

    const lsCtx = vm.createContext({
      console,
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      NodeFilter: { SHOW_TEXT: 4 },
      setTimeout,
      clearTimeout,
      __GRABDOTDECK_DICTS__: {
        "data/profanity_ru.json": { words: ["тест"], matchMode: "word" },
        "data/tos_ru.json": { words: [], matchMode: "word" }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/registry.js"), "utf8"), lsCtx);
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/lyrics_safety.js"), "utf8"), lsCtx);

    const ls = lsCtx.GrabDotDeckLyricsSafety;
    assert.ok(ls.LYRICS_ROOT_SELECTORS.includes(".lyr"));
    assert.ok(ls.LYRICS_ROOT_SELECTORS.includes(".lyr-mask"));
    assert.ok(ls.LYRICS_ROOT_SELECTORS.includes("[data-player] .lyr"));

    const roots = ls.findLyricsRoots(doc);
    assert.ok(roots.includes(lyrRoot), "expected [data-player] .lyr root to be discovered");
    const containers = ls.findLyricsContainers(doc);
    assert.ok(containers.includes(lyrMask), "expected .lyr-mask container to be targeted");
    assert.strictEqual(ls.isExcludedElement(backBtn), true, "button.lyr-back must be excluded");
    assert.strictEqual(ls.isExcludedElement(asksBox), true, ".lyr-asks must be excluded");

    const plugin = lsCtx.GrabDotDeckPlugins.getById("lyrics_safety");
    plugin.update({ enabled: true, profanity: true, tos: false });
    await plugin.start();

    const marks = doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]");
    assert.strictEqual(marks.length, 1, "only the word inside .lyr-mask should be marked, not button.lyr-back or .lyr-asks");
    assert.strictEqual(marks[0].textContent, "тест");
    plugin.stop();
  });

  await check("template demo CSS themes target html, html[data-theme], html[data-room] and all core grabdot variables", () => {
    const requiredVars = [
      "--color-pink",
      "--color-pink-lo",
      "--color-echo",
      "--color-ink",
      "--color-hot",
      "--color-milk",
      "--room",
      "--hot-rgb",
      "--ink-rgb",
      "--pink-rgb"
    ];
    for (const rel of ["github-marketplace-template/themes/cyber_amber.css", "github-marketplace-template/themes/ocean_glass.css"]) {
      const css = fs.readFileSync(path.join(root, rel), "utf8");
      assert.ok(css.includes("html[data-theme]"), `${rel} missing html[data-theme]`);
      assert.ok(css.includes("html[data-room]"), `${rel} missing html[data-room]`);
      assert.ok(/\bhtml\s*\{/.test(css), `${rel} missing html selector`);
      for (const v of requiredVars) {
        assert.ok(css.includes(v), `${rel} missing variable ${v}`);
      }
      const report = shared.sanitizeCssWithReport(css);
      assert.strictEqual(report.policy.ok, true, `${rel} failed Policy Guard`);
    }
  });

  console.log("v0.6.x independent updates: versions, remote dictionaries & settingsSchema");

  await check("compareVersions & isUpdateAvailable detect newer catalog versions accurately", () => {
    assert.strictEqual(github.compareVersions("1.1.0", "1.0.0"), 1);
    assert.strictEqual(github.compareVersions("1.0.0", "1.1.0"), -1);
    assert.strictEqual(github.compareVersions("1.1.0", "1.1.0"), 0);
    assert.strictEqual(github.isUpdateAvailable("1.0.0", "1.1.0"), true);
    assert.strictEqual(github.isUpdateAvailable("1.1.0", "1.1.0"), false);
    assert.strictEqual(github.isUpdateAvailable("1.2.0", "1.1.0"), false);
    assert.strictEqual(github.isUpdateAvailable("0.9.5", "1.0.0"), true);
    assert.strictEqual(github.isUpdateAvailable("1.0.0", ""), false);
  });

  await check("validateDictionaryPayload & fetchDictionaryForEntry enforce safe JSON word lists and size cap", async () => {
    const fileDict = JSON.parse(
      fs.readFileSync(path.join(root, "github-marketplace-template/dictionaries/ru-twitch-safe.json"), "utf8")
    );
    const valid = github.validateDictionaryPayload(fileDict);
    assert.strictEqual(valid.category, "tos");
    assert.strictEqual(valid.matchMode, "word");
    assert.ok(valid.words.length >= 3);

    // Strips HTML/control chars and drops non-strings & duplicates
    const cleaned = github.validateDictionaryPayload({
      category: "profanity",
      matchMode: "substring",
      words: ["Слово", "слово", 123, null, "<script>bad", "тест\u0000ok"]
    });
    assert.strictEqual(cleaned.category, "profanity");
    assert.strictEqual(cleaned.matchMode, "substring");
    assert.ok(cleaned.words.includes("Слово"));
    assert.ok(cleaned.words.includes("тестok"));
    assert.ok(!cleaned.words.some((w) => w.includes("<") || w.includes(">")));
    assert.strictEqual(cleaned.words.length, 3);

    // Rejects missing words[]
    assert.throws(() => github.validateDictionaryPayload({ foo: "bar" }));
    // Rejects empty valid words
    assert.throws(() => github.validateDictionaryPayload({ words: [123, "", "   "] }));
    // Rejects oversized dictionary payload (> MAX_DICTIONARY_BYTES)
    const hugeWords = Array.from({ length: 4000 }, (_, i) => `word_${i}_` + "x".repeat(40));
    assert.throws(() => github.validateDictionaryPayload({ words: hugeWords }));

    // Demo catalog includes validated dictionary entry
    const demo = github.getDemoCatalog();
    assert.ok(Array.isArray(demo.dictionaries) && demo.dictionaries.length === 1);
    const demoDictPayload = await github.fetchDictionaryForEntry(null, demo.dictionaries[0], { isDemo: true });
    assert.ok(demoDictPayload.words.length >= 3);
  });

  await check("settingsSchema validates allowed types, restricts --grabdotdeck-* vars, and blocks CSS injection", () => {
    const rawSchema = [
      { key: "accent", varName: "--grabdotdeck-accent-color", label: "Accent", type: "color", default: "#f59e0b" },
      { key: "height", varName: "--grabdotdeck-bar-height", label: "Height", type: "range", min: 50, max: 100, step: 2, unit: "px", default: 74 },
      { key: "glow", varName: "--grabdotdeck-glow", label: "Glow", type: "toggle", onValue: "1", offValue: "0", default: true },
      {
        key: "density",
        varName: "--grabdotdeck-density",
        label: "Density",
        type: "select",
        options: [
          { label: "Compact", value: "compact" },
          { label: "Evil", value: "red; background: url(https://evil.tld)" }
        ],
        default: "compact"
      },
      // Invalid entries that MUST be dropped:
      { key: "badVar", varName: "--color-hot", label: "Bad Var", type: "color", default: "#ff0000" },
      { key: "badType", varName: "--grabdotdeck-js", label: "Bad Type", type: "script", default: "alert(1)" },
      { key: "badRange", varName: "--grabdotdeck-bad-r", label: "Bad Range", type: "range", min: 100, max: 50, default: 60 }
    ];

    const cleanSchema = shared.sanitizeSettingsSchema(rawSchema);
    assert.strictEqual(cleanSchema.length, 4, "only 4 valid safe schema fields should survive");
    assert.strictEqual(cleanSchema.find((f) => f.key === "density").options.length, 1, "injection select option must be dropped");

    const injectedValues = {
      accent: "#ff0000; background: url(https://evil.tld/x)",
      height: 999,
      glow: true,
      density: "expression(alert(1))"
    };
    const safeValues = shared.sanitizeSettingValues(cleanSchema, injectedValues);
    assert.strictEqual(safeValues.accent, "#f59e0b", "malicious color must fall back to default");
    assert.strictEqual(safeValues.height, 100, "out-of-range value must clamp to max");
    assert.strictEqual(safeValues.glow, true);
    assert.strictEqual(safeValues.density, "compact", "invalid select value must fall back to default");

    const varCss = shared.buildSchemaCssVars(cleanSchema, injectedValues);
    assert.ok(varCss.includes("--grabdotdeck-accent-color: #f59e0b !important;"));
    assert.ok(varCss.includes("--grabdotdeck-bar-height: 100px !important;"));
    assert.ok(varCss.includes("--grabdotdeck-glow: 1 !important;"));
    assert.ok(varCss.includes("--grabdotdeck-density: compact !important;"));
    assert.ok(!varCss.toLowerCase().includes("url("));
    assert.ok(!varCss.toLowerCase().includes("expression("));
    assert.strictEqual(shared.sanitizeCssWithReport(varCss).policy.ok, true);

    // Snippets CSS integrates schema vars cleanly
    const snipCss = catalog.getSnippetsCss({}, {
      gh_test: {
        id: "gh_test",
        enabled: true,
        css: "div[data-desk-bar] { height: var(--grabdotdeck-bar-height, 74px); }",
        settingsSchema: cleanSchema,
        settingValues: { height: 64 }
      }
    });
    assert.ok(snipCss.includes("--grabdotdeck-bar-height: 64px !important;"));
  });

  await check("Lyrics Safety merges enabled remote dictionary words into highlighting", async () => {
    const { doc, makeEl } = createMiniDom();
    const lineNode = makeEl("div", { className: "lyr-line" }, ["проверка стопсловодемо здесь"]);
    doc.body.appendChild(lineNode);

    const lsCtx = vm.createContext({
      console,
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      NodeFilter: { SHOW_TEXT: 4 },
      setTimeout,
      clearTimeout,
      __GRABDOTDECK_DICTS__: {
        "data/profanity_ru.json": { words: [], matchMode: "word" },
        "data/tos_ru.json": { words: ["тесттос"], matchMode: "word" }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/registry.js"), "utf8"), lsCtx);
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/lyrics_safety.js"), "utf8"), lsCtx);

    const ctx = {
      settings: {
        github: {
          installedDictionaries: {
            gh_ru_twitch_safe: {
              id: "gh_ru_twitch_safe",
              enabled: true,
              category: "tos",
              matchMode: "word",
              words: ["стопсловодемо"]
            }
          }
        }
      }
    };
    const plugin = lsCtx.GrabDotDeckPlugins.getById("lyrics_safety");
    plugin.update({ enabled: true, profanity: false, tos: true }, ctx);
    await plugin.start(ctx);

    const stats = lsCtx.GrabDotDeckLyricsSafety.getActiveDictionaryStats();
    assert.strictEqual(stats.remoteCount, 1);
    assert.strictEqual(stats.tosWords, 2);
    const marks = doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]");
    assert.strictEqual(marks.length, 1);
    assert.strictEqual(marks[0].textContent, "стопсловодемо");
    plugin.stop();
  });

  await check("Lyrics Safety highlights synced [data-i]/[data-st]/[data-d]/[data-t] tokens (including split words) without mutating React DOM", async () => {
    const { doc, makeEl, makeText } = createMiniDom();
    const tokHello = makeEl("span", { "data-t": "0.1" }, ["привет"]);
    const tokSpace = makeText(" ");
    const tokPart1 = makeEl("span", { "data-t": "0.5" }, ["те"]);
    const tokPart2 = makeEl("span", { "data-t": "0.6" }, ["ст"]);
    const tokSpace2 = makeText(" ");
    const tokTos = makeEl("span", { "data-t": "1.2" }, ["запретка"]);
    const line1 = makeEl("div", { "data-i": "0", "data-st": "0.1", "data-d": "1.8" }, [
      tokHello,
      tokSpace,
      tokPart1,
      tokPart2,
      tokSpace2,
      tokTos
    ]);

    const tokClean = makeEl("span", { "data-t": "2.0" }, ["музыка"]);
    const tokCustom = makeEl("span", { "data-t": "2.4" }, ["своёслово"]);
    const line2 = makeEl("div", { "data-i": "1", "data-st": "2.0", "data-d": "3.0" }, [
      tokClean,
      makeText(" "),
      tokCustom
    ]);

    const lyrMask = makeEl("div", { className: "lyr-mask" }, [line1, line2]);
    const lyr = makeEl("div", { className: "lyr" }, [lyrMask]);
    const player = makeEl("div", { "data-player": "1" }, [lyr]);
    doc.body.appendChild(player);

    const lsCtx = vm.createContext({
      console,
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      NodeFilter: { SHOW_TEXT: 4 },
      setTimeout,
      clearTimeout,
      __GRABDOTDECK_DICTS__: {
        "data/profanity_ru.json": { words: ["тест"], matchMode: "word" },
        "data/tos_ru.json": { words: ["запретка"], matchMode: "word" }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/registry.js"), "utf8"), lsCtx);
    vm.runInContext(fs.readFileSync(path.join(root, "grabdotdeck/plugins/lyrics_safety.js"), "utf8"), lsCtx);

    const plugin = lsCtx.GrabDotDeckPlugins.getById("lyrics_safety");
    plugin.update({ enabled: true, profanity: true, tos: true, customWords: ["своёслово"] });
    await plugin.start();

    // React DOM children counts must remain completely untouched (no <mark> wrappers inside [data-t])
    assert.strictEqual(tokPart1.children.length, 1);
    assert.strictEqual(tokPart2.children.length, 1);
    assert.strictEqual(tokTos.children.length, 1);
    assert.strictEqual(doc.querySelectorAll("mark[data-grabdotdeck-lyric-mark]").length, 0);

    // Split word across [data-t] spans ("те" + "ст") must both receive warn state
    assert.strictEqual(tokHello.getAttribute("data-grabdotdeck-lyric-state"), null);
    assert.strictEqual(tokPart1.getAttribute("data-grabdotdeck-lyric-state"), "warn");
    assert.strictEqual(tokPart2.getAttribute("data-grabdotdeck-lyric-state"), "warn");
    assert.strictEqual(tokTos.getAttribute("data-grabdotdeck-lyric-state"), "tos");
    assert.strictEqual(tokClean.getAttribute("data-grabdotdeck-lyric-state"), null);
    assert.strictEqual(tokCustom.getAttribute("data-grabdotdeck-lyric-state"), "warn");

    const diag = lsCtx.GrabDotDeckLyricsSafety.getDiagnostics();
    assert.strictEqual(diag.active, true);
    assert.strictEqual(diag.rootFound, true);
    assert.strictEqual(diag.lines, 2);
    assert.strictEqual(diag.tokens, 6);
    assert.strictEqual(diag.matched, 4);
    assert.strictEqual(diag.mode, "token-attr");

    // Injected highlight style must contain [data-grabdotdeck-lyric-state] high-contrast CSS
    const styleEl = doc.getElementById("grabdotdeck-lyrics-highlight-style");
    assert.ok(styleEl && styleEl.textContent.includes('[data-grabdotdeck-lyric-state="warn"]'));
    assert.ok(styleEl.textContent.includes('[data-grabdotdeck-lyric-state="tos"]'));

    plugin.stop();
    assert.strictEqual(doc.querySelectorAll("[data-grabdotdeck-lyric-state]").length, 0, "stop() must remove token state attributes");
    assert.strictEqual(lsCtx.GrabDotDeckLyricsSafety.getDiagnostics().active, false);
  });

  await check("Lyrics Safety customWords sanitize safely and panel.js wires Market enable & diagnostics", () => {
    const cleanFromStr = shared.sanitizeSettings({
      plugins: {
        lyrics_safety: {
          enabled: true,
          profanity: true,
          tos: true,
          customWords: "слово1, СЛОВО1\n<bad>слово2; слово3\u0000"
        }
      }
    });
    assert.deepStrictEqual(
      [...cleanFromStr.plugins.lyrics_safety.customWords],
      ["слово1", "badслово2", "слово3"]
    );

    const panelSrc = fs.readFileSync(path.join(root, "grabdotdeck/desktop/panel.js"), "utf8");
    assert.ok(
      panelSrc.includes("nextPluginState.profanity = true") && panelSrc.includes("nextPluginState.tos = true"),
      "panel.js must enable profanity & tos when turning Lyrics Safety on from both-off state"
    );
    assert.ok(
      panelSrc.includes("getDiagnostics()") && panelSrc.includes("ls-diag"),
      "panel.js must display live Lyrics Safety diagnostics"
    );
    assert.ok(
      panelSrc.includes("customWords"),
      "panel.js must persist customWords for Lyrics Safety"
    );
  });

  console.log(`\nAll ${passed} tests passed.`);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
