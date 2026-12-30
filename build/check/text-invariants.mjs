/*
 * Regression guard for the SB3 Text Converter.
 *
 * Run: node build/check/text-invariants.mjs
 *
 * Loads the vendored sb-edit bundle and the shared converter exactly as
 * the page/worker do, then converts synthetic projects and the minimal
 * .sb3 fixtures in this directory. No network access is needed.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
globalThis.JSZip = require(path.join(root, "docs", "text", "jszip.min.js"));
vm.runInThisContext(
  fs.readFileSync(path.join(root, "docs", "text", "vendor", "sb-edit.js"), "utf8"),
  { filename: "sb-edit.js" }
);
const SB3TEXT = require(path.join(root, "docs", "text", "converter.js"));

let failures = 0;
let checks = 0;
function check(ok, message) {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.error("FAIL: " + message);
}
function includes(text, needle, message) {
  check(text.includes(needle), message + " (missing " + JSON.stringify(needle) + ")");
}

// A minimal but complete-enough project: stage + one sprite saying hello.
// Deliberately omits some fields sb-edit assumes (block inputs, sprite
// position) — normalization must fill them in.
function syntheticProjectJson() {
  return JSON.stringify({
    targets: [
      {
        isStage: true,
        name: "Stage",
        variables: {
          v1: ["score", 0, false],
          v2: ["long", "A".repeat(150) + "MIDDLE".repeat(200) + "Z".repeat(150)],
          v3: ["medium", "M".repeat(240)]
        },
        lists: {},
        broadcasts: {},
        blocks: {
          a: { opcode: "event_whenflagclicked", next: "b", topLevel: true, x: 0, y: 0 },
          b: {
            opcode: "looks_say",
            next: "s1",
            parent: "a",
            inputs: { MESSAGE: [1, [10, "hello from synthetic"]] }
          },
          s1: {
            opcode: "data_setvariableto",
            parent: "b",
            inputs: { VALUE: [1, [10, "S".repeat(200) + "MID".repeat(100) + "E".repeat(200)]] },
            fields: { VARIABLE: ["score", "v1"] }
          }
        },
        costumes: [
          { name: "backdrop1", assetId: "abc", dataFormat: "svg", md5ext: "abc.svg", rotationCenterX: 240, rotationCenterY: 180 }
        ],
        sounds: [{ name: "pop", assetId: "def", dataFormat: "wav", md5ext: "def.wav" }],
        currentCostume: 0,
        volume: 100,
        layerOrder: 0,
        tempo: 60
      },
      {
        isStage: false,
        name: "Cat",
        variables: {},
        lists: {
          l1: ["items", ["one", "two", "L".repeat(400)]],
          l2: ["numbers", Array.from({ length: 150 }, (_, i) => "item" + i)]
        },
        broadcasts: {},
        blocks: {
          c: { opcode: "event_whenflagclicked", next: "d", topLevel: true, x: 10, y: 10 },
          d: {
            opcode: "motion_movesteps",
            parent: "c",
            inputs: { STEPS: [1, [4, "10"]] }
          }
        },
        costumes: [
          { name: "costume1", assetId: "ghi", dataFormat: "svg", md5ext: "ghi.svg", rotationCenterX: 47, rotationCenterY: 55 }
        ],
        sounds: [],
        currentCostume: 0,
        volume: 80,
        layerOrder: 1,
        visible: true,
        rotationStyle: "all around"
        // x/y/size/direction intentionally missing
      }
    ],
    // Visible monitors keep these stores alive in sb-edit's output
    // (unused invisible variables/lists are dropped by the converter).
    monitors: [
      { id: "v1", mode: "default", opcode: "data_variable", params: { VARIABLE: "score" }, spriteName: "Stage", value: 0, width: null, height: null, x: 0, y: 0, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true },
      { id: "v2", mode: "default", opcode: "data_variable", params: { VARIABLE: "long" }, spriteName: "Stage", value: "", width: null, height: null, x: 0, y: 40, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true },
      { id: "v3", mode: "default", opcode: "data_variable", params: { VARIABLE: "medium" }, spriteName: "Stage", value: "", width: null, height: null, x: 0, y: 80, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true },
      { id: "l1", mode: "list", opcode: "data_listcontents", params: { LIST: "items" }, spriteName: "Cat", value: [], width: 100, height: 100, x: 0, y: 0, visible: true },
      { id: "l2", mode: "list", opcode: "data_listcontents", params: { LIST: "numbers" }, spriteName: "Cat", value: [], width: 100, height: 100, x: 0, y: 120, visible: true }
    ],
    extensions: [],
    meta: { semver: "3.0.0", vm: "1.0.0", agent: "synthetic" }
  });
}

{
  const phases = [];
  const { markdown, stats } = await SB3TEXT.convert(
    {
      projectJsonText: syntheticProjectJson(),
      meta: { title: "Synthetic", sourceType: "scratch", id: "123", sourceUrl: "https://scratch.mit.edu/projects/123/" }
    },
    (phase) => phases.push(phase)
  );

  check(JSON.stringify(phases) === JSON.stringify(["parse", "convert", "format", "render"]),
    "conversion reports parse/convert/format/render phases");
  includes(markdown, "# Synthetic\n", "markdown starts with the project title");
  includes(markdown, "Scratch project #123", "markdown records the Scratch source");
  includes(markdown, "| Stage (stage) |", "targets table lists the stage");
  includes(markdown, "| Cat |", "targets table lists the sprite");
  includes(markdown, "## Stage (1 script)", "stage section heading counts scripts");
  includes(markdown, "## Cat (1 script)", "sprite section heading counts scripts");
  includes(markdown, '- Costumes (1): `backdrop1`.svg', "costume inventory is listed");
  includes(markdown, '- Lists: `items` (3 items)', "list inventory is listed");
  includes(markdown, "this.say(\"hello from synthetic\")", "say block became a Leopard call");
  includes(markdown, "this.move(10)", "move block became a Leopard call");
  check(!markdown.includes("unpkg.com"), "Leopard runtime import URLs are stripped");
  check(!markdown.includes("export default class"), "export default is stripped from classes");
  includes(markdown, "class Cat extends Sprite", "sprite class is kept");
  check(markdown.startsWith("#") && markdown.endsWith("\n"), "markdown is a single document ending with a newline");

  check(stats.targets === 2 && stats.sprites === 1, "stats count targets");
  check(stats.blocks === 5 && stats.scripts === 2, "stats count blocks and scripts");
  check(stats.costumes === 2 && stats.sounds === 1, "stats count costumes and sounds");
  check(stats.variables === 3 && stats.lists === 2, "stats count variables and lists");

  // Long variable/list strings: first+last 100 chars kept, middle dropped,
  // and the Markdown says the document is a rendering for understanding.
  includes(markdown, "read-only rendering prepared for understanding",
    "markdown states it is processed for understanding only");
  includes(markdown, "- Long strings shortened: 3 string(s) in variables, lists and blocks over 250 characters",
    "markdown reports the shortened strings");
  includes(markdown, "A".repeat(100) + "…[middle omitted: 1300 chars]…",
    "long variable keeps its first 100 characters");
  includes(markdown, "…[middle omitted: 1300 chars]…" + "Z".repeat(100),
    "long variable keeps its last 100 characters");
  check(!markdown.includes("MIDDLE".repeat(20)), "middle of a long variable is omitted");
  includes(markdown, "M".repeat(240), "strings at most 250 characters stay intact");
  check(stats.truncatedStrings === 3, "stats count shortened strings");

  // A long literal assigned to a variable inside a script is shortened too.
  includes(markdown,
    '"' + "S".repeat(100) + "…[middle omitted: 500 chars]…" + "E".repeat(100) + '"',
    "long literal assigned to a variable keeps first/last 100 chars");
  check(!markdown.includes("MID".repeat(20)),
    "middle of a long block literal is omitted");
  check(stats.truncatedSavedChars > 1000, "stats count removed characters");

  // Long lists: first and last 50 items kept, middle replaced by a marker.
  includes(markdown, "- Long lists shortened: 1 list(s) over 100 items",
    "markdown reports the shortened lists");
  includes(markdown, "…[middle omitted: 50 items]…",
    "list marker records how many items were omitted");
  includes(markdown, '"item0"', "long list keeps its first item");
  includes(markdown, '"item49"', "long list keeps its 50th item");
  includes(markdown, '"item100"', "long list keeps its 101st item");
  includes(markdown, '"item149"', "long list keeps its last item");
  check(!markdown.includes('"item75"'), "middle items of a long list are omitted");
  includes(markdown, "`numbers` (150 items, middle omitted: first/last 50 shown)",
    "list inventory keeps the original count and notes the omission");
  check(stats.truncatedLists === 1 && stats.truncatedListItems === 50,
    "stats count shortened lists and omitted items");
  check(stats.markdownChars === markdown.length && stats.markdownLines > 10,
    "stats describe the generated markdown");
}

// Shortening must not split a surrogate pair at the keep boundaries.
{
  const value = "a".repeat(99) + "\u{1F600}" + "b".repeat(200) +
    "c".repeat(99) + "\u{1F600}" + "d".repeat(120);
  const { markdown, stats } = await SB3TEXT.convert({
    projectJsonText: JSON.stringify({
      targets: [{
        isStage: true, name: "Stage",
        variables: { v1: ["emoji", value] }, lists: {}, broadcasts: {},
        blocks: {
          a: { opcode: "event_whenflagclicked", next: null, topLevel: true, x: 0, y: 0, inputs: {}, fields: {} }
        },
        costumes: [], sounds: [], currentCostume: 0, volume: 100, layerOrder: 0, tempo: 60
      }],
      meta: { semver: "3.0.0", vm: "1.0.0", agent: "synthetic" }
    }),
    meta: { title: "Emoji bounds" }
  });
  check(stats.truncatedStrings === 1, "emoji-boundary long string is shortened");
  check(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(markdown),
    "shortening leaves no lone surrogates");
}

// A ``` sequence inside generated code must not break the fence.
{
  const { markdown } = await SB3TEXT.convert({
    projectJsonText: JSON.stringify({
      targets: [{
        isStage: true, name: "Stage", variables: {}, lists: {}, broadcasts: {},
        blocks: {
          a: { opcode: "event_whenflagclicked", next: "b", topLevel: true, x: 0, y: 0, inputs: {}, fields: {} },
          b: {
            opcode: "looks_say", parent: "a", inputs: { MESSAGE: [1, [10, "has ``` fences"]] }, fields: {}
          }
        },
        costumes: [], sounds: [], currentCostume: 0, volume: 100, layerOrder: 0, tempo: 60
      }],
      meta: { semver: "3.0.0", vm: "1.0.0", agent: "synthetic" }
    }),
    meta: { title: "Fences" }
  });
  check(markdown.includes("````js"), "code fence grows past backticks in the code");
  check(markdown.includes("has ``` fences"), "backtick-carrying string survives conversion");
}

// A few thousand chained blocks in one script: sb-edit's original
// recursive chain walk overflows the browser call stack here; the
// vendored bundle carries the iterative rewrite (see build/text/build.mjs).
{
  const blocks = {
    a0: { opcode: "event_whenflagclicked", next: "b0", parent: null, topLevel: true, x: 0, y: 0 }
  };
  const count = 4000;
  for (let i = 0; i < count; i++) {
    blocks["b" + i] = {
      opcode: "looks_say",
      next: i + 1 < count ? "b" + (i + 1) : null,
      parent: i === 0 ? "a0" : "b" + (i - 1),
      inputs: { MESSAGE: [1, [10, "message " + i]] }
    };
  }
  const projectJson = JSON.stringify({
    targets: [{
      isStage: true, name: "Stage", variables: {}, lists: {}, broadcasts: {},
      blocks, costumes: [], sounds: [], currentCostume: 0, volume: 100,
      layerOrder: 0, tempo: 60, visible: true, rotationStyle: "all around"
    }],
    meta: { semver: "3.0.0", vm: "1.0.0", agent: "synthetic" }
  });
  const { markdown, stats } = await SB3TEXT.convert({
    projectJsonText: projectJson,
    meta: { title: "Long chain" }
  });
  check(stats.blocks === count + 1 && stats.scripts === 1,
    "a 4000-block chain converts (iterative block walk)");
  includes(markdown, 'this.say("message 3999")', "long chain reaches the last block");
}

// Minimal real fixtures in this directory (missing fields on purpose there).
const fixtures = fs.readdirSync(here).filter((name) => name.endsWith(".sb3")).sort();
check(fixtures.length >= 1, "at least one .sb3 fixture is present");
for (const fixture of fixtures) {
  const buffer = fs.readFileSync(path.join(here, fixture));
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  try {
    const { markdown, stats } = await SB3TEXT.convert({
      buffer: arrayBuffer,
      meta: { title: fixture.replace(/\.sb3$/, ""), fileName: fixture, sourceType: "file" }
    });
    check(markdown.includes("```js") || stats.scripts === 0,
      fixture + " converts without crashing");
    check(!markdown.includes("unpkg.com"), fixture + " has no runtime import URLs");
  } catch (error) {
    check(false, fixture + " converts without crashing (threw: " + (error && error.message) + ")");
  }
}

// Error shapes the page relies on for localized messages.
{
  let code = "";
  try {
    await SB3TEXT.convert({ projectJsonText: "{nope", meta: {} });
  } catch (error) {
    code = error.code || "";
  }
  check(code === "badProject", "broken JSON reports code badProject");

  code = "";
  try {
    const zip = new JSZip();
    zip.file("readme.txt", "not a project");
    const buffer = await zip.generateAsync({ type: "arraybuffer" });
    await SB3TEXT.convert({ buffer, meta: {} });
  } catch (error) {
    code = error.code || "";
  }
  check(code === "noProject", "archive without project.json reports code noProject");
}

// Stripper: handles both formatted (multiline) and raw (single-line) imports.
{
  const formatted = 'import {\n  Sprite,\n} from "https://unpkg.com/leopard@^1/dist/index.esm.js";\n\nexport default class Cat extends Sprite {}';
  const stripped = SB3TEXT.stripTargetCode(formatted);
  check(!stripped.includes("import"), "multiline import is stripped");
  check(stripped.startsWith("class Cat extends Sprite"), "class declaration is kept");
  const raw = "import { Sprite } from 'https://unpkg.com/leopard@^1/dist/index.esm.js';\nexport default class Cat extends Sprite {}";
  check(SB3TEXT.stripTargetCode(raw).startsWith("class Cat"), "single-line import is stripped");
}

if (failures) {
  console.error(failures + " of " + checks + " checks failed");
  process.exit(1);
}
console.log("ok — " + checks + " text converter checks passed");
