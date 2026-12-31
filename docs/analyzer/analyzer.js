/* SB3 Analyzer — engine.
 *
 * Reads a Scratch / TurboWarp .sb3 in the tab and reports:
 *   - the project.json size (against the 5 MB scratch limit)
 *   - media bytes and asset counts per sprite (against the 10 MB per-asset limit)
 *   - block counts per sprite
 *   - internal IDs (blocks, variables, lists, broadcasts, procedure
 *     arguments, monitors, comments), capped per category
 * A bare project.json (as returned for some public Scratch projects) can be
 * analyzed with analyzeJson(); media sizes are then unavailable.
 * Nothing is uploaded.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.ANALYZE = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  // Scratch's upload limits (bytes).
  const LIMITS = { projectJson: 5 * 1024 * 1024, asset: 10 * 1024 * 1024 };
  // How many internal IDs are kept per category (the UI shows these).
  const ID_LIMIT = 100;

  function groupDigits(text) {
    const parts = String(text).split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
  }
  function humanSize(n) {
    const units = ["B", "KB", "MB", "GB"];
    for (const unit of units) {
      if (Math.abs(n) < 1024 || unit === "GB") {
        if (unit === "B") return groupDigits(String(Math.trunc(n))) + " B";
        return groupDigits(n.toFixed(1)) + " " + unit;
      }
      n /= 1024;
    }
    return groupDigits(n.toFixed(1)) + " GB";
  }

  function extOf(name) {
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
  }
  function kindOf(name) {
    const ext = extOf(name);
    if (ext === "png") return "png";
    if (ext === "jpg" || ext === "jpeg") return "jpg";
    if (ext === "svg") return "svg";
    if (ext === "wav") return "wav";
    if (ext === "mp3") return "mp3";
    return "other";
  }

  function parseProjectId(value) {
    const text = String(value || "").trim();
    if (/^\d{1,20}$/.test(text)) return text;
    const match = text.match(
      /(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i
    );
    return match ? match[1] : "";
  }

  let JSZipLib = (typeof JSZip !== "undefined") ? JSZip : null;
  function setJSZip(lib) { JSZipLib = lib; }
  function getJSZip() {
    if (!JSZipLib) throw new Error("The ZIP library is not loaded.");
    return JSZipLib;
  }

  function isDict(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function parseJsonArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  // ID styles, from the editors' own sources:
  // - Scratch (scratch-vm util/uid.js, inherited from Blockly): every ID is
  //   exactly 20 characters drawn from an 87-character "soup" — symbols
  //   !#%()*+,-./:;=?@[]^_`{|}~ plus A-Za-z0-9. Most real Scratch IDs
  //   therefore contain symbols; an alphanumeric-only check misses ~99.9%.
  // - TurboWarp (scratch-vm serialization/tw-compress-sb3.js): on save it
  //   renumbers ONLY block and comment IDs, packing them from "a" upward in
  //   a 77-character alphabet (a-z, A-Z, then those symbols; no digits),
  //   most-referenced first. Variable/list/broadcast IDs are deliberately
  //   left untouched, so they stay long Scratch-style IDs.
  // - This tool's project compressor: renumbers block IDs globally and
  //   store/broadcast/argument IDs per target, packed from "A" upward in a
  //   62-character alphanumeric alphabet.
  // Classification is therefore only ever a likelihood, never proof.
  const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const TW_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#%()*+,-./:;=?@[]^_`{|}~";
  const SCRATCH_UID_RE = /^[!#%()*+,\-./:;=?@\[\]^_`{|}~A-Za-z0-9]{20}$/;
  function decodeShortId(id) {
    let value = 0;
    for (const ch of String(id)) {
      const index = ID_ALPHABET.indexOf(ch);
      if (index < 0) return null;
      value = value * 62 + (index + 1);
    }
    return value > 0 ? value : null;
  }
  function decodeTwId(id) {
    let value = 0;
    for (const ch of String(id)) {
      const index = TW_ALPHABET.indexOf(ch);
      if (index < 0) return null;
      value = value * 77 + (index + 1);
    }
    return value - 1;
  }
  function packedInfo(values, start) {
    const unique = Array.from(new Set(values)).sort((a, b) => a - b);
    if (!unique.length) return { count: 0, min: null, max: null, coverage: 0, packed: false };
    const min = unique[0];
    const max = unique[unique.length - 1];
    const coverage = unique.length / (max - min + 1);
    return { count: unique.length, min: min, max: max, coverage: coverage, packed: min === start && coverage >= 0.7 };
  }
  function pctOf(part, total) {
    return total > 0 ? (part / total) * 100 : 0;
  }

  function classifyIdStyle(stats) {
    const total = stats.total;
    const scratchUidPct = pctOf(stats.scratchUid, total);
    const shortPct = pctOf(stats.short, total);
    const blocks = stats.perGroup.blocks;
    const stores = stats.perGroup.stores;
    const blocksShortPct = pctOf(blocks.short, blocks.total);
    const storesScratchPct = pctOf(stores.scratchUid, stores.total);
    const turbowarpStyle = blocks.total >= 3 && blocksShortPct >= 75 &&
      (stats.twPacked || stats.twSymbol) &&
      (stores.total === 0 || storesScratchPct >= 60);
    let verdict;
    if (total < 8) verdict = "insufficient";
    else if (turbowarpStyle) verdict = "turbowarp";
    else if (scratchUidPct >= 90) verdict = "scratch";
    else if (stats.sb3Packed && shortPct >= 60) verdict = "compressed";
    else if (shortPct >= 75) verdict = "compressed";
    else if (scratchUidPct >= 20 && shortPct >= 20) verdict = "mixed";
    else if (shortPct >= 50 && shortPct > scratchUidPct) verdict = "compressed";
    else if (scratchUidPct >= 50 && scratchUidPct > shortPct) verdict = "scratch";
    else verdict = "other";
    return {
      verdict: verdict,
      total: total,
      scratchUid: stats.scratchUid,
      scratchUidPct: scratchUidPct,
      short: stats.short,
      shortPct: shortPct,
      sequentialShort: !!stats.sb3Packed,
      turbowarpStyle: !!turbowarpStyle,
      blocksShortPct: blocksShortPct,
      storesTotal: stores.total
    };
  }

  // Collect internal IDs per category, keeping the first ID_LIMIT entries of
  // each kind plus the true total. Item shape: {id, sprite, isStage, label,
  // detail} — label is the human-readable part (opcode, store name, argument
  // name, comment text preview) and detail is an optional secondary text.
  // Also tallies ID-style statistics over every ID for classifyIdStyle().
  function collectIdGroups(project, targetsRaw) {
    const groups = [
      { key: "blocks", total: 0, items: [] },
      { key: "variables", total: 0, items: [] },
      { key: "lists", total: 0, items: [] },
      { key: "broadcasts", total: 0, items: [] },
      { key: "arguments", total: 0, items: [] },
      { key: "monitors", total: 0, items: [] },
      { key: "comments", total: 0, items: [] }
    ];
    const byKey = new Map(groups.map((g) => [g.key, g]));
    const styleStats = {
      total: 0, scratchUid: 0, short: 0,
      perGroup: {
        blocks: { total: 0, scratchUid: 0, short: 0 },
        stores: { total: 0, scratchUid: 0, short: 0 },
        arguments: { total: 0, scratchUid: 0, short: 0 },
        monitors: { total: 0, scratchUid: 0, short: 0 },
        comments: { total: 0, scratchUid: 0, short: 0 }
      },
      twPacked: false, twSymbol: false, sb3Packed: false
    };
    const sb3Values = new Set();
    const twValues = new Set();
    function push(key, item) {
      const group = byKey.get(key);
      group.total += 1;
      if (group.items.length < ID_LIMIT) group.items.push(item);
      const bucketKey = (key === "variables" || key === "lists" || key === "broadcasts") ? "stores" : key;
      const bucket = styleStats.perGroup[bucketKey];
      const isScratchUid = SCRATCH_UID_RE.test(item.id);
      const isShort = item.id.length <= 4;
      styleStats.total += 1;
      bucket.total += 1;
      if (isScratchUid) { styleStats.scratchUid += 1; bucket.scratchUid += 1; }
      if (isShort) { styleStats.short += 1; bucket.short += 1; }
      if (isShort && /^[A-Za-z0-9]+$/.test(item.id) &&
          (key === "blocks" || bucketKey === "stores" || key === "arguments")) {
        const decoded = decodeShortId(item.id);
        if (decoded !== null) sb3Values.add(decoded);
      }
      if (isShort && (key === "blocks" || key === "comments")) {
        const decoded = decodeTwId(item.id);
        if (decoded !== null) {
          twValues.add(decoded);
          if (/[^A-Za-z0-9]/.test(item.id)) styleStats.twSymbol = true;
        }
      }
    }
    function storeLabel(value) {
      if (Array.isArray(value)) return value.length ? String(value[0] == null ? "" : value[0]) : "";
      return value == null ? "" : String(value);
    }

    const stageNames = new Set();
    for (const t of targetsRaw) {
      if (isDict(t) && t.isStage && t.name) stageNames.add(String(t.name));
    }

    for (const t of targetsRaw) {
      if (!isDict(t)) continue;
      const sprite = String(t.name || "(unnamed)");
      const isStage = !!t.isStage;
      const seenArguments = new Set();

      const blocks = isDict(t.blocks) ? t.blocks : {};
      for (const [id, block] of Object.entries(blocks)) {
        const info = isDict(block) ? block : {};
        push("blocks", {
          id: String(id), sprite: sprite, isStage: isStage,
          label: String(info.opcode || ""), detail: ""
        });
        if (info.opcode === "procedures_prototype" && isDict(info.mutation)) {
          const argIds = parseJsonArray(info.mutation.argumentids);
          const argNames = parseJsonArray(info.mutation.argumentnames);
          const proccode = String(info.mutation.proccode || "");
          argIds.forEach(function (argId, index) {
            const key = String(argId);
            if (!key || seenArguments.has(key)) return;
            seenArguments.add(key);
            push("arguments", {
              id: key, sprite: sprite, isStage: isStage,
              label: argNames[index] == null ? "" : String(argNames[index]),
              detail: proccode
            });
          });
        }
      }

      for (const [id, value] of Object.entries(isDict(t.variables) ? t.variables : {})) {
        push("variables", {
          id: String(id), sprite: sprite, isStage: isStage,
          label: storeLabel(value), detail: ""
        });
      }
      for (const [id, value] of Object.entries(isDict(t.lists) ? t.lists : {})) {
        push("lists", {
          id: String(id), sprite: sprite, isStage: isStage,
          label: storeLabel(value), detail: ""
        });
      }
      for (const [id, value] of Object.entries(isDict(t.broadcasts) ? t.broadcasts : {})) {
        push("broadcasts", {
          id: String(id), sprite: sprite, isStage: isStage,
          label: value == null ? "" : String(value), detail: ""
        });
      }
      for (const [id, value] of Object.entries(isDict(t.comments) ? t.comments : {})) {
        const comment = isDict(value) ? value : {};
        const text = String(comment.text || "").replace(/\s+/g, " ").trim().slice(0, 80);
        push("comments", {
          id: String(id), sprite: sprite, isStage: isStage,
          label: text,
          detail: comment.blockId ? String(comment.blockId) : ""
        });
      }
    }

    const monitors = project && Array.isArray(project.monitors) ? project.monitors : [];
    for (const m of monitors) {
      if (!isDict(m) || m.id == null || m.id === "") continue;
      const sprite = m.spriteName ? String(m.spriteName) : "";
      push("monitors", {
        id: String(m.id), sprite: sprite, isStage: stageNames.has(sprite),
        label: String(m.opcode || ""), detail: ""
      });
    }

    const sb3Info = packedInfo(Array.from(sb3Values), 1);
    styleStats.sb3Packed = sb3Info.count >= 3 && sb3Info.packed && sb3Info.coverage >= 0.85;
    const twInfo = packedInfo(Array.from(twValues), 0);
    styleStats.twPacked = twInfo.count >= 3 && twInfo.packed;
    return { groups: groups, styleStats: styleStats };
  }

  function buildReport(fields) {
    const project = fields.project;
    const entries = fields.entries;
    const pjRawLength = fields.projectJsonSize;
    const targetsRaw = Array.isArray(project.targets) ? project.targets : [];
    const targets = targetsRaw.map((t) => ({
      name: (t && t.name) || "(unnamed)",
      isStage: !!(t && t.isStage),
      costumes: (t && Array.isArray(t.costumes)) ? t.costumes.length : 0,
      sounds: (t && Array.isArray(t.sounds)) ? t.sounds.length : 0,
      blocks: (t && t.blocks && typeof t.blocks === "object") ? Object.keys(t.blocks).length : 0,
      vars: (t && t.variables && typeof t.variables === "object") ? Object.keys(t.variables).length : 0,
      lists: (t && t.lists && typeof t.lists === "object") ? Object.keys(t.lists).length : 0,
      mediaBytes: 0, mediaCount: 0, costumeBytes: 0, soundBytes: 0,
      costumeCount: 0, soundCount: 0
    }));
    const byName = new Map(targets.map((t) => [t.name, t]));
    const sizeOf = new Map(entries.map((e) => [e.name, e.size]));

    // Attribute each asset to the first sprite that references it; collect all
    // owners so shared assets can be marked.
    const owners = new Map();      // entryName -> Set(targetName)
    const ownerFirst = new Map();  // entryName -> targetName
    for (const t of targetsRaw) {
      if (!t || typeof t !== "object") continue;
      const refs = [];
      for (const c of (Array.isArray(t.costumes) ? t.costumes : [])) {
        if (c && c.md5ext) refs.push([c.md5ext, "costume"]);
      }
      for (const s of (Array.isArray(t.sounds) ? t.sounds : [])) {
        if (s && s.md5ext) refs.push([s.md5ext, "sound"]);
      }
      for (const [assetName, kind] of refs) {
        if (!sizeOf.has(assetName)) continue;
        if (!owners.has(assetName)) owners.set(assetName, new Set());
        owners.get(assetName).add(t.name);
        if (ownerFirst.has(assetName)) continue;
        ownerFirst.set(assetName, t.name);
        const info = byName.get(t.name);
        const size = sizeOf.get(assetName);
        info.mediaBytes += size;
        info.mediaCount += 1;
        if (kind === "costume") { info.costumeBytes += size; info.costumeCount += 1; }
        else { info.soundBytes += size; info.soundCount += 1; }
      }
    }

    const assets = entries.map((e) => ({
      name: e.name,
      ext: kindOf(e.name),
      size: e.size,
      owner: ownerFirst.get(e.name) || null,
      owners: owners.has(e.name) ? Array.from(owners.get(e.name)) : [],
      referenced: ownerFirst.has(e.name)
    })).sort((a, b) => b.size - a.size);

    const referencedAssets = assets.filter((a) => a.referenced);
    const mediaTotal = entries.reduce((sum, e) => sum + e.size, 0);
    const referencedTotal = referencedAssets.reduce((sum, a) => sum + a.size, 0);
    const blockTotal = targets.reduce((sum, t) => sum + t.blocks, 0);

    const warnings = [];
    if (pjRawLength > LIMITS.projectJson) {
      warnings.push({ kind: "projectJson", bytes: pjRawLength, limit: LIMITS.projectJson });
    }
    for (const a of assets) {
      if (a.size > LIMITS.asset) {
        warnings.push({ kind: "asset", name: a.name, bytes: a.size, limit: LIMITS.asset, owner: a.owner });
      }
    }

    const collectedIds = collectIdGroups(project, targetsRaw);

    return {
      filename: fields.filename,
      fileSize: fields.fileSize,
      projectJsonSize: pjRawLength,
      jsonOnly: !!fields.jsonOnly,
      targets,
      assets,
      mediaTotal,
      referencedTotal,
      totalAssetCount: entries.length,
      referencedCount: referencedAssets.length,
      unusedCount: entries.length - referencedAssets.length,
      blockTotal,
      warnings,
      limits: LIMITS,
      idGroups: collectedIds.groups,
      idStyle: classifyIdStyle(collectedIds.styleStats),
      meta: (project && project.meta) || {},
      extensions: (project && Array.isArray(project.extensions)) ? project.extensions.length : 0,
      monitors: (project && Array.isArray(project.monitors)) ? project.monitors.length : 0
    };
  }

  async function analyzeBuffer(buffer, filename) {
    const raw = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const name = String(filename || "project.sb3").split(/[\\/]/).pop() || "project.sb3";
    if (!/\.sb3$/i.test(name)) throw new Error("Please provide an .sb3 file.");

    let zip;
    try {
      zip = await getJSZip().loadAsync(raw);
    } catch (_) {
      throw new Error("Could not read the .sb3 file. Is it a valid Scratch project?");
    }
    const pj = zip.file("project.json");
    if (!pj) throw new Error("project.json was not found inside the .sb3 file");
    const pjRaw = await pj.async("uint8array");
    let project;
    try {
      project = JSON.parse(new TextDecoder("utf-8").decode(pjRaw));
    } catch (_) {
      throw new Error("Could not parse project.json");
    }

    const entries = [];
    for (const [entryName, entry] of Object.entries(zip.files)) {
      if (entryName === "project.json" || entry.dir) continue;
      entries.push({ name: entryName, size: (await entry.async("uint8array")).length });
    }

    return buildReport({
      filename: name,
      fileSize: raw.length,
      projectJsonSize: pjRaw.length,
      project: project,
      entries: entries,
      jsonOnly: false
    });
  }

  async function analyzeJson(input, filename, fileSize) {
    let bytes;
    if (typeof input === "string") bytes = new TextEncoder().encode(input);
    else bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const name = String(filename || "project.json").split(/[\\/]/).pop() || "project.json";
    let project;
    try {
      project = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    } catch (_) {
      throw new Error("Could not parse project.json");
    }
    if (!isDict(project) || !Array.isArray(project.targets)) {
      throw new Error("project.json is missing its targets");
    }
    return buildReport({
      filename: name,
      fileSize: typeof fileSize === "number" ? fileSize : bytes.length,
      projectJsonSize: bytes.length,
      project: project,
      entries: [],
      jsonOnly: true
    });
  }

  function percent(value, total) {
    return total > 0 ? (value / total) * 100 : 0;
  }

  return { setJSZip, analyzeBuffer, analyzeJson, parseProjectId, humanSize, kindOf, LIMITS, ID_LIMIT, percent };
});
