/* Replacement for the "prettier" package inside the browser bundle.
 *
 * sb-edit formats its generated files with prettier.format(code, { filepath }).
 * In a browser bundle, prettier resolves to its standalone build, which ships
 * no parsers: formatting index.html (or any non-JS file) throws
 * "Couldn't resolve parser". This shim registers the Babel parser for JS
 * files and leaves other files (index.html, which the Text Converter
 * discards anyway) untouched. If formatting a JS file ever fails, the raw
 * generated code is returned instead of aborting the conversion.
 */
import * as standalone from "prettier/standalone";
import * as babelPlugin from "prettier/parser-babel";

const plugin = babelPlugin.default || babelPlugin;

export function format(code, options = {}) {
  const filepath = String(options.filepath || "");
  if (!/\.(js|mjs|cjs)$/i.test(filepath)) return code;
  try {
    return standalone.format(code, {
      parser: "babel",
      plugins: [plugin],
      printWidth: options.printWidth || 100,
    });
  } catch (_) {
    return code;
  }
}

export default { format };
