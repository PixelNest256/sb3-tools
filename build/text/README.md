# SB3 Text Converter vendor build

Generates `docs/text/vendor/sb-edit.js`, the browser bundle of
[sb-edit](https://github.com/leopard-js/sb-edit) — the Leopard project's
Scratch → JavaScript compiler — used by the SB3 Text Converter
(`docs/text/`).

```sh
cd build/text
npm install
node build.mjs
```

Notes:

- `sb-edit` is pinned to a git commit in `package.json` (the latest npm
  release, 0.14.0, crashes on some projects that master converts).
  `npm install` runs sb-edit's `prepare` script, which compiles its
  TypeScript sources.
- `src/prettier-shim.mjs` replaces the `prettier` package inside the
  bundle: sb-edit formats generated files with Prettier, but the browser
  (standalone) build ships no parsers, so the shim registers the Babel
  parser for JS files.
- `build.mjs` also rewrites sb-edit's recursive `blockWithNext()` (which
  walks a script's block chain) into an equivalent iterative loop: the
  recursive version overflows the browser call stack on scripts with a
  few thousand chained blocks. The replacement is asserted against the
  pinned sb-edit sources, so the build fails loudly if upstream changes
  that function.
- The generated bundle is committed; a normal checkout does not need to
  rebuild it. Attributions are in `docs/text/vendor/LICENSE.md`.
