/*
 * Regression guard for the SB3 Asset Downloader engine and page wiring.
 *
 * Run: node build/check/assets-invariants.mjs
 *
 * Builds a synthetic project in memory and checks asset collection order
 * (stage costumes are backdrops, costumes before sounds per target,
 * unreferenced .sb3 files appended), editor-name ZIP paths with
 * sanitisation and case-insensitive de-duplication, flat vs grouped
 * layouts, the Scratch CDN fetch list, end-to-end ZIP building, project
 * ID parsing, and the EN/JA page markup. No network access is needed.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
const JSZip = require(path.join(root, "docs", "assets", "jszip.min.js"));
globalThis.JSZip = JSZip;
const ASSETS = require(path.join(root, "docs", "assets", "assets.js"));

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
  return {
    targets: [
      {
        isStage: true,
        name: "Stage",
        costumes: [
          { name: "backdrop1", assetId: "aaa111", md5ext: "aaa111.svg", dataFormat: "svg" },
          { name: "背景 2", assetId: "bbb222", md5ext: "bbb222.png", dataFormat: "png" }
        ],
        sounds: [
          { name: "背景音", assetId: "ccc333", md5ext: "ccc333.mp3", dataFormat: "mp3" }
        ]
      },
      {
        isStage: false,
        name: "にゃんこ",
        costumes: [
          { name: "costume1", assetId: "ddd444", md5ext: "ddd444.svg", dataFormat: "svg" },
          // Same editor name as above, different format: distinct file name.
          { name: "costume1", assetId: "eee555", md5ext: "eee555.png", dataFormat: "png" },
          // Same editor name and format as the first: needs a (2) suffix.
          { name: "costume1", assetId: "lll222", md5ext: "lll222.svg", dataFormat: "svg" },
          // Only the case differs from "costume1", but the format differs too.
          { name: "Costume1", assetId: "fff666", md5ext: "fff666.gif", dataFormat: "gif" },
          // Illegal path characters in the editor name.
          { name: "a/b:c", assetId: "ggg777", md5ext: "ggg777.jpg", dataFormat: "jpg" },
          // Shared asset (same md5ext as the backdrop) under another name.
          { name: "shared", assetId: "aaa111", md5ext: "aaa111.svg", dataFormat: "svg" },
          // Missing from the synthetic archive below.
          { name: "ghost", assetId: "hhh888", md5ext: "hhh888.png", dataFormat: "png" }
        ],
        sounds: [
          { name: "meow.wav", assetId: "iii999", md5ext: "iii999.wav", dataFormat: "wav" },
          { name: "", assetId: "jjj000", md5ext: "jjj000", dataFormat: "mp3" },
          { name: "CON", assetId: "kkk111", md5ext: "kkk111.jpeg", dataFormat: "jpeg" }
        ]
      }
    ],
    meta: { semver: "3.0.0" },
    extensions: []
  };
}

// Files that would be inside the synthetic .sb3 (ghost.png absent on
// purpose, plus one orphan file nothing references).
const ENTRY_NAMES = [
  "project.json",
  "aaa111.svg", "bbb222.png", "ccc333.mp3",
  "ddd444.svg", "eee555.png", "lll222.svg", "fff666.gif", "ggg777.jpg",
  "iii999.wav", "jjj000.mp3", "kkk111.jpeg",
  "orphan.png"
];
const BYTES = new Map(ENTRY_NAMES.map((name) => [
  name.toLowerCase(),
  new TextEncoder().encode("bytes-of-" + name)
]));

const project = syntheticProject();
const assets = ASSETS.collectAssets(project, ENTRY_NAMES);

// --- collection ---------------------------------------------------------------
equal(assets.map((a) => a.type),
  ["backdrop", "backdrop", "sound",
   "costume", "costume", "costume", "costume", "costume", "costume", "costume",
   "sound", "sound", "sound", "file"],
  "costumes/backdrops then sounds per target, orphan file last");
equal(assets.map((a) => a.sprite).slice(0, 3), ["Stage", "Stage", "Stage"],
  "stage assets belong to the Stage target");
equal(assets[3].sprite, "にゃんこ", "sprite names are the editor names");
equal(assets.filter((a) => a.type === "backdrop").length, 2, "stage costumes are backdrops");
equal(assets.filter((a) => !a.present).map((a) => a.name), ["ghost"],
  "only the asset absent from the archive is marked not-present");
equal(assets[assets.length - 1].md5ext, "orphan.png", "unreferenced file is collected");
equal(assets[10].ext, "wav", "extension comes from md5ext");
equal(assets[11].ext, "mp3", "extension falls back to dataFormat when md5ext has none");
equal(assets[11].md5ext, "jjj000.mp3", "extension-less md5ext is rebuilt from assetId + dataFormat");
equal(assets[12].ext, "jpeg", "md5ext extension wins over dataFormat");
equal(ASSETS.assetExt({ md5ext: "", dataFormat: "jpeg" }), "jpg",
  "jpeg dataFormat canonicalises to jpg");
equal(ASSETS.uniqueMd5exts(assets).filter((m) => m === "aaa111.svg").length, 1,
  "shared assets appear once in the fetch list");

// --- remote (bare project.json) collection --------------------------------------
const remoteAssets = ASSETS.collectAssets(project, null);
check(remoteAssets.every((a) => a.present === null),
  "without entry list, presence is undecided (CDN decides)");
check(!remoteAssets.some((a) => a.type === "file"),
  "without entry list there are no orphan files");

// --- export names: grouped by sprite --------------------------------------------
const grouped = ASSETS.assignExportNames(assets, { groupBySprite: true });
equal(grouped.map((a) => a.path), [
  "Stage/backdrop1.svg",
  "Stage/背景 2.png",
  "Stage/背景音.mp3",
  "にゃんこ/costume1.svg",
  "にゃんこ/costume1.png",
  "にゃんこ/costume1 (2).svg",
  "にゃんこ/Costume1.gif",
  "にゃんこ/a_b_c.jpg",
  "にゃんこ/shared.svg",
  "にゃんこ/ghost.png",
  "にゃんこ/meow.wav",
  "にゃんこ/sound.mp3",
  "にゃんこ/CON_.jpeg",
  "_unreferenced/orphan.png"
], "grouped paths use editor names, sanitised and de-duplicated");

// --- export names: flat -----------------------------------------------------------
const flat = ASSETS.assignExportNames(assets, { groupBySprite: false });
equal(flat.map((a) => a.path), [
  "backdrop1.svg",
  "背景 2.png",
  "背景音.mp3",
  "costume1.svg",
  "costume1.png",
  "costume1 (2).svg",
  "Costume1.gif",
  "a_b_c.jpg",
  "shared.svg",
  "ghost.png",
  "meow.wav",
  "sound.mp3",
  "CON_.jpeg",
  "orphan.png"
], "flat paths are bare file names");
check(new Set(flat.map((a) => a.path.toLowerCase())).size === flat.length,
  "flat names are unique case-insensitively");

// --- building the ZIP --------------------------------------------------------------
const built = await ASSETS.buildZip(grouped, (asset) => BYTES.get(asset.md5ext.toLowerCase()) || null, JSZip);
equal([built.included, built.missing, built.total], [13, 1, 14],
  "zip build includes every resolvable asset and skips the missing one");
const outZip = await JSZip.loadAsync(built.buffer);
const outNames = Object.keys(outZip.files).filter((n) => !outZip.files[n].dir);
equal(outNames.sort(), grouped.filter((a) => a.name !== "ghost").map((a) => a.path).sort(),
  "zip entries match the grouped export paths");
equal(await outZip.file("にゃんこ/costume1.svg").async("string"), "bytes-of-ddd444.svg",
  "zip entry contents come from the referenced asset");
equal(await outZip.file("_unreferenced/orphan.png").async("string"), "bytes-of-orphan.png",
  "orphan file lands in _unreferenced/");

// --- project ID parsing ---------------------------------------------------------------
equal(ASSETS.parseProjectId("123456789"), "123456789", "bare numeric ID");
equal(ASSETS.parseProjectId("https://scratch.mit.edu/projects/987654321/editor"), "987654321",
  "Scratch project URL");
equal(ASSETS.parseProjectId("https://scratch.mit.edu/projects/987654321/"), "987654321",
  "Scratch project URL with trailing slash");
equal(ASSETS.parseProjectId("https://turbowarp.org/555666777/editor"), "555666777", "TurboWarp URL");
equal(ASSETS.parseProjectId("  https://turbowarp.xyz/projects/42 "), "42", "TurboWarp .xyz URL, trimmed");
equal(ASSETS.parseProjectId("hello"), "", "non-numeric text yields no ID");
equal(ASSETS.parseProjectId(""), "", "empty input yields no ID");

// --- sanitisation -----------------------------------------------------------------------
equal(ASSETS.sanitizeComponent("  spots / and:stars*  ", "x"), "spots _ and_stars_",
  "path-hostile characters become underscores, edges trimmed");
equal(ASSETS.sanitizeComponent("", "fallback"), "fallback", "empty name uses the fallback");
equal(ASSETS.sanitizeComponent("CON", "x"), "CON_", "Windows reserved device names are escaped");

// --- page wiring -------------------------------------------------------------------------
for (const rel of ["docs/assets/index.html", "docs/assets/ja/index.html"]) {
  const html = fs.readFileSync(path.join(root, rel), "utf8");
  for (const marker of [
    'id="dropzone"', 'id="fileInput"', 'id="projectId"', 'id="fetchBtn"',
    'id="downloadZipBtn"', 'id="optCostumes"',
    'id="optSounds"', 'id="layoutSprite"', 'id="layoutFlat"',
    "jszip.min.js", "assets.js", "app.js"
  ]) {
    check(html.includes(marker), `${rel} contains ${marker}`);
  }
  // The per-asset list table was removed: no asset listing is rendered.
  check(!html.includes('id="assetsTbody"'), `${rel} has no asset list table body`);
  check(!html.includes("assets-table"), `${rel} has no asset list table`);
  check(!html.includes('id="report"'), `${rel} has no asset list report section`);
}
const appJs = fs.readFileSync(path.join(root, "docs", "assets", "app.js"), "utf8");
check(!appJs.includes("assetsTbody"), "app.js does not render an asset list");
for (const marker of ["assets.scratch.mit.edu", "projects.scratch.mit.edu", "buildZip", "collectAssets"]) {
  check(appJs.includes(marker) || marker === "collectAssets" && appJs.includes("ENGINE.collectAssets"),
    `app.js wires ${marker}`);
}

console.log(`assets-invariants: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
