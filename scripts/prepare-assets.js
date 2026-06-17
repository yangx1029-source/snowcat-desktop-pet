const fs = require("node:fs");
const path = require("node:path");
const AdmZip = require("adm-zip");

const projectRoot = path.resolve(__dirname, "..");
const assetsDir = path.join(projectRoot, "assets");
const gifsDir = path.join(assetsDir, "gifs");
const catalogPath = path.join(assetsDir, "catalog.json");
const animationsPath = path.join(assetsDir, "animations.json");

const force = process.argv.includes("--force");
const explicitZip = process.argv.find((arg) => /\.zip$/i.test(arg));
const candidateZips = [
  explicitZip && path.resolve(explicitZip),
  path.join(projectRoot, "Snow Shot.zip"),
  path.join(projectRoot, "..", "Snow Shot.zip")
].filter(Boolean);
const extraZipSources = [
  {
    prefix: "newcat",
    paths: [
      path.join(projectRoot, "newcat.zip"),
      path.join(projectRoot, "..", "newcat.zip"),
      "E:\\截图\\newcat.zip"
    ]
  }
];

const knownCategories = new Map([
  ["640 (1).gif", "work"],
  ["640 (3).gif", "waiting"],
  ["640 (4).gif", "fail"],
  ["640 (5).gif", "walk"],
  ["640 (6).gif", "review"],
  ["640 (7).gif", "attention"],
  ["640 (8).gif", "idle"],
  ["640.gif", "jump"]
]);

const stateOrder = [
  "idle",
  "click",
  "happy",
  "sleep",
  "walk",
  "work",
  "waiting",
  "fail",
  "success",
  "attention",
  "relax",
  "review",
  "jump",
  "gallery"
];

const animations = {
  schemaVersion: 1,
  states: [
    { id: "idle", label: "\u5f85\u673a", categories: ["idle"], durationMs: [8000, 18000], random: true, manual: true, main: true },
    { id: "click", label: "\u5f00\u5fc3\u4e00\u4e0b", categories: ["click", "happy"], durationMs: [1600, 4200], random: false, manual: true, main: true },
    { id: "happy", label: "\u5f00\u5fc3\u4e00\u4e0b", categories: ["happy", "click", "jump"], durationMs: [1800, 5200], random: true, manual: true, main: true },
    { id: "sleep", label: "\u7761\u89c9", categories: ["sleep"], durationMs: [12000, 24000], random: true, manual: true, main: true },
    { id: "walk", label: "\u6563\u6b65\u4e00\u4e0b", categories: ["walk", "relax"], durationMs: [2600, 6800], random: true, manual: true, main: true },
    { id: "work", label: "\u5de5\u4f5c\u4e2d", categories: ["work", "review"], durationMs: [5000, 12000], random: true, manual: true, main: true },
    { id: "waiting", label: "\u7b49\u5f85\u4e2d", categories: ["waiting", "attention"], durationMs: [6000, 14000], random: true, manual: true, main: true },
    { id: "fail", label: "\u5931\u8d25\u4e86", categories: ["fail"], durationMs: [2600, 6200], random: false, manual: true, main: true },
    { id: "success", label: "\u6210\u529f\u4e86", categories: ["success", "happy", "jump"], durationMs: [1800, 5200], random: false, manual: true, main: true },
    { id: "attention", label: "\u63d0\u9192\u6211", categories: ["attention", "waiting"], durationMs: [2200, 5600], random: true, manual: true, main: true },
    { id: "relax", label: "\u653e\u677e\u4e00\u4e0b", categories: ["relax", "walk"], durationMs: [3500, 9000], random: true, manual: true, main: true },
    { id: "review", label: "\u89c2\u5bdf\u4e2d", categories: ["review", "work"], durationMs: [4500, 10000], random: true, manual: true, main: true },
    { id: "jump", label: "\u8df3\u4e00\u4e0b", categories: ["jump", "happy"], durationMs: [1600, 4200], random: false, manual: true, main: false },
    { id: "gallery", label: "\u5168\u90e8\u8868\u60c5", categories: ["gallery"], durationMs: [2000, 7000], random: false, manual: false, main: false }
  ]
};

function findSourceZip() {
  const found = candidateZips.find((zipPath) => fs.existsSync(zipPath));
  return found;
}

function extraZipPaths() {
  return extraZipSources.flatMap((source) =>
    source.paths.filter((zipPath) => fs.existsSync(zipPath)).map((zipPath) => ({ ...source, zipPath }))
  );
}

