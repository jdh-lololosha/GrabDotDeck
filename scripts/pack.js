"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

const rawTag = process.argv[2] || `v${pkg.version}`;
if (!/^v[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)*$/.test(rawTag)) {
  console.error(`Invalid release tag: ${rawTag}`);
  process.exit(1);
}

const ARCHIVE_NAME = `grabdotdeck-${rawTag}.zip`;
const INCLUDE_FILES = ["install.ps1", "uninstall.ps1", "README.md", "LICENSE"];
const INCLUDE_DIRS = ["grabdotdeck", "desktop-patcher", "github-marketplace-template"];
const MANIFEST_NAME = "files-manifest.json";

// Standard CRC-32 table for ZIP headers (zero external dependencies).
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles() {
  const entries = [];
  for (const rel of INCLUDE_FILES) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      entries.push({ full, name: rel.replace(/\\/g, "/") });
    }
  }
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === ".DS_Store" || ent.name === "__MACOSX" || ent.name === "node_modules") {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        entries.push({ full, name: path.relative(ROOT, full).replace(/\\/g, "/") });
      }
    }
  };
  for (const dirName of INCLUDE_DIRS) {
    const fullDir = path.join(ROOT, dirName);
    if (fs.existsSync(fullDir)) {
      walk(fullDir);
    }
  }
  return entries;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.content) ? entry.content : fs.readFileSync(entry.full);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    // Local file header (fixed DOS timestamp for reproducible builds)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x5421, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, payload);

    // Central directory header
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function sha256Hex(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

const FIREFOX_GECKO_ID = "grabdotdeck@jdh-lololosha.github.io";
const FIREFOX_MIN_VERSION = "128.0";

function buildFirefoxManifest(chromeManifest) {
  const clone = JSON.parse(JSON.stringify(chromeManifest));
  if (clone.background && typeof clone.background.service_worker === "string") {
    clone.background = {
      scripts: [clone.background.service_worker]
    };
  }
  clone.browser_specific_settings = {
    gecko: {
      id: FIREFOX_GECKO_ID,
      strict_min_version: FIREFOX_MIN_VERSION
    },
    gecko_android: {
      strict_min_version: FIREFOX_MIN_VERSION
    }
  };
  return clone;
}

function collectFirefoxEntries(chromeManifest) {
  const extDir = path.join(ROOT, "grabdotdeck");
  const entries = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === ".DS_Store" || ent.name === "__MACOSX" || ent.name === "node_modules") {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const rel = path.relative(extDir, full).replace(/\\/g, "/");
        if (rel === "manifest.json") {
          continue;
        }
        entries.push({ full, name: rel });
      }
    }
  };
  walk(extDir);

  const fxManifest = buildFirefoxManifest(chromeManifest);
  entries.push({
    name: "manifest.json",
    content: Buffer.from(JSON.stringify(fxManifest, null, 2) + "\n", "utf8")
  });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}

function runPack() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const entries = collectFiles();
  // Embed a release manifest so the installer can safely remove stale files on upgrade.
  const manifestEntries = entries.map((e) => ({
    path: e.name,
    sha256: sha256Hex(e.full),
    bytes: fs.statSync(e.full).size
  }));
  const manifestPayload = Buffer.from(
    JSON.stringify(
      {
        app: "grabdotdeck",
        version: rawTag,
        generatedAt: "1970-01-01T00:00:00.000Z",
        files: manifestEntries
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  const archiveEntries = entries.concat([
    { name: MANIFEST_NAME, content: manifestPayload }
  ]);

  const archivePath = path.join(DIST_DIR, ARCHIVE_NAME);
  fs.writeFileSync(archivePath, buildZip(archiveEntries));

  const chromeManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "grabdotdeck", "manifest.json"), "utf8")
  );
  const firefoxArchiveName = `grabdotdeck-firefox-${rawTag}.zip`;
  const firefoxEntries = collectFirefoxEntries(chromeManifest);
  const firefoxArchivePath = path.join(DIST_DIR, firefoxArchiveName);
  fs.writeFileSync(firefoxArchivePath, buildZip(firefoxEntries));

  fs.copyFileSync(path.join(ROOT, "install.ps1"), path.join(DIST_DIR, "install.ps1"));
  fs.copyFileSync(path.join(ROOT, "uninstall.ps1"), path.join(DIST_DIR, "uninstall.ps1"));

  const sumTargets = [ARCHIVE_NAME, firefoxArchiveName, "install.ps1", "uninstall.ps1"];
  const sumsContent = sumTargets
    .map((name) => `${sha256Hex(path.join(DIST_DIR, name))}  ${name}`)
    .join("\n") + "\n";
  fs.writeFileSync(path.join(DIST_DIR, "SHA256SUMS.txt"), sumsContent, "utf8");

  const stat = fs.statSync(archivePath);
  const fxStat = fs.statSync(firefoxArchivePath);
  console.log(`Packed ${ARCHIVE_NAME} (${stat.size} bytes, ${archiveEntries.length} files incl. ${MANIFEST_NAME}) -> dist/`);
  console.log(`Packed ${firefoxArchiveName} (${fxStat.size} bytes, ${firefoxEntries.length} files, XPI-ready root manifest) -> dist/`);
  console.log(sumsContent.trim());
}

if (require.main === module) {
  runPack();
}

module.exports = {
  FIREFOX_GECKO_ID,
  FIREFOX_MIN_VERSION,
  buildFirefoxManifest,
  collectFirefoxEntries
};
