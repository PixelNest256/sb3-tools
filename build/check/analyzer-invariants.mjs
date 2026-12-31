/*
 * Regression guard for the SB3 Analyzer engine and page wiring.
 *
 * Run: node build/check/analyzer-invariants.mjs
 *
 * Builds a synthetic .sb3 in memory and checks the per-sprite media/block
 * totals, the internal-ID collection (including the 100-per-kind cap), the
 * project.json-only path used for public Scratch projects, and project-ID
 * parsing. Also guards the page markup: charts and the ID list are present,
 * the old Largest-assets table is gone. No network access is needed.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
const JSZip = require(path.join(root, "docs", "analyzer", "jszip.min.js"));
globalThis.JSZip = JSZip;
const ANALYZE = require(path.join(root, "docs", "analyzer", "analyzer.js"));
ANALYZE.setJSZip(JSZip);

let failures = 0;
let checks = 0;
function check(ok, message) {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.error("FAIL: " + message);
}
function equal(actual, expected, message) {
  check(JSON.stringify(actual) === JSON.stringify(expected),
    message + ` (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);
}

function syntheticProject() {
  const blocks = { hat: { opcode: "event_whenflagclicked", next: null, topLevel: true } };
  // 105 plain blocks on Sprite1, so the blocks ID group must cap at 100.
  for (let i = 0; i < 105; i++) {
    blocks["blk" + i] = { opcode: "motion_movesteps", next: null, parent: "hat", inputs: {} };
  }
  // Procedure definition with two argument IDs; a call repeating them must
  // not double-count (only prototypes define arguments).
  blocks.proto = {
    opcode: "procedures_prototype",
    mutation: {
      proccode: "greet %s %n",
      argumentids: JSON.stringify(["argA", "argB"]),
      argumentnames: JSON.stringify(["who", "times"]),
      argumentdefaults: JSON.stringify(["", "1"])
    }
  };
  blocks.call = {
    opcode: "procedures_call",
    mutation: {
      proccode: "greet %s %n",
      argumentids: JSON.stringify(["argA", "argB"])
    }
  };
  return {
    targets: [
      {
        isStage: true,
        name: "Stage",
        variables: { stageVar: ["stageScore", 0] },
        lists: { stageList: ["stageList", [1, 2]] },
        broadcasts: { bcStage: "stageMessage" },
        blocks: { stageHat: { opcode: "event_whenflagclicked", topLevel: true } },
        comments: {},
        costumes: [{ name: "backdrop", md5ext: "stage.svg" }],
        sounds: []
      },
      {
        isStage: false,
        name: "Sprite1",
        variables: { varA: ["score", 0], varB: ["lives", 3] },
        lists: { listA: ["inventory", ["key"]] },
        broadcasts: { bcA: "start" },
        blocks: blocks,
        comments: { cmt1: { blockId: "hat", text: "hello   world" } },
        costumes: [{ name: "costume1", md5ext: "big.svg" }, { name: "costume2", md5ext: "small.png" }],
        sounds: [{ name: "meow", md5ext: "sound.wav" }]
      }
    ],
    monitors: [
      { id: "mon1", opcode: "data_variable", params: { VARIABLE: "score" }, spriteName: "Sprite1", value: 0 },
      { id: "mon2", opcode: "data_listcontents", params: { LIST: "inventory" }, spriteName: null, value: "" }
    ],
    meta: { semver: "3.0.0" },
    extensions: []
  };
}

async function syntheticSb3(project) {
  const zip = new JSZip();
  zip.file("project.json", JSON.stringify(project));
  zip.file("stage.svg", new Uint8Array(100));
  // One asset over Scratch's 10 MB per-asset limit (zeros compress well).
  zip.file("big.svg", new Uint8Array(ANALYZE.LIMITS.asset + 1));
  zip.file("small.png", new Uint8Array(50));
  zip.file("sound.wav", new Uint8Array(200));
  zip.file("orphan.png", new Uint8Array(10));
  return zip.generateAsync({ type: "arraybuffer" });
}

const project = syntheticProject();
const report = await ANALYZE.analyzeBuffer(await syntheticSb3(project), "synthetic.sb3");

// --- totals ---------------------------------------------------------------
equal(report.filename, "synthetic.sb3", "filename is kept");
equal(report.jsonOnly, false, "zip reports are not jsonOnly");
equal(report.blockTotal, 1 + 108, "block total counts every sprite");
equal(report.targets.map((t) => t.name), ["Stage", "Sprite1"], "targets keep project order");
const stage = report.targets[0];
const sprite = report.targets[1];
equal([stage.mediaCount, stage.mediaBytes], [1, 100], "stage media is attributed");
equal([sprite.mediaCount, sprite.costumeCount, sprite.soundCount], [3, 2, 1],
  "sprite media counts split costumes and sounds");
equal(sprite.mediaBytes, ANALYZE.LIMITS.asset + 1 + 50 + 200, "sprite media bytes sum asset sizes");
equal(report.unusedCount, 1, "the orphan file is unused");
check(report.warnings.some((w) => w.kind === "asset" && w.name === "big.svg" && w.owner === "Sprite1"),
  "the over-limit asset warns with its owner");

// --- internal IDs -----------------------------------------------------------
const groups = Object.fromEntries(report.idGroups.map((g) => [g.key, g]));
equal(Object.keys(groups), ["blocks", "variables", "lists", "broadcasts", "arguments", "monitors", "comments"],
  "ID groups are collected in a stable order");
equal(groups.blocks.total, 109, "block ID total is not capped");
equal(groups.blocks.items.length, ANALYZE.ID_LIMIT, "block IDs are capped at ID_LIMIT");
equal(groups.blocks.items[0], { id: "stageHat", sprite: "Stage", isStage: true, label: "event_whenflagclicked", detail: "" },
  "first block ID is the stage hat");
equal(groups.variables.items.map((i) => i.label).sort(), ["lives", "score", "stageScore"],
  "variable labels are store names");
equal(groups.lists.items.map((i) => i.id).sort(), ["listA", "stageList"], "list IDs are collected");
equal(groups.broadcasts.items.map((i) => i.label).sort(), ["stageMessage", "start"],
  "broadcast labels are message names");
equal(groups.arguments.items.map((i) => [i.id, i.label, i.detail]),
  [["argA", "who", "greet %s %n"], ["argB", "times", "greet %s %n"]],
  "procedure argument IDs come from the prototype only, with names aligned");
equal(groups.monitors.total, 2, "monitor IDs are collected");
equal(groups.monitors.items.map((i) => i.sprite), ["Sprite1", ""], "monitor sprites come from spriteName");
equal(groups.comments.items[0].label, "hello world", "comment text preview is whitespace-collapsed");
equal(groups.comments.items[0].detail, "hat", "comment detail is its blockId");

// --- project.json-only path -------------------------------------------------
const jsonReport = await ANALYZE.analyzeJson(JSON.stringify(project), "project.json");
equal(jsonReport.jsonOnly, true, "analyzeJson marks the report jsonOnly");
equal(jsonReport.mediaTotal, 0, "jsonOnly reports have no media bytes");
equal(jsonReport.blockTotal, report.blockTotal, "jsonOnly reports still count blocks");
equal(jsonReport.idGroups.find((g) => g.key === "blocks").items.length, ANALYZE.ID_LIMIT,
  "jsonOnly reports still collect (capped) block IDs");

let threw = false;
try { await ANALYZE.analyzeJson(JSON.stringify({ nope: true })); } catch (_) { threw = true; }
check(threw, "analyzeJson rejects project.json without targets");
threw = false;
try { await ANALYZE.analyzeJson("{not json"); } catch (_) { threw = true; }
check(threw, "analyzeJson rejects malformed JSON");

// --- project ID parsing -------------------------------------------------------
equal(ANALYZE.parseProjectId("123456789"), "123456789", "bare numeric ID");
equal(ANALYZE.parseProjectId("https://scratch.mit.edu/projects/987654321/editor"), "987654321",
  "Scratch project URL");
equal(ANALYZE.parseProjectId("https://turbowarp.org/555666777/editor"), "555666777", "TurboWarp URL");
equal(ANALYZE.parseProjectId("  https://turbowarp.xyz/projects/42 "), "42", "TurboWarp .xyz URL, trimmed");
equal(ANALYZE.parseProjectId("hello"), "", "non-numeric text yields no ID");
equal(ANALYZE.parseProjectId(""), "", "empty input yields no ID");

// --- ID-style classification (likely origin, never asserted) -------------------
const ID_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
function seqIds(n) {
  const enc = (x) => {
    let out = "";
    let v = x;
    while (v) { const r = (v - 1) % 62; v = Math.floor((v - 1) / 62); out = ID_ALPHA[r] + out; }
    return out;
  };
  return Array.from({ length: n }, (_, i) => enc(i + 1));
}
function scratchIds(n) {
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: 20 }, (_, j) => ID_ALPHA[(i * 7 + j * 11 + 3) % 62]).join(""));
}
function projectWithBlockIds(ids) {
  const blocks = {};
  for (const id of ids) blocks[id] = { opcode: "motion_movesteps" };
  return {
    targets: [{ isStage: true, name: "Stage", variables: {}, lists: {}, broadcasts: {}, blocks, comments: {}, costumes: [], sounds: [] }],
    meta: {}
  };
}
{
  const scratch = (await ANALYZE.analyzeJson(JSON.stringify(projectWithBlockIds(scratchIds(30))))).idStyle;
  equal(scratch.verdict, "scratch", "all-20-char IDs classify as likely Scratch");
  equal(scratch.scratchUidPct, 100, "scratch fixture is 100% 20-char IDs");
  equal(scratch.sequentialShort, false, "scratch fixture has no short sequence");

  // Real Scratch uids are 20 chars from an 87-char soup incl. symbols
  // (scratch-vm util/uid.js) — an alphanumeric-only pattern misses ~99.9%.
  const SCRATCH_SOUP = "!#%()*+,-./:;=?@[]^_`{|}~ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const soupIds = Array.from({ length: 30 }, (_, i) =>
    Array.from({ length: 20 }, (_, j) =>
      j % 4 === 0 ? SCRATCH_SOUP[(i + j) % 25] : ID_ALPHA[(i * 7 + j * 11) % 62]).join(""));
  check(soupIds.every((id) => /[^A-Za-z0-9]/.test(id)), "soup fixture IDs really contain symbols");
  const soup = (await ANALYZE.analyzeJson(JSON.stringify(projectWithBlockIds(soupIds)))).idStyle;
  equal(soup.verdict, "scratch", "symbol-containing 20-char IDs classify as likely Scratch");
  equal(soup.scratchUidPct, 100, "soup fixture is 100% Scratch-style uids");

  // TurboWarp save (tw-compress-sb3.js): block/comment IDs packed from "a"
  // in a letters+symbols alphabet, store IDs left long.
  const TW_ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#%()*+,-./:;=?@[]^_`{|}~";
  const twId = (i) => {
    let str = "";
    let v = i;
    while (v >= 0) { str = TW_ALPHA[v % TW_ALPHA.length] + str; v = Math.floor(v / TW_ALPHA.length) - 1; }
    return str;
  };
  const twBlocks = {};
  for (let i = 0; i < 25; i++) twBlocks[twId(i)] = { opcode: "motion_movesteps" };
  const twProject = {
    targets: [{
      isStage: true, name: "Stage",
      variables: { [soupIds[0]]: ["score", 0], [soupIds[1]]: ["hp", 3] },
      lists: {},
      broadcasts: { [soupIds[2]]: "start" },
      blocks: twBlocks,
      comments: { [twId(25)]: { blockId: twId(0), text: "hi" } },
      costumes: [], sounds: []
    }],
    meta: {}
  };
  const turbowarp = (await ANALYZE.analyzeJson(JSON.stringify(twProject))).idStyle;
  equal(turbowarp.verdict, "turbowarp", "TurboWarp-style blocks with long store IDs classify as likely TurboWarp");
  equal(turbowarp.turbowarpStyle, true, "TurboWarp fixture sets turbowarpStyle");
  equal(turbowarp.blocksShortPct, 100, "TurboWarp fixture blocks are all short");
  equal(turbowarp.storesTotal, 3, "TurboWarp fixture keeps its store IDs");

  const compressed = (await ANALYZE.analyzeJson(JSON.stringify(projectWithBlockIds(seqIds(30))))).idStyle;
  equal(compressed.verdict, "compressed", "packed short IDs classify as likely shortened");
  equal(compressed.shortPct, 100, "compressed fixture is 100% short IDs");
  equal(compressed.sequentialShort, true, "A, B, C… IDs are detected as a packed sequence");

  const randomShort = Array.from({ length: 20 }, (_, i) =>
    ID_ALPHA[(i * 13 + 5) % 62] + ID_ALPHA[(i * 29 + 7) % 62] + ID_ALPHA[(i * 17 + 11) % 62] + ID_ALPHA[(i * 23 + 2) % 62]);
  const randomShortReport = (await ANALYZE.analyzeJson(JSON.stringify(projectWithBlockIds(randomShort)))).idStyle;
  equal(randomShortReport.verdict, "compressed", "random short IDs still classify as likely shortened");
  equal(randomShortReport.sequentialShort, false, "random short IDs are not a packed sequence");

  const mixed = (await ANALYZE.analyzeJson(
    JSON.stringify(projectWithBlockIds([...scratchIds(15), ...seqIds(15)])))).idStyle;
  equal(mixed.verdict, "mixed", "half long / half short IDs classify as likely mixed");

  const other = (await ANALYZE.analyzeJson(JSON.stringify(
    projectWithBlockIds(Array.from({ length: 20 }, (_, i) => `custom-id-${i}`))))).idStyle;
  equal(other.verdict, "other", "custom hyphenated IDs classify as unknown style");

  const few = (await ANALYZE.analyzeJson(JSON.stringify(projectWithBlockIds(seqIds(3))))).idStyle;
  equal(few.verdict, "insufficient", "a handful of IDs is too few to judge");
  equal(few.total, 3, "insufficient fixture counts its IDs");
}

// --- page wiring --------------------------------------------------------------
for (const rel of ["docs/analyzer/index.html", "docs/analyzer/ja/index.html"]) {
  const html = fs.readFileSync(path.join(root, rel), "utf8");
  for (const marker of ["id=\"mediaCharts\"", "id=\"blocksChart\"", "id=\"idsBox\"", "id=\"projectId\""]) {
    check(html.includes(marker), `${rel} contains ${marker}`);
  }
  check(!html.includes("assetsTbody"), `${rel} no longer has the largest-assets table`);
  check(!/Largest assets|大きいアセット/.test(html), `${rel} no longer has a Largest assets section`);
  check(!html.includes("unusedBox"), `${rel} no longer has the unused-files section`);
  check(!/Unused files|未使用ファイル/.test(html), `${rel} no longer has an Unused files heading`);
}
const stylesCss = fs.readFileSync(path.join(root, "docs", "analyzer", "styles.css"), "utf8");
check(/\.chart-legend \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(stylesCss),
  "chart legend column is capped so long sprite names truncate instead of overflowing");
const appJs = fs.readFileSync(path.join(root, "docs", "analyzer", "app.js"), "utf8");
check(appJs.includes("createElementNS"), "app.js builds the donut charts as SVG");
check(!appJs.includes("assetsTbody"), "app.js no longer renders largest assets");
check(!appJs.includes("unusedBox"), "app.js no longer renders unused files");

console.log(`analyzer-invariants: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