function hasValidAssets() {
  if (!fs.existsSync(catalogPath) || !fs.existsSync(animationsPath) || !fs.existsSync(gifsDir)) return false;
  try {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    if (catalog.schemaVersion < 2 || !Array.isArray(catalog.assets) || catalog.assets.length === 0) return false;
    return catalog.assets.every((asset) => fs.existsSync(path.join(projectRoot, asset.path)));
  } catch {
    return false;
  }
}

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function sanitizeName(name, index) {
  const base = path.basename(name).replace(/\.gif$/i, "");
  const normalized = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${String(index).padStart(3, "0")}-${normalized || "snowcat"}.gif`;
}

function prefixedName(prefix, name, index) {
  return `${prefix}-${sanitizeName(name, index)}`;
}

function readGifMeta(buffer) {
  const signature = buffer.toString("ascii", 0, 6);
  if (signature !== "GIF87a" && signature !== "GIF89a") throw new Error("not a GIF file");
  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);
  let frames = 0;
  let totalDurationMs = 0;
  let lastDelayMs = 80;
  let offset = 13;
  const packed = buffer[10];
  if (packed & 0x80) offset += 3 * 2 ** ((packed & 0x07) + 1);

  function skipSubBlocks(position) {
    let cursor = position;
    while (cursor < buffer.length) {
      const blockSize = buffer[cursor];
      cursor += 1;
      if (blockSize === 0) break;
      cursor += blockSize;
    }
    return cursor;
  }

  while (offset < buffer.length) {
    const introducer = buffer[offset];
    if (introducer === 0x3b) break;
    if (introducer === 0x21) {
      const label = buffer[offset + 1];
      if (label === 0xf9 && buffer[offset + 2] === 0x04) {
        const delayHundredths = buffer.readUInt16LE(offset + 4);
        lastDelayMs = Math.max(20, delayHundredths * 10 || 80);
      }
      offset = skipSubBlocks(offset + 2);
      continue;
    }
    if (introducer === 0x2c) {
      const imagePacked = buffer[offset + 9];
      offset += 10;
      if (imagePacked & 0x80) offset += 3 * 2 ** ((imagePacked & 0x07) + 1);
      offset += 1;
      offset = skipSubBlocks(offset);
      frames += 1;
      totalDurationMs += lastDelayMs;
      lastDelayMs = 80;
      continue;
    }
    offset += 1;
  }
  return { width, height, frames: Math.max(1, frames), durationMs: totalDurationMs || 80 };
}

function classify(originalName, meta, index) {
  const basename = path.basename(originalName);
  if (knownCategories.has(basename)) return knownCategories.get(basename);
  const lower = basename.toLowerCase();
  if (lower.includes("sleep") || lower.includes("nap")) return "sleep";
  if (lower.includes("work") || lower.includes("pc") || lower.includes("computer")) return "work";
  if (lower.includes("success") || lower.includes("ok") || lower.includes("done")) return "success";
  if (lower.includes("fail") || lower.includes("cry") || lower.includes("sad")) return "fail";
  if (meta.frames <= 4 && meta.durationMs <= 420) return "idle";
  if (meta.durationMs <= 700) return index % 3 === 0 ? "happy" : "click";
  if (meta.durationMs <= 1300 && meta.frames <= 18) return index % 2 === 0 ? "happy" : "success";
  if (meta.durationMs >= 2800 && meta.frames >= 35) return index % 4 === 0 ? "relax" : "gallery";
  return "gallery";
}

function chooseFeatured(assets, category, limit) {
  return assets
    .filter((asset) => asset.category === category)
    .sort((left, right) => {
      const preferredLeft = knownCategories.get(left.originalFileName) === category ? -1 : 0;
      const preferredRight = knownCategories.get(right.originalFileName) === category ? -1 : 0;
      return preferredLeft - preferredRight || left.durationMs - right.durationMs || left.id.localeCompare(right.id);
    })
    .slice(0, limit)
    .map((asset) => asset.id);
}

function assetsFromExistingGifs() {
  if (!fs.existsSync(gifsDir)) return null;
  const files = fs.readdirSync(gifsDir).filter((file) => /\.gif$/i.test(file)).sort();
  if (!files.length) return null;
  return files.map((file, index) => {
    const buffer = fs.readFileSync(path.join(gifsDir, file));
    const meta = readGifMeta(buffer);
    const slug = file.replace(/^\d{3}-/, "");
    const match = /^640-(\d+)\.gif$/i.exec(slug);
    const originalName = match ? `640 (${match[1]}).gif` : slug === "640.gif" ? "640.gif" : slug.replace(/-/g, " ");
    const category = classify(originalName, meta, index);
    return {
      id: path.basename(file, ".gif"),
      originalPath: `assets/gifs/${file}`,
      originalFileName: originalName,
      fileName: file,
      path: `assets/gifs/${file}`,
      category,
      width: meta.width,
      height: meta.height,
      frames: meta.frames,
      durationMs: meta.durationMs
    };
  });
}

function importExtraZipsIntoGifsDir() {
  fs.mkdirSync(gifsDir, { recursive: true });
  let imported = 0;
  for (const source of extraZipPaths()) {
    const zip = new AdmZip(source.zipPath);
    const gifEntries = zip
      .getEntries()
      .filter((entry) => !entry.isDirectory && /\.gif$/i.test(entry.entryName))
      .filter((entry) => !/\.zip\//i.test(entry.entryName))
      .sort((left, right) => left.entryName.localeCompare(right.entryName, "en", { numeric: true }));

    gifEntries.forEach((entry, index) => {
      const fileName = prefixedName(source.prefix, entry.entryName, index + 1);
      const target = path.join(gifsDir, fileName);
      if (fs.existsSync(target)) return;
      fs.writeFileSync(target, entry.getData());
      imported += 1;
    });
  }
  return imported;
}

function main() {
  fs.mkdirSync(assetsDir, { recursive: true });
  if (!force && hasValidAssets()) {
    const imported = importExtraZipsIntoGifsDir();
    if (!imported) {
      console.log("Assets already prepared. Use npm run prepare-assets:force to regenerate.");
      return;
    }
    console.log(`Imported ${imported} extra GIFs; rebuilding catalog.`);
  }

  const sourceZip = findSourceZip();
  let assets;
  if (sourceZip) {
    ensureCleanDir(gifsDir);
    const zip = new AdmZip(sourceZip);
    const gifEntries = zip
      .getEntries()
      .filter((entry) => !entry.isDirectory && /\.gif$/i.test(entry.entryName))
      .filter((entry) => !/\.zip\//i.test(entry.entryName))
      .sort((left, right) => left.entryName.localeCompare(right.entryName, "en", { numeric: true }));

    assets = gifEntries.map((entry, index) => {
      const buffer = entry.getData();
      const meta = readGifMeta(buffer);
      const fileName = sanitizeName(entry.entryName, index + 1);
      fs.writeFileSync(path.join(gifsDir, fileName), buffer);
      const category = classify(entry.entryName, meta, index);
      return {
        id: path.basename(fileName, ".gif"),
        originalPath: entry.entryName,
        originalFileName: path.basename(entry.entryName),
        fileName,
        path: `assets/gifs/${fileName}`,
        category,
        width: meta.width,
        height: meta.height,
        frames: meta.frames,
        durationMs: meta.durationMs
      };
    });
    const imported = importExtraZipsIntoGifsDir();
    if (imported) console.log(`Imported ${imported} extra GIFs.`);
    assets = assetsFromExistingGifs();
  } else {
    const imported = importExtraZipsIntoGifsDir();
    if (imported) console.log(`Imported ${imported} extra GIFs.`);
    assets = assetsFromExistingGifs();
    if (!assets) {
      throw new Error(
        "Missing GIF assets. Keep assets/gifs in the project, or put Snow Shot.zip/newcat.zip next to package.json or in the parent folder: " +
          `${path.join(projectRoot, "Snow Shot.zip")}, ${path.join(projectRoot, "newcat.zip")}, or ${path.join(projectRoot, "..")}`
      );
    }
    console.log("Snow Shot.zip not found; rebuilding catalog from existing assets/gifs.");
  }

  const states = Object.fromEntries(stateOrder.map((state) => [state, []]));
  for (const asset of assets) states[asset.category].push(asset.id);

  const featured = Object.fromEntries(stateOrder.map((state) => [state, chooseFeatured(assets, state, state === "gallery" ? assets.length : 12)]));
  featured.gallery = assets.map((asset) => asset.id);

  const catalog = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    sourceZip: sourceZip || null,
    totalGifs: assets.length,
    assets,
    states,
    featured
  };

  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  fs.writeFileSync(animationsPath, `${JSON.stringify(animations, null, 2)}\n`, "utf8");
  console.log(`Extracted ${assets.length} GIFs`);
  console.log(`Catalog: ${catalogPath}`);
  console.log(`Animations: ${animationsPath}`);
}

main();
