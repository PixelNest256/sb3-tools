/* SB3 Asset Downloader — engine.
 *
 * Pure helpers shared by the page controller (app.js) and the Node
 * regression checks (build/check/assets-invariants.mjs):
 *   - Scratch project ID / URL parsing
 *   - collecting every costume/backdrop/sound a project references, in
 *     editor order, plus unreferenced files found inside a local .sb3
 *   - turning editor display names into safe ZIP entry names (and paths
 *     when grouping by sprite), de-duplicated case-insensitively
 *   - building the output ZIP from resolved asset bytes
 * Nothing here touches the DOM or the network.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SB3_ASSETS = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  const VERSION = "1.0";

  function parseProjectId(value) {
    const text = String(value || "").trim();
    if (/^\d{1,20}$/.test(text)) return text;
    const match = text.match(
      /(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i
    );
    return match ? match[1] : "";
  }

  function fileNameOf(path) {
    return String(path || "").split(/[\\/]/).pop() || "";
  }

  function extOf(name) {
    const base = fileNameOf(name);
    const dot = base.lastIndexOf(".");
    if (dot < 0 || dot === base.length - 1) return "";
    return base.slice(dot + 1).toLowerCase();
  }

  function stemOf(name) {
    const base = fileNameOf(name);
    const dot = base.lastIndexOf(".");
    return dot >= 0 ? base.slice(0, dot) : base;
  }

  // Canonical extension for one project.json costume/sound entry. The
  // md5ext extension is the real stored format and wins; the editor's
  // dataFormat is only a fallback (jpeg canonicalises to jpg there).
  function assetExt(item, entryName) {
    const fromMd5 = extOf(item && item.md5ext);
    if (/^[a-z0-9]{1,10}$/.test(fromMd5)) return fromMd5;
    const format = String((item && item.dataFormat) || "").toLowerCase();
    if (format === "jpeg") return "jpg";
    if (/^[a-z0-9]{1,10}$/.test(format)) return format;
    const fromEntry = extOf(entryName);
    if (/^[a-z0-9]{1,10}$/.test(fromEntry)) return fromEntry;
    return "bin";
  }

  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  // Make one path component safe for Windows/macOS/Linux filesystems while
  // keeping the editor's visible name (Unicode, spaces, punctuation) intact.
  function sanitizeComponent(name, fallback) {
    let text = String(name == null ? "" : name);
    text = text.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_");
    text = text.replace(/\s+/g, " ").trim();
    text = text.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
    if (!text) text = String(fallback || "unnamed");
    if (WINDOWS_RESERVED.test(text)) text += "_";
    if (text.length > 100) text = text.slice(0, 100).replace(/[.\s]+$/, "");
    if (!text) text = String(fallback || "unnamed");
    return text;
  }

  function fallbackStem(asset) {
    if (asset.type === "backdrop") return "backdrop";
    if (asset.type === "sound") return "sound";
    if (asset.type === "file") return sanitizeComponent(asset.assetId || stemOf(asset.md5ext), "file");
    return "costume";
  }

  // Display stem for one asset: the editor name with any trailing media
  // extension removed, sanitised, or a type-based fallback when the
  // project carries no name.
  function displayStem(asset) {
    let raw = String(asset.name || "").trim();
    raw = raw.replace(/\.(png|jpe?g|svg|gif|bmp|wav|mp3|ogg)$/i, "");
    if (!raw) return fallbackStem(asset);
    return sanitizeComponent(raw, fallbackStem(asset));
  }

  function spriteFolder(asset) {
    if (asset.type === "file") return "_unreferenced";
    const fallback = asset.isStage ? "Stage" : "Sprite";
    return sanitizeComponent(asset.sprite || "", fallback);
  }

  // Collect assets in editor order: for each target its costumes (stage
  // costumes are backdrops) followed by its sounds. When `entryNames` is
  // given (a local .sb3 or a full ZIP response), files no costume/sound
  // references are appended as type "file" so that *every* asset in the
  // archive is exported. entryNames === null means "unknown" (bare
  // project.json from Scratch): nothing can be an orphan then.
  function collectAssets(project, entryNames) {
    const targets = project && Array.isArray(project.targets) ? project.targets : [];
    const known = entryNames == null ? null : new Map(
      entryNames.map((name) => [fileNameOf(name).toLowerCase(), String(name)])
    );
    const assets = [];
    const referenced = new Set();

    targets.forEach((target, targetIndex) => {
      if (!target || typeof target !== "object") return;
      const isStage = !!target.isStage;
      const sprite = String(target.name || "").trim()
        || (isStage ? "Stage" : "Sprite " + (targetIndex + 1));
      const push = (item, type) => {
        if (!item || typeof item !== "object") return;
        const assetId = String(item.assetId || stemOf(item.md5ext || "") || "");
        const ext = assetExt(item);
        let md5ext = String(item.md5ext || "");
        if (assetId && ext !== "bin" && (!md5ext || !extOf(md5ext))) {
          md5ext = assetId + "." + ext;
        }
        if (md5ext) referenced.add(fileNameOf(md5ext).toLowerCase());
        assets.push({
          index: assets.length,
          sprite: sprite,
          spriteIndex: targetIndex,
          isStage: isStage,
          type: type,
          name: String(item.name == null ? "" : item.name),
          assetId: assetId,
          md5ext: md5ext,
          dataFormat: String(item.dataFormat || ""),
          ext: ext,
          // With known entries, a missing file means the asset is absent;
          // without them (remote project.json) presence is decided when
          // the bytes are fetched from the Scratch asset CDN.
          present: known ? (!!md5ext && known.has(fileNameOf(md5ext).toLowerCase())) : null
        });
      };
      (Array.isArray(target.costumes) ? target.costumes : [])
        .forEach((c) => push(c, isStage ? "backdrop" : "costume"));
      (Array.isArray(target.sounds) ? target.sounds : [])
        .forEach((s) => push(s, "sound"));
    });

    if (known) {
      entryNames.forEach((entryName) => {
        const base = fileNameOf(entryName);
        if (!base || /^project\.json$/i.test(base)) return;
        if (referenced.has(base.toLowerCase())) return;
        assets.push({
          index: assets.length,
          sprite: "",
          spriteIndex: -1,
          isStage: false,
          type: "file",
          name: stemOf(base),
          assetId: stemOf(base),
          md5ext: base,
          dataFormat: "",
          ext: assetExt(null, base),
          present: true
        });
      });
    }
    return assets;
  }

  // Unique md5ext values, in first-use order — the fetch list for the
  // Scratch asset CDN (shared assets are downloaded once).
  function uniqueMd5exts(assets) {
    const seen = new Set();
    const out = [];
    (assets || []).forEach((asset) => {
      const key = String(asset.md5ext || "").toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(asset.md5ext);
    });
    return out;
  }

  // Assign collision-free export paths. Names are compared
  // case-insensitively (Windows/macOS filesystems are), per folder when
  // grouping by sprite and globally when flat: "name.png", "name (2).png".
  function assignExportNames(assets, options) {
    const groupBySprite = !!(options && options.groupBySprite);
    const usedByFolder = new Map();
    return (assets || []).map((asset) => {
      const folder = groupBySprite ? spriteFolder(asset) : "";
      const folderKey = folder.toLowerCase();
      if (!usedByFolder.has(folderKey)) usedByFolder.set(folderKey, new Set());
      const used = usedByFolder.get(folderKey);
      const stem = displayStem(asset);
      let candidate = stem;
      let n = 2;
      while (used.has((candidate + "." + asset.ext).toLowerCase())) {
        candidate = stem + " (" + n + ")";
        n += 1;
      }
      used.add((candidate + "." + asset.ext).toLowerCase());
      const exportName = candidate + "." + asset.ext;
      const copy = Object.assign({}, asset, {
        exportName: exportName,
        path: folder ? folder + "/" + exportName : exportName
      });
      return copy;
    });
  }

  // Build the output ZIP. getBytes(asset) returns a Uint8Array/ArrayBuffer
  // or null when the asset bytes are unavailable (counted as missing and
  // skipped). Already-compressed media is stored; SVG text is deflated.
  async function buildZip(assets, getBytes, JSZipLib) {
    if (!JSZipLib) throw new Error("The ZIP library is not loaded.");
    const zip = new JSZipLib();
    let included = 0;
    let missing = 0;
    for (const asset of assets || []) {
      const bytes = getBytes(asset);
      if (!bytes) { missing += 1; continue; }
      zip.file(asset.path, bytes, {
        compression: asset.ext === "svg" ? "DEFLATE" : "STORE"
      });
      included += 1;
    }
    const buffer = await zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
    return { buffer: buffer, included: included, missing: missing, total: (assets || []).length };
  }

  return {
    VERSION: VERSION,
    parseProjectId: parseProjectId,
    assetExt: assetExt,
    sanitizeComponent: sanitizeComponent,
    collectAssets: collectAssets,
    uniqueMd5exts: uniqueMd5exts,
    assignExportNames: assignExportNames,
    buildZip: buildZip
  };
});
