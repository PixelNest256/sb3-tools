/* Browser entry for the vendored sb-edit bundle.
 *
 * sb-edit is the Leopard project's Scratch -> JavaScript compiler
 * (https://github.com/leopard-js/leopard#2-sb-edit-a-compiler...).
 * The npm-published sb-edit 0.14.0 crashes on some projects that the
 * current master converts, so the dependency is pinned to a git commit
 * (see package.json). Only `Project` is exposed: the Text Converter uses
 * Project.fromSb3JSON() + project.toLeopard() and discards the asset
 * bytes, so costumes and sounds are never decoded.
 */
import { Project } from "sb-edit";

globalThis.SB3_LEOPARD = { Project };
