/* Vendor the sb-edit (Leopard Scratch -> JavaScript compiler) browser bundle
 * into docs/text/vendor/sb-edit.js as a plain IIFE script.
 *
 *   cd build/text
 *   npm install
 *   node build.mjs
 *
 * Requires network access for `npm install` (sb-edit is pinned to a git
 * commit in package.json; its `prepare` script builds the TypeScript).
 * The generated file is committed, so a normal checkout does not need to
 * run this.
 */
import { build } from "esbuild";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, "..", "..", "docs", "text", "vendor");
const shim = path.join(here, "src", "prettier-shim.mjs");
mkdirSync(outDir, { recursive: true });

// sb-edit imports "prettier" and calls prettier.format(). The browser build
// of prettier is its standalone bundle without parsers, so route the bare
// "prettier" specifier to a shim that registers the Babel parser.
const prettierShim = {
  name: "prettier-shim",
  setup(b) {
    b.onResolve({ filter: /^prettier$/ }, () => ({ path: shim }));
  },
};

// sb-edit's blockWithNext() walks a script's block chain recursively, so a
// script with a few thousand chained blocks overflows the browser's call
// stack ("Maximum call stack size exceeded") even though Node converts it.
// Replace that one function with an equivalent iterative loop at bundle
// time. The match is exact and asserted: if the pinned sb-edit changes,
// the build fails here instead of silently shipping an unpatched bundle.
const blockWithNextOriginal = `    function blockWithNext(blockId, parentId) {
        var _a;
        var sb3Block = blocks[blockId];
        var block = new Block_1.BlockBase({
            opcode: sb3Block.opcode,
            inputs: getBlockInputs(sb3Block, blockId),
            id: blockId,
            parent: parentId,
            next: (_a = sb3Block.next) !== null && _a !== void 0 ? _a : undefined
        });
        var next = [];
        if (typeof sb3Block.next === "string") {
            next = blockWithNext(sb3Block.next, blockId);
        }
        return __spreadArray([block], next, true);
    }`;
const blockWithNextIterative = `    function blockWithNext(blockId, parentId) {
        var _a;
        var result = [];
        var currentId = blockId;
        var currentParent = parentId;
        while (typeof currentId === "string") {
            var sb3Block = blocks[currentId];
            var block = new Block_1.BlockBase({
                opcode: sb3Block.opcode,
                inputs: getBlockInputs(sb3Block, currentId),
                id: currentId,
                parent: currentParent,
                next: (_a = sb3Block.next) !== null && _a !== void 0 ? _a : undefined
            });
            result.push(block);
            currentParent = currentId;
            currentId = sb3Block.next;
        }
        return result;
    }`;
const iterativeChainPatch = {
  name: "sb-edit-iterative-chain",
  setup(b) {
    b.onLoad(
      { filter: /sb-edit[/\\]lib[/\\]io[/\\]sb3[/\\]fromSb3\.js$/ },
      (args) => {
        const code = readFileSync(args.path, "utf8");
        if (!code.includes(blockWithNextOriginal)) {
          throw new Error(
            "sb-edit: blockWithNext snippet not found in fromSb3.js — " +
              "upstream changed; update the patch in build/text/build.mjs"
          );
        }
        return {
          contents: code.replace(blockWithNextOriginal, blockWithNextIterative),
          loader: "js",
        };
      }
    );
  },
};

console.log("bundling:");
await build({
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  legalComments: "none",
  define: { "import.meta.url": '"https://localhost/"' },
  entryPoints: [path.join(here, "src", "entry.mjs")],
  outfile: path.join(outDir, "sb-edit.js"),
  plugins: [prettierShim, iterativeChainPatch],
});
console.log(
  `  sb-edit.js ${(statSync(path.join(outDir, "sb-edit.js")).size / 1024).toFixed(1)} KB`
);
console.log("done ->", outDir);
