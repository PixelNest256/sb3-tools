/* SB3 Text Converter — conversion engine (shared by the page and the worker).
 *
 * Converts a Scratch/TurboWarp project (.sb3 archive or bare project.json)
 * to a single Markdown document meant to be read by an LLM: the block code
 * is translated to JavaScript with sb-edit, the compiler of the Leopard
 * project (https://github.com/leopard-js/leopard), and each target's class
 * is embedded in a fenced code block with a short inventory of its assets.
 *
 * Dependencies (globals):
 *   JSZip         — to read project.json out of an .sb3 archive
 *   SB3_LEOPARD   — { Project } from vendor/sb-edit.js (lazy-loaded)
 *
 * Asset bytes are never read: sb-edit's getAsset hook returns undefined,
 * because toLeopard() only needs asset names and formats. That keeps
 * media-heavy projects fast, and lets bare project.json input (what the
 * Scratch project endpoint returns) convert too.
 *
 * Very long strings stored in variables/lists (embedded SVG/text data is
 * the usual culprit) and long string literals in blocks (for example a
 * huge literal assigned to a variable) are shortened to their first and
 * last 100 characters before conversion, and lists with over 100 items
 * keep only their first and last 50 items, so one huge literal or list
 * cannot dominate the document. The Markdown states that this was done:
 * the result is a read-only rendering for understanding, not a
 * reconstruction of the project.
 */
