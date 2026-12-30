# Vendored libraries

`docs/text/vendor/` holds the prebuilt browser bundle produced by
`build/text/`. It is a plain IIFE script loaded only when a conversion
starts (in a Web Worker when available).

| File | Global | Source | License |
| --- | --- | --- | --- |
| `sb-edit.js` | `SB3_LEOPARD` | [sb-edit](https://github.com/leopard-js/sb-edit) @ `956db13a45db7c3bb9e4c28307cdc3b40cd2074b` (the compiler of the [Leopard](https://github.com/leopard-js/leopard) project), with its bundled dependencies [Prettier](https://github.com/prettier/prettier) 2.8.8 and [JSZip](https://stuk.github.io/jszip/) 3.10.2 | MIT (all three; JSZip is dual-licensed MIT/GPLv3 and is used here under the MIT license) |

Local build-time adjustments (see `build/text/build.mjs`): Prettier is
routed through a shim registering its Babel parser, and sb-edit's
recursive block-chain walk is rewritten as an equivalent iterative loop
so very long scripts do not overflow the browser call stack.

The Leopard runtime library itself is not bundled; generated code refers
to it by URL, and only runs it if a user chooses to execute the output.
Leopard is MIT-licensed (Copyright (c) 2020, Josh Pullen; Copyright
(c) 2020, adroitwhiz; Copyright (c) 2020, Quasar Nebula).

## sb-edit copyright notice

```text
Copyright (c) Josh Pullen <hello@joshuapullen.com>
Copyright (c) Quasar Nebula <qznebula@protonmail.com>
Copyright (c) adroitwhiz <adroitwhiz@protonmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Prettier copyright notice

Prettier is MIT-licensed:

```text
Copyright © James Long and contributors
```

The MIT license terms are the same as the sb-edit notice above
(permission with copyright/permission notices included, software
provided "as is" without warranty). See `LICENSE` in the Prettier
distribution for its full text.

## JSZip copyright notice

JSZip is dual-licensed under the MIT license or GPLv3, at the user's
choice. This project uses it under the MIT license:

```text
Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso
```

The MIT license terms are the same as the sb-edit notice above. See
`LICENSE.markdown` in the JSZip distribution for its full text.