(function (global) {
  "use strict";

  var VERSION = "1.0";
  var COMMENT_LIMIT = 600;
  // Strings longer than this in variable/list values keep only this many
  // leading and trailing characters (plus an omission marker). 250 keeps
  // the shortened form (100 + marker + 100) always shorter than the input.
  var LONG_STRING_THRESHOLD = 250;
  var LONG_STRING_KEEP = 100;
  // Lists with more items than this keep only this many leading and
  // trailing items, with a marker element where the middle was omitted.
  var LONG_LIST_THRESHOLD = 100;
  var LONG_LIST_KEEP = 50;

  function codedError(code, detail) {
    var error = new Error(detail || code);
    error.code = code;
    return error;
  }

  // ---------------------------------------------------------------- helpers

  function isObject(value) {
    return value !== null && typeof value === "object";
  }

  function text(value) {
    return value == null ? "" : String(value);
  }

  function inlineCode(value) {
    return text(value).replace(/[\r\n]+/g, " ").replace(/`/g, "'");
  }

  function tableCell(value) {
    return text(value).replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
  }

  function countLines(value) {
    var count = 1;
    for (var i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) === 10) count += 1;
    }
    return value.length ? count : 0;
  }

  function fenceFor(code) {
    var longest = 0;
    var run = 0;
    for (var i = 0; i < code.length; i++) {
      if (code.charCodeAt(i) === 96) {
        run += 1;
        if (run > longest) longest = run;
      } else {
        run = 0;
      }
    }
    return new Array(Math.max(3, longest + 1) + 1).join("`");
  }

  // ------------------------------------------------------------ normalization

  /* Real Scratch/TurboWarp exports always carry full target and block
   * records, but minimal or hand-made projects may omit fields (inputs,
   * sprite position, ...). sb-edit assumes them, so fill in the same
   * defaults the editors use. Present values are never overwritten. */
  function normalizeProject(json) {
    var targets = Array.isArray(json.targets) ? json.targets : [];
    targets.forEach(function (target, index) {
      if (!isObject(target)) return;
      if (!isObject(target.variables)) target.variables = {};
      if (!isObject(target.lists)) target.lists = {};
      if (!isObject(target.blocks)) target.blocks = {};
      if (!Array.isArray(target.costumes)) target.costumes = [];
      if (!Array.isArray(target.sounds)) target.sounds = [];
      if (target.volume == null) target.volume = 100;
      if (target.layerOrder == null) target.layerOrder = index;
      if (target.visible == null) target.visible = true;
      if (!target.rotationStyle) target.rotationStyle = "all around";
      if (target.currentCostume == null) target.currentCostume = 0;
      if (!target.isStage) {
        if (target.x == null) target.x = 0;
        if (target.y == null) target.y = 0;
        if (target.size == null) target.size = 100;
        if (target.direction == null) target.direction = 90;
      }
      Object.keys(target.blocks).forEach(function (id) {
        var block = target.blocks[id];
        if (!isObject(block)) return;
        if (!isObject(block.inputs)) block.inputs = {};
        if (!isObject(block.fields)) block.fields = {};
      });
    });
    var stage = targets.find(function (t) { return t && t.isStage; });
    if (stage && stage.tempo == null) stage.tempo = 60;
    return json;
  }

  // ------------------------------------------------------- long-string trim

  function headOf(value, count) {
    var head = value.slice(0, count);
    var last = head.charCodeAt(head.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1); // split surrogate pair
    return head;
  }

  function tailOf(value, count) {
    var tail = value.slice(value.length - count);
    var first = tail.charCodeAt(0);
    if (first >= 0xdc00 && first <= 0xdfff) tail = tail.slice(1); // split surrogate pair
    return tail;
  }

  function shortenLongString(value, tracker) {
    if (typeof value !== "string" || value.length <= LONG_STRING_THRESHOLD) {
      return value;
    }
    var head = headOf(value, LONG_STRING_KEEP);
    var tail = tailOf(value, LONG_STRING_KEEP);
    var omitted = value.length - head.length - tail.length;
    if (omitted <= 0) return value;
    var shortened = head + "…[middle omitted: " + omitted + " chars]…" + tail;
    tracker.count += 1;
    tracker.saved += value.length - shortened.length;
    return shortened;
  }

  function shortenValue(value, tracker) {
    if (typeof value === "string") return shortenLongString(value, tracker);
    if (Array.isArray(value)) {
      return value.map(function (item) { return shortenValue(item, tracker); });
    }
    if (isObject(value)) {
      var result = {};
      Object.keys(value).forEach(function (key) {
        result[key] = shortenValue(value[key], tracker);
      });
      return result;
    }
    return value;
  }

  /* Shorten long strings in variable and list *values* (names are left
   * alone), in block input/field literals (so a huge literal assigned to
   * a variable in a script is shortened too), and drop the middle of very
   * long lists. Returns a tracker { count, saved } for strings plus
   * listCount/listOmitted/listDetails for lists (listDetails keyed by
   * list ID, with original item counts). Block mutations are not touched:
   * their JSON-encoded strings must stay parseable for sb-edit. */
  function shortenStoreStrings(json) {
    var tracker = { count: 0, saved: 0, listCount: 0, listOmitted: 0, listDetails: {} };
    var targets = Array.isArray(json.targets) ? json.targets : [];
    targets.forEach(function (target) {
      if (!isObject(target)) return;
      ["variables", "lists"].forEach(function (kind) {
        var store = isObject(target[kind]) ? target[kind] : null;
        if (!store) return;
        Object.keys(store).forEach(function (id) {
          var entry = store[id];
          if (!Array.isArray(entry) || entry.length <= 1) return;
          entry[1] = shortenValue(entry[1], tracker);
          if (kind === "lists" && Array.isArray(entry[1]) &&
              entry[1].length > LONG_LIST_THRESHOLD) {
            var original = entry[1].length;
            var omitted = original - LONG_LIST_KEEP * 2;
            var marker = "…[middle omitted: " + omitted + " items]…";
            entry[1] = entry[1].slice(0, LONG_LIST_KEEP)
              .concat([marker], entry[1].slice(entry[1].length - LONG_LIST_KEEP));
            tracker.listCount += 1;
            tracker.listOmitted += omitted;
            tracker.listDetails[id] = { original: original, omitted: omitted };
          }
        });
      });
      var blocks = isObject(target.blocks) ? target.blocks : {};
      Object.keys(blocks).forEach(function (blockId) {
        var block = blocks[blockId];
        if (!isObject(block)) return;
        if (isObject(block.inputs)) {
          block.inputs = shortenValue(block.inputs, tracker);
        }
        if (isObject(block.fields)) {
          block.fields = shortenValue(block.fields, tracker);
        }
      });
    });
    return tracker;
  }

  // ------------------------------------------------------------------ counts

  function targetCounts(target) {
    var blocks = Object.keys(target.blocks || {});
    var scripts = blocks.filter(function (id) {
      var block = target.blocks[id];
      return block && block.topLevel && !block.shadow;
    }).length;
    return {
      blocks: blocks.length,
      scripts: scripts,
      costumes: (target.costumes || []).length,
      sounds: (target.sounds || []).length,
      variables: Object.keys(target.variables || {}).length,
      lists: Object.keys(target.lists || {}).length
    };
  }

  function targetOrder(json) {
    var targets = (json.targets || []).filter(isObject);
    var stage = targets.filter(function (t) { return t.isStage; })[0];
    var rest = targets.filter(function (t) { return !t.isStage; });
    var ordered = [];
    if (stage) ordered.push(stage);
    return ordered.concat(rest);
  }

  // -------------------------------------------------------------------- code

  /* sb-edit emits one JS file per target, starting with an import of the
   * Leopard runtime and an `export default class`. For a text document the
   * import is noise (and its unpkg URL is meaningless), so drop it and keep
   * the class itself. */
  function stripTargetCode(code) {
    var result = text(code);
    result = result.replace(
      /^\s*import\s*\{[\s\S]*?\}\s*from\s*["'][^"']*["'];?[ \t]*\r?\n?/,
      ""
    );
    result = result.replace(/export\s+default\s+class\s/, "class ");
    return result.trim();
  }

  function generatedTargetFiles(files) {
    return Object.keys(files || {}).filter(function (name) {
      return /\.js$/i.test(name) && name !== "index.js";
    });
  }

  // ---------------------------------------------------------------- markdown

  function sourceLines(meta) {
    var lines = [];
    if (!meta) return lines;
    if (meta.sourceType === "scratch" && meta.id) {
      lines.push("- Source: Scratch project #" + meta.id +
        (meta.sourceUrl ? " (" + meta.sourceUrl + ")" : ""));
    } else if (meta.fileName) {
      lines.push("- Source: local file `" + inlineCode(meta.fileName) + "` (.sb3)");
    }
    return lines;
  }

  function targetMetaLines(target) {
    var lines = [];
    var costumes = target.costumes || [];
    var current = costumes[target.currentCostume];
    if (target.isStage) {
      if (current) {
        lines.push("- Current backdrop: `" + inlineCode(current.name) +
          "` (costume " + (Number(target.currentCostume) + 1) + " of " + costumes.length + ")");
      }
    } else {
      lines.push("- Position: x=" + target.x + ", y=" + target.y +
        " · direction " + target.direction + " · size " + target.size +
        "% · rotation \"" + text(target.rotationStyle) + "\"" +
        (target.visible ? " · visible" : " · hidden") +
        (target.draggable ? " · draggable" : ""));
    }
    if (target.volume != null && Number(target.volume) !== 100) {
      lines.push("- Volume: " + target.volume + "%");
    }
    return lines;
  }

  function assetLines(target) {
    var lines = [];
    var costumes = target.costumes || [];
    if (costumes.length) {
      lines.push("- Costumes (" + costumes.length + "): " + costumes.map(function (c) {
        return "`" + inlineCode(c.name) + "`." + inlineCode(c.dataFormat || "?");
      }).join(", "));
    }
    var sounds = target.sounds || [];
    if (sounds.length) {
      lines.push("- Sounds (" + sounds.length + "): " + sounds.map(function (s) {
        return "`" + inlineCode(s.name) + "`." + inlineCode(s.dataFormat || "?");
      }).join(", "));
    }
    return lines;
  }

  function storeLines(target, listDetails) {
    var lines = [];
    var variables = Object.keys(target.variables || {}).map(function (id) {
      var entry = target.variables[id];
      var cloud = Array.isArray(entry) && entry[2] ? " ☁ cloud" : "";
      return "`" + inlineCode(Array.isArray(entry) ? entry[0] : id) + "`" + cloud;
    });
    if (variables.length) lines.push("- Variables: " + variables.join(", "));
    var lists = Object.keys(target.lists || {}).map(function (id) {
      var entry = target.lists[id];
      var detail = listDetails && listDetails[id];
      var items = detail ? detail.original
        : (Array.isArray(entry) && Array.isArray(entry[1]) ? entry[1].length : 0);
      var label = "`" + inlineCode(Array.isArray(entry) ? entry[0] : id) +
        "` (" + items + (items === 1 ? " item" : " items");
      if (detail) {
        label += ", middle omitted: first/last " + LONG_LIST_KEEP + " shown";
      }
      return label + ")";
    });
    if (lists.length) lines.push("- Lists: " + lists.join(", "));
    return lines;
  }

  function commentLines(target) {
    var comments = isObject(target.comments) ? target.comments : {};
    var lines = [];
    Object.keys(comments).forEach(function (id) {
      var comment = comments[id];
      if (!comment || !text(comment.text).trim()) return;
      var body = text(comment.text).replace(/\s+$/g, "");
      var truncated = false;
      if (body.length > COMMENT_LIMIT) {
        body = body.slice(0, COMMENT_LIMIT);
        truncated = true;
      }
      lines.push("- " + body.split("\n").map(function (line) {
        return line;
      }).join("\n  ") + (truncated ? "\n  (comment truncated)" : ""));
    });
    return lines;
  }

  function buildMarkdown(json, files, meta) {
    meta = meta || {};
    var ordered = targetOrder(json);
    var generated = generatedTargetFiles(files);
    var title = text(meta.title).trim() || "Scratch project";

    var totals = {
      targets: ordered.length,
      sprites: ordered.filter(function (t) { return !t.isStage; }).length,
      blocks: 0, scripts: 0, costumes: 0, sounds: 0, variables: 0, lists: 0,
      comments: 0
    };
    ordered.forEach(function (target) {
      var c = targetCounts(target);
      totals.blocks += c.blocks;
      totals.scripts += c.scripts;
      totals.costumes += c.costumes;
      totals.sounds += c.sounds;
      totals.variables += c.variables;
      totals.lists += c.lists;
      totals.comments += commentLines(target).length;
    });

    // Generated files follow sb-edit's target order: stage, then sprites.
    var sections = ordered.map(function (target, i) {
      var code = generated[i] ? stripTargetCode(files[generated[i]]) : "";
      return { target: target, counts: targetCounts(target), code: code };
    });

    var todoOpcodes = {};
    var todoCount = 0;
    sections.forEach(function (section) {
      var pattern = /TODO:\s*Implement\s+(\S+)/g;
      var match;
      while ((match = pattern.exec(section.code)) !== null) {
        todoCount += 1;
        todoOpcodes[match[1]] = (todoOpcodes[match[1]] || 0) + 1;
      }
    });

    var extensions = [];
    if (json.meta && Array.isArray(json.meta.extensions)) {
      extensions = json.meta.extensions.map(function (ext) {
        return isObject(ext) ? text(ext.id || ext.name) : text(ext);
      }).filter(Boolean);
    }

    var out = [];
    out.push("# " + title.replace(/[\r\n]+/g, " "), "");
    out.push(
      "A Scratch / TurboWarp project converted to text for an LLM to read.",
      "The block code was translated to JavaScript with sb-edit, the compiler " +
        "of the Leopard project (https://github.com/leopard-js/leopard): each " +
        "target below is a JavaScript class, its script methods are the " +
        "project's scripts, and the `this.triggers` list in each constructor " +
        "shows what starts every script. Leopard runtime calls (for example " +
        "`yield* this.wait(1)` or `this.move(10)`) are the direct equivalents " +
        "of the corresponding Scratch blocks.",
      "",
      "This document is a read-only rendering prepared for understanding " +
        "the project (for example by an LLM). It is not executable, and it " +
        "cannot be converted back into the original project.",
      "",
      "Media bytes are not included: costume and sound names are listed per " +
        "target, and the asset paths inside the code (such as " +
        "`./Stage/costumes/backdrop1.svg`) are placeholders written by the " +
        "converter, not files from the original project. Blocks that Leopard " +
        "cannot translate appear as `/* TODO: Implement <opcode> */ null`.",
      ""
    );

    var header = sourceLines(meta);
    header.push("- Converted: " + new Date().toISOString());
    header.push("- Targets: " + totals.targets + " (stage + " + totals.sprites +
      (totals.sprites === 1 ? " sprite" : " sprites") + ")");
    header.push("- Blocks: " + totals.blocks + " · Scripts: " + totals.scripts);
    header.push("- Costumes: " + totals.costumes + " · Sounds: " + totals.sounds +
      " · Variables: " + totals.variables + " · Lists: " + totals.lists);
    if (extensions.length) header.push("- Extensions: " + extensions.join(", "));
    if (meta.truncatedStrings > 0) {
      header.push("- Long strings shortened: " + meta.truncatedStrings +
        " string(s) in variables, lists and blocks over " + LONG_STRING_THRESHOLD +
        " characters are shown as their first and last " + LONG_STRING_KEEP +
        " characters only (middle omitted; about " +
        (meta.truncatedSavedChars || 0) + " characters removed).");
    }
    if (meta.truncatedLists > 0) {
      header.push("- Long lists shortened: " + meta.truncatedLists +
        " list(s) over " + LONG_LIST_THRESHOLD +
        " items keep only their first and last " + LONG_LIST_KEEP +
        " items (middle omitted; about " +
        (meta.truncatedListItems || 0) + " items removed).");
    }
    if (todoCount) {
      header.push("- Unconverted blocks (Leopard TODO): " + todoCount +
        " occurrence(s) — " +
        Object.keys(todoOpcodes).sort().map(function (op) {
          return "`" + op + "` ×" + todoOpcodes[op];
        }).join(", "));
    }
    out.push(header.join("\n"), "");

    if (ordered.length) {
      out.push("## Targets", "");
      out.push("| Target | Blocks | Scripts | Costumes | Sounds |");
      out.push("| --- | ---: | ---: | ---: | ---: |");
      sections.forEach(function (section) {
        var name = section.target.isStage
          ? tableCell(section.target.name) + " (stage)"
          : tableCell(section.target.name);
        out.push("| " + name + " | " + section.counts.blocks + " | " +
          section.counts.scripts + " | " + section.counts.costumes +
          " | " + section.counts.sounds + " |");
      });
      out.push("");
    }

    sections.forEach(function (section) {
      var target = section.target;
      var heading = target.isStage
        ? (target.name && target.name !== "Stage" ? target.name + " (stage)" : "Stage")
        : target.name;
      out.push("## " + text(heading).replace(/[\r\n]+/g, " ") +
        " (" + section.counts.scripts + " script" +
        (section.counts.scripts === 1 ? "" : "s") + ")", "");

      var facts = targetMetaLines(target)
        .concat(assetLines(target))
        .concat(storeLines(target, meta.truncatedListDetails));
      if (facts.length) out.push(facts.join("\n"), "");

      var comments = commentLines(target);
      if (comments.length) {
        out.push("Comments:", "", comments.join("\n"), "");
      }

      if (section.code) {
        var fence = fenceFor(section.code);
        out.push(fence + "js", section.code, fence, "");
      } else {
        out.push("No JavaScript code was generated for this target.", "");
      }
    });

    var markdown = out.join("\n");
    if (markdown.charAt(markdown.length - 1) !== "\n") markdown += "\n";

    return {
      markdown: markdown,
      stats: {
        title: title,
        targets: totals.targets,
        sprites: totals.sprites,
        blocks: totals.blocks,
        scripts: totals.scripts,
        costumes: totals.costumes,
        sounds: totals.sounds,
        variables: totals.variables,
        lists: totals.lists,
        comments: totals.comments,
        todos: todoCount,
        truncatedStrings: meta.truncatedStrings || 0,
        truncatedSavedChars: meta.truncatedSavedChars || 0,
        truncatedLists: meta.truncatedLists || 0,
        truncatedListItems: meta.truncatedListItems || 0,
        markdownChars: markdown.length,
        markdownLines: countLines(markdown)
      }
    };
  }

  // ----------------------------------------------------------------- convert

  async function readProjectJson(input) {
    if (input && typeof input.projectJsonText === "string" && input.projectJsonText) {
      return input.projectJsonText;
    }
    var JSZip = global.JSZip;
    if (!JSZip) throw codedError("engineMissing", "JSZip is not loaded.");
    var zip = await JSZip.loadAsync(input.buffer);
    var name = Object.keys(zip.files).find(function (entry) {
      return /(^|\/)project\.json$/i.test(entry) && !zip.files[entry].dir;
    });
    if (!name) {
      throw codedError("noProject", "project.json was not found inside the archive.");
    }
    return zip.file(name).async("text");
  }

  async function convert(input, onPhase) {
    var phase = typeof onPhase === "function" ? onPhase : function () {};
    input = input || {};

    phase("parse");
    var projectText = await readProjectJson(input);
    var json;
    try {
      json = JSON.parse(projectText);
    } catch (error) {
      throw codedError("badProject", "Could not parse project.json: " +
        (error && error.message ? error.message : error));
    }
    if (!json || !Array.isArray(json.targets) || !json.targets.length) {
      throw codedError("badProject", "Could not parse project.json: missing targets");
    }
    normalizeProject(json);
    var truncation = shortenStoreStrings(json);

    var leopard = global.SB3_LEOPARD;
    if (!leopard || !leopard.Project) {
      throw codedError("engineMissing", "The Leopard converter (sb-edit) did not load.");
    }

    phase("convert");
    var project = await leopard.Project.fromSb3JSON(json, {
      getAsset: async function () { return undefined; }
    });

    phase("format");
    var files = project.toLeopard({}, { printWidth: 100 });

    phase("render");
    var meta = Object.assign({}, input.meta, {
      truncatedStrings: truncation.count,
      truncatedSavedChars: truncation.saved,
      truncatedLists: truncation.listCount,
      truncatedListItems: truncation.listOmitted,
      truncatedListDetails: truncation.listDetails
    });
    return buildMarkdown(json, files, meta);
  }

  var api = {
    VERSION: VERSION,
    convert: convert,
    buildMarkdown: buildMarkdown,
    normalizeProject: normalizeProject,
    stripTargetCode: stripTargetCode
  };
  global.SB3TEXT = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
