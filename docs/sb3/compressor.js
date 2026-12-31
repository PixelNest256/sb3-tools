/* SB3 Compressor 窶・browser edition.
 * A behavior-preserving compressor for Scratch / TurboWarp .sb3 files.
 * Everything runs in the tab; it never uploads a project.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SB3 = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  let watermarkApi = null;

  const CLOUD_PREFIX = "\u2601";
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

  const VAR_WRITE_OPS = new Set(["data_setvariableto", "data_changevariableby", "control_for_each"]);
  const VAR_READ_OPS = new Set(["data_variable"]);
  const LIST_READ_OPS = new Set(["data_listcontents", "data_itemoflist", "data_itemnumoflist",
    "data_lengthoflist", "data_listcontainsitem"]);
  const LIST_WRITE_OPS = new Set(["data_addtolist", "data_deleteoflist", "data_deletealloflist",
    "data_insertatlist", "data_replaceitemoflist"]);
  const DATA_REPORTER_OPS = new Set(["data_variable", "data_listcontents", "data_itemoflist",
    "data_itemnumoflist", "data_lengthoflist", "data_listcontainsitem"]);
  const LOOSE_STACK_OPS = new Set([
    "event_broadcast", "event_broadcastandwait", "procedures_call",
    "procedures_prototype", "control_stop", "control_wait",
    "control_wait_until", "control_create_clone_of", "control_delete_this_clone",
    "control_stop_other_scripts",
    "data_setvariableto", "data_changevariableby", "data_showvariable",
    "data_hidevariable", "data_showlist", "data_hidelist",
    "data_addtolist", "data_deleteoflist", "data_deletealloflist",
    "data_insertatlist", "data_replaceitemoflist"
  ]);
  const SENSING_STACK_OPS = new Set(["sensing_askandwait", "sensing_setdragmode",
    "sensing_resettimer"]);
  const EXTRACT_EXCLUDE_OPS = new Set([
    "procedures_definition", "procedures_prototype",
    "argument_reporter_string_number", "argument_reporter_boolean",
    "control_stop", "procedures_return"
  ]);
  const EXTRACT_FORBIDDEN_OPS = new Set([
    "procedures_definition", "procedures_prototype", "control_stop",
    "procedures_return"
  ]);
  const LITERAL_PRIMITIVE_TYPES = new Set([4, 5, 6, 7, 8, 10]);
  const EMPTY_IF_PURE_REPORTERS = new Set([
    "operator_not", "operator_equals", "operator_and", "operator_or",
    "operator_gt", "operator_lt", "operator_contains", "operator_add",
    "operator_subtract", "operator_multiply", "operator_divide", "operator_mod",
    "operator_round", "operator_mathop", "operator_join", "operator_letter_of",
    "operator_length", "data_variable", "data_listcontents", "data_itemoflist",
    "data_itemnumoflist", "data_lengthoflist", "data_listcontainsitem",
    "looks_costumenumbername", "looks_backdropnumbername"
  ]);
  // Scratch 3 core and Pen-extension menu shadows verified against @scratch/scratch-vm 15.3.0.
  // Each listed block exposes a string-valued dropdown field consumed by its
  // parent input, so its shadow can be represented by the standard text
  // primitive [10, value]. Broadcast menus retain their VM-native [11, name, id].
  const TEXT_MENU_SHADOW_FIELDS = new Map([
    ["motion_goto_menu", "TO"],
    ["motion_glideto_menu", "TO"],
    ["motion_pointtowards_menu", "TOWARDS"],
    ["looks_costume", "COSTUME"],
    ["looks_backdrops", "BACKDROP"],
    ["sound_sounds_menu", "SOUND_MENU"],
    ["sound_effects_menu", "EFFECT"],
    ["control_create_clone_of_menu", "CLONE_OPTION"],
    ["sensing_distancetomenu", "DISTANCETOMENU"],
    ["sensing_of_object_menu", "OBJECT"],
    ["sensing_touchingobjectmenu", "TOUCHINGOBJECTMENU"],
    ["sensing_keyoptions", "KEY_OPTION"],
    ["pen_menu_colorParam", "COLOR_PARAM"]
  ]);
  const SENSING_STAGE_PROPERTIES = new Set(["background #", "backdrop #", "backdrop name", "volume"]);
  const SENSING_SPRITE_PROPERTIES = new Set(["x position", "y position", "direction",
    "costume #", "costume name", "size", "volume"]);

  const REUSE_REPORTER_OPS = new Set([
    "operator_add", "operator_subtract", "operator_multiply", "operator_divide",
    "operator_lt", "operator_equals", "operator_gt", "operator_and", "operator_or",
    "operator_not", "operator_join", "operator_letter_of", "operator_length",
    "operator_contains", "operator_mod", "operator_round", "operator_mathop",
    "data_variable", "data_listcontents", "data_itemoflist", "data_itemnumoflist",
    "data_lengthoflist", "data_listcontainsitem",
    "argument_reporter_string_number", "argument_reporter_boolean",
    "motion_xposition", "motion_yposition", "motion_direction",
    "looks_size", "looks_costumenumbername", "looks_backdropnumbername",
    "sound_volume",
    "sensing_timer", "sensing_current", "sensing_dayssince2000",
    "sensing_keypressed", "sensing_mousedown", "sensing_mousex", "sensing_mousey",
    "sensing_touchingobject", "sensing_touchingcolor", "sensing_coloristouchingcolor",
    "sensing_distanceto", "sensing_answer", "sensing_loudness", "sensing_of",
    "sensing_username", "sensing_online"
  ]);
  const REUSE_PURE_REPORTER_OPS = REUSE_REPORTER_OPS;
  // `_reuseReporters` replaces a repeated reporter with a `data_variable`
  // read, which scratch-blocks declares as `output_string`.  These are the
  // only value inputs that carry a hard `check: "Boolean"` (every other value
  // input has no check and accepts a String reporter).  Dropping the read into
  // one of them makes `Blockly.Xml.domToWorkspace` throw "expected Boolean,
  // found String" and abandon the rest of the target's scripts, so those
  // occurrences are left untouched.  A `procedures_call` input is typed from
  // its `%b` argument and is handled separately.
  const BOOLEAN_INPUTS = new Map([
    ["operator_and", new Set(["OPERAND1", "OPERAND2"])],
    ["operator_or", new Set(["OPERAND1", "OPERAND2"])],
    ["operator_not", new Set(["OPERAND"])],
    ["control_if", new Set(["CONDITION"])],
    ["control_if_else", new Set(["CONDITION"])],
    ["control_wait_until", new Set(["CONDITION"])],
    ["control_repeat_until", new Set(["CONDITION"])],
    ["control_while", new Set(["CONDITION"])]
  ]);
  const REUSE_YIELD_OPS = new Set([
    "control_wait", "control_wait_until", "event_broadcastandwait",
    "sensing_askandwait", "motion_glidesecstoxy", "motion_glideto",
    "looks_sayforsecs", "looks_thinkforsecs", "sound_playuntildone"
  ]);

  const TARGET_DEFAULTS = [
    ["volume", 100], ["currentCostume", 0], ["tempo", 60],
    ["videoTransparency", 50], ["videoState", "on"], ["textToSpeechLanguage", null],
    ["visible", true], ["x", 0], ["y", 0], ["size", 100], ["direction", 90],
    ["draggable", false], ["rotationStyle", "all around"]
  ];
  const MONITOR_DEFAULTS = [
    ["mode", "default"], ["spriteName", null], ["width", 0], ["height", 0],
    ["visible", true], ["sliderMin", 0], ["sliderMax", 100], ["isDiscrete", true]
  ];

  // ------------------------------------------------------------------
  // small helpers

  const isDict = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isArr = Array.isArray;
  const isStr = (v) => typeof v === "string";
  const isInt = (v) => typeof v === "number" && Number.isInteger(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // TurboWarp keeps its advanced-settings overrides in a comment on the stage:
  // one line holds JSON followed by " // _twconfig_" (runtime.js looks for a
  // line that ends with that marker).  The comment is project data, not
  // documentation, so removing it would silently reset the framerate, stage
  // size, interpolation, and every other setting the project relies on.
  const TW_CONFIG_MAGIC = " // _twconfig_";
  const isTwConfigComment = (tgt, comment) =>
    isDict(tgt) && !!tgt.isStage && isDict(comment) && isStr(comment.text) &&
    comment.text.includes(TW_CONFIG_MAGIC);

  // A comment survives when it is the TurboWarp config or when the block it is
  // anchored to survived.  A config comment that lost its anchor is detached
  // rather than dropped: TurboWarp reads it straight from the target's comment
  // table and no block is needed.
  const commentSurvives = (tgt, comment, blocks) => {
    if (isTwConfigComment(tgt, comment)) {
      if (isStr(comment.blockId) && !has(blocks, comment.blockId)) comment.blockId = null;
      return true;
    }
    const anchor = comment.blockId;
    return anchor === null || anchor === undefined || !isStr(anchor) || has(blocks, anchor);
  };

  const deepCopy = (v) => {
    if (typeof structuredClone === "function") return structuredClone(v);
    return JSON.parse(JSON.stringify(v));
  };
  const jsonLen = (s) => {
    // Count code points, so astral characters count once.
    let n = s.length;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) n--;
    }
    return n;
  };
  const jlen = (v) => jsonLen(JSON.stringify(v));
  const addAll = (target, source) => { for (const v of source) target.add(v); };
  const union = (...sets) => {
    const out = new Set();
    for (const s of sets) for (const v of s) out.add(v);
    return out;
  };
  const intersect = (a, b) => {
    const out = new Set();
    for (const v of a) if (b.has(v)) out.add(v);
    return out;
  };
  const setHasIntersection = (a, b) => {
    if (a.size > b.size) [a, b] = [b, a];
    for (const v of a) if (b.has(v)) return true;
    return false;
  };
  const cmpTuple = (a, b) => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return a.length - b.length;
  };
  const parseArray = (raw) => {
    if (typeof raw !== "string") return null;
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : null;
    } catch (_) {
      return null;
    }
  };
  const pairEq = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

  function encodeId(n) {
    if (n <= 0) n = 1;
    let out = "";
    while (n) {
      const r = (n - 1) % 62;
      n = Math.floor((n - 1) / 62);
      out = ALPHABET[r] + out;
    }
    return out;
  }

  // The shortest string in the id alphabet that `used` does not contain.
  // Prefixes are never required by the formats we write: a block id, a store
  // id, an argument id, and a generated name are all free-form strings.  Every
  // caller therefore starts at "A" and only moves on when a real collision
  // forces it.
  function shortestFreeId(used) {
    for (let n = 1; ; n++) {
      const id = encodeId(n);
      if (!used.has(id)) return id;
    }
  }

  function proccodePlaceholders(code) {
    const out = [];
    let i = 0;
    while (i < code.length) {
      if (code[i] === "%" && i + 1 < code.length) {
        const nxt = code[i + 1];
        if (nxt === "%") { i += 2; continue; }
        if (nxt === "s" || nxt === "b") { out.push("%" + nxt); i += 2; continue; }
      }
      i++;
    }
    return out;
  }

  function jsToNumber(value) {
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number") return Number.isNaN(value) ? 0 : value;
    let text;
    try { text = String(value).trim(); } catch (_) { return 0; }
    if (!text) return 0;
    if (text === "Infinity" || text === "+Infinity") return Infinity;
    if (text === "-Infinity") return -Infinity;
    const low = text.toLowerCase();
    if (low.includes("nan") || low.includes("inf") || text.includes("_")) return 0;
    const out = Number(text);
    return Number.isNaN(out) ? 0 : out;
  }

  function jsNumberStr(value) {
    if (typeof value === "boolean") value = value ? 1 : 0;
    if (typeof value !== "number") return null;
    if (Number.isNaN(value)) return null;
    if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
    if (value === 0) return Object.is(value, -0) ? "-0" : "0";
    return String(value);
  }

  function looseEq(a, b) {
    if (typeof a === "boolean" || typeof b === "boolean") {
      return typeof a === "boolean" && typeof b === "boolean" && a === b;
    }
    if (a === null || a === undefined || b === null || b === undefined) {
      return (a === null || a === undefined) && (b === null || b === undefined);
    }
    const na = Number(a);
    const nb = Number(b);
    if (!Number.isNaN(na) || !Number.isNaN(nb)) return na === nb;
    // Fall back to a string comparison when the numeric cast fails.
    return String(a) === String(b);
  }

  function groupDigits(text) {
    const parts = text.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
  }

  function humanSize(n) {
    const units = ["B", "KB", "MB", "GB"];
    for (const unit of units) {
      if (Math.abs(n) < 1024 || unit === "GB") {
        if (unit === "B") return `${groupDigits(String(Math.trunc(n)))} B`;
        return `${groupDigits(n.toFixed(1))} ${unit}`;
      }
      n /= 1024;
    }
    return `${groupDigits(n.toFixed(1))} GB`;
  }

  function setWatermark(api) {
    watermarkApi = api && typeof api.applyToProject === "function" ? api : null;
  }

  // ------------------------------------------------------------------
  class CompressError extends Error {}

  // The three restructuring steps below are cheap enough to re-run on the
  // rewritten code: each pass may expose new duplicate groups or reporter
  // candidates.  Repetition stops as soon as a pass changes nothing or the
  // hard cap is reached.
  const MAX_OPTIMIZATION_PASSES = 10;

  const DEFAULT_OPTIONS = {
    stripDefaults: true,
    shortenIds: true,
    renameStores: true,
    removeUnused: true,
    removeMonitors: false,
    compressProcs: true,
    freqIds: true,
    dropObscuredShadows: true,
    removeUnreachable: true,
    clearInitialValues: false,
    extractDuplicates: true,
    nearDuplicates: true,
    simplifyIfElse: true,
    removeNoops: true,
    inlineSingleCall: true,
    foldConstants: true,
    aggressiveFoldConstants: false,
    loopDuplicates: true,
    propagateConstants: true,
    reuseReporters: true,
    stripComments: false,
    compactWorkspace: false,
    compactMenuShadows: true,
    removeDeadAssets: false,
    removeWriteOnly: false,
    removeDuplicateAssignments: false,
    removeEmptyIfs: false,
    counterLoopToForEach: false,
    normalizeTypes: false,
    stripNullFieldIds: false,
    zeroTopLevelCoords: false,
    zipFriendly: false
  };

  class Options {
    constructor(values) {
      Object.assign(this, DEFAULT_OPTIONS);
      if (isDict(values)) {
        for (const key of Object.keys(DEFAULT_OPTIONS)) {
          if (key in values) this[key] = !!values[key];
        }
      }
    }
  }

  // ------------------------------------------------------------------
  class Compressor {
    constructor(options, progress, cancelled) {
      this.options = options instanceof Options ? options : new Options(options);
      this.progress = typeof progress === "function" ? progress : () => {};
      this.cancelled = typeof cancelled === "function" ? cancelled : () => false;
      this.stats = {
        blocks_renamed: 0, vars_renamed: 0, lists_renamed: 0, broadcasts_renamed: 0,
        fields_removed: 0, monitors_updated: 0, menu_shadows_compacted: 0,
        vars_removed: 0, lists_removed: 0, procs_renamed: 0, args_renamed: 0,
        obscured_shadows_removed: 0, unreachable_blocks_removed: 0,
        unreachable_comments_removed: 0, broadcasts_removed: 0, procs_removed: 0,
        vars_initialized: 0, lists_initialized: 0,
        duplicates_extracted: 0, dup_blocks_saved: 0,
        near_duplicates_extracted: 0, near_blocks_saved: 0,
        ifelse_converted: 0, noop_procs_removed: 0, noop_calls_removed: 0,
        constant_conditions_folded: 0, constant_branch_blocks_removed: 0,
        noop_receivers_removed: 0, noop_broadcasts_removed: 0, orphan_receivers_removed: 0, broadcast_names_renamed: 0,
        reporter_values_cached: 0, reporter_uses_reused: 0, temp_vars_created: 0,
        noop_messages_removed: 0, procs_inlined: 0, const_values_folded: 0,
        loops_created: 0, loop_blocks_saved: 0,
        const_vars_inlined: 0, const_reads_inlined: 0,
        arg_ids_shortened: 0, mutation_keys_added: 0, monitors_removed: 0,
        dead_hide_blocks_removed: 0,
        comments_removed: 0, workspace_compacted: 0, float_values_rounded: 0,
        optimization_passes: 0,
        dead_costumes_removed: 0, dead_sounds_removed: 0, dead_sprites_removed: 0,
        dead_assets_skipped: 0,
        writeonly_vars_removed: 0, writeonly_lists_removed: 0,
        duplicate_assignments_removed: 0, empty_ifs_removed: 0,
        counter_repeats_converted: 0,
        md5ext_removed: 0, numeric_strings_normalized: 0, meta_agent_cleared: 0,
        zip_entries_stored: 0, zip_reorder_saved_bytes: 0
      };
      this.varMap = new Map();
      this.listMap = new Map();
      this.bcMap = new Map();
      this.varByName = new Map();
      this.listByName = new Map();
      this.bcByName = new Map();
      this.varNameIds = new Map();
      this.listNameIds = new Map();
      this.varByTarget = new Map();
      this.listByTarget = new Map();
      this.varOrigName = new Map();
      this.listOrigName = new Map();
      this.varCloudIds = new Set();
      this.stageName = null;
      this.usedVarIds = new Set();
      this.usedListIds = new Set();
      this.droppedVarIds = new Set();
      this.droppedListIds = new Set();
      this.readVarIds = new Set();
      this.readListIds = new Set();
      this.writeVarIds = new Set();
      this.writeListIds = new Set();
      this.showVarIds = new Set();
      this.showListIds = new Set();
      this.keptMonVarIds = new Set();
      this.keptMonListIds = new Set();
      this.fixedVarNameIds = new Map();
      this.visibleVarIds = new Set();
      this.visibleListIds = new Set();
      this.standaloneVarIds = new Set();
      this.standaloneListIds = new Set();
      this.sensedVarIds = new Set();
      this.unknownReadVarIds = new Set();
      this.unknownReadListIds = new Set();
      this.displayVarIds = new Set();
      this.displayListIds = new Set();
    }

    run(project) {
      let targets = project.targets;
      if (!isArr(targets) || !targets.length) {
        throw new CompressError("'targets' not found. Please provide a project.json.");
      }
      const o = this.options;
      this.progress("collect", 0.0, "Collecting variables, lists, and broadcasts...");
      // Hidden monitors removed later must not keep their backing stores alive.
      // Visible monitors still need their stores, and their labels follow renameStores.
      this._collectMonitorStores(targets, project.monitors, o.removeMonitors);
      if (o.dropObscuredShadows) this._dropObscuredShadows(targets);
      if (o.removeUnreachable) {
        this.progress("collect", 1.0, "Removing unreachable blocks and comments...");
        this._removeUnreachable(project);
      }
      this._collect(targets);
      this.progress("collect", 1.0, "Analyzing variables, lists, and monitors...");
      this._scanUsage(targets, project.monitors);
      if (!o.removeUnused) {
        this.usedVarIds = new Set(this.varMap.keys());
        this.usedListIds = new Set(this.listMap.keys());
        this.droppedVarIds = new Set();
        this.droppedListIds = new Set();
      } else {
        for (const id of this.keptMonVarIds) this.usedVarIds.add(id);
        for (const id of this.keptMonListIds) this.usedListIds.add(id);
        this.droppedVarIds = new Set([...this.varMap.keys()].filter((k) => !this.usedVarIds.has(k)));
        this.droppedListIds = new Set([...this.listMap.keys()].filter((k) => !this.usedListIds.has(k)));
      }
      if (o.clearInitialValues) {
        this.progress("collect", 1.0, "Analyzing initial values...");
        this._clearInitialValues(targets);
      }
      if (o.simplifyIfElse || o.removeNoops || o.inlineSingleCall ||
          o.foldConstants || o.loopDuplicates || o.propagateConstants) {
        this.progress("collect", 1.0, "Simplifying scripts...");
        this._simplifyProject(project);
      }
      if (o.removeDuplicateAssignments || o.removeEmptyIfs || o.counterLoopToForEach) {
        for (const tgt of targets) {
          if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
          if (o.removeDuplicateAssignments) this._removeDuplicateAssignments(tgt.blocks, tgt.comments);
          if (o.removeEmptyIfs) this._removeEmptyIfs(tgt.blocks, tgt.comments);
          if (o.counterLoopToForEach) this._convertCounterRepeats(tgt.blocks, tgt.comments, targets, project.monitors);
        }
      }
      if (o.removeDeadAssets) {
        this.progress("collect", 1.0, "Removing dead assets...");
        targets = this._removeDeadAssets(targets, project.monitors);
        project.targets = targets;
      }
      if (o.removeWriteOnly) {
        this.progress("collect", 1.0, "Removing write-only variables and lists...");
        this._removeWriteOnly(targets, project.monitors);
      }
      if (o.normalizeTypes) {
        this.progress("collect", 1.0, "Normalizing types and representations...");
        this._normalizeTypes(project);
      }
      if (o.stripNullFieldIds) {
        this.progress("collect", 1.0, "Stripping null field IDs...");
        this._stripNullFieldIds(project.targets);
      }
      if (o.zeroTopLevelCoords) {
        this.progress("collect", 1.0, "Zeroing top-level coordinates...");
        this._zeroTopLevelCoords(project);
      }
      if (o.shortenIds) {
        if (o.removeUnused) {
          // A simplify pass (inlining a constant variable, for example) can
          // drop a store after the sets above were computed, so refresh them
          // before the survivors are numbered.
          this.droppedVarIds = new Set([...this.varMap.keys()].filter((k) => !this.usedVarIds.has(k)));
          this.droppedListIds = new Set([...this.listMap.keys()].filter((k) => !this.usedListIds.has(k)));
          this._compactStoreMappings(targets);
        } else if (this.droppedVarIds.size || this.droppedListIds.size) {
          // With `removeUnused` off every store normally survives, but the
          // constant inliner can still delete the store it folded away.  That
          // leaves a hole in the numbering, so pack the survivors again.
          this._compactStoreMappings(targets);
        }
        this._compactBroadcasts(targets);
        this._renameStores(targets);
      } else if (o.removeUnused) this._dropUnused(targets);

      const n = targets.length;
      // Re-running the cheap restructure steps is part of the option itself:
      // keep going while a pass still finds something (or the 10-pass cap is
      // reached).  A project where the first pass leaves nothing behind is
      // therefore processed exactly once, as before.
      const extra = o.extractDuplicates || o.nearDuplicates || o.reuseReporters;
      const maxPasses = extra ? MAX_OPTIMIZATION_PASSES : 1;
      let pass = 0;
      const frac = (within) => (extra ? 1 - 1 / (pass + 1 + within) : within);
      while (pass < maxPasses) {
        if (this.cancelled()) throw new Error("Cancelled");
        const label = pass === 0
          ? null
          : `Repeating optimizations (pass ${pass + 1})...`;
        const before = this._optimizationSignature();
        for (let i = 0; i < n; i++) {
          if (this.cancelled()) throw new Error("Cancelled");
          const text = label || `Processing target ${i + 1}/${n}`;
          this.progress("targets", frac(i / n), text);
          if (pass === 0) this._processTarget(targets[i]);
          else this._extractTargetDuplicates(targets[i]);
          this.progress("targets", frac((i + 1) / n), text);
        }
        if (o.reuseReporters) {
          this.progress("targets", frac(1),
            label || "Reusing repeated reporter values...");
          this._reuseReporters(targets);
        }
        // The blocks reporter reuse inserts are only normalised on the extra
        // passes.  The first pass keeps the historical order exactly, so a
        // project without leftover candidates serialises byte-for-byte the
        // same as before this repetition existed.
        if (pass > 0) {
          for (const tgt of targets) {
            if (this.cancelled()) throw new Error("Cancelled");
            this._finalizeTargetBlocks(tgt, false);
          }
        }
        const changed = this._optimizationSignature() !== before;
        pass += 1;
        if (!changed) break;
      }
      this.stats.optimization_passes = pass;
      if (pass > 1 && o.compactWorkspace) {
        for (const tgt of targets) this._compactWorkspace(tgt);
      }
      if (extra) this.progress("targets", 1.0, "Optimizations complete");
      if (this.cancelled()) throw new Error("Cancelled");
      // The per-target numbering above restarts at "A" in every target, so two
      // targets routinely use the same block id.  The editor keeps one global
      // block-id registry: when it loads a workspace whose ids are already
      // registered, Blockly hands the block a fresh random id and TurboWarp
      // writes that copy back, so every revisit duplicates the target's
      // scripts (and the VM then runs both).  Renumber the whole project once,
      // most-referenced id first, so ids stay short where they cost the most.
      if (o.shortenIds) this._uniqueBlockIds(targets);
      this.progress("finalize", 0.5, "Processing monitors and metadata...");
      this._processMonitors(project);
      this._processRoot(project);
      this.progress("finalize", 1.0, "Done");
      return project;
    }

    _uniqueBlockIds(targets) {
      const freq = this.options.freqIds;
      const groups = [];
      let pos = 0;
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        const blocks = tgt.blocks;
        const counts = new Map();
        const first = new Map();
        const touch = (id) => {
          if (!isStr(id)) return;
          if (counts.has(id)) counts.set(id, counts.get(id) + 1);
          else { counts.set(id, 1); first.set(id, pos++); }
        };
        for (const [id, blk] of Object.entries(blocks)) {
          touch(id);
          if (!isDict(blk)) continue;
          if (isStr(blk.parent)) touch(blk.parent);
          if (isStr(blk.next)) touch(blk.next);
          if (!isDict(blk.inputs)) continue;
          for (const entry of Object.values(blk.inputs)) {
            if (!isArr(entry)) continue;
            for (let i = 1; i < entry.length; i++) {
              if (isStr(entry[i])) touch(entry[i]);
            }
          }
        }
        groups.push({ tgt, blocks, counts, first });
      }
      if (!groups.length) return;

      const pairs = [];
      for (let gi = 0; gi < groups.length; gi++) {
        for (const [id, count] of groups[gi].counts) {
          pairs.push({ gi, id, count, first: groups[gi].first.get(id) });
        }
      }
      pairs.sort((a, b) =>
        (freq ? (b.count - a.count) : 0) || (a.gi - b.gi) || (a.first - b.first));
      const maps = groups.map(() => new Map());
      for (let i = 0; i < pairs.length; i++) {
        maps[pairs[i].gi].set(pairs[i].id, encodeId(i + 1));
      }

      for (let gi = 0; gi < groups.length; gi++) {
        const { tgt, blocks } = groups[gi];
        const map = maps[gi];
        const out = {};
        for (const [id, blk] of Object.entries(blocks)) {
          if (isDict(blk)) {
            if (isStr(blk.parent) && map.has(blk.parent)) blk.parent = map.get(blk.parent);
            if (isStr(blk.next) && map.has(blk.next)) blk.next = map.get(blk.next);
            if (isDict(blk.inputs)) {
              for (const entry of Object.values(blk.inputs)) {
                if (!isArr(entry)) continue;
                for (let i = 1; i < entry.length; i++) {
                  if (isStr(entry[i]) && map.has(entry[i])) entry[i] = map.get(entry[i]);
                }
              }
            }
          }
          out[map.get(id)] = blk;
        }
        if (Object.keys(out).length !== Object.keys(blocks).length) {
          throw new CompressError("Internal error: block ID collision during global renaming");
        }
        tgt.blocks = out;
        if (isDict(tgt.comments)) {
          for (const com of Object.values(tgt.comments)) {
            if (!isDict(com) || !isStr(com.blockId)) continue;
            if (map.has(com.blockId)) com.blockId = map.get(com.blockId);
          }
        }
      }
    }

    // Total of the counters the repeatable steps touch.  If a pass leaves it
    // unchanged there is nothing left to find, so the outer loop can stop
    // instead of rescanning every target.
    _optimizationSignature() {
      const st = this.stats;
      return st.duplicates_extracted + st.dup_blocks_saved +
        st.near_duplicates_extracted + st.near_blocks_saved +
        st.reporter_values_cached + st.reporter_uses_reused +
        st.temp_vars_created;
    }

    // ------------------------------------------------------------------
    // Stores a monitor points at, resolved by ID and target scope.
    // Keeping monitors retains their store IDs and hidden monitor stores.
    // With renameStores enabled, monitor params follow the shortened names.
    // removeMonitors can drop hidden monitors when their stores are no longer needed.
    _collectMonitorStores(targets, monitors, visibleOnly = false) {
      const varIds = new Set(), listIds = new Set();
      this.keptMonVarIds = varIds;
      this.keptMonListIds = listIds;
      this.fixedVarNameIds = new Map();
      const scopes = { v: new Map(), l: new Map() };
      let stageName = null;
      const note = (kind, tname, name, id) => {
        if (!isStr(tname) || !isStr(name)) return;
        const table = scopes[kind];
        if (!table.has(tname)) table.set(tname, new Map());
        const byName = table.get(tname);
        if (!byName.has(name)) byName.set(name, new Set());
        byName.get(name).add(id);
      };
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (tgt.isStage) stageName = tgt.name;
        const varTable = isDict(tgt.variables) ? tgt.variables : {};
        for (const [id, ent] of Object.entries(varTable)) {
          note("v", tgt.name, isArr(ent) && ent.length ? ent[0] : String(ent), id);
        }
        const listTable = isDict(tgt.lists) ? tgt.lists : {};
        for (const [id, ent] of Object.entries(listTable)) {
          note("l", tgt.name, isArr(ent) && ent.length ? ent[0] : String(ent), id);
        }
      }
      const allIds = (kind) => {
        const out = new Set();
        for (const byName of scopes[kind].values()) {
          for (const ids of byName.values()) for (const id of ids) out.add(id);
        }
        return out;
      };
      const idsV = allIds("v"), idsL = allIds("l");
      // sensing_of resolves PROPERTY by the selected target variable name, not by ID.
      // A reporter OBJECT can evaluate to any sprite or the Stage, so preserve
      // matching local names on every possible target. Static menus are rewritten
      // later to the selected target mapped name.
      for (const refTgt of targets) {
        if (!isDict(refTgt) || !isDict(refTgt.blocks)) continue;
        for (const blk of Object.values(refTgt.blocks)) {
          if (!isDict(blk) || blk.opcode !== "sensing_of") continue;
          const property = (blk.fields || {}).PROPERTY;
          if (!isArr(property) || !isStr(property[0])) continue;
          let staticObject = null;
          const objectField = (blk.fields || {}).OBJECT;
          if (isArr(objectField) && isStr(objectField[0])) {
            staticObject = objectField[0];
          } else {
            const input = (blk.inputs || {}).OBJECT;
            if (isArr(input)) {
              for (let i = 1; i < input.length; i++) {
                const id = input[i];
                if (!isStr(id) || !has(refTgt.blocks, id)) continue;
                const menu = refTgt.blocks[id];
                if (!isDict(menu)) continue;
                if (menu.opcode === "sensing_of_object_menu") {
                  const selected = (menu.fields || {}).OBJECT;
                  if (isArr(selected) && isStr(selected[0])) staticObject = selected[0];
                  break;
                }
                if (menu.shadow !== true) {
                  staticObject = null;
                  break;
                }
              }
            }
          }
          if (staticObject !== null) continue;
          for (const candidate of targets) {
            if (!isDict(candidate) || !isDict(candidate.variables)) continue;
            for (const [id, ent] of Object.entries(candidate.variables)) {
              if (!isArr(ent) || ent[0] !== property[0]) continue;
              if (!this.fixedVarNameIds.has(candidate)) this.fixedVarNameIds.set(candidate, new Set());
              this.fixedVarNameIds.get(candidate).add(id);
            }
          }
        }
      }

      for (const mon of (isArr(monitors) ? monitors : [])) {
        if (!isDict(mon)) continue;
        if (visibleOnly && mon.visible === false) continue;
        const isVar = mon.opcode === "data_variable";
        if (!isVar && mon.opcode !== "data_listcontents") continue;
        const kind = isVar ? "v" : "l";
        const out = isVar ? varIds : listIds;
        const mid = mon.id;
        const known = isVar ? idsV : idsL;
        if (isStr(mid) && known.has(mid)) { out.add(mid); continue; }
        const pname = (mon.params || {})[isVar ? "VARIABLE" : "LIST"];
        if (!isStr(pname)) continue;
        const owner = mon.spriteName !== null && mon.spriteName !== undefined
          ? mon.spriteName : stageName;
        const scope = scopes[kind].get(owner);
        const scoped = scope ? scope.get(pname) : null;
        if (scoped) {
          for (const id of scoped) out.add(id);
          continue;
        }
        for (const byName of scopes[kind].values()) {
          const ids = byName.get(pname);
          if (ids) for (const id of ids) out.add(id);
        }
      }
    }

    // ------------------------------------------------------------------
    // Shortest-free-string allocators.  Cloud variables are not renamed at all
    // (see `_planStoreMappings`: their name is the cloud-server key), so this
    // only ever hands out ordinary names.
    _storeNameGenerators(reservedVarNames, reservedListNames) {
      let varNameSeq = 0, listNameSeq = 0;
      return {
        nextVarName: () => {
          let name;
          do {
            varNameSeq += 1;
            name = encodeId(varNameSeq);
          } while (reservedVarNames.has(name));
          return name;
        },
        nextListName: () => {
          let name;
          do {
            listNameSeq += 1;
            name = encodeId(listNameSeq);
          } while (reservedListNames.has(name));
          return name;
        }
      };
    }

    _storeGenerators(reservedStoreIds, reservedVarNames, reservedListNames) {
      let storeSeq = 0;
      return {
        nextStoreId: () => {
          let id;
          do {
            storeSeq += 1;
            id = encodeId(storeSeq);
          } while (reservedStoreIds.has(id));
          return id;
        },
        ...this._storeNameGenerators(reservedVarNames, reservedListNames)
      };
    }

    // Number every surviving store.  Ids are shared by variables and lists
    // (the VM keeps both in one map) and are numbered across the whole
    // project: a sprite looks an id up in its own map first and then in the
    // stage's, so an id reused by two targets would silently retarget one of
    // them.  Names are counted per kind and per scope.  The stage is numbered
    // first and avoids every name that has to stay, because a stage name is
    // visible from every sprite.  Sprite names then avoid the stage's final
    // names; sprite-to-sprite repeats are legal (each target keeps its own
    // map) and save the most space.
    _planStoreMappings(targets, dropV, dropL) {
      const keepV = this.keptMonVarIds, keepL = this.keptMonListIds;
      const renameStores = this.options.renameStores;
      const infos = [];
      const keptIds = new Set();
      const keptVarNames = new Set();
      const keptListNames = new Set();
      let stageInfo = null;
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        const info = {
          tgt,
          tname: isStr(tgt.name) ? tgt.name : null,
          vars: [],
          lists: []
        };
        for (const [id, ent] of Object.entries(isDict(tgt.variables) ? tgt.variables : {})) {
          if (dropV && dropV.has(id)) continue;
          const name = isArr(ent) && ent.length ? ent[0] : String(ent);
          const kept = keepV.has(id);
          const fixedNames = this.fixedVarNameIds.get(tgt);
          const keepName = (!renameStores && kept) || !!(fixedNames && fixedNames.has(id));
          info.vars.push({ id, name, kept, keepName });
          if (kept) keptIds.add(id);
          const cloud = isStr(name) && name.startsWith(CLOUD_PREFIX);
          if ((keepName || cloud || !renameStores) && isStr(name)) keptVarNames.add(name);
        }
        for (const [id, ent] of Object.entries(isDict(tgt.lists) ? tgt.lists : {})) {
          if (dropL && dropL.has(id)) continue;
          const name = isArr(ent) && ent.length ? ent[0] : String(ent);
          const kept = keepL.has(id);
          const keepName = !renameStores && kept;
          info.lists.push({ id, name, kept, keepName });
          if (kept) keptIds.add(id);
          if (keepName && isStr(name)) keptListNames.add(name);
        }
        if (tgt.isStage && !stageInfo) stageInfo = info;
        infos.push(info);
      }

      let storeSeq = 0;
      const nextStoreId = () => {
        let id;
        do {
          storeSeq += 1;
          id = encodeId(storeSeq);
        } while (keptIds.has(id));
        return id;
      };

      const assign = (info, reservedVars, reservedLists) => {
        const nameReservedVars = new Set(reservedVars);
        const nameReservedLists = new Set(reservedLists);
        for (const e of info.vars) {
          const cloud = isStr(e.name) && e.name.startsWith(CLOUD_PREFIX);
          if ((e.keepName || cloud || !renameStores) && isStr(e.name)) nameReservedVars.add(e.name);
        }
        for (const e of info.lists) {
          if ((e.keepName || !renameStores) && isStr(e.name)) nameReservedLists.add(e.name);
        }
        const gen = this._storeNameGenerators(nameReservedVars, nameReservedLists);
        const varNames = new Map();
        const listNames = new Map();
        const finalVars = new Set(nameReservedVars);
        const finalLists = new Set(nameReservedLists);
        for (const e of info.vars) {
          let name;
          // A cloud variable's name *is* its key on the cloud server
          // (scratch-vm sends `projectId` + name), so renaming one silently
          // strands every value already stored for it -- a leaderboard reset.
          // The id is still shortened; only the visible name has to stay.
          const cloud = isStr(e.name) && e.name.startsWith(CLOUD_PREFIX);
          if (e.keepName || cloud || !renameStores) name = e.name;
          else name = gen.nextVarName();
          varNames.set(e.id, name);
          if (isStr(name)) finalVars.add(name);
        }
        for (const e of info.lists) {
          const name = e.keepName || !renameStores ? e.name : gen.nextListName();
          listNames.set(e.id, name);
          if (isStr(name)) finalLists.add(name);
        }
        info.plan = { varNames, listNames };
        return { finalVars, finalLists };
      };

      let stageNames = { finalVars: keptVarNames, finalLists: keptListNames };
      if (stageInfo) stageNames = assign(stageInfo, keptVarNames, keptListNames);
      for (const info of infos) {
        if (info === stageInfo) continue;
        const resVars = new Set(stageNames.finalVars);
        const resLists = new Set(stageNames.finalLists);
        for (const e of info.vars) {
          const cloud = isStr(e.name) && e.name.startsWith(CLOUD_PREFIX);
          if ((e.keepName || cloud || !renameStores) && isStr(e.name)) resVars.add(e.name);
        }
        for (const e of info.lists) {
          if ((e.keepName || !renameStores) && isStr(e.name)) resLists.add(e.name);
        }
        assign(info, resVars, resLists);
      }

      this.varByName = new Map();
      this.listByName = new Map();
      this.varByTarget = new Map();
      this.listByTarget = new Map();
      this.varMap = new Map();
      this.listMap = new Map();
      // A project may reuse one variable id in several targets for unrelated
      // local variables (Splatoon reuses `i1`, `x`, `y`, ...).  Ids are only
      // unique within a target, so the flat maps above cannot name them: the
      // last target would overwrite the mapping and every earlier target would
      // rewrite its blocks to a store that belongs somewhere else.  Keep the
      // full mapping per target and let `_renameStores` / `_renameBlocks`
      // resolve in the scope that will actually run the block.
      this.storePlanByTarget = new Map();
      this.stageTarget = stageInfo ? stageInfo.tgt : null;
      const order = stageInfo
        ? [stageInfo, ...infos.filter((info) => info !== stageInfo)]
        : infos;
      for (const info of order) {
        const tname = info.tname;
        let varScope = null, listScope = null;
        if (tname) {
          if (!this.varByTarget.has(tname)) this.varByTarget.set(tname, new Map());
          varScope = this.varByTarget.get(tname);
          if (!this.listByTarget.has(tname)) this.listByTarget.set(tname, new Map());
          listScope = this.listByTarget.get(tname);
        }
        const varPlan = new Map();
        const listPlan = new Map();
        for (const e of info.vars) {
          const name = info.plan.varNames.get(e.id);
          const mapping = e.kept ? [e.id, name] : [nextStoreId(), name];
          varPlan.set(e.id, mapping);
          this.varMap.set(e.id, mapping);
          if (!this.varByName.has(e.name) || e.kept) this.varByName.set(e.name, mapping);
          if (varScope && (!varScope.has(e.name) || e.kept)) varScope.set(e.name, mapping);
        }
        for (const e of info.lists) {
          const name = info.plan.listNames.get(e.id);
          const mapping = e.kept ? [e.id, name] : [nextStoreId(), name];
          listPlan.set(e.id, mapping);
          this.listMap.set(e.id, mapping);
          if (!this.listByName.has(e.name) || e.kept) this.listByName.set(e.name, mapping);
          if (listScope && (!listScope.has(e.name) || e.kept)) listScope.set(e.name, mapping);
        }
        info.plan.varMap = varPlan;
        info.plan.listMap = listPlan;
        this.storePlanByTarget.set(info.tgt, info.plan);
      }
    }

    _storeMappingFor(tgt, kind, id) {
      if (!isStr(id)) return null;
      const plan = tgt ? this.storePlanByTarget.get(tgt) : null;
      const own = plan ? (kind === "v" ? plan.varMap : plan.listMap).get(id) : null;
      if (own) return own;
      if (tgt && this.stageTarget && tgt !== this.stageTarget) {
        const stagePlan = this.storePlanByTarget.get(this.stageTarget);
        const global = stagePlan ? (kind === "v" ? stagePlan.varMap : stagePlan.listMap).get(id) : null;
        if (global) return global;
      }
      return (kind === "v" ? this.varMap : this.listMap).get(id) || null;
    }

    // Broadcasts are numbered before `removeNoops` drops the messages nothing
    // sends or receives, which leaves a gap in the sequence ("A".."D", "F").
    // Renumber the survivors once the removals are done.  A broadcast's id and
    // name may be the same string, so one counter drives both.
    //
    // Variables, lists and broadcasts must not share an id.  Scratch keeps a
    // single variable map per Blockly workspace (the stage variables and
    // broadcasts live in it, and every sprite workspace also holds the stage
    // globals), so `Blockly.Xml` rejects a field whose id belongs to another
    // kind with "Serialized variable type ... does not match variable field",
    // aborting the rest of `domToWorkspace`.  Half the scripts then go missing
    // from the editor even though the VM loads the project fine.
    _compactBroadcasts(targets) {
      const taken = new Set();
      for (const plan of this.storePlanByTarget.values()) {
        for (const m of plan.varMap.values()) taken.add(m[0]);
        for (const m of plan.listMap.values()) taken.add(m[0]);
      }
      for (const m of this.varMap.values()) taken.add(m[0]);
      for (const m of this.listMap.values()) taken.add(m[0]);
      let seq = 0;
      const nextId = () => {
        let id;
        do {
          seq += 1;
          id = encodeId(seq);
        } while (taken.has(id));
        taken.add(id);
        return id;
      };

      // `renameStores` only shortens variables and lists. Broadcast labels are
      // used by name-based dispatch and are preserved; their IDs remain compact.
      this.bcMap = new Map();
      this.bcByName = new Map();
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        const broadcasts = isDict(tgt.broadcasts) ? tgt.broadcasts : {};
        for (const [bid, ent] of Object.entries(broadcasts)) {
          const name = isArr(ent) && ent.length ? ent[0] : ent;
          const short = nextId();
          const mapping = [short, name];
          this.bcMap.set(bid, mapping);
          if (!this.bcByName.has(name)) this.bcByName.set(name, mapping);
        }
      }
      this.stats.broadcasts_renamed = this.bcMap.size;
      this.stats.broadcast_names_renamed = 0;
    }

    // `_collect` numbers every store, including the ones that `removeUnused`
    // is about to drop, so a survivor could inherit "Bb" merely because 50
    // dropped stores were numbered before it.  Once the drop set is known,
    // number the survivors again: kept monitor stores retain their IDs; names follow renameStores, and
    // all other stores are packed into the shortest free strings.  Only
    // the rename maps change here; the store tables are rewritten later by
    // `_renameStores`.
    _compactStoreMappings(targets) {
      this._planStoreMappings(targets, this.droppedVarIds, this.droppedListIds);
      let renamedV = 0, renamedL = 0;
      for (const [id, m] of this.varMap) {
        if (m[0] !== id || m[1] !== this.varOrigName.get(id)) renamedV += 1;
      }
      for (const [id, m] of this.listMap) {
        if (m[0] !== id || m[1] !== this.listOrigName.get(id)) renamedL += 1;
      }
      this.stats.vars_renamed = renamedV;
      this.stats.lists_renamed = renamedL;
    }

    _collect(targets) {
      let bcIdSeq = 0;
      const total = Math.max(targets.length, 1);
      // shortenIds owns internal block ids.  Broadcast labels are kept as-is.
      const nextBcId = () => encodeId(++bcIdSeq);
      for (let idx = 0; idx < targets.length; idx++) {
        const tgt = targets[idx];
        if (!isDict(tgt)) continue;
        const tname = tgt.name;
        if (tgt.isStage) this.stageName = tname;
        const variables = isDict(tgt.variables) ? tgt.variables : {};
        const lists = isDict(tgt.lists) ? tgt.lists : {};
        // Original names are indexed before anything is renamed: block fields
        // and monitors still point at them when the mappings are applied.
        for (const [vid, ent] of Object.entries(variables)) {
          const name = isArr(ent) && ent.length ? ent[0] : String(ent);
          this.varOrigName.set(vid, name);
          if (isStr(name) && name.startsWith(CLOUD_PREFIX)) this.varCloudIds.add(vid);
          if (!this.varNameIds.has(name)) this.varNameIds.set(name, new Set());
          this.varNameIds.get(name).add(vid);
        }
        for (const [lid, ent] of Object.entries(lists)) {
          const name = isArr(ent) && ent.length ? ent[0] : String(ent);
          this.listOrigName.set(lid, name);
          if (!this.listNameIds.has(name)) this.listNameIds.set(name, new Set());
          this.listNameIds.get(name).add(lid);
        }
        const broadcasts = isDict(tgt.broadcasts) ? tgt.broadcasts : {};
        for (const [bid, ent] of Object.entries(broadcasts)) {
          const name = isArr(ent) && ent.length ? ent[0] : ent;
          const mapping = [nextBcId(), name];
          this.bcMap.set(bid, mapping);
          if (!this.bcByName.has(name)) this.bcByName.set(name, mapping);
        }
        this.progress("collect", (idx + 1) / total, "Collecting variables, lists, and broadcasts...");
      }
      this._planStoreMappings(targets, null, null);
      let renamedV = 0, renamedL = 0;
      for (const [id, m] of this.varMap) {
        if (m[0] !== id || m[1] !== this.varOrigName.get(id)) renamedV += 1;
      }
      for (const [id, m] of this.listMap) {
        if (m[0] !== id || m[1] !== this.listOrigName.get(id)) renamedL += 1;
      }
      this.stats.vars_renamed = renamedV;
      this.stats.lists_renamed = renamedL;
      this.stats.broadcasts_renamed = this.bcMap.size;
    }

    // ------------------------------------------------------------------
    _scanUsage(targets, monitors) {
      const usedV = new Set(), usedL = new Set();
      const readV = new Set(), readL = new Set();
      const writeV = new Set(), writeL = new Set();
      const showV = new Set(), showL = new Set();
      const visibleV = new Set(), visibleL = new Set();
      const standaloneV = new Set(), standaloneL = new Set();
      const sensedV = new Set();
      const unknownReadV = new Set(), unknownReadL = new Set();

      const mark = (kind, pid, name) => {
        const used = kind === "v" ? usedV : usedL;
        const known = kind === "v" ? this.varMap : this.listMap;
        const byName = kind === "v" ? this.varNameIds : this.listNameIds;
        if (isStr(pid) && known.has(pid)) used.add(pid);
        else if (name !== null && name !== undefined) {
          const ids = byName.get(name);
          if (ids) addAll(used, ids);
        }
      };
      const markUnknownField = (pid) => {
        if (!isStr(pid)) return;
        // An unknown field can name a variable or a list; the same id may
        // exist in both tables, so mark both rather than guessing the kind.
        if (this.varMap.has(pid)) {
          usedV.add(pid); readV.add(pid); unknownReadV.add(pid);
        }
        if (this.listMap.has(pid)) {
          usedL.add(pid); readL.add(pid); unknownReadL.add(pid);
        }
      };
      const markRead = (kind, pid, name) => {
        const table = kind === "v" ? this.varMap : this.listMap;
        const byName = kind === "v" ? this.varNameIds : this.listNameIds;
        const out = kind === "v" ? readV : readL;
        if (isStr(pid) && table.has(pid)) out.add(pid);
        else if (name !== null && name !== undefined) {
          const ids = byName.get(name);
          if (ids) addAll(out, ids);
        }
      };
      const scanInput = (node) => {
        if (!isArr(node)) return;
        if (node.length && (node[0] === 12 || node[0] === 13)) {
          const name = node.length > 1 ? node[1] : null;
          const pid = node.length > 2 ? node[2] : null;
          const kind = node[0] === 12 ? "v" : "l";
          mark(kind, pid, name);
          markRead(kind, pid, name);
          return;
        }
        for (const item of node) scanInput(item);
      };
      const scanIds = (node) => {
        if (isDict(node)) {
          for (const value of Object.values(node)) scanIds(value);
        } else if (isArr(node)) {
          for (const value of node) scanIds(value);
        } else if (isStr(node)) {
          if (this.varMap.has(node)) usedV.add(node);
          else if (this.listMap.has(node)) usedL.add(node);
        }
      };

      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        scanIds(tgt.blocks);
        const blocks = isDict(tgt.blocks) ? tgt.blocks : {};
        for (const blk of Object.values(blocks)) {
          if (isArr(blk)) {
            if (blk.length && (blk[0] === 12 || blk[0] === 13)) {
              const name = blk.length > 1 ? blk[1] : null;
              const pid = blk.length > 2 ? blk[2] : null;
              const kind = blk[0] === 12 ? "v" : "l";
              mark(kind, pid, name);
              const table = kind === "v" ? this.varMap : this.listMap;
              const byName = kind === "v" ? this.varNameIds : this.listNameIds;
              const targetSet = kind === "v" ? standaloneV : standaloneL;
              if (isStr(pid) && table.has(pid)) targetSet.add(pid);
              else if (name !== null && name !== undefined) {
                const ids = byName.get(name);
                if (ids) addAll(targetSet, ids);
              }
            }
            continue;
          }
          if (!isDict(blk)) continue;
          const op = blk.opcode;
          const fields = blk.fields;
          if (isDict(fields)) {
            for (const [k, fv] of Object.entries(fields)) {
              if (!isArr(fv) || !fv.length) continue;
              const fid = fv.length > 1 ? fv[1] : null;
              const fname = fv[0];
              if (k === "VARIABLE") {
                mark("v", fid, fname);
                const ids = isStr(fid) && this.varMap.has(fid)
                  ? new Set([fid])
                  : (this.varNameIds.get(fname) || new Set());
                if (VAR_WRITE_OPS.has(op)) addAll(writeV, ids);
                else if (op === "data_showvariable") addAll(showV, ids);
                else if (op === "data_hidevariable") { /* hidden only */ }
                else addAll(readV, ids);
              } else if (k === "LIST") {
                mark("l", fid, fname);
                const ids = isStr(fid) && this.listMap.has(fid)
                  ? new Set([fid])
                  : (this.listNameIds.get(fname) || new Set());
                if (LIST_WRITE_OPS.has(op)) addAll(writeL, ids);
                else if (op === "data_showlist") addAll(showL, ids);
                else if (op === "data_hidelist") { /* hidden only */ }
                else addAll(readL, ids);
              } else {
                markUnknownField(fid);
              }
            }
            if (op === "sensing_of") {
              const prop = fields.PROPERTY;
              if (isArr(prop) && prop.length && prop[0] !== null && prop[0] !== undefined) {
                const ids = this.varNameIds.get(prop[0]);
                if (ids) { addAll(usedV, ids); addAll(readV, ids); addAll(sensedV, ids); }
              }
            }
          }
          if (isDict(blk.inputs)) {
            for (const value of Object.values(blk.inputs)) scanInput(value);
          }
          if (blk.topLevel === true && (op === "data_variable" || op === "data_listcontents")) {
            const fv = (fields || {})[op === "data_variable" ? "VARIABLE" : "LIST"];
            let ids = new Set();
            if (isArr(fv) && fv.length) {
              const fid = fv.length > 1 ? fv[1] : null;
              const table = op === "data_variable" ? this.varMap : this.listMap;
              const byName = op === "data_variable" ? this.varNameIds : this.listNameIds;
              if (isStr(fid) && table.has(fid)) ids = new Set([fid]);
              else {
                const found = byName.get(fv[0]);
                if (found) ids = new Set(found);
              }
            }
            addAll(op === "data_variable" ? standaloneV : standaloneL, ids);
          }
        }
      }

      for (const mon of (isArr(monitors) ? monitors : [])) {
        if (!isDict(mon)) continue;
        scanIds(mon);
        const op = mon.opcode;
        if (op !== "data_variable" && op !== "data_listcontents") continue;
        const mid = mon.id;
        const pkey = op === "data_variable" ? "VARIABLE" : "LIST";
        const pname = (mon.params || {})[pkey];
        const table = op === "data_variable" ? this.varMap : this.listMap;
        const byName = op === "data_variable" ? this.varNameIds : this.listNameIds;
        const used = op === "data_variable" ? usedV : usedL;
        let ids = new Set();
        if (isStr(mid) && table.has(mid)) {
          ids = new Set([mid]); used.add(mid);
        } else if (pname !== null && pname !== undefined) {
          ids = new Set(byName.get(pname) || []); addAll(used, ids);
        }
        if (mon.visible !== false) {
          addAll(op === "data_variable" ? visibleV : visibleL, ids);
        }
      }

      this.usedVarIds = intersect(usedV, union(readV, writeV, showV, visibleV, standaloneV));
      this.usedListIds = intersect(usedL, union(readL, writeL, showL, visibleL, standaloneL));
      this.readVarIds = readV; this.readListIds = readL;
      this.writeVarIds = writeV; this.writeListIds = writeL;
      this.showVarIds = showV; this.showListIds = showL;
      this.visibleVarIds = visibleV; this.visibleListIds = visibleL;
      this.standaloneVarIds = standaloneV; this.standaloneListIds = standaloneL;
      this.sensedVarIds = sensedV;
      this.unknownReadVarIds = unknownReadV; this.unknownReadListIds = unknownReadL;
      this.displayVarIds = union(visibleV, showV, standaloneV);
      this.displayListIds = union(visibleL, showL, standaloneL);
    }

    _dropObscuredShadows(targets) {
      const st = this.stats;
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        const blocks = tgt.blocks;
        if (!isDict(blocks)) continue;
        for (const blk of Object.values(blocks)) {
          if (!isDict(blk) || !isDict(blk.inputs)) continue;
          for (const [key, value] of Object.entries(blk.inputs)) {
            if (!isArr(value) || value.length < 3 || value[0] !== 3) continue;
            const covered = value[1];
            if (isStr(covered)) {
              if (!has(blocks, covered)) continue;
            } else if (isArr(covered)) {
              if (!covered.length || !isInt(covered[0])) continue;
            } else {
              continue;
            }
            blk.inputs[key] = [2, covered];
            st.obscured_shadows_removed += 1;
          }
        }
      }
    }

    _removeUnreachable(project) {
      const targets = project.targets;
      if (!isArr(targets)) return;
      const st = this.stats;
      const blocksByTi = targets.map((tgt) => (isDict(tgt) && isDict(tgt.blocks) ? tgt.blocks : {}));

      const defsByCode = new Map();
      const receivers = [];
      blocksByTi.forEach((blocks, ti) => {
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk)) continue;
          const op = blk.opcode;
          if (op === "procedures_definition") {
            const cb = (blk.inputs || {}).custom_block;
            const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
            const proto = isStr(pid) ? blocks[pid] : null;
            const mut = (proto || {}).mutation || {};
            const code = mut.proccode;
            if (isStr(code)) {
              const key = ti + "\u0000" + code;
              if (!defsByCode.has(key)) defsByCode.set(key, []);
              defsByCode.get(key).push(bid);
            }
          } else if (op === "event_whenbroadcastreceived") {
            const fv = (blk.fields || {}).BROADCAST_OPTION;
            if (isArr(fv) && fv.length) {
              const bidId = fv.length > 1 ? fv[1] : null;
              receivers.push([ti, bid, isStr(bidId) ? bidId : null, isStr(fv[0]) ? fv[0] : null]);
            }
          }
        }
      });

      const isTopRoot = (op) => {
        if (!isStr(op)) return true;
        if (op === "event_whenbroadcastreceived") return false;
        if (op === "procedures_definition" || op === "procedures_prototype") return false;
        if (op === "control_start_as_clone" || op.startsWith("event_when")) return true;
        if (DATA_REPORTER_OPS.has(op)) return true;
        if (op.startsWith("data_")) return false;
        if (op.startsWith("motion_") || op.startsWith("looks_") ||
            op.startsWith("sound_") || op.startsWith("pen_")) return false;
        if (op.startsWith("control_")) return false;
        if (SENSING_STACK_OPS.has(op)) return false;
        if (op.startsWith("sensing_")) return true;
        if (op.startsWith("operator_") || op.startsWith("argument_reporter")) return true;
        if (LOOSE_STACK_OPS.has(op)) return false;
        return true;
      };

      const reachable = targets.map(() => new Set());
      const queue = [];
      let qhead = 0;
      const sentIds = new Set();
      const sentNames = new Set();
      let unknownBroadcastSend = false;
      const enqueue = (ti, bid) => {
        if (isStr(bid) && ti >= 0 && ti < blocksByTi.length &&
            has(blocksByTi[ti], bid) && !reachable[ti].has(bid)) {
          queue.push([ti, bid]);
        }
      };

      blocksByTi.forEach((blocks, ti) => {
        for (const [bid, blk] of Object.entries(blocks)) {
          if (isArr(blk)) enqueue(ti, bid);
          else if (isDict(blk) && (blk.topLevel === true || blk.parent == null) && isTopRoot(blk.opcode)) enqueue(ti, bid);
        }
      });

      const addBroadcastValue = (value, ti, seen) => {
        if (!seen) seen = new Set();
        if (isArr(value)) {
          if (value.length && value[0] === 11) {
            if (value.length > 1 && isStr(value[1])) sentNames.add(value[1]);
            if (value.length > 2 && isStr(value[2])) sentIds.add(value[2]);
            return;
          }
          for (let i = 1; i < value.length; i++) addBroadcastValue(value[i], ti, seen);
        } else if (isDict(value)) {
          if (has(value, "opcode") || has(value, "inputs") || has(value, "fields")) {
            const fv = (value.fields || {}).BROADCAST_OPTION;
            if (isArr(fv) && fv.length) {
              if (isStr(fv[0])) sentNames.add(fv[0]);
              if (fv.length > 1 && isStr(fv[1])) sentIds.add(fv[1]);
            }
            const inputs = value.inputs;
            if (isDict(inputs)) {
              for (const item of Object.values(inputs)) addBroadcastValue(item, ti, seen);
            }
          } else {
            for (const item of Object.values(value)) addBroadcastValue(item, ti, seen);
          }
        } else if (isStr(value)) {
          if (seen.has(value)) return;
          seen.add(value);
          const blk = blocksByTi[ti][value];
          if (isDict(blk)) addBroadcastValue(blk, ti, seen);
        }
      };

      const processQueue = () => {
        while (qhead < queue.length) {
          const [ti, bid] = queue[qhead++];
          if (reachable[ti].has(bid)) continue;
          const blk = blocksByTi[ti][bid];
          if (blk === undefined) continue;
          reachable[ti].add(bid);
          if (isArr(blk) || !isDict(blk)) continue;
          const op = blk.opcode;
          const inputs = blk.inputs;
          if (isDict(inputs)) {
            for (const value of Object.values(inputs)) {
              if (!isArr(value)) continue;
              for (let i = 1; i < value.length; i++) {
                if (isStr(value[i])) enqueue(ti, value[i]);
              }
            }
          }
          if (isStr(blk.next)) enqueue(ti, blk.next);
          if (op === "procedures_definition") {
            const cb = (blk.inputs || {}).custom_block;
            if (isArr(cb) && cb.length > 1) enqueue(ti, cb[1]);
          } else if (op === "procedures_call") {
            const code = (blk.mutation || {}).proccode;
            if (isStr(code)) {
              for (const hat of (defsByCode.get(ti + "\u0000" + code) || [])) enqueue(ti, hat);
            }
          }
          if (op === "event_broadcast" || op === "event_broadcastandwait") {
            const broadcastInput = (blk.inputs || {}).BROADCAST_INPUT;
            if (!isArr(broadcastInput) || broadcastInput.length < 2) {
              unknownBroadcastSend = true;
            } else {
              const broadcastValue = broadcastInput[1];
              if (isArr(broadcastValue)) {
 if (broadcastValue[0] !== 11 || !isStr(broadcastValue[1])) unknownBroadcastSend = true;
              } else if (isStr(broadcastValue)) {
                const menu = blocksByTi[ti][broadcastValue];
 const field = menu && menu.opcode === "event_broadcast_menu"
 ? (menu.fields || {}).BROADCAST_OPTION : null;
                if (!isArr(field) || !isStr(field[0])) unknownBroadcastSend = true;
              } else {
                unknownBroadcastSend = true;
              }
            }
            addBroadcastValue(blk.inputs, ti);
            addBroadcastValue(blk.fields, ti);
          }
        }
      };

      processQueue();
      for (;;) {
        let activated = false;
        for (const [ti, bid, bidId, name] of receivers) {
          if (reachable[ti].has(bid)) continue;
          if (unknownBroadcastSend || (bidId !== null && sentIds.has(bidId)) ||
              (name !== null && sentNames.has(name))) {
            enqueue(ti, bid);
            activated = true;
          }
        }
        if (!activated) break;
        processQueue();
      }

      targets.forEach((tgt, ti) => {
        if (!isDict(tgt)) return;
        const blocks = blocksByTi[ti];
        if (Object.keys(blocks).length > 0 && reachable[ti].size === 0) {
          for (const bid of Object.keys(blocks)) reachable[ti].add(bid);
        }
        const kept = {};
        for (const [bid, blk] of Object.entries(blocks)) {
          if (reachable[ti].has(bid)) kept[bid] = blk;
        }
        st.unreachable_blocks_removed += Object.keys(blocks).length - Object.keys(kept).length;
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!has(kept, bid) && isDict(blk) && blk.opcode === "procedures_definition") {
            st.procs_removed += 1;
          }
        }
        for (const blk of Object.values(kept)) {
          if (!isDict(blk)) continue;
          if (isStr(blk.next) && !has(kept, blk.next)) blk.next = null;
          if (isStr(blk.parent) && !has(kept, blk.parent)) blk.parent = null;
        }
        tgt.blocks = kept;
        const comments = tgt.comments;
        if (isDict(comments)) {
          const out = {};
          for (const [cid, c] of Object.entries(comments)) {
            if (!isDict(c)) continue;
            if (commentSurvives(tgt, c, kept)) out[cid] = c;
          }
          st.unreachable_comments_removed += Object.keys(comments).length - Object.keys(out).length;
          tgt.comments = out;
        }
      });

      // Delete detached reporter islands, including nested reporters. Shared children keep the island intact.
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        const blocks = tgt.blocks;
        const incoming = new Map();
        for (const [parentId, blk] of Object.entries(blocks)) {
          if (!isDict(blk)) continue;
          for (const entry of Object.values(blk.inputs || {})) {
            if (!isArr(entry)) continue;
            for (let i = 1; i < entry.length; i++) {
              const childId = entry[i];
              if (isStr(childId) && has(blocks, childId)) {
                if (!incoming.has(childId)) incoming.set(childId, new Set());
                incoming.get(childId).add(parentId);
              }
            }
          }
        }
        const isReporter = blk => {
          if (!isDict(blk)) return false;
          const op = blk.opcode || "";
          return op.startsWith("operator_") || DATA_REPORTER_OPS.has(op) ||
          REUSE_REPORTER_OPS.has(op) || op.endsWith("_menu");
        };
        const roots = Object.entries(blocks).filter(([id, blk]) =>
        isReporter(blk) && (blk.topLevel === true || blk.parent == null) &&
        !(incoming.get(id) && incoming.get(id).size)
        );
        for (const [rootId] of roots) {
          if (!has(blocks, rootId)) continue;
          const island = new Set();
          const pending = [rootId];
          while (pending.length) {
            const id = pending.pop();
            if (island.has(id) || !isReporter(blocks[id])) continue;
            island.add(id);
            for (const entry of Object.values(blocks[id].inputs || {})) {
              if (!isArr(entry)) continue;
              for (let i = 1; i < entry.length; i++) {
                const childId = entry[i];
                if (isStr(childId) && isReporter(blocks[childId])) pending.push(childId);
              }
            }
          }
          const shared = [...island].some(id =>
          [...(incoming.get(id) || [])].some(parentId => !island.has(parentId))
          );
          if (shared) continue;
          for (const id of island) {
            delete blocks[id];
            st.unreachable_blocks_removed++;
          }
          if (isDict(tgt.comments)) {
            for (const [commentId, comment] of Object.entries(tgt.comments)) {
              if (isDict(comment) && isStr(comment.blockId) && island.has(comment.blockId)) {
                delete tgt.comments[commentId];
                st.unreachable_comments_removed++;
              }
            }
          }
        }
      }
const usedBcIds = new Set(sentIds);
      const usedBcNames = new Set(sentNames);
      blocksByTi.forEach((blocks, ti) => {
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!reachable[ti].has(bid) || !isDict(blk)) continue;
          const fv = (blk.fields || {}).BROADCAST_OPTION;
          if (isArr(fv) && fv.length) {
            if (isStr(fv[0])) usedBcNames.add(fv[0]);
            if (fv.length > 1 && isStr(fv[1])) usedBcIds.add(fv[1]);
          }
          addBroadcastValue(blk.inputs, ti);
        }
      });
      addAll(usedBcIds, sentIds);
      addAll(usedBcNames, sentNames);
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.broadcasts)) continue;
        const out = {};
        for (const [bid, ent] of Object.entries(tgt.broadcasts)) {
          const name = isArr(ent) && ent.length ? ent[0] : ent;
          if (unknownBroadcastSend || (isStr(bid) && usedBcIds.has(bid)) ||
              (isStr(name) && usedBcNames.has(name))) {
            out[bid] = ent;
          }
        }
        st.broadcasts_removed += Object.keys(tgt.broadcasts).length - Object.keys(out).length;
        tgt.broadcasts = out;
      }
    }

    _dropUnused(targets) {
      const st = this.stats;
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (isDict(tgt.variables)) {
          let n = 0;
          for (const k of Object.keys(tgt.variables)) {
            if (!this.usedVarIds.has(k)) { delete tgt.variables[k]; n++; }
          }
          st.vars_removed += n;
        }
        if (isDict(tgt.lists)) {
          let n = 0;
          for (const k of Object.keys(tgt.lists)) {
            if (!this.usedListIds.has(k)) { delete tgt.lists[k]; n++; }
          }
          st.lists_removed += n;
        }
      }
    }

    _clearInitialValues(targets) {
      const st = this.stats;
      const self = this;
      const scripts = [];
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        const blocks = tgt.blocks;
        if (!isDict(blocks)) continue;
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk) || blk.topLevel !== true) continue;
          if (blk.opcode === "procedures_definition") {
            const nxt = blk.next;
            if (isStr(nxt) && has(blocks, nxt)) scripts.push([blocks, nxt, tgt]);
          } else {
            scripts.push([blocks, bid, tgt]);
          }
        }
      }

      // A variable id may be reused by several targets.  Resolve a block's
      // reference in the scope that will run it (the sprite, then the stage),
      // not against a project-wide id table.  Without this, a write in one
      // sprite could be mistaken for an initialization of another sprite's
      // unrelated local store and clear a starting value that a script reads.
      let refTgt = null;
      let declTgt = null;
      const storeTable = (tgt, kind) => {
        if (!isDict(tgt)) return null;
        const table = kind === "v" ? tgt.variables : tgt.lists;
        return isDict(table) ? table : null;
      };
      const tableHasId = (tgt, kind, id) => {
        const table = storeTable(tgt, kind);
        return !!table && isStr(id) && has(table, id);
      };
      const tableHasName = (tgt, kind, name) => {
        const table = storeTable(tgt, kind);
        if (!table || !isStr(name)) return false;
        for (const ent of Object.values(table)) {
          if (isArr(ent) && ent.length && ent[0] === name) return true;
        }
        return false;
      };
      const storeVisible = (kind, id, name) => {
        if (!refTgt || !declTgt) return true;
        if (refTgt === declTgt) return true;
        if (isStr(id)) {
          if (tableHasId(refTgt, kind, id)) return false;
          return declTgt === self.stageTarget && tableHasId(declTgt, kind, id);
        }
        if (tableHasName(refTgt, kind, name)) return false;
        return declTgt === self.stageTarget && tableHasName(declTgt, kind, name);
      };
      const fieldMatches = (fv, kind, sid, sname) => {
        if (!isArr(fv) || !fv.length) return false;
        const fid = fv.length > 1 ? fv[1] : null;
        if (isStr(fid) && fid === sid) return storeVisible(kind, sid, sname);
        if (isStr(fid) && (tableHasId(refTgt, kind, fid) || tableHasId(self.stageTarget, kind, fid))) {
          return false;
        }
        return fv[0] === sname && storeVisible(kind, null, sname);
      };
      const primitiveMatches = (p, kind, sid, sname) => {
        if (!isArr(p) || !p.length) return false;
        if (kind === "v" && p[0] !== 12) return false;
        if (kind === "l" && p[0] !== 13) return false;
        const pid = p.length > 2 ? p[2] : null;
        if (isStr(pid) && pid === sid) return storeVisible(kind, sid, sname);
        if (isStr(pid) && (tableHasId(refTgt, kind, pid) || tableHasId(self.stageTarget, kind, pid))) {
          return false;
        }
        return p.length > 1 && p[1] === sname && storeVisible(kind, null, sname);
      };
      const reporterReads = (blocks, blk, kind, sid, sname, seen) => {
        if (!isDict(blk)) return false;
        const op = blk.opcode;
        const fields = blk.fields || {};
        if (kind === "v") {
          const fv = fields.VARIABLE;
          if (isArr(fv) && fieldMatches(fv, "v", sid, sname)) {
            // A set used as an expression is unusual, but reading is the safe
            // direction.
            return true;
          }
          if (op === "sensing_of") {
            const prop = fields.PROPERTY;
            if (isArr(prop) && prop.length && prop[0] === sname) return true;
          }
        } else {
          const fv = fields.LIST;
          if (isArr(fv) && fieldMatches(fv, "l", sid, sname)) return true;
        }
        const inputs = blk.inputs;
        if (isDict(inputs)) {
          for (const [key, value] of Object.entries(inputs)) {
            if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
            if (exprReads(blocks, value, kind, sid, sname, seen)) return true;
          }
        }
        return false;
      };
      const exprReads = (blocks, value, kind, sid, sname, seen) => {
        if (!isArr(value)) return false;
        if (value.length && isInt(value[0]) && (value[0] === 12 || value[0] === 13)) {
          return primitiveMatches(value, kind, sid, sname);
        }
        for (const item of value) {
          if (isArr(item)) {
            if (exprReads(blocks, item, kind, sid, sname, seen)) return true;
          } else if (isStr(item) && has(blocks, item)) {
            if (seen.has(item)) continue;
            seen.add(item);
            if (reporterReads(blocks, blocks[item], kind, sid, sname, seen)) return true;
          }
        }
        return false;
      };
      const blockAccess = (blocks, blk, kind, sid, sname) => {
        if (!isDict(blk)) return [false, false, false];
        const op = blk.opcode;
        const fields = blk.fields || {};
        const inputs = blk.inputs || {};
        let inputReads = false;
        for (const [key, value] of Object.entries(inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          if (exprReads(blocks, value, kind, sid, sname, new Set())) {
            inputReads = true;
            break;
          }
        }
        let reads = inputReads;
        let writes = false;
        let pure = false;
        const fv = fields[kind === "v" ? "VARIABLE" : "LIST"];
        const matches = fieldMatches(fv, kind, sid, sname);
        if (kind === "v") {
          if (matches) {
            if (op === "data_setvariableto") {
              writes = true;
              // Reading the same variable in VALUE means the old value is
              // used, so this is not an initialization.
              pure = !inputReads;
            } else if (op === "data_changevariableby") {
              reads = true;
              writes = true;
            } else if (op === "control_for_each") {
              writes = true;
            } else if (op === "data_variable") {
              reads = true;
            } else if (op === "data_showvariable" || op === "data_hidevariable") {
              /* display only */
            } else {
              // Unknown extension block using a VARIABLE field.
              reads = true;
            }
          }
          if (op === "sensing_of") {
            const prop = fields.PROPERTY;
            if (isArr(prop) && prop.length && prop[0] === sname) reads = true;
          }
        } else if (matches) {
          if (op === "data_deletealloflist") {
            writes = true;
            pure = true;
          } else if (LIST_WRITE_OPS.has(op)) {
            writes = true;
          } else if (LIST_READ_OPS.has(op)) {
            reads = true;
          } else if (op === "data_showlist" || op === "data_hidelist") {
            /* display only */
          } else {
            reads = true;
          }
        }
        return [reads, writes, pure];
      };
      const successors = (blocks, blk) => {
        const out = [];
        const nxt = blk.next;
        if (isStr(nxt) && has(blocks, nxt)) out.push(nxt);
        const inputs = blk.inputs || {};
        for (const key of ["SUBSTACK", "SUBSTACK2"]) {
          const value = inputs[key];
          if (!isArr(value)) continue;
          for (let i = 1; i < value.length; i++) {
            if (isStr(value[i]) && has(blocks, value[i])) out.push(value[i]);
          }
        }
        return out;
      };
      const analyzeScript = (blocks, start, kind, sid, sname) => {
        let touched = false;
        let hasInit = false;
        const work = [[start, false]];
        const seen = new Set();
        while (work.length) {
          let [bid, initialized] = work.pop();
          const sKey = bid + "|" + (initialized ? 1 : 0);
          if (seen.has(sKey)) continue;
          seen.add(sKey);
          const blk = blocks[bid];
          if (!isDict(blk)) continue;
          const [reads, writes, pure] = blockAccess(blocks, blk, kind, sid, sname);
          if (reads || writes) touched = true;
          if (reads && !initialized) return [touched, false, hasInit];
          if (writes && pure) {
            initialized = true;
            hasInit = true;
          }
          for (const nxt of successors(blocks, blk)) work.push([nxt, initialized]);
        }
        return [touched, true, hasInit];
      };
      const eligible = (kind, sid) => {
        const used = kind === "v" ? self.usedVarIds : self.usedListIds;
        if (!used.has(sid)) return false;
        if (kind === "v") {
          if (self.varCloudIds.has(sid)) return false;
          if (self.displayVarIds.has(sid)) return false;
          if (self.unknownReadVarIds.has(sid)) return false;
        } else {
          if (self.displayListIds.has(sid)) return false;
          if (self.unknownReadListIds.has(sid)) return false;
        }
        return true;
      };
      const canClear = (kind, sid, sname, storeTgt) => {
        let touchedAny = false;
        let initializedAny = false;
        for (const [blocks, start, scriptTgt] of scripts) {
          refTgt = scriptTgt;
          declTgt = storeTgt;
          const [touched, safe, hasInit] = analyzeScript(blocks, start, kind, sid, sname);
          if (!touched) continue;
          touchedAny = true;
          if (!safe) return false;
          initializedAny = initializedAny || hasInit;
        }
        return touchedAny && initializedAny;
      };

      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (isDict(tgt.variables)) {
          for (const [vid, ent] of Object.entries(tgt.variables)) {
            if (!isArr(ent) || ent.length < 2) continue;
            if (!eligible("v", vid)) continue;
            if (ent[1] === "") continue;
            const oldSize = JSON.stringify(ent[1]);
            // Blanking must save a meaningful amount of JSON.  A short value
            // (a number, a boolean, "1") is barely shorter than "" while still
            // changing what the project stores, so leave those alone.
            if (!oldSize || oldSize.length < 6) continue;
            const name = ent.length ? ent[0] : this.varOrigName.get(vid);
            if (canClear("v", vid, name, tgt)) {
              ent[1] = "";
              st.vars_initialized += 1;
            }
          }
        }
        if (isDict(tgt.lists)) {
          for (const [lid, ent] of Object.entries(tgt.lists)) {
            if (!isArr(ent) || ent.length < 2) continue;
            if (!eligible("l", lid)) continue;
            if (isArr(ent[1]) && ent[1].length === 0) continue;
            const oldSize = JSON.stringify(ent[1]);
            if (!oldSize || oldSize.length < 6) continue;
            const name = ent.length ? ent[0] : this.listOrigName.get(lid);
            if (canClear("l", lid, name, tgt)) {
              ent[1] = [];
              st.lists_initialized += 1;
            }
          }
        }
      }
    }

    _renameStores(targets) {
      const dropV = this.options.removeUnused;
      const st = this.stats;
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (isDict(tgt.variables) && Object.keys(tgt.variables).length) {
          const out = {};
          const varPlan = this.storePlanByTarget.get(tgt);
          for (const [k, ent] of Object.entries(tgt.variables)) {
            if (dropV && this.droppedVarIds.has(k)) { st.vars_removed += 1; continue; }
            const m = (varPlan && varPlan.varMap.get(k)) || this.varMap.get(k);
            if (!m) { out[k] = ent; continue; }
            out[m[0]] = [m[1], ...ent.slice(1)];
          }
          tgt.variables = out;
        }
        if (isDict(tgt.lists) && Object.keys(tgt.lists).length) {
          const out = {};
          const listPlan = this.storePlanByTarget.get(tgt);
          for (const [k, ent] of Object.entries(tgt.lists)) {
            if (dropV && this.droppedListIds.has(k)) { st.lists_removed += 1; continue; }
            const m = (listPlan && listPlan.listMap.get(k)) || this.listMap.get(k);
            if (!m) { out[k] = ent; continue; }
            out[m[0]] = [m[1], ...ent.slice(1)];
          }
          tgt.lists = out;
        }
        if (isDict(tgt.broadcasts) && Object.keys(tgt.broadcasts).length) {
          const out = {};
          for (const [k, ent] of Object.entries(tgt.broadcasts)) {
            const m = this.bcMap.get(k);
            if (!m) out[k] = ent;
            else if (isArr(ent)) out[m[0]] = [m[1], ...ent.slice(1)];
            else out[m[0]] = m[1];
          }
          tgt.broadcasts = out;
        }
      }
    }

    // ------------------------------------------------------------------
    _processTarget(tgt) {
      if (!isDict(tgt)) return;
      const o = this.options;
      const st = this.stats;
      if (o.stripDefaults) {
        for (const [key, dflt] of TARGET_DEFAULTS) {
          if (has(tgt, key) && looseEq(tgt[key], dflt)) {
            delete tgt[key];
            st.fields_removed += 1;
          }
        }
        for (const key of ["lists", "broadcasts", "comments"]) {
          if (has(tgt, key) && isDict(tgt[key]) && Object.keys(tgt[key]).length === 0) {
            delete tgt[key];
            st.fields_removed += 1;
          }
        }
        // Do not drop layerOrder.  The deserializer sorts targets by it, but
        // an undefined value compares as NaN and is treated as equal to every
        // other layer, so a missing layer can move a sprite to the front.  The
        // saved bytes are tiny compared with putting a background overlay in
        // front of the whole scene.
        for (const cos of (isArr(tgt.costumes) ? tgt.costumes : [])) {
          if (!isDict(cos)) continue;
          // `bitmapResolution` is ignored for SVG costumes, but it is
          // load-bearing for bitmaps: scratch-vm doubles a bitmap only when it
          // sees exactly 1 (load-costume.js: `scale = bitmapResolution === 1 ?
          // 2 : 1`) and then records it as resolution 2.  Without the key the
          // pixels stay 1x while the costume is still treated as resolution 2,
          // so it renders at half size.  Drop it for SVG only.
          // `rotationCenterX/Y: 0` is never droppable: an explicit 0 is the
          // top-left corner, while a missing key makes the VM use the centre of
          // the image as the pivot.
          // `md5ext` is only redundant when it matches assetId.dataFormat, the
          // name the VM actually reads out of the zip.  Keep any other value so
          // an unusual project still loads the same file it did before.
          if (has(cos, "bitmapResolution") && isStr(cos.dataFormat) &&
              cos.dataFormat.toLowerCase() === "svg" && looseEq(cos.bitmapResolution, 1)) {
            delete cos.bitmapResolution;
            st.fields_removed += 1;
          }
          if (has(cos, "md5ext") && isStr(cos.assetId) && isStr(cos.dataFormat) &&
              cos.md5ext === `${cos.assetId}.${cos.dataFormat}`) {
            delete cos.md5ext;
            st.fields_removed += 1;
          }
          for (const key of ["rotationCenterX", "rotationCenterY"]) {
            const v = cos[key];
            if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v)) {
              const r = Number(v.toFixed(4));
              if (r !== v) {
                cos[key] = r;
                st.float_values_rounded += 1;
              }
            }
          }
        }
      }

      const blocks = tgt.blocks;
      if (isDict(blocks) && Object.keys(blocks).length) this._dropDeadHideBlocks(blocks);
      this._extractTargetDuplicates(tgt);
      this._finalizeTargetBlocks(tgt, true);

      if (o.stripComments) this._stripComments(tgt);
      if (o.compactWorkspace) this._compactWorkspace(tgt);
    }

    _extractTargetDuplicates(tgt) {
      if (!isDict(tgt)) return;
      const blocks = tgt.blocks;
      if (!isDict(blocks) || !Object.keys(blocks).length) return;
      const o = this.options;
      if (o.extractDuplicates) this._extractDuplicates(blocks);
      if (o.nearDuplicates) this._extractNearDuplicates(blocks);
    }

    // Normalise the blocks a target has after a pass.  Extra optimization
    // passes reuse this with `rename = false`: their generated blocks already
    // have short ids, and renumbering every existing block once per pass would
    // inflate the reported rename count without making the project smaller.
    _finalizeTargetBlocks(tgt, rename) {
      if (!isDict(tgt)) return;
      const o = this.options;
      const blocks = tgt.blocks;
      let idMap = new Map();
      if (isDict(blocks) && Object.keys(blocks).length) {
        this._normalizeParentMarkers(blocks);
        this._normalizeMutations(blocks);
        if (o.compressProcs && rename) this._compressProcs(blocks);
        if (o.shortenIds) this._shortenArgumentIds(blocks);
        if (o.shortenIds && rename) {
          const pair = this._renameBlocks(blocks, tgt);
          tgt.blocks = pair[0];
          idMap = pair[1];
        } else {
          this._stripBlockDefaults(blocks);
        }
      }

      if (idMap.size && isDict(tgt.comments)) {
        for (const c of Object.values(tgt.comments)) {
          if (isDict(c) && isStr(c.blockId) && idMap.has(c.blockId)) {
            c.blockId = idMap.get(c.blockId);
          }
        }
      }

      const finalBlocks = tgt.blocks;
      const comments = tgt.comments;
      if (isDict(finalBlocks) && isDict(comments)) {
        const out = {};
        for (const [cid, c] of Object.entries(comments)) {
          if (!isDict(c)) continue;
          if (commentSurvives(tgt, c, finalBlocks)) out[cid] = c;
        }
        tgt.comments = out;
      }
    }

    static _isHatOpcode(op) {
      if (!isStr(op)) return false;
      return op === "control_start_as_clone" || op === "procedures_definition" ||
        op.startsWith("event_when");
    }

    _isHatOpcode(op) { return Compressor._isHatOpcode(op); }

    _chainIds(blocks, start, limit) {
      const out = [];
      const seen = new Set();
      let cur = start;
      while (isStr(cur) && has(blocks, cur) && !seen.has(cur) && out.length < limit) {
        const blk = blocks[cur];
        if (!isDict(blk)) break;
        out.push(cur);
        seen.add(cur);
        cur = blk.next;
      }
      return out;
    }

    _collectSubgraph(blocks, start, followNext = true) {
      const out = new Set();
      const stack = [[start, followNext]];
      while (stack.length) {
        const [bid, follow] = stack.pop();
        if (!isStr(bid) || out.has(bid) || !has(blocks, bid)) continue;
        out.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) continue;
        if (isDict(blk.inputs)) {
          for (const value of Object.values(blk.inputs)) {
            if (!isArr(value)) continue;
            for (let i = 1; i < value.length; i++) {
              if (isStr(value[i]) && has(blocks, value[i])) stack.push([value[i], true]);
            }
          }
        }
        if (follow && isStr(blk.next)) stack.push([blk.next, true]);
      }
      return out;
    }

    _simplifyProject(project) {
      const targets = isArr(project.targets) ? project.targets : [];
      const o = this.options;
      if (o.simplifyIfElse) {
        for (const tgt of targets) {
          if (isDict(tgt) && isDict(tgt.blocks) && Object.keys(tgt.blocks).length) {
            this._simplifyIfElse(tgt.blocks);
          }
        }
      }
      if (o.removeNoops) {
        for (const tgt of targets) {
          if (isDict(tgt) && isDict(tgt.blocks) && Object.keys(tgt.blocks).length) {
            this._removeNoopProcedures(tgt.blocks);
          }
        }
        this._removeNoopBroadcasts(project);
        if (o.removeUnreachable) this._removeUnreachable(project);
      }
      if (o.inlineSingleCall) {
        for (const tgt of targets) {
          if (isDict(tgt) && isDict(tgt.blocks) && Object.keys(tgt.blocks).length) {
            this._inlineSingleCallProcs(tgt.blocks);
          }
        }
      }
      if (o.propagateConstants) this._propagateConstants(targets, project.monitors);
      if (o.foldConstants) {
        for (const tgt of targets) {
          if (isDict(tgt) && isDict(tgt.blocks) && Object.keys(tgt.blocks).length) {
            this._foldNumeric(tgt.blocks);
            this._foldNumericFactors(tgt.blocks, tgt.comments);
            this._foldConstantConditionals(tgt.blocks);
          }
        }
      }
      if (o.loopDuplicates) {
        for (const tgt of targets) {
          if (isDict(tgt) && isDict(tgt.blocks) && Object.keys(tgt.blocks).length) {
            this._loopizeConsecutive(tgt.blocks);
          }
        }
      }
    }

    _simplifyIfElse(blocks) {
      const st = this.stats;
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || blk.opcode !== "control_if_else") continue;
        const inputs = blk.inputs;
        if (!isDict(inputs)) continue;
        const branch = inputs.SUBSTACK2;
        let empty = branch === undefined || branch === null;
        if (isArr(branch)) {
          if (branch.length < 2 || branch[1] === null || branch[1] === undefined) empty = true;
          else if (isStr(branch[1]) && !has(blocks, branch[1])) empty = true;
        }
        if (!empty) continue;
        delete inputs.SUBSTACK2;
        blk.opcode = "control_if";
        st.ifelse_converted += 1;
      }
    }

    _literalAssignmentValue(entry) {
      if (!isArr(entry)) return null;
      const items = entry.slice(1);
      const primitives = items.filter((v) => isArr(v));
      if (primitives.length !== 1 ||
          !items.every((v) => v === primitives[0] || v === null || v === undefined)) return null;
      const primitive = primitives[0];
      if (primitive.length < 2 || !LITERAL_PRIMITIVE_TYPES.has(primitive[0]) ||
          !(isStr(primitive[1]) || typeof primitive[1] === "number")) return null;
      return [primitive[0], primitive[1]];
    }

    _removeDuplicateAssignments(blocks, comments) {
      const st = this.stats;
      for (const [id, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.opcode !== "data_setvariableto") continue;
        const variable = (blk.fields || {}).VARIABLE;
        if (!isArr(variable) || !isStr(variable[1]) || !variable[1]) continue;
        const value = this._literalAssignmentValue((blk.inputs || {}).VALUE);
        if (!value) continue;
        if (isDict(comments) && Object.values(comments).some((c) => isDict(c) && c.blockId === id)) continue;
        const parent = isStr(blk.parent) ? blocks[blk.parent] : null;
        if (!isDict(parent) || parent.next !== id || parent.opcode !== "data_setvariableto") continue;
        const pv = (parent.fields || {}).VARIABLE;
        if (!isArr(pv) || pv[0] !== variable[0] || pv[1] !== variable[1]) continue;
        const pvalue = this._literalAssignmentValue((parent.inputs || {}).VALUE);
        if (!pvalue || pvalue[0] !== value[0] || pvalue[1] !== value[1]) continue;
        if (this._spliceOut(blocks, id)) st.duplicate_assignments_removed += 1;
      }
    }

    _literalIntegerInput(entry) {
      if (!isArr(entry)) return null;
      const items = entry.slice(1);
      const primitives = items.filter((v) => isArr(v));
      if (primitives.length !== 1 ||
          !items.every((v) => v === primitives[0] || v === null || v === undefined)) return null;
      const primitive = primitives[0];
      if (!isArr(primitive) || primitive[0] !== 4 || primitive.length < 2) return null;
      const value = Number(primitive[1]);
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }

    _convertCounterRepeats(blocks, comments, allTargets, monitors) {
      const st = this.stats;
      for (const [loopId, originalLoop] of Object.entries(blocks)) {
        if (!isDict(originalLoop) || originalLoop.opcode !== "control_repeat" ||
            !isDict(originalLoop.inputs) || !isDict(originalLoop.fields)) continue;
        // repeat rounds its count; for-each uses Number(VALUE), so require an integer literal.
        const count = this._literalIntegerInput(originalLoop.inputs.TIMES);
        if (count === null) continue;
        const substack = originalLoop.inputs.SUBSTACK;
        if (!isArr(substack) || substack.length !== 2 || !isStr(substack[1])) continue;
        const incrementId = substack[1];
        const increment = blocks[incrementId];
        if (!isDict(increment) || increment.opcode !== "data_changevariableby" ||
            increment.parent !== loopId || !isDict(increment.fields) ||
            !isDict(increment.inputs)) continue;
        const variable = increment.fields.VARIABLE;
        if (!isArr(variable) || !isStr(variable[1]) || !variable[1]) continue;
        const delta = this._literalIntegerInput(increment.inputs.VALUE);
        if (delta !== 1) continue;
        // A zero initializer plus a first-block +1 increment yields the for-each sequence 1..N.
        const initializer = isStr(originalLoop.parent) ? blocks[originalLoop.parent] : null;
        if (!isDict(initializer) || initializer.opcode !== "data_setvariableto" ||
            initializer.next !== loopId || !isDict(initializer.fields) ||
            !isArr(initializer.fields.VARIABLE) ||
            initializer.fields.VARIABLE[1] !== variable[1] ||
            initializer.fields.VARIABLE[0] !== variable[0] ||
            this._literalIntegerInput(initializer.inputs && initializer.inputs.VALUE) !== 0) continue;
        if (isDict(comments) && Object.values(comments).some((c) =>
            isDict(c) && (c.blockId === incrementId))) continue;
        const seen = new Set();
        const pending = [incrementId];
        let writeCount = 0;
        let unsafeCall = false;
        while (pending.length) {
          const id = pending.pop();
          if (!isStr(id) || seen.has(id) || !has(blocks, id)) continue;
          seen.add(id);
          const block = blocks[id];
          if (!isDict(block)) continue;
          if (block.opcode === "procedures_call") unsafeCall = true;
          if (block.opcode === "data_setvariableto" ||
              block.opcode === "data_changevariableby" ||
              block.opcode === "control_for_each") writeCount += 1;
          if (isStr(block.next)) pending.push(block.next);
          if (isDict(block.inputs)) {
            for (const entry of Object.values(block.inputs)) {
              if (!isArr(entry)) continue;
              for (let i = 1; i < entry.length; i++) {
                if (isStr(entry[i])) pending.push(entry[i]);
              }
            }
          }
        }
        if (unsafeCall || writeCount !== 1 || !seen.has(incrementId)) continue;
        if (isDict(comments) && Object.values(comments).some((c) =>
            isDict(c) && seen.has(c.blockId))) continue;
        // for-each assigns the counter before entering its body; reject concurrent observers.
        const rootOf = (store, blockId) => {
          const visited = new Set();
          let current = blockId;
          while (isStr(current) && !visited.has(current) && has(store, current)) {
            visited.add(current);
            const parent = store[current] && store[current].parent;
            if (!isStr(parent) || !has(store, parent)) break;
            current = parent;
          }
          return current;
        };
        const loopRoot = rootOf(blocks, originalLoop.parent);
        let externalAccess = isArr(monitors) && monitors.some((monitor) =>
          isDict(monitor) && monitor.id === variable[1]);
        for (const target of (isArr(allTargets) ? allTargets : [])) {
          const otherBlocks = isDict(target) && isDict(target.blocks) ? target.blocks : {};
          for (const [otherId, otherBlock] of Object.entries(otherBlocks)) {
            if (!isDict(otherBlock)) continue;
            const sameTarget = otherBlocks === blocks;
            if (sameTarget && (seen.has(otherId) || otherId === loopId)) continue;
            const otherRoot = rootOf(otherBlocks, otherId);
            const fields = isDict(otherBlock.fields) ? otherBlock.fields : {};
            const field = fields.VARIABLE;
            const readsCounter = otherBlock.opcode === "data_variable";
            const writesCounter = ["data_setvariableto", "data_changevariableby", "control_for_each"]
              .includes(otherBlock.opcode);
            if ((readsCounter || writesCounter) && isArr(field) &&
                field[1] === variable[1] && otherRoot !== loopRoot) externalAccess = true;
            if (isDict(otherBlock.inputs)) {
              for (const entry of Object.values(otherBlock.inputs)) {
                if (!isArr(entry)) continue;
                for (let i = 1; i < entry.length; i++) {
                  if (isStr(entry[i]) && seen.has(entry[i])) {
                    externalAccess = true;
                  }
                }
              }
            }
          }
        }
        const stageTarget = (isArr(allTargets) ? allTargets : []).find((target) =>
          isDict(target) && target.isStage && isDict(target.variables) &&
          has(target.variables, variable[1]));
        if (stageTarget && (isArr(allTargets) ? allTargets : []).some((target) =>
          isDict(target) && isDict(target.blocks) &&
          Object.values(target.blocks).some((block) =>
            isDict(block) && typeof block.opcode === "string" &&
            block.opcode.indexOf("control_create_clone") === 0))) externalAccess = true;
        if (externalAccess) continue;
        const before = JSON.stringify(blocks);
        const trial = JSON.parse(before);
        if (!this._spliceOut(trial, incrementId)) continue;
        const loop = trial[loopId];
        if (!isDict(loop) || !isDict(loop.inputs)) continue;
        loop.opcode = "control_for_each";
        loop.inputs.VALUE = loop.inputs.TIMES;
        delete loop.inputs.TIMES;
        loop.fields = loop.fields || {};
        loop.fields.VARIABLE = [variable[0], variable[1]];
        if (JSON.stringify(trial).length >= before.length) continue;
        for (const key of Object.keys(blocks)) delete blocks[key];
        Object.assign(blocks, trial);
        st.counter_repeats_converted += 1;
      }
    }

    _isSafeEmptyIfPrimitive(value) {
      if (!isArr(value) || value.length < 2) return false;
      if (LITERAL_PRIMITIVE_TYPES.has(value[0])) {
        return isStr(value[1]) || typeof value[1] === "number";
      }
      // SB3 primitive type 12 is a variable/list store reference. It is a
      // synchronous read with no side effect, so it is safe in a discarded test.
      return (value[0] === 12 || value[0] === 13) && value.length >= 3 &&
        isStr(value[1]) && isStr(value[2]);
    }

    _safeEmptyIfCondition(blocks, entry, parentId, incoming, owned) {
      if (!isArr(entry)) return false;
      const refs = entry.slice(1).filter((v) => isStr(v));
      if (!refs.length) {
        const items = entry.slice(1);
        const primitives = items.filter((v) => isArr(v));
        return primitives.length === 1 &&
          items.every((v) => v === primitives[0] || v === null || v === undefined) &&
          this._isSafeEmptyIfPrimitive(primitives[0]);
      }
      if (refs.length !== 1 || entry.slice(1).some((v) =>
          isArr(v) || (v !== refs[0] && v !== null && v !== undefined))) return false;

      const visit = (id, expectedParent) => {
        if (!isStr(id) || owned.has(id) || !has(blocks, id)) return false;
        const blk = blocks[id];
        if (!isDict(blk) || !EMPTY_IF_PURE_REPORTERS.has(blk.opcode) ||
            (blk.next !== null && blk.next !== undefined) ||
            blk.parent !== expectedParent || incoming.get(id) !== 1) return false;
        owned.add(id);
        for (const childEntry of Object.values(isDict(blk.inputs) ? blk.inputs : {})) {
          if (!isArr(childEntry)) return false;
          const childRefs = childEntry.slice(1).filter((v) => isStr(v));
          if (childRefs.length === 1 && !childEntry.slice(1).some((v) => isArr(v))) {
            if (!visit(childRefs[0], id)) return false;
          } else if (childRefs.length === 0) {
            const items = childEntry.slice(1);
            const primitives = items.filter((v) => isArr(v));
            if (primitives.length !== 1 ||
                !items.every((v) => v === primitives[0] || v === null || v === undefined) ||
                !this._isSafeEmptyIfPrimitive(primitives[0])) return false;
          } else return false;
        }
        return true;
      };
      return visit(refs[0], parentId);
    }

    _removeEmptyIfs(blocks, comments) {
      const st = this.stats;
      const incoming = new Map();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.inputs)) continue;
        for (const entry of Object.values(blk.inputs)) {
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            const id = entry[i];
            if (isStr(id) && has(blocks, id)) incoming.set(id, (incoming.get(id) || 0) + 1);
          }
        }
      }
      for (const [id, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.opcode !== "control_if" || !isDict(blk.inputs)) continue;
        const substack = blk.inputs.SUBSTACK;
        let empty = substack === undefined || substack === null;
        if (isArr(substack)) {
          empty = substack.length < 2 ||
            substack.slice(1).every((value) => value === null || value === undefined);
        }
        if (!empty) continue;
        if (Object.keys(blk.inputs).some((key) => key !== "CONDITION" && key !== "SUBSTACK")) continue;
        const owned = new Set();
        if (!this._safeEmptyIfCondition(blocks, blk.inputs.CONDITION, id, incoming, owned)) continue;
        if (isDict(comments) && Object.values(comments).some((c) =>
            isDict(c) && (c.blockId === id || owned.has(c.blockId)))) continue;
        if (this._spliceOut(blocks, id)) st.empty_ifs_removed += 1;
      }
    }

    _dropDeadHideBlocks(blocks) {
      // "hide variable/list" for a store that removeUnused deleted does nothing
      // at run time, and keeping it would leave the output pointing at a store
      // that no longer exists.  Splice those blocks out.
      const dropped = new Set();
      for (const id of this.droppedVarIds) dropped.add(id);
      for (const id of this.droppedListIds) dropped.add(id);
      if (!dropped.size) return;
      const st = this.stats;
      for (const bid of Object.keys(blocks)) {
        const b = blocks[bid];
        if (!isDict(b)) continue;
        if (b.opcode !== "data_hidevariable" && b.opcode !== "data_hidelist") continue;
        const key = b.opcode === "data_hidevariable" ? "VARIABLE" : "LIST";
        const fv = (b.fields || {})[key];
        const fid = isArr(fv) && fv.length > 1 ? fv[1] : null;
        if (isStr(fid) && dropped.has(fid) && this._spliceOut(blocks, bid)) {
          st.dead_hide_blocks_removed += 1;
        }
      }
    }

    _chainIsNoop(blocks, first) {
      if (!isStr(first) || !has(blocks, first)) return true;
      const ids = this._chainIds(blocks, first, 100000);
      if (!ids.length) return true;
      for (const bid of ids) {
        const blk = blocks[bid];
        if (!isDict(blk) || blk.opcode !== "control_stop") return false;
        const fv = (blk.fields || {}).STOP_OPTION;
        if (!(isArr(fv) && fv.length && fv[0] === "this script")) return false;
      }
      return true;
    }

    _spliceOut(blocks, bid) {
      const blk = blocks[bid];
      if (!isDict(blk)) return false;
      let nxt = blk.next;
      nxt = isStr(nxt) && has(blocks, nxt) ? nxt : null;
      let parentId = blk.parent;
      const parent = isStr(parentId) ? blocks[parentId] : null;
      let linked = false;
      if (isDict(parent)) {
        if (parent.next === bid) {
          parent.next = nxt;
          linked = true;
        }
        if (isDict(parent.inputs)) {
          for (const value of Object.values(parent.inputs)) {
            if (isArr(value) && value.length > 1 && value[1] === bid) {
              value[1] = nxt;
              linked = true;
            }
          }
        }
        if (!linked) parentId = null;
      }
      if (!linked) {
        if (nxt !== null) {
          const nb = blocks[nxt];
          if (isDict(nb)) {
            nb.parent = null;
            nb.topLevel = true;
            if (has(blk, "x")) nb.x = blk.x;
            if (has(blk, "y")) nb.y = blk.y;
          }
        }
      } else if (nxt !== null) {
        const nb = blocks[nxt];
        if (isDict(nb)) nb.parent = parentId;
      }
      for (const x of this._collectSubgraph(blocks, bid, false)) delete blocks[x];
      return true;
    }

    _removeNoopProcedures(blocks) {
      const st = this.stats;
      for (let pass = 0; pass < 200; pass++) {
        const calls = new Map();
        for (const [bid, b] of Object.entries(blocks)) {
          if (!isDict(b)) continue;
          if (b.opcode === "procedures_call") {
            const code = (b.mutation || {}).proccode;
            if (!calls.has(code)) calls.set(code, []);
            calls.get(code).push(bid);
          }
        }
        const codeCount = new Map();
        const defs = [];
        for (const [bid, b] of Object.entries(blocks)) {
          if (!isDict(b) || b.opcode !== "procedures_definition") continue;
          const cb = (b.inputs || {}).custom_block;
          const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
          const proto = isStr(pid) ? blocks[pid] : null;
          const mut = (proto || {}).mutation || {};
          const code = mut.proccode;
          if (!isStr(code)) continue;
          codeCount.set(code, (codeCount.get(code) || 0) + 1);
          defs.push([bid, pid, code]);
        }
        const targets = [];
        for (const [hat, pid, code] of defs) {
          if ((codeCount.get(code) || 0) !== 1) continue;
          const body = blocks[hat].next;
          if (this._chainIsNoop(blocks, body)) targets.push([hat, pid, code, body]);
        }
        if (!targets.length) break;
        for (const [hat, pid, code, body] of targets) {
          for (const cid of [...(calls.get(code) || [])]) {
            if (has(blocks, cid) && this._spliceOut(blocks, cid)) st.noop_calls_removed += 1;
          }
          if (isStr(body) && has(blocks, body)) {
            for (const x of this._collectSubgraph(blocks, body, true)) delete blocks[x];
          }
          delete blocks[hat];
          if (isStr(pid)) delete blocks[pid];
          st.noop_procs_removed += 1;
        }
      }
    }

    _removeNoopBroadcasts(project) {
      const st = this.stats;
      const targets = isArr(project.targets) ? project.targets : [];
      const defs = new Map();
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.broadcasts)) continue;
        for (const [bid, ent] of Object.entries(tgt.broadcasts)) {
          defs.set(bid, isArr(ent) && ent.length ? ent[0] : ent);
        }
      }
      const messageKey = (name, mid) => (isStr(mid) && defs.has(mid) ? mid : name);

      const effective = new Set();
      const noopReceivers = [];
      const effectiveReceivers = [];
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        const blocks = tgt.blocks;
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk) || blk.opcode !== "event_whenbroadcastreceived") continue;
          const fv = (blk.fields || {}).BROADCAST_OPTION;
          if (!isArr(fv) || !fv.length) continue;
          const name = isStr(fv[0]) ? fv[0] : null;
          const mid = fv.length > 1 && isStr(fv[1]) ? fv[1] : null;
          if (this._chainIsNoop(blocks, blk.next)) noopReceivers.push([blocks, bid]);
          else {
            const key = messageKey(name, mid);
            effective.add(key);
            if (name !== null) effective.add(name);
            effectiveReceivers.push([blocks, bid, key, name]);
          }
        }
      }
      for (const [blocks, hatId] of noopReceivers) {
        for (const x of this._collectSubgraph(blocks, hatId, true)) delete blocks[x];
        st.noop_receivers_removed += 1;
      }

      const sends = [];
      const sentMessages = new Set();
      let dynamicSend = false;
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        const blocks = tgt.blocks;
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk) || (blk.opcode !== "event_broadcast" &&
 blk.opcode !== "event_broadcastandwait")) continue;
          let name = null, mid = null;
          const inp = (blk.inputs || {}).BROADCAST_INPUT;
          if (isArr(inp) && inp.length > 1) {
            if (isArr(inp[1])) {
              const arr = inp[1];
              if (arr.length > 1 && isStr(arr[1])) name = arr[1];
              if (arr.length > 2 && isStr(arr[2])) mid = arr[2];
            } else if (isStr(inp[1])) {
              // Before primitive compaction, a broadcast input can still point
              // at its event_broadcast_menu shadow block.
              const menu = blocks[inp[1]];
 const field = menu && menu.opcode === "event_broadcast_menu"
 ? (menu.fields || {}).BROADCAST_OPTION : null;
              if (isArr(field)) {
                if (isStr(field[0])) name = field[0];
                if (isStr(field[1])) mid = field[1];
              }
            }
          }
          if (name === null && mid === null) {
            dynamicSend = true;
            continue;
          }
          const key = messageKey(name, mid);
          sentMessages.add(key);
          if (name !== null) sentMessages.add(name);
          if (!effective.has(key) && (name === null || !effective.has(name))) sends.push([blocks, bid]);
        }
      }
      for (const [blocks, bid] of sends) {
        if (this._spliceOut(blocks, bid)) st.noop_broadcasts_removed += 1;
      }

      if (!dynamicSend) {
        for (const [blocks, hatId, key, name] of effectiveReceivers) {
          if (sentMessages.has(key) || (name !== null && sentMessages.has(name))) continue;
          delete blocks[hatId];
          st.orphan_receivers_removed += 1;
        }
      }

      // A message definition is the only place a broadcast id lives.  When
      // names are being rewritten, keep the definitions even after their last
      // static send/receiver disappears: an id-less send in another target
      // can only be reconnected by name, and the later renumbering has no
      // mapping for a definition that was removed here.
      if (this.options.renameStores) return;
      const used = new Set();
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        for (const blk of Object.values(tgt.blocks)) {
          if (!isDict(blk)) continue;
          const fv = (blk.fields || {}).BROADCAST_OPTION;
          if (isArr(fv) && fv.length) {
            if (isStr(fv[0])) used.add(fv[0]);
            if (fv.length > 1 && isStr(fv[1])) used.add(fv[1]);
          }
          if (blk.opcode === "event_broadcast" || blk.opcode === "event_broadcastandwait") {
            const inp = (blk.inputs || {}).BROADCAST_INPUT;
            if (isArr(inp) && inp.length > 1 && isArr(inp[1])) {
              const arr = inp[1];
              if (arr.length > 1 && isStr(arr[1])) used.add(arr[1]);
              if (arr.length > 2 && isStr(arr[2])) used.add(arr[2]);
            }
          }
        }
      }
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.broadcasts)) continue;
        const out = {};
        for (const [bid, ent] of Object.entries(tgt.broadcasts)) {
          const name = isArr(ent) && ent.length ? ent[0] : ent;
          if (used.has(bid) || (isStr(name) && used.has(name))) out[bid] = ent;
        }
        const removed = Object.keys(tgt.broadcasts).length - Object.keys(out).length;
        if (removed) {
          st.noop_messages_removed += removed;
          tgt.broadcasts = out;
        }
      }
    }

    _containsThisScriptStop(blocks, start) {
      if (!isStr(start) || !has(blocks, start)) return false;
      for (const bid of this._collectSubgraph(blocks, start, true)) {
        const blk = blocks[bid];
        if (!isDict(blk) || blk.opcode !== "control_stop") continue;
        const fv = (blk.fields || {}).STOP_OPTION;
        if (isArr(fv) && fv.length && fv[0] === "this script") return true;
      }
      return false;
    }

    _enclosingDefinitionIsWarp(blocks, blockId) {
      const seen = new Set();
      let cur = isStr(blockId) ? blocks[blockId] : null;
      while (isDict(cur)) {
        const parent = cur.parent;
        if (!isStr(parent) || seen.has(parent) || !has(blocks, parent)) return false;
        seen.add(parent);
        const blk = blocks[parent];
        if (!isDict(blk)) return false;
        if (blk.opcode === "procedures_definition") {
          const cb = (blk.inputs || {}).custom_block;
          const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
          const proto = isStr(pid) ? blocks[pid] : null;
          const mut = (proto || {}).mutation || {};
          return String(mut.warp) === "true";
        }
        cur = blk;
      }
      return false;
    }

    _inlineSingleCallProcs(blocks) {
      const st = this.stats;
      for (;;) {
        const defs = [];
        const calls = new Map();
        for (const [bid, b] of Object.entries(blocks)) {
          if (!isDict(b)) continue;
          if (b.opcode === "procedures_call") {
            const code = (b.mutation || {}).proccode;
            if (!calls.has(code)) calls.set(code, []);
            calls.get(code).push(bid);
          } else if (b.opcode === "procedures_definition") {
            const cb = (b.inputs || {}).custom_block;
            const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
            const proto = isStr(pid) ? blocks[pid] : null;
            const mut = (proto || {}).mutation || {};
            defs.push([bid, pid, mut.proccode, mut]);
          }
        }
        const codeCount = new Map();
        for (const [, , code] of defs) {
          if (isStr(code)) codeCount.set(code, (codeCount.get(code) || 0) + 1);
        }

        let done = false;
        for (const [hat, pid, code, mut] of defs) {
          if (!isStr(code) || (codeCount.get(code) || 0) !== 1) continue;
          if (String(mut.warp) === "true") continue;
          const argIds = parseArray(mut.argumentids) || [];
          if (argIds.length) continue;
          const ids = calls.get(code) || [];
          if (ids.length !== 1) continue;
          const body = blocks[hat].next;
          if (!isStr(body) || !has(blocks, body)) continue;
          if (this._containsThisScriptStop(blocks, body)) continue;
          let hasArgReporter = false;
          for (const x of this._collectSubgraph(blocks, body, true)) {
            const xb = blocks[x];
            if (isDict(xb) && String(xb.opcode || "").startsWith("argument_reporter")) {
              hasArgReporter = true;
              break;
            }
          }
          if (hasArgReporter) continue;
          const callId = ids[0];
          const call = blocks[callId];
          if (!isDict(call)) continue;
          const parentId = call.parent;
          if (!isStr(parentId) || !has(blocks, parentId)) continue;
          if (this._enclosingDefinitionIsWarp(blocks, parentId)) continue;
          const parent = blocks[parentId];
          let replaced = false;
          if (parent.next === callId) {
            parent.next = body;
            replaced = true;
          }
          if (isDict(parent.inputs)) {
            for (const value of Object.values(parent.inputs)) {
              if (isArr(value) && value.length > 1 && value[1] === callId) {
                value[1] = body;
                replaced = true;
              }
            }
          }
          if (!replaced) continue;
          const chain = this._chainIds(blocks, body, 1000000);
          if (!chain.length) continue;
          const last = chain[chain.length - 1];
          let callNext = call.next;
          callNext = isStr(callNext) ? callNext : null;
          blocks[body].parent = parentId;
          blocks[last].next = callNext;
          if (callNext !== null && has(blocks, callNext)) blocks[callNext].parent = last;
          for (const x of this._collectSubgraph(blocks, callId, false)) delete blocks[x];
          delete blocks[hat];
          if (isStr(pid)) delete blocks[pid];
          st.procs_inlined += 1;
          done = true;
          break;
        }
        if (!done) break;
      }
    }

    // ------------------------------------------------------------------
    _literalNumber(entry) {
      if (!isArr(entry) || entry.length < 2) return 0;
      const item = entry[1];
      if (isArr(item)) {
        if (!item.length) return 0;
        if (item.length >= 2 && LITERAL_PRIMITIVE_TYPES.has(item[0])) return jsToNumber(item[1]);
        return null;
      }
      if (isStr(item)) return null;
      if (item === null || item === undefined) return 0;
      return jsToNumber(item);
    }

    _literalString(entry) {
      if (!isArr(entry) || entry.length < 2) return null;
      const item = entry[1];
      if (isArr(item)) {
        if (item.length < 2 || !LITERAL_PRIMITIVE_TYPES.has(item[0])) return null;
        return String(item[1]);
      }
      if (typeof item === "number" || typeof item === "boolean") return String(item);
      return null;
    }

    _evalFoldable(blk) {
      const op = blk.opcode;
      const inputs = blk.inputs || {};
      if (op === "operator_add" || op === "operator_subtract" ||
          op === "operator_multiply" || op === "operator_divide" ||
          op === "operator_mod") {
        if (!("NUM1" in inputs) && !("NUM2" in inputs)) return null;
        const left = this._literalNumber(inputs.NUM1);
        const right = this._literalNumber(inputs.NUM2);
        if (left === null || right === null) return null;
        if (op === "operator_add") return left + right;
        if (op === "operator_subtract") return left - right;
        if (op === "operator_multiply") return left * right;
        if (op === "operator_divide") return left / right;
        let result = left % right;
        if (!Number.isNaN(result) && result / right < 0) result += right;
        return result;
      }
      if (op === "operator_round") {
        if (!("NUM" in inputs)) return null;
        const value = this._literalNumber(inputs.NUM);
        return value === null ? null : Math.round(value);
      }
      if (op === "operator_lt" || op === "operator_equals" || op === "operator_gt") {
 const a = this._literalString(inputs.OPERAND1), b = this._literalString(inputs.OPERAND2);
 if (a === null || b === null) return null;
 const na = Number(a), nb = Number(b);
 const white = value => value === null || value.trim() === "";
 let c;
 if (Number.isNaN(na) || Number.isNaN(nb) || (na === 0 && white(a)) || (nb === 0 && white(b))) {
 const x = a.toLowerCase(), y = b.toLowerCase();
 c = x < y ? -1 : x > y ? 1 : 0;
 } else if ((na === Infinity && nb === Infinity) || (na === -Infinity && nb === -Infinity)) c = 0;
 else c = na - nb;
 return op === "operator_lt" ? c < 0 : op === "operator_gt" ? c > 0 : c === 0;
 }
 if (op === "operator_mathop") {
        if (!("NUM" in inputs)) return null;
        const value = this._literalNumber(inputs.NUM);
        if (value === null) return null;
        const fv = (blk.fields || {}).OPERATOR;
        const name = isArr(fv) && fv.length ? String(fv[0]).toLowerCase() : null;
        if (name === "abs") return Math.abs(value);
        if (name === "floor") return Math.floor(value);
        if (name === "ceiling") return Math.ceil(value);
        if (name === "sqrt") return Math.sqrt(value);
        if (name === "sin") return parseFloat(Math.sin((Math.PI * value) / 180).toFixed(10));
        if (name === "cos") return parseFloat(Math.cos((Math.PI * value) / 180).toFixed(10));
        if (name === "tan") {
 const angle = value % 360;
 if (angle === 90 || angle === -270) return Infinity;
 if (angle === -90 || angle === 270) return -Infinity;
 return parseFloat(Math.tan((Math.PI * angle) / 180).toFixed(10));
 }
        if (name === "asin") return Math.asin(value) * 180 / Math.PI;
        if (name === "acos") return Math.acos(value) * 180 / Math.PI;
        if (name === "atan") return Math.atan(value) * 180 / Math.PI;
        if (name === "ln") return Math.log(value);
        if (name === "log") return Math.log(value) / Math.LN10;
        if (name === "e ^") return Math.exp(value);
        if (name === "10 ^") return Math.pow(10, value);
        return null;
      }
      if (op === "operator_join") {
        if (!("STRING1" in inputs) || !("STRING2" in inputs)) return null;
        const left = this._literalString(inputs.STRING1);
        const right = this._literalString(inputs.STRING2);
        return left === null || right === null ? null : left + right;
      }
      if (op === "operator_length") {
        if (!("STRING" in inputs)) return null;
        const value = this._literalString(inputs.STRING);
        return value === null ? null : value.length;
      }
      if (op === "operator_letter_of") {
        if (!("LETTER" in inputs) || !("STRING" in inputs)) return null;
        const index = this._literalNumber(inputs.LETTER);
        const value = this._literalString(inputs.STRING);
        if (index === null || value === null) return null;
 const position = index - 1;
 return position < 0 || position >= value.length ? "" : value.charAt(position);
      }
      return null;
    }

    _foldNumericFactors(blocks, comments) {
      const approximate = this.options.aggressiveFoldConstants === true;
      const numberOf = entry => {
        if (!isArr(entry) || entry.length < 2) return null;
        const value = entry[1];
        if (isArr(value) && value.length >= 2 && (isStr(value[1]) || typeof value[1] === "number")) {
          const n = Number(value[1]);
          return Number.isFinite(n) ? n : null;
        }
        return typeof value === "number" && Number.isFinite(value) ? value : null;
      };
      const decimalText = value => {
        if (!Number.isFinite(value)) return null;
        const text = Object.is(value, -0) ? "-0" : String(value);
        if (/e/i.test(text)) {
 const fixed = value.toFixed(10);
 if (Number(fixed) === value) return fixed;
 return approximate ? text : null;
 }
        const decimals = (text.split(".")[1] || "").length;
        return decimals <= 10 || approximate ? text : null;
      };
      const extract = (id, seen = new Set()) => {
        if (!isStr(id) || seen.has(id)) return null;
        seen.add(id);
        const block = blocks[id];
        if (!isDict(block) || (block.opcode !== "operator_multiply" && block.opcode !== "operator_divide")) {
          return {
            base:id, coefficient:1, depth:0, removed:[]};
        }
        const inputs = block.inputs || {
        };
        const left = inputs.NUM1, right = inputs.NUM2;
        const leftValue = numberOf(left), rightValue = numberOf(right);
        const leftId = isArr(left) && isStr(left[1]) ? left[1] : null;
        const rightId = isArr(right) && isStr(right[1]) ? right[1] : null;
        if (leftId && rightValue !== null) {
          const nested = extract(leftId, new Set(seen));
          if (nested) {
            const coefficient = block.opcode === "operator_multiply" ? nested.coefficient * rightValue : nested.coefficient / rightValue;
            if (Number.isFinite(coefficient)) return {
              base:nested.base, coefficient, depth:nested.depth + 1, removed:[...nested.removed, id] };
          }
        }
        if (block.opcode === "operator_multiply" && rightId && leftValue !== null) {
          const nested = extract(rightId, new Set(seen));
          if (nested) {
            const coefficient = nested.coefficient * leftValue;
            if (Number.isFinite(coefficient)) return {
              base:nested.base, coefficient, depth:nested.depth + 1, removed:[...nested.removed, id] };
          }
        }
        return {
          base:id, coefficient:1, depth:0, removed:[]};
      };
      const refs = new Map();
      for (const block of Object.values(blocks)) {
        if (!isDict(block)) continue;
        for (const entry of Object.values(block.inputs || {})) {
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            if (isStr(entry[i])) refs.set(entry[i], (refs.get(entry[i]) || 0) + 1);
          }
        }
      }
      let changed = true;
      let guard = 0;
      while (changed && guard++ < 500) {
        changed = false;
        for (const [id, block] of Object.entries(blocks)) {
          if (!isDict(block) || block.topLevel === true || (block.opcode !== "operator_multiply" && block.opcode !== "operator_divide")) continue;
          const result = extract(id);
          if (!result || result.depth < 2 || !Number.isFinite(result.coefficient)) continue;
          const text = decimalText(result.coefficient);
          if (text === null || text.length > 64 || !isDict(blocks[result.base])) continue;
          if ((refs.get(result.base) || 0) !== 1 || blocks[result.base].topLevel === true) continue;
          if (result.removed.some(childId => childId !== id && (refs.get(childId) || 0) !== 1)) continue;
          if (isDict(comments) && Object.values(comments).some(comment => isDict(comment) && result.removed.some(childId => comment.blockId === childId))) continue;
          const before = JSON.stringify(blocks);
          const trial = JSON.parse(before);
          const trialBlock = trial[id];
          trialBlock.opcode = "operator_multiply";
          trialBlock.inputs = {
            NUM1:[3,result.base,[10,""]],NUM2:[1,[4,text]]};
          trial[result.base].parent = id;
          for (const childId of result.removed) {
            if (childId !== id) delete trial[childId];
          }
          if (JSON.stringify(trial).length >= before.length) continue;
          for (const key of Object.keys(blocks)) delete blocks[key];
          Object.assign(blocks, trial);
          this.stats.const_values_folded += 1;
          changed = true;
          break;
        }
      }
    }
    _foldNumeric(blocks) {
 const st = this.stats;
 const approximate = this.options.aggressiveFoldConstants === true;
 const shortDecimal = text => {
 if (text === "Infinity" || text === "-Infinity") return true;
 if (/e/i.test(text)) {
 const value = Number(text);
 return approximate || Number(value.toFixed(10)) === value;
 }
 return (text.split(".")[1] || "").length <= 10 || approximate;
 };
 const foldable = new Set([
 "operator_add", "operator_subtract", "operator_multiply", "operator_divide",
 "operator_mod", "operator_round", "operator_mathop", "operator_join",
 "operator_length", "operator_letter_of"
 ]);

 const refs = new Map();
 for (const blk of Object.values(blocks)) {
 if (!isDict(blk)) continue;
 for (const value of Object.values(blk.inputs || {})) {
 if (!isArr(value)) continue;
 for (let i = 1; i < value.length; i++) {
 if (isStr(value[i])) refs.set(value[i], (refs.get(value[i]) || 0) + 1);
 }
 }
 }
 for (let pass = 0; pass < 100000; pass++) {
 let changed = false;
 for (const [pid, parent] of Object.entries(blocks)) {
 if (!isDict(parent) || !isDict(parent.inputs)) continue;
 for (const [key, entry] of Object.entries(parent.inputs)) {
 if (!isArr(entry) || entry.length < 2 || !isStr(entry[1]) ||
 key.startsWith("SUBSTACK")) continue;
 const cid = entry[1];
 const child = blocks[cid];
 if (!isDict(child) || !foldable.has(child.opcode)) continue;
 if (child.topLevel === true) continue;
 if (child.parent !== pid && child.parent !== null && child.parent !== undefined) continue;
 if ((refs.get(cid) || 0) !== 1) continue;

 const value = this._evalFoldable(child);
 if (value === null || (typeof value === "number" && Number.isNaN(value))) continue;

 let primitive;
 if (typeof value === "string") {
 if (value.length > 64) continue;
 primitive = [10, value];
 } else {
 const text = jsNumberStr(value);
 if (text === null || text.length > 64 || !shortDecimal(text)) continue;
 primitive = [4, text];
 }
 const before = JSON.stringify(blocks);
        const trial = JSON.parse(before);
        trial[pid].inputs[key] = [1, primitive];
        for (const x of this._collectSubgraph(blocks, cid, false)) delete trial[x];
        if (JSON.stringify(trial).length >= before.length) continue;
        for (const blockId of Object.keys(blocks)) delete blocks[blockId];
        Object.assign(blocks, trial);
        refs.clear();
        for (const blk of Object.values(blocks)) {
          if (!isDict(blk)) continue;
          for (const value of Object.values(blk.inputs || {})) {
            if (!isArr(value)) continue;
            for (let i = 1; i < value.length; i++) {
              if (isStr(value[i])) refs.set(value[i], (refs.get(value[i]) || 0) + 1);
            }
          }
        }
        st.const_values_folded += 1;
        changed = true;
        break;
 }
 if (changed) break;
 }
 if (!changed) break;
 }
 }

 // Goboscript lowers compile-time boolean expressions (for example
    // `"scratch" not in "goboscript"`) to ordinary Scratch reporter trees.
    // Numeric folding alone leaves `if (1 == 1)` and its dead branch in the
    // project. Evaluate only side-effect-free boolean operators over literal
    // numeric operands, then splice the selected branch into the surrounding
    // stack. Unknown/dynamic reporters are deliberately left untouched.
 _constantBooleanInput(blocks, entry, seen) {
      if (!isArr(entry)) return null;
      for (let i = 1; i < entry.length; i++) {
        const id = entry[i];
        if (isStr(id) && has(blocks, id)) return this._constantBooleanBlock(blocks, id, seen);
      }
      const item = entry[1];
      if (isArr(item) && item.length >= 2 && [4, 5, 6, 7, 8, 10].includes(item[0])) {
        if (item[0] === 10) {
          const text = String(item[1]);
          return !(text === "" || text === "0" || text.toLowerCase() === "false");
        }
        return jsToNumber(item[1]) !== 0;
      }
      if (typeof item === "number") return jsToNumber(item) !== 0;
      return null;
    }

    _constantBooleanBlock(blocks, id, seen) {
      if (seen.has(id)) return null;
      const blk = blocks[id];
      if (!isDict(blk)) return null;
      seen.add(id);
      const inputs = blk.inputs || {};
      const number = (key) => {
        if (!(key in inputs) || !isArr(inputs[key]) || inputs[key].length < 2) return null;
        const item = inputs[key][1];
        if (isArr(item) && item.length >= 2 && [4, 5, 6, 7, 8].includes(item[0])) {
          return jsToNumber(item[1]);
        }
        if (typeof item === "number") return jsToNumber(item);
        return null;
      };
      const boolean = (key) => key in inputs ? this._constantBooleanInput(blocks, inputs[key], seen) : null;
      switch (blk.opcode) {
        case "operator_equals":
        case "operator_gt":
        case "operator_lt": {
          const value = this._evalFoldable(blk);
          return typeof value === "boolean" ? value : null;
        }
        case "operator_contains": {
          const first = this._literalString(inputs.STRING1);
          const second = this._literalString(inputs.STRING2);
          return first === null || second === null
          ? null : first.toLowerCase().includes(second.toLowerCase());
        }
        case "operator_not": {
          const value = boolean("OPERAND");
          return value === null ? null : !value;
        }
        case "operator_and":
        case "operator_or": {
          const a = boolean("OPERAND1"), b = boolean("OPERAND2");
          if (a === null || b === null) return null;
          return blk.opcode === "operator_and" ? a && b : a || b;
        }
        default:
          return null;
      }
    }

    _foldConstantConditionals(blocks) {
      const st = this.stats;
      let changed = true;
      while (changed) {
        changed = false;
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk) || (blk.opcode !== "control_if" && blk.opcode !== "control_if_else")) continue;
          const inputs = blk.inputs || {};
          const condition = inputs.CONDITION;
          const conditionId = isArr(condition)
            ? condition.slice(1).find((id) => isStr(id) && has(blocks, id)) : null;
          if (!isStr(conditionId)) continue;
          const value = this._constantBooleanBlock(blocks, conditionId, new Set());
          if (value === null) continue;

          const selectedKey = value ? "SUBSTACK" : "SUBSTACK2";
          const selectedEntry = inputs[selectedKey];
          const selectedId = isArr(selectedEntry)
            ? selectedEntry.slice(1).find((id) => isStr(id) && has(blocks, id)) : null;
          const nextId = isStr(blk.next) && has(blocks, blk.next) ? blk.next : null;
          const parentId = isStr(blk.parent) && has(blocks, blk.parent) ? blk.parent : null;
          const parent = parentId ? blocks[parentId] : null;
          const selected = isStr(selectedId) ? this._collectSubgraph(blocks, selectedId, true) : new Set();
          // Capture blocks owned by the conditional before linking the selected
          // branch to the continuation; otherwise the newly linked continuation
          // is accidentally included in this deletion set.
          const owned = this._collectSubgraph(blocks, bid, false);
          const selectedChain = isStr(selectedId) ? this._chainIds(blocks, selectedId, 100000) : [];
          const selectedLast = selectedChain.length ? blocks[selectedChain[selectedChain.length - 1]] : null;
          const replacement = isStr(selectedId) ? selectedId : nextId;
          let linked = false;

          if (isDict(parent)) {
            if (parent.next === bid) { parent.next = replacement; linked = true; }
            if (isDict(parent.inputs)) {
              for (const entry of Object.values(parent.inputs)) {
                if (isArr(entry) && entry.length > 1 && entry[1] === bid) {
                  entry[1] = replacement;
                  linked = true;
                }
              }
            }
          }

          if (isStr(selectedId)) {
            const first = blocks[selectedId];
            if (isDict(first)) {
              first.parent = linked ? parentId : null;
              if (linked) delete first.topLevel;
              else first.topLevel = true;
              if (!linked) {
                if (has(blk, "x")) first.x = blk.x;
                if (has(blk, "y")) first.y = blk.y;
              }
            }
            if (isDict(selectedLast)) selectedLast.next = nextId;
            if (nextId && isDict(blocks[nextId])) {
              blocks[nextId].parent = selectedChain.length ? selectedChain[selectedChain.length - 1] : parentId;
            }
          } else if (nextId && isDict(blocks[nextId])) {
            blocks[nextId].parent = linked ? parentId : null;
            if (!linked) blocks[nextId].topLevel = true;
          }

          for (const ownedId of owned) if (!selected.has(ownedId)) delete blocks[ownedId];
          st.constant_conditions_folded += 1;
          st.constant_branch_blocks_removed += owned.size - selected.size;
          changed = true;
          break;
        }
      }
    }

    static _valueLiteral(value) {
      if (typeof value === "boolean") return null;
      if (typeof value === "number") {
        const text = jsNumberStr(value);
        return text === null ? null : [4, text];
      }
      if (typeof value === "string") return [10, value];
      return null;
    }

    static _setLiteral(blk) {
      const entry = (blk.inputs || {}).VALUE;
      if (!isArr(entry) || entry.length < 2) return null;
      const item = entry[1];
      if (!isArr(item) || !item.length) return null;
      const kind = item[0];
      if (kind === 4 || kind === 5 || kind === 6 || kind === 7 || kind === 8) {
        return [4, String(item.length > 1 ? item[1] : "0")];
      }
      if (kind === 10) return [10, String(item.length > 1 ? item[1] : "")];
      return null;
    }

    _propagateConstants(targets, monitors) {
      const st = this.stats;

      // scratch-vm resolves a variable reference against the target running
      // the script and then the stage (engine/target.js:lookupVariableById).
      // A sprite-local id is never visible from another sprite, and two
      // sprites may reuse one id for unrelated local variables -- Starship
      // does exactly that with PIXELS_PER_M (MENU 1.5, GAME 0).  A store keyed
      // by id alone let GAME's 0 overwrite MENU's 1.5 and rewrote MENU's reads
      // to 0, which broke the whole game.  Keep one table per target and
      // resolve every reference in the scope that will actually run it.
      const tables = targets.map((tgt) => {
        const table = new Map();
        if (!isDict(tgt) || !isDict(tgt.variables)) return table;
        for (const [vid, ent] of Object.entries(tgt.variables)) {
          let name, value;
          if (isArr(ent) && ent.length) {
            name = ent[0];
            value = ent.length > 1 ? ent[1] : "";
          } else {
            name = String(ent); value = "";
          }
          table.set(vid, { name, value });
        }
        return table;
      });
      let stageTi = -1;
      for (let ti = 0; ti < targets.length; ti++) {
        const tgt = targets[ti];
        if (isDict(tgt) && tgt.isStage === true) { stageTi = ti; break; }
      }
      const stageTable = stageTi >= 0 ? tables[stageTi] : new Map();
      const keyOf = (ti, vid) => ti + "\u0000" + vid;
      const store = new Map();
      const keysById = new Map();
      for (let ti = 0; ti < targets.length; ti++) {
        const tgt = targets[ti];
        if (!isDict(tgt)) continue;
        for (const [vid, ent] of tables[ti]) {
          const key = keyOf(ti, vid);
          store.set(key, { ti, id: vid, tgt, name: ent.name, value: ent.value });
          if (!keysById.has(vid)) keysById.set(vid, []);
          keysById.get(vid).push(key);
        }
      }
      if (!store.size) return;

      // The VM falls back to a name lookup inside the same scope when the id
      // is not one it knows, so mirror that instead of a global name map.
      const nameIn = (table, name) => {
        let found = null;
        for (const [vid, ent] of table) {
          if (ent.name !== name) continue;
          if (found !== null) return null; // ambiguous: leave it alone
          found = vid;
        }
        return found;
      };
      const resolve = (ti, id, name) => {
        if (!(ti >= 0 && ti < tables.length)) return null;
        const own = tables[ti];
        if (isStr(id) && own.has(id)) return keyOf(ti, id);
        if (stageTi >= 0 && ti !== stageTi && isStr(id) && stageTable.has(id)) {
          return keyOf(stageTi, id);
        }
        if (!isStr(name)) return null;
        const local = nameIn(own, name);
        if (isStr(local)) return keyOf(ti, local);
        if (stageTi >= 0 && ti !== stageTi) {
          const global = nameIn(stageTable, name);
          if (isStr(global)) return keyOf(stageTi, global);
        }
        return null;
      };

      const bad = new Set();
      const badIds = union(this.varCloudIds, this.displayVarIds,
        this.sensedVarIds, this.unknownReadVarIds);
      if (badIds.size) {
        for (const [key, info] of store) if (badIds.has(info.id)) bad.add(key);
      }
      for (const mon of (isArr(monitors) ? monitors : [])) {
        if (!isDict(mon) || mon.opcode !== "data_variable") continue;
        const mid = mon.id;
        const pname = (mon.params || {}).VARIABLE;
        for (const [key, info] of store) {
          if (isStr(mid) && info.id === mid) bad.add(key);
          if (isStr(pname) && info.name === pname) bad.add(key);
        }
      }

      const refVid = (arr, ti) => {
        if (!isArr(arr) || !arr.length || arr[0] !== 12) return null;
        return resolve(ti, arr.length > 2 ? arr[2] : null,
          arr.length > 1 ? arr[1] : null);
      };
      const blockVid = (blk, ti) => {
        const fv = (blk.fields || {}).VARIABLE;
        if (!isArr(fv) || !fv.length) return null;
        return resolve(ti, fv.length > 1 ? fv[1] : null, fv[0]);
      };

      const blocksByTgt = targets.map((tgt) =>
        (isDict(tgt) && isDict(tgt.blocks) ? tgt.blocks : {}));

      const writes = new Map();
      for (let ti = 0; ti < blocksByTgt.length; ti++) {
        for (const blk of Object.values(blocksByTgt[ti])) {
          if (!isDict(blk)) continue;
          const fv = (blk.fields || {}).VARIABLE;
          if (!isArr(fv) || !fv.length) continue;
          const key = resolve(ti, fv.length > 1 ? fv[1] : null, fv[0]);
          if (key === null) continue;
          const op = blk.opcode;
          if (op === "data_setvariableto") {
            const pair = Compressor._setLiteral(blk);
            if (pair === null) bad.add(key);
            else {
              if (!writes.has(key)) writes.set(key, []);
              writes.get(key).push(pair);
            }
          } else if (VAR_WRITE_OPS.has(op)) {
            bad.add(key);
          } else if (op === "data_variable" || op === "data_showvariable" ||
              op === "data_hidevariable") {
            /* read or display only */
          } else {
            bad.add(key);
          }
        }
      }

      const always = new Map();
      const dominated = new Map();
      for (const [key, info] of store) {
        if (bad.has(key)) continue;
        const init = Compressor._valueLiteral(info.value);
        const ws = writes.get(key);
        if (ws === undefined) {
          if (init !== null) always.set(key, init);
          continue;
        }
        if (!ws.length) continue;
        const first = ws[0];
        if (ws.some((w) => !pairEq(w, first))) continue;
        if (init !== null && pairEq(init, first)) always.set(key, first);
        else dominated.set(key, first);
      }
      if (!always.size && !dominated.size) return;

      const refCount = new Map();
      const countRefs = (node, ti) => {
        if (isArr(node)) {
          if (node.length && node[0] === 12) {
            const key = refVid(node, ti);
            if (key !== null) refCount.set(key, (refCount.get(key) || 0) + 1);
            return;
          }
          for (const item of node) countRefs(item, ti);
        } else if (isDict(node)) {
          for (const value of Object.values(node)) countRefs(value, ti);
        }
      };
      const inputRefs = new Map();
      for (let ti = 0; ti < blocksByTgt.length; ti++) {
        const blocks = blocksByTgt[ti];
        for (const [bid, blk] of Object.entries(blocks)) {
          if (isArr(blk)) { countRefs(blk, ti); continue; }
          if (!isDict(blk)) continue;
          if (blk.opcode === "data_variable") {
            const key = blockVid(blk, ti);
            if (key !== null) refCount.set(key, (refCount.get(key) || 0) + 1);
          }
          countRefs(blk.inputs, ti);
          for (const entry of Object.values(blk.inputs || {})) {
            if (!isArr(entry)) continue;
            for (let i = 1; i < entry.length; i++) {
              if (isStr(entry[i]) && has(blocks, entry[i])) {
                inputRefs.set(entry[i], (inputRefs.get(entry[i]) || 0) + 1);
              }
            }
          }
        }
      }

      const edits = new Map();
      const recordPrim = (owner, key, entry, vid, pair) => {
        const newEntry = [1, [pair[0], pair[1]]];
        if (!edits.has(vid)) edits.set(vid, []);
        edits.get(vid).push({
          inputs: owner, key, new: newEntry, remove: null,
          delta: jlen(newEntry) - jlen(entry)
        });
      };
      const recordBlock = (blocks, owner, key, entry, vid, bid, blk, pair) => {
        if ((inputRefs.get(bid) || 0) !== 1 || blk.next !== null && blk.next !== undefined) return;
        const newEntry = [1, [pair[0], pair[1]]];
        const delta = jlen(newEntry) - jlen(entry) - (jlen(bid) + jlen(blk) + 2);
        if (!edits.has(vid)) edits.set(vid, []);
        edits.get(vid).push({
          inputs: owner, key, new: newEntry, remove: bid, blocks, delta
        });
      };

      for (let ti = 0; ti < targets.length; ti++) {
        const tgt = targets[ti];
        const blocks = blocksByTgt[ti];
        if (!isDict(tgt) || !blocks || !Object.keys(blocks).length) continue;
        const done = new Set();

        const scanInputs = (blk, known, ownerId) => {
          const inputs = blk.inputs;
          if (!isDict(inputs)) return;
          for (const [key, entry] of Object.entries(inputs)) {
            if (!isArr(entry) || entry.length < 2) continue;
            if (key.startsWith("SUBSTACK")) continue;
            const child = entry[1];
            if (isArr(child)) {
              const vid = refVid(child, ti);
              if (vid !== null && known.has(vid)) recordPrim(inputs, key, entry, vid, known.get(vid));
            } else if (isStr(child) && has(blocks, child)) {
              const cb = blocks[child];
              if (!isDict(cb) || done.has(child)) continue;
              if (cb.opcode === "data_variable") {
                const vid = blockVid(cb, ti);
                if (vid !== null && known.has(vid)) {
                  recordBlock(blocks, inputs, key, entry, vid, child, cb, known.get(vid));
                }
              } else {
                done.add(child);
                scanInputs(cb, known, child);
              }
            }
          }
        };

        const walkChain = (start, known) => {
          let cur = start;
          const seen = new Set();
          while (isStr(cur) && has(blocks, cur) && !seen.has(cur) && !done.has(cur)) {
            seen.add(cur);
            const blk = blocks[cur];
            if (!isDict(blk)) break;
            done.add(cur);
            scanInputs(blk, known, cur);
            if (blk.opcode === "data_setvariableto") {
              const vid = blockVid(blk, ti);
              if (vid !== null && dominated.has(vid) &&
                  pairEq(Compressor._setLiteral(blk), dominated.get(vid))) {
                known = new Map(known);
                known.set(vid, dominated.get(vid));
              }
            }
            for (const [key, entry] of Object.entries(blk.inputs || {})) {
              if (!key.startsWith("SUBSTACK")) continue;
              if (isArr(entry) && entry.length > 1 && isStr(entry[1])) {
                walkChain(entry[1], new Map(known));
              }
            }
            cur = blk.next;
          }
        };

        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk) || done.has(bid)) continue;
          const parent = blk.parent;
          if (blk.topLevel === true || !(isStr(parent) && has(blocks, parent))) {
            walkChain(bid, new Map(always));
          }
        }
      }

      for (const [key, items] of edits) {
        const pair = always.get(key);
        let total = items.reduce((sum, e) => sum + e.delta, 0);
        let dropStore = false;
        let info = null;
        let variables = null;
        if (pair !== undefined && writes.get(key) === undefined &&
            (refCount.get(key) || 0) - items.length === 0) {
          info = store.get(key);
          variables = info.tgt.variables;
          if (isDict(variables) && has(variables, info.id)) {
            total -= jlen(info.id) + jlen(variables[info.id]) + 2;
            dropStore = true;
          }
        }
        if (total >= 0) continue;
        for (const e of items) {
          e.inputs[e.key] = e.new;
          if (e.remove !== null) delete e.blocks[e.remove];
        }
        st.const_vars_inlined += 1;
        st.const_reads_inlined += items.length;
        if (dropStore) {
          delete variables[info.id];
          // The id bookkeeping below is global, so only touch it when no other
          // target reuses this id for a variable of its own.
          if ((keysById.get(info.id) || []).length === 1) {
            this.usedVarIds.delete(info.id);
            this.readVarIds.delete(info.id);
            this.droppedVarIds.add(info.id);
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Reuse repeated reporter values through temporary variables.
    //
    // A reporter is only cached inside one `next` chain.  That keeps the
    // transformation local: the assignment sits immediately before the
    // statement that holds the first copy, and every other copy in the same
    // chain is dominated by it.  The gap between two copies is then checked
    // for writes to the values the reporter reads, for screen-refresh points,
    // and for blocks whose effects cannot be modelled.  Reporters that read
    // the clock, the date, the keyboard, the mouse, or another sprite are
    // only considered inside a warp ("run without screen refresh") definition.
    //
    // This runs after every target has been rewritten, so the before/after
    // size check below sees the final block and variable shapes.
    // ------------------------------------------------------------------
    _reuseReporters(targets) {
      const varsByTarget = new Map();
      const listsByTarget = new Map();
      const storeIds = new Set();
      let stage = null;

      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (tgt.isStage) stage = tgt;
        const vmap = new Map();
        const lmap = new Map();
        const variables = isDict(tgt.variables) ? tgt.variables : {};
        for (const [id, ent] of Object.entries(variables)) {
          storeIds.add(id);
          const name = isArr(ent) ? ent[0] : ent;
          if (!isStr(name)) continue;
          if (!vmap.has(name)) vmap.set(name, new Set());
          vmap.get(name).add(id);
        }
        const lists = isDict(tgt.lists) ? tgt.lists : {};
        for (const [id, ent] of Object.entries(lists)) {
          storeIds.add(id);
          const name = isArr(ent) ? ent[0] : ent;
          if (!isStr(name)) continue;
          if (!lmap.has(name)) lmap.set(name, new Set());
          lmap.get(name).add(id);
        }
        // Broadcasts are variables in the editor's variable map.  A temp store
        // that took a broadcast id would make `Blockly.Xml` reject the field
        // and drop the rest of the workspace, so reserve them here too.
        for (const id of Object.keys(isDict(tgt.broadcasts) ? tgt.broadcasts : {})) {
          storeIds.add(id);
        }
        if (isStr(tgt.name)) {
          varsByTarget.set(tgt.name, vmap);
          listsByTarget.set(tgt.name, lmap);
        }
      }

      const ctx = { varsByTarget, listsByTarget, storeIds, targets, stage };
      for (const tgt of targets) {
        if (!isDict(tgt) || !isDict(tgt.blocks)) continue;
        if (!Object.keys(tgt.blocks).length) continue;
        if (this.cancelled()) throw new Error("Cancelled");
        this._reuseReportersInTarget(tgt, ctx);
      }
    }

    _reuseReportersInTarget(tgt, ctx) {
      const blocks = tgt.blocks;
      if (!isDict(blocks) || Object.keys(blocks).length < 2) return;
      const before = jlen({ blocks, variables: tgt.variables || {} });
      const hadVars = has(tgt, "variables");
      const snapshotBlocks = deepCopy(blocks);
      const snapshotVars = deepCopy(isDict(tgt.variables) ? tgt.variables : {});
      const snapshotComments = deepCopy(tgt.comments);
      const created = [];
      const pool = [];
      const applied = this._applyReporterReuse(blocks, tgt, ctx, created, pool);
      for (const temp of created) {
        if (temp.uses) continue;
        if (isDict(tgt.variables) && has(tgt.variables, temp.id)) delete tgt.variables[temp.id];
        ctx.storeIds.delete(temp.id);
      }
      if (!hadVars && isDict(tgt.variables) && !Object.keys(tgt.variables).length) {
        delete tgt.variables;
      }
      if (!applied) return;
      this._dropDetachedComments(tgt);
      const after = jlen({ blocks, variables: tgt.variables || {} });
      if (after >= before) {
        tgt.blocks = snapshotBlocks;
        if (hadVars) tgt.variables = snapshotVars;
        else delete tgt.variables;
        if (snapshotComments === undefined) delete tgt.comments;
        else tgt.comments = snapshotComments;
        for (const temp of created) ctx.storeIds.delete(temp.id);
        return;
      }
      this.stats.reporter_values_cached += applied.groups;
      this.stats.reporter_uses_reused += applied.uses;
      this.stats.temp_vars_created += created.length;
    }

    _dropDetachedComments(tgt) {
      if (!isDict(tgt.comments) || !isDict(tgt.blocks)) return;
      for (const [id, com] of Object.entries(tgt.comments)) {
        if (!isDict(com)) continue;
        const anchor = com.blockId;
        if (!isStr(anchor) || has(tgt.blocks, anchor)) continue;
        if (isTwConfigComment(tgt, com)) com.blockId = null;
        else delete tgt.comments[id];
      }
    }

    _applyReporterReuse(blocks, tgt, ctx, created, pool) {
      let groups = 0, uses = 0;
      for (let pass = 0; pass < 30; pass++) {
        if (this.cancelled()) throw new Error("Cancelled");
        const cands = this._reporterReuseCandidates(blocks, tgt, ctx);
        if (!cands.length) break;
        cands.sort((a, b) => (b.net - a.net) || (a.startOrder - b.startOrder));
        const group = cands[0];
        if (!this._reporterGroupStillValid(blocks, group)) break;
        const temp = this._tempVarForRange(tgt, ctx, pool, group, created);
        const info = this._applyReporterReuseGroup(blocks, group, temp, ctx);
        if (!info) break;
        temp.uses += 1;
        temp.lastStmt = group.lastStmt;
        groups += 1;
        uses += info.uses;
      }
      return groups ? { groups, uses } : null;
    }

    _reporterGroupStillValid(blocks, group) {
      if (!group || !isArr(group.occs) || !group.occs.length) return false;
      for (const occ of group.occs) {
        if (!isStr(occ.blockId) || !has(blocks, occ.blockId)) return false;
        if (!isArr(occ.entry) || occ.entry[occ.itemIndex] !== occ.blockId) return false;
        const stmt = group.chain.ids[occ.index];
        if (!isStr(stmt) || !has(blocks, stmt)) return false;
      }
      return true;
    }

    _tempVarForRange(tgt, ctx, pool, group, created) {
      let best = null;
      let bestOrder = -1;
      for (const temp of pool) {
        if (temp.script !== group.script) continue;
        if (!isStr(temp.lastStmt)) continue;
        const last = group.order.get(temp.lastStmt);
        const start = group.order.get(group.firstStmt);
        if (last === undefined || start === undefined) continue;
        if (last < start && last > bestOrder) {
          best = temp;
          bestOrder = last;
        }
      }
      if (best) return best;
      const temp = this._newTempVar(tgt, ctx, group.script);
      pool.push(temp);
      created.push(temp);
      return temp;
    }

    _newTempVar(tgt, ctx, script) {
      // The id is numbered across the whole project, not just this target: a
      // sprite resolves an id in its own map first and then in the stage's, so
      // reusing a stage id here would make the sprite's global reads resolve
      // to the temporary.  A sprite-local name only has to avoid the names its
      // scripts can see (its own and the stage's); a stage name additionally
      // has to avoid every sprite's name, or the editor reports a global/local
      // clash.
      const isStage = !!tgt.isStage || tgt === ctx.stage;
      const usedNames = new Set();
      const addNames = (target) => {
        if (!isDict(target)) return;
        for (const ent of Object.values(isDict(target.variables) ? target.variables : {})) {
          const n = isArr(ent) ? ent[0] : ent;
          if (isStr(n)) usedNames.add(n);
        }
      };
      if (isStage) {
        for (const target of ctx.targets) addNames(target);
      } else {
        addNames(tgt);
        addNames(ctx.stage);
      }
      const name = shortestFreeId(usedNames);
      const id = shortestFreeId(ctx.storeIds);
      if (!isDict(tgt.variables)) tgt.variables = {};
      tgt.variables[id] = [name, 0];
      ctx.storeIds.add(id);
      return { id, name, script, lastStmt: null, uses: 0 };
    }

    _newReuseBlockId(blocks) {
      return shortestFreeId(new Set(Object.keys(blocks)));
    }

    _reporterReuseCandidates(blocks, tgt, ctx) {
      const chains = this._reporterChains(blocks);
      if (!chains.length) return [];
      const orderInfo = this._reporterScriptOrder(blocks);
      const order = orderInfo.order;
      const canonCache = new Map();
      const memo = new Map();
      const out = [];

      for (const chain of chains) {
        const script = orderInfo.scriptOf.get(chain.head);
        if (!script) continue;
        const occs = [];
        for (let i = 0; i < chain.ids.length; i++) {
          const stmtId = chain.ids[i];
          const stmt = blocks[stmtId];
          if (!isDict(stmt)) continue;
          if (this._isHatOpcode(stmt.opcode)) continue;
          if (stmt.topLevel === true && !isStr(stmt.next)) continue;
          if (this._reporterStatementUnsafe(blocks, stmtId)) continue;
          this._collectReporterOccurrences(blocks, stmtId, i, occs, canonCache, memo, ctx);
        }
        if (occs.length < 2) continue;

        const groups = new Map();
        for (const occ of occs) {
          if (!groups.has(occ.sig)) groups.set(occ.sig, []);
          groups.get(occ.sig).push(occ);
        }
        for (const list of groups.values()) {
          if (list.length < 2) continue;
          list.sort((a, b) => (a.index - b.index) || (a.order - b.order));
          let run = [list[0]];
          const flush = () => {
            if (run.length < 2) return;
            const info = this._reporterCandidateInfo(chain, script, run, order);
            if (info) out.push(info);
          };
          for (let i = 1; i < list.length; i++) {
            if (this._reporterGapClean(blocks, chain, run[run.length - 1], list[i])) {
              run.push(list[i]);
            } else {
              flush();
              run = [list[i]];
            }
          }
          flush();
        }
      }
      return out;
    }

    _reporterChains(blocks) {
      const nextTargets = new Set();
      // A block referenced from an expression socket is not a statement: it has
      // no `next` slot and cannot be spliced into a stack.  Without this set a
      // reporter sitting in, say, `control_repeat_until.CONDITION` starts its
      // own one-block "chain", and reuse would later insert a
      // `data_setvariableto` in front of it by rewriting that socket, which
      // corrupts the project.
      const exprRefs = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (isStr(blk.next) && has(blocks, blk.next)) nextTargets.add(blk.next);
        if (!isDict(blk.inputs)) continue;
        for (const [key, entry] of Object.entries(blk.inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          if (!isArr(entry) || (entry[0] !== 2 && entry[0] !== 3)) continue;
          if (isStr(entry[1])) exprRefs.add(entry[1]);
        }
      }
      const chains = [];
      for (const bid of Object.keys(blocks)) {
        if (!isDict(blocks[bid]) || nextTargets.has(bid)) continue;
        if (exprRefs.has(bid)) continue;
        if (blocks[bid].shadow === true) continue;
        const ids = this._chainIds(blocks, bid, 1000000);
        if (ids.length) chains.push({ head: bid, ids });
      }
      return chains;
    }

    _reporterScriptOrder(blocks) {
      const order = new Map();
      const scriptOf = new Map();
      const visited = new Set();
      let n = 0;
      const visitChain = (start, script) => {
        for (const bid of this._chainIds(blocks, start, 1000000)) {
          if (visited.has(bid)) return;
          visited.add(bid);
          order.set(bid, n);
          scriptOf.set(bid, script);
          n += 1;
          const blk = blocks[bid];
          if (!isDict(blk) || !isDict(blk.inputs)) continue;
          for (const key of ["SUBSTACK", "SUBSTACK2"]) {
            const value = blk.inputs[key];
            if (isArr(value) && isStr(value[1]) && has(blocks, value[1])) {
              visitChain(value[1], script);
            }
          }
        }
      };
      for (const bid of Object.keys(blocks)) {
        const blk = blocks[bid];
        if (!isDict(blk)) continue;
        if (blk.topLevel === true || blk.parent === null) {
          if (visited.has(bid)) continue;
          visitChain(bid, bid);
        }
      }
      for (const bid of Object.keys(blocks)) {
        if (!isDict(blocks[bid]) || visited.has(bid)) continue;
        visitChain(bid, bid);
      }
      return { order, scriptOf };
    }

    _reporterStatementUnsafe(blocks, stmtId) {
      const stmt = blocks[stmtId];
      if (!isDict(stmt) || this._isHatOpcode(stmt.opcode)) return true;
      let unsafe = false;
      const seen = new Set();
      const visit = (bid) => {
        if (unsafe || !isStr(bid) || seen.has(bid) || !has(blocks, bid)) return;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) return;
        if (blk.shadow !== true && !REUSE_PURE_REPORTER_OPS.has(blk.opcode)) {
          unsafe = true;
          return;
        }
        if (!isDict(blk.inputs)) return;
        for (const [key, entry] of Object.entries(blk.inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            if (isStr(entry[i])) visit(entry[i]);
          }
        }
      };
      if (isDict(stmt.inputs)) {
        for (const [key, entry] of Object.entries(stmt.inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            if (isStr(entry[i])) visit(entry[i]);
          }
        }
      }
      return unsafe;
    }

    _collectReporterOccurrences(blocks, stmtId, index, out, canonCache, memo, ctx) {
      const stmt = blocks[stmtId];
      if (!isDict(stmt) || !isDict(stmt.inputs)) return;
      const seen = new Set();
      let order = 0;
      const visit = (bid, parentId, entry, itemIndex, inputKey) => {
        if (!isStr(bid) || seen.has(bid) || !has(blocks, bid)) return;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) return;
        order += 1;
        // A Boolean socket only takes a Boolean reporter, so the cached read
        // cannot go here.  Its own inputs are ordinary value sockets, so keep
        // descending and only skip this one block.
        const booleanSocket = this._inputTakesBoolean(blocks[parentId], inputKey);
        if (!booleanSocket && blk.shadow !== true && blk.topLevel !== true) {
          let info = memo.get(bid);
          if (info === undefined) {
            info = this._reporterCandidateRoot(blocks, bid, ctx, canonCache);
            memo.set(bid, info);
          }
          if (info) {
            out.push({
              blockId: bid, parentId, entry, itemIndex, index, order,
              sig: info.sig, deps: info.deps, cost: info.cost, inWarp: info.inWarp
            });
          }
        }
        if (!isDict(blk.inputs)) return;
        for (const [key, childEntry] of Object.entries(blk.inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          if (!isArr(childEntry)) continue;
          for (let i = 1; i < childEntry.length; i++) {
            if (isStr(childEntry[i])) visit(childEntry[i], bid, childEntry, i, key);
          }
        }
      };
      for (const [key, entry] of Object.entries(stmt.inputs)) {
        if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
        if (this._reporterInputReevaluated(stmt, key)) continue;
        if (!isArr(entry)) continue;
        for (let i = 1; i < entry.length; i++) {
          if (isStr(entry[i])) visit(entry[i], stmtId, entry, i, key);
        }
      }
    }

    // True when the socket `key` of `blk` only accepts a Boolean reporter.
    // Custom block inputs are named by argument id, and their type comes from
    // the `%b` markers in the call's own proc code.
    _inputTakesBoolean(blk, key) {
      if (!isDict(blk) || !isStr(key)) return false;
      const keys = BOOLEAN_INPUTS.get(blk.opcode);
      if (keys) return keys.has(key);
      if (blk.opcode !== "procedures_call") return false;
      const mutation = blk.mutation;
      if (!isDict(mutation) || !isStr(mutation.proccode) || !isStr(mutation.argumentids)) return false;
      let ids;
      try {
        ids = JSON.parse(mutation.argumentids);
      } catch (err) {
        return false;
      }
      if (!isArr(ids)) return false;
      const parts = mutation.proccode.split(/(?=[^\\]%[nbs])/);
      let arg = 0;
      for (const part of parts) {
        const piece = part.trim();
        const type = piece.charAt(0) === "%" ? piece.charAt(1) : "";
        if (type !== "n" && type !== "b" && type !== "s") continue;
        if (type === "b" && ids[arg] === key) return true;
        arg += 1;
      }
      return false;
    }

    _reporterInputReevaluated(stmt, key) {
      const op = stmt.opcode;
      if (key === "CONDITION") {
        return op === "control_repeat_until" || op === "control_while" ||
          op === "control_wait_until";
      }
      if (key === "VALUE") return op === "control_for_each";
      return false;
    }

    _reporterCandidateRoot(blocks, rootId, ctx, canonCache) {
      const root = blocks[rootId];
      if (!isDict(root) || root.shadow === true || root.topLevel === true) return null;
      if (!REUSE_REPORTER_OPS.has(root.opcode)) return null;
      const seen = new Set();
      const stack = [rootId];
      let cost = 0, nodes = 0;
      while (stack.length) {
        const bid = stack.pop();
        if (!isStr(bid) || seen.has(bid) || !has(blocks, bid)) continue;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) return null;
        if (isStr(blk.next) && blk.next) return null;
        if (blk.shadow === true) {
          // Menu and literal shadows are constants; they never run code.
        } else {
          if (blk.topLevel === true) return null;
          if (!REUSE_REPORTER_OPS.has(blk.opcode)) return null;
          nodes += 1;
        }
        cost += 4 + bid.length + JSON.stringify(blk).length;
        if (!isDict(blk.inputs)) continue;
        for (const [key, entry] of Object.entries(blk.inputs)) {
          if (key === "SUBSTACK" || key === "SUBSTACK2") return null;
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            const item = entry[i];
            if (isStr(item)) stack.push(item);
            else if (isArr(item)) cost += JSON.stringify(item).length;
          }
        }
      }
      if (!nodes) return null;
      const sig = this._canonicalBlock(blocks, rootId, canonCache, false);
      const deps = this._reporterDeps(blocks, rootId, ctx);
      const inWarp = this._enclosingDefinitionIsWarp(blocks, rootId);
      if (deps.frame && !inWarp) return null;
      return { cost, nodes, sig, deps, inWarp };
    }

    _reporterDeps(blocks, rootId, ctx) {
      const deps = {
        vars: new Set(), lists: new Set(), varNames: new Set(), listNames: new Set(),
        anyVar: false, anyList: false, state: false, frame: false
      };
      const seen = new Set();
      const addVar = (name, id) => {
        if (isStr(id)) deps.vars.add(id);
        if (isStr(name)) deps.varNames.add(name);
        if (!isStr(id) && !isStr(name)) deps.anyVar = true;
      };
      const addList = (name, id) => {
        if (isStr(id)) deps.lists.add(id);
        if (isStr(name)) deps.listNames.add(name);
        if (!isStr(id) && !isStr(name)) deps.anyList = true;
      };
      const fromArray = (value) => {
        if (!isArr(value) || !value.length) return;
        if (value[0] === 12) addVar(value[1], value[2]);
        else if (value[0] === 13) addList(value[1], value[2]);
      };
      const visit = (bid) => {
        if (!isStr(bid) || seen.has(bid) || !has(blocks, bid)) return;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) return;
        const op = blk.opcode;
        if (op === "data_variable") {
          const fv = (blk.fields || {}).VARIABLE;
          if (isArr(fv) && fv.length) addVar(fv[0], fv.length > 1 ? fv[1] : null);
          else deps.anyVar = true;
        } else if (LIST_READ_OPS.has(op)) {
          const fv = (blk.fields || {}).LIST;
          if (isArr(fv) && fv.length) addList(fv[0], fv.length > 1 ? fv[1] : null);
          else deps.anyList = true;
        } else if (op === "sensing_of") {
          deps.state = true;
          deps.frame = true;
          const pv = (blk.fields || {}).PROPERTY;
          const pname = isArr(pv) ? pv[0] : null;
          if (isStr(pname) && !SENSING_STAGE_PROPERTIES.has(pname) &&
              !SENSING_SPRITE_PROPERTIES.has(pname)) {
            let objName = this._reporterSensingObject(blocks, blk);
            if (objName === "_stage_") objName = this.stageName;
            const vscope = isStr(objName) ? ctx.varsByTarget.get(objName) : null;
            const lscope = isStr(objName) ? ctx.listsByTarget.get(objName) : null;
            const vids = vscope ? vscope.get(pname) : null;
            const lids = lscope ? lscope.get(pname) : null;
            if (vids) addAll(deps.vars, vids);
            else if (lids) addAll(deps.lists, lids);
            else { deps.anyVar = true; deps.anyList = true; }
            if (isStr(pname)) {
              deps.varNames.add(pname);
              deps.listNames.add(pname);
            }
          }
        } else if (op === "motion_xposition" || op === "motion_yposition" ||
                   op === "motion_direction" || op === "looks_size" ||
                   op === "looks_costumenumbername" || op === "looks_backdropnumbername" ||
                   op === "sound_volume") {
          deps.state = true;
        } else if (isStr(op) && op.startsWith("sensing_")) {
          deps.state = true;
          deps.frame = true;
        }
        if (!isDict(blk.inputs)) return;
        for (const entry of Object.values(blk.inputs)) {
          if (!isArr(entry)) continue;
          for (let i = 1; i < entry.length; i++) {
            const item = entry[i];
            if (isStr(item)) visit(item);
            else if (isArr(item)) fromArray(item);
          }
        }
      };
      visit(rootId);
      return deps;
    }

    _reporterSensingObject(blocks, blk) {
      const fv = (blk.fields || {}).OBJECT;
      if (isArr(fv) && isStr(fv[0])) return fv[0];
      const entry = (blk.inputs || {}).OBJECT;
      if (isArr(entry)) {
        for (let i = 1; i < entry.length; i++) {
          if (!isStr(entry[i]) || !has(blocks, entry[i])) continue;
          const menu = blocks[entry[i]];
          const mf = isDict(menu) ? (menu.fields || {}).OBJECT : null;
          if (isArr(mf) && isStr(mf[0])) return mf[0];
        }
      }
      return null;
    }

    _reporterCandidateInfo(chain, script, run, order) {
      const first = run[0], last = run[run.length - 1];
      const firstStmt = chain.ids[first.index];
      const lastStmt = chain.ids[last.index];
      const startOrder = order.get(firstStmt);
      if (startOrder === undefined || order.get(lastStmt) === undefined) return null;
      const n = run.length;
      const readCost = 70, setCost = 130, varCost = 30;
      const net = (n - 1) * first.cost - n * readCost - setCost - varCost;
      if (net <= 0) return null;
      return {
        chain, script, occs: run, deps: first.deps, cost: first.cost, net,
        firstStmt, lastStmt, startOrder, order
      };
    }

    _reporterGapClean(blocks, chain, prev, cur) {
      if (prev.index === cur.index) return true;
      const deps = prev.deps;
      const inWarp = prev.inWarp;
      const state = {
        universal: false, state: false, frame: false,
        vars: new Set(), varNames: new Set(), lists: new Set(), listNames: new Set(),
        anyVarWrite: false, anyListWrite: false
      };
      const seen = new Set();
      const scanNode = (bid) => {
        if (state.universal || !isStr(bid) || seen.has(bid) || !has(blocks, bid)) return;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) return;
        if (blk.shadow !== true) this._scanReporterEffect(blk, state, inWarp);
        if (state.universal || !isDict(blk.inputs)) return;
        for (const [key, entry] of Object.entries(blk.inputs)) {
          if (!isArr(entry)) continue;
          if (key === "SUBSTACK" || key === "SUBSTACK2") continue;
          for (let i = 1; i < entry.length; i++) {
            const item = entry[i];
            if (isStr(item)) scanNode(item);
          }
        }
      };
      const scanStatement = (bid) => {
        if (state.universal || !isStr(bid)) return;
        scanNode(bid);
        const blk = blocks[bid];
        if (state.universal || !isDict(blk) || !isDict(blk.inputs)) return;
        for (const key of ["SUBSTACK", "SUBSTACK2"]) {
          const value = blk.inputs[key];
          if (!isArr(value) || !isStr(value[1])) continue;
          for (const sid of this._chainIds(blocks, value[1], 1000000)) scanStatement(sid);
        }
      };
      for (let i = prev.index; i < cur.index; i++) {
        scanStatement(chain.ids[i]);
        if (state.universal) return false;
      }
      if (this._reporterStatementUnsafe(blocks, chain.ids[cur.index])) return false;
      if (deps.state && state.state) return false;
      if (deps.frame && (state.frame || !inWarp)) return false;
      if (deps.anyVar && state.anyVarWrite) return false;
      if (deps.anyList && state.anyListWrite) return false;
      for (const id of state.vars) if (deps.vars.has(id)) return false;
      for (const name of state.varNames) if (deps.varNames.has(name)) return false;
      for (const id of state.lists) if (deps.lists.has(id)) return false;
      for (const name of state.listNames) if (deps.listNames.has(name)) return false;
      return true;
    }

    _scanReporterEffect(blk, state, inWarp) {
      const op = blk.opcode;
      if (!isStr(op)) { state.universal = true; return; }
      if (REUSE_PURE_REPORTER_OPS.has(op)) return;
      if (op === "control_repeat" || op === "control_forever" ||
          op === "control_repeat_until" || op === "control_while" ||
          op === "control_for_each") {
        if (!inWarp) { state.universal = true; return; }
      }
      if (op === "data_setvariableto" || op === "data_changevariableby" ||
          op === "control_for_each") {
        const fv = (blk.fields || {}).VARIABLE;
        state.anyVarWrite = true;
        if (isArr(fv) && fv.length) {
          if (isStr(fv[1])) state.vars.add(fv[1]);
          if (isStr(fv[0])) state.varNames.add(fv[0]);
        }
        return;
      }
      if (LIST_WRITE_OPS.has(op)) {
        const fv = (blk.fields || {}).LIST;
        state.anyListWrite = true;
        if (isArr(fv) && fv.length) {
          if (isStr(fv[1])) state.lists.add(fv[1]);
          if (isStr(fv[0])) state.listNames.add(fv[0]);
        }
        return;
      }
      if (op === "data_showvariable" || op === "data_hidevariable" ||
          op === "data_showlist" || op === "data_hidelist") return;
      if (op === "sensing_resettimer") { state.frame = true; return; }
      if (op === "sensing_setdragmode") return;
      if (op === "control_if" || op === "control_if_else" ||
          op === "control_all_at_once") return;
      if (REUSE_YIELD_OPS.has(op)) { state.universal = true; return; }
      if (op === "event_broadcast" || op === "event_broadcastandwait") {
        state.universal = true;
        return;
      }
      if (op === "control_create_clone_of") { state.state = true; return; }
      if (op.startsWith("sensing_")) { state.frame = true; state.state = true; return; }
      if (op.startsWith("motion_") || op.startsWith("looks_") || op.startsWith("sound_")) {
        state.state = true;
        return;
      }
      if (op.startsWith("argument_reporter") || this._isHatOpcode(op)) return;
      state.universal = true;
    }

    _applyReporterReuseGroup(blocks, group, temp, ctx) {
      const occs = group.occs;
      const first = occs[0];
      const stmtId = group.chain.ids[first.index];
      if (!isStr(stmtId) || !has(blocks, stmtId)) return null;
      for (const occ of occs) {
        if (!isArr(occ.entry) || occ.entry[occ.itemIndex] !== occ.blockId) return null;
      }
      const stmt = blocks[stmtId];
      if (!isDict(stmt)) return null;

      const setId = this._newReuseBlockId(blocks);
      const setBlk = {
        opcode: "data_setvariableto",
        next: stmtId,
        parent: null,
        inputs: { VALUE: [2, first.blockId] },
        fields: { VARIABLE: [temp.name, temp.id] }
      };

      const parentId = stmt.parent;
      const parent = isStr(parentId) && has(blocks, parentId) ? blocks[parentId] : null;
      // Only a statement may get a setter spliced in front of it.  `stmt` can
      // still be a reporter whose parent is a control block when a malformed or
      // hand-authored project reuses an id; refuse rather than rewrite an
      // expression socket into a stack slot.
      const parentNext = isDict(parent) && parent.next === stmtId;
      let parentKey = null;
      if (isDict(parent) && !parentNext && isDict(parent.inputs)) {
        for (const key of ["SUBSTACK", "SUBSTACK2"]) {
          const entry = parent.inputs[key];
          if (isArr(entry) && entry.length > 1 && entry[1] === stmtId) {
            parentKey = key;
            break;
          }
        }
      }
      if (!parentNext && !parentKey && stmt.topLevel !== true) return null;
      let linked = false;
      if (isDict(parent)) {
        if (parentNext) {
          parent.next = setId;
          setBlk.parent = parentId;
          linked = true;
        } else if (parentKey) {
          parent.inputs[parentKey][1] = setId;
          setBlk.parent = parentId;
          linked = true;
        }
      }
      if (!linked) {
        if (stmt.topLevel !== true) return null;
        setBlk.topLevel = true;
        if (has(stmt, "x")) { setBlk.x = stmt.x; delete stmt.x; }
        if (has(stmt, "y")) { setBlk.y = stmt.y; delete stmt.y; }
        delete stmt.topLevel;
      }
      stmt.parent = setId;
      blocks[setId] = setBlk;

      for (const occ of occs) {
        const readId = this._newReuseBlockId(blocks);
        const read = {
          opcode: "data_variable",
          parent: occ.parentId,
          fields: { VARIABLE: [temp.name, temp.id] }
        };
        blocks[readId] = read;
        occ.entry[occ.itemIndex] = readId;
        if (occ === first) {
          const root = blocks[occ.blockId];
          if (isDict(root)) root.parent = setId;
        } else {
          for (const bid of this._collectSubgraph(blocks, occ.blockId, false)) delete blocks[bid];
        }
      }
      return { uses: occs.length };
    }

    _freeze(value) {
      if (isDict(value)) {
        const keys = Object.keys(value).sort();
        return "{" + keys.map((k) => JSON.stringify(k) + ":" + this._freeze(value[k])).join(",") + "}";
      }
      if (isArr(value)) return "[" + value.map((v) => this._freeze(v)).join(",") + "]";
      if (isStr(value)) return "s" + JSON.stringify(value);
      if (typeof value === "number") return "n" + String(value);
      if (typeof value === "boolean") return value ? "b1" : "b0";
      if (value === null || value === undefined) return "z";
      return "?" + String(value);
    }

    _hashCanon(parts) {
      // Signatures are compared for exact equality, so a 64-bit structural
      // hash keeps long `next` chains from duplicating whole suffix strings.
      const s = JSON.stringify(parts);
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
        h2 = (h2 ^ (h2 >>> 13)) >>> 0;
      }
      return h1.toString(16).padStart(8, "0") +
        h2.toString(16).padStart(8, "0") + ":" + s.length.toString(36);
    }

    _isPureCanonicalReporter(blocks, bid, seen = new Set()) {
      if (!isStr(bid) || !has(blocks, bid) || seen.has(bid)) return false;
      const blk = blocks[bid];
      if (!isDict(blk)) return false;
      if (blk.shadow === true) return true;
      if (!REUSE_PURE_REPORTER_OPS.has(blk.opcode) || (isStr(blk.next) && blk.next)) return false;
      const nextSeen = new Set(seen);
      nextSeen.add(bid);
      for (const entry of Object.values(blk.inputs || {})) {
        if (!isArr(entry)) continue;
        for (let i = 1; i < entry.length; i++) {
          const item = entry[i];
          if (isStr(item) && (!has(blocks, item) ||
            !this._isPureCanonicalReporter(blocks, item, nextSeen))) return false;
        }
      }
      return true;
    }

    _isPureCanonicalInput(blocks, entry) {
      if (!isArr(entry)) return false;
      for (let i = 1; i < entry.length; i++) {
        const item = entry[i];
        if (isStr(item) && (!has(blocks, item) ||
            !this._isPureCanonicalReporter(blocks, item))) return false;
      }
      return true;
    }

    _canonicalBlock(blocks, bid, cache, includeNext = false, stack = new Set()) {
      const key = bid + "|" + (includeNext ? 1 : 0);
      if (cache.has(key)) return cache.get(key);
      if (stack.has(bid)) return "cycle";
      const blk = blocks[bid];
      let out;
      if (isArr(blk)) {
        out = "prim:" + this._hashCanon(this._freeze(blk));
        cache.set(key, out);
        return out;
      }
      if (!isDict(blk)) return "missing";
      const nstack = new Set(stack);
      nstack.add(bid);
      const fieldKeys = Object.keys(blk.fields || {}).sort();
      const fields = fieldKeys.map((k) => [k, this._freeze(blk.fields[k])]);
      const inputKeys = Object.keys(blk.inputs || {}).sort();
      const inputs = [];
      for (const k of inputKeys) {
        const value = blk.inputs[k];
        if (!isArr(value)) {
          inputs.push([k, ["value", this._freeze(value)]]);
          continue;
        }
        const items = [];
        for (const item of value) {
          if (isStr(item) && has(blocks, item)) {
            items.push(["ref", this._canonicalBlock(blocks, item, cache, true, nstack)]);
          } else if (isArr(item)) {
            items.push(["list", this._freeze(item)]);
          } else {
            items.push(["value", item === undefined ? null : item]);
          }
        }
        inputs.push([k, items]);
      }
      const commutative = new Set(["operator_add", "operator_multiply", "operator_equals",
        "operator_and", "operator_or"]);
      const operandKeys = (blk.opcode === "operator_add" || blk.opcode === "operator_multiply")
        ? ["NUM1", "NUM2"] : ["OPERAND1", "OPERAND2"];
      if (commutative.has(blk.opcode) && isDict(blk.inputs) &&
          this._isPureCanonicalInput(blocks, blk.inputs[operandKeys[0]]) &&
          this._isPureCanonicalInput(blocks, blk.inputs[operandKeys[1]])) {
        const first = inputs.find((item) => item[0] === operandKeys[0]);
        const second = inputs.find((item) => item[0] === operandKeys[1]);
        if (first && second) {
          const operands = [first[1], second[1]].sort((x, y) =>
            JSON.stringify(x).localeCompare(JSON.stringify(y)));
          for (let i = inputs.length - 1; i >= 0; i--) {
            if (inputs[i][0] === operandKeys[0] || inputs[i][0] === operandKeys[1]) inputs.splice(i, 1);
          }
          inputs.push(["COMMUTATIVE_OPERANDS", operands]);
          inputs.sort((x, y) => x[0].localeCompare(y[0]));
        }
      }

      const parts = ["B", blk.opcode === undefined ? null : blk.opcode, fields, inputs,
        this._freeze(blk.mutation || {}), !!blk.shadow];
      if (includeNext) {
        const nxt = blk.next;
        parts.push(isStr(nxt) && has(blocks, nxt)
          ? this._canonicalBlock(blocks, nxt, cache, true, nstack)
          : null);
      }
      out = this._hashCanon(parts);
      cache.set(key, out);
      return out;
    }

    _loopizeConsecutive(blocks) {
      const st = this.stats;
      if (!isDict(blocks) || Object.keys(blocks).length < 3) return;
      for (let pass = 0; pass < 200; pass++) {
        const cache = new Map();
        const nextTargets = new Set();
        for (const blk of Object.values(blocks)) {
          if (isDict(blk) && isStr(blk.next)) nextTargets.add(blk.next);
        }
        const starts = Object.keys(blocks).filter((bid) => !nextTargets.has(bid) && isDict(blocks[bid]));
        let best = null;
        for (const start of starts) {
          let chain, firstIndex;
          if (Compressor._isHatOpcode(blocks[start].opcode)) {
            chain = this._chainIds(blocks, start, 100000);
            if (!chain.length) continue;
            firstIndex = 1;
          } else {
            chain = this._chainIds(blocks, start, 100000);
            firstIndex = 0;
            if (blocks[start].topLevel === true) firstIndex = 1;
          }
          if (chain.length - firstIndex < 2) continue;
          const keys = chain.map((bid) => this._canonicalBlock(blocks, bid, cache, false));
          const limit = Math.min(40, chain.length);
          for (let i = firstIndex; i < chain.length - 1; i++) {
            const maxL = Math.min(limit, Math.floor((chain.length - i) / 2));
            for (let length = 1; length <= maxL; length++) {
              let count = 1;
              while (i + (count + 1) * length <= chain.length) {
                let ok = true;
                for (let j = 0; j < length; j++) {
                  if (keys[i + count * length + j] !== keys[i + j]) { ok = false; break; }
                }
                if (!ok) break;
                count++;
              }
              if (count < 2) continue;
              const removed = new Set();
              for (let k = 1; k < count; k++) {
                for (const bid of chain.slice(i + k * length, i + (k + 1) * length)) {
                  addAll(removed, this._collectSubgraph(blocks, bid, false));
                }
              }
              for (const bid of chain.slice(i, i + length)) removed.delete(bid);
              const saved = removed.size;
              if (saved < 2) continue;
              const score = [saved, length, count];
              if (best === null || cmpTuple(score, best.score) > 0) {
                best = { score, chain, i, length, count, removed };
              }
            }
          }
        }
        if (best === null) return;
        const { chain, i, length, count, removed } = best;
        const saved = best.score[0];
        const first = chain[i];
        const lastFirstUnit = chain[i + length - 1];
        const last = chain[i + length * count - 1];
        const parentId = blocks[first].parent;
        if (!isStr(parentId) || !has(blocks, parentId)) return;
        let cont = blocks[last].next;
        cont = isStr(cont) && has(blocks, cont) ? cont : null;
        const before = deepCopy(blocks);
        let rid;
        let n = 0;
        do { n += 1; rid = encodeId(n); } while (has(blocks, rid));
        const rep = {
          opcode: "control_repeat",
          next: cont,
          parent: parentId,
          inputs: {
            TIMES: [1, [6, String(count)]],
            SUBSTACK: [2, first]
          },
          fields: {},
          shadow: false,
          topLevel: false
        };
        blocks[rid] = rep;
        blocks[first].parent = rid;
        blocks[lastFirstUnit].next = null;
        const parent = blocks[parentId];
        if (parent.next === first) {
          parent.next = rid;
        } else {
          for (const value of Object.values(parent.inputs || {})) {
            if (isArr(value) && value.length > 1 && value[1] === first) value[1] = rid;
          }
        }
        if (cont !== null) blocks[cont].parent = rid;
        for (const bid of removed) delete blocks[bid];
        const oldSize = jlen(before);
        const newSize = jlen(blocks);
        if (newSize >= oldSize) {
          for (const k of Object.keys(blocks)) delete blocks[k];
          Object.assign(blocks, before);
          return;
        }
        st.loops_created += 1;
        st.loop_blocks_saved += saved;
      }
    }

    /*
     * Collect the argument reporters inside the given roots, in a stable order,
     * so a merged copy can turn them into parameters of the generated block.
     *
     * A root's own `next` chain is deliberately not scanned: `_findDuplicateGroup`
     * passes every block of the chain explicitly, and `_findNearDuplicateGroup`
     * passes one block whose `next` belongs to the surrounding script, not to
     * the subtree being merged.  Nested chains are different: when we descend
     * into a C-block's SUBSTACK, everything below it (including the following
     * blocks of that substack) is copied along, so those `next` chains have to
     * be scanned as well.  Missing them left argument reporters inside the
     * generated procedure, where they no longer named a parameter and read as
     * an empty string.
     */
    _chainArgumentParams(blocks, ids) {
      const params = [];
      const kinds = new Map();
      const scan = (bid, stack, follow) => {
        if (!isStr(bid) || !has(blocks, bid) || stack.has(bid)) return true;
        const blk = blocks[bid];
        if (!isDict(blk)) return true;
        const op = blk.opcode;
        if (op === "argument_reporter_string_number" || op === "argument_reporter_boolean") {
          const fv = (blk.fields || {}).VALUE;
          const name = isArr(fv) && fv.length ? fv[0] : null;
          if (!isStr(name) || !name) return false;
          const isBool = op === "argument_reporter_boolean";
          if (kinds.has(name)) {
            if (kinds.get(name) !== isBool) return false;
          } else {
            kinds.set(name, isBool);
            params.push([name, isBool]);
          }
          return true;
        }
        const nextStack = new Set(stack);
        nextStack.add(bid);
        if (isDict(blk.inputs)) {
          for (const key of Object.keys(blk.inputs).sort()) {
            const value = blk.inputs[key];
            if (!isArr(value)) continue;
            for (let i = 1; i < value.length; i++) {
              const item = value[i];
              if (isStr(item) && has(blocks, item)) {
                if (!scan(item, nextStack, true)) return false;
              }
            }
          }
        }
        if (follow && isStr(blk.next) && has(blocks, blk.next)) {
          if (!scan(blk.next, nextStack, true)) return false;
        }
        return true;
      };
      for (const bid of ids) {
        if (!scan(bid, new Set(), false)) return null;
      }
      return params;
    }

    _paramsEq(a, b) {
      if (!a || !b || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
      }
      return true;
    }

    _findDuplicateGroup(blocks, banned) {
      if (!isDict(blocks)) return null;
      banned = banned || new Set();
      const canonCache = new Map();
      const chainCache = new Map();
      const paramCache = new Map();
      const canonBlock = (bid, includeNext, stack) =>
        this._canonicalBlock(blocks, bid, canonCache, includeNext, stack || new Set());
      const seqKey = (ids) => JSON.stringify(ids.map((bid) => canonBlock(bid, false)));
      const chainParams = (ids) => {
        const ck = JSON.stringify(ids);
        if (!paramCache.has(ck)) paramCache.set(ck, this._chainArgumentParams(blocks, ids));
        return paramCache.get(ck);
      };
      const chainOf = (bid) => {
        if (!chainCache.has(bid)) chainCache.set(bid, this._chainIds(blocks, bid, 100000));
        return chainCache.get(bid);
      };
      const commonLength = (a, b) => {
        const ca = chainOf(a);
        const cb = chainOf(b);
        let n = 0;
        while (n < ca.length && n < cb.length &&
               canonBlock(ca[n], false) === canonBlock(cb[n], false)) n++;
        return [n, ca, cb];
      };

      const groups = new Map();
      const warpBodies = new Set();
      const owners = new Map();
      const ownerConflicts = new Set();
      const defArgNames = new Map();
      for (const [bid, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.opcode !== "procedures_definition") continue;
        const cb = (blk.inputs || {}).custom_block;
        const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
        const proto = isStr(pid) ? blocks[pid] : null;
        const mut = (proto || {}).mutation || {};
        const names = parseArray(mut.argumentnames) || [];
        defArgNames.set(bid, new Set(names.filter(isStr)));
        const body = blk.next;
        if (isStr(body) && has(blocks, body)) {
          for (const cid of this._collectSubgraph(blocks, body, true)) {
            if (owners.has(cid) && owners.get(cid) !== bid) ownerConflicts.add(cid);
            else owners.set(cid, bid);
          }
        }
        if (mut.warp === true || mut.warp === "true") {
          const wbody = blk.next;
          if (isStr(wbody) && has(blocks, wbody)) {
            addAll(warpBodies, this._collectSubgraph(blocks, wbody, true));
          }
        }
      }
      for (const cid of ownerConflicts) owners.delete(cid);

      const reporterIds = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.inputs)) continue;
        for (const [key, value] of Object.entries(blk.inputs)) {
          if (!isArr(value) || value.length < 2 || !isStr(value[1])) continue;
          if (key !== "SUBSTACK" && key !== "SUBSTACK2") reporterIds.add(value[1]);
        }
      }

      for (const [bid, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.shadow === true) continue;
        const op = blk.opcode;
        if (!isStr(op) || EXTRACT_EXCLUDE_OPS.has(op)) continue;
        if (op.startsWith("argument_reporter")) continue;
        if (reporterIds.has(bid)) continue;
        if (Compressor._isHatOpcode(op)) continue;
        const ids = this._chainIds(blocks, bid, 1);
        if (ids.length < 1) continue;
        const context = warpBodies.has(bid);
        const sig = seqKey(ids);
        const key = (context ? "1" : "0") + "\u0000" + sig;
        if (!groups.has(key)) groups.set(key, { context, sig, starts: [] });
        groups.get(key).starts.push(bid);
      }

      let best = null;
      for (const group of groups.values()) {
        const { context, sig, starts } = group;
        if (starts.length < 2) continue;
        const base = starts[0];
        const pairResults = [];
        for (let oi = 1; oi < starts.length; oi++) {
          const [length, ca, cb] = commonLength(base, starts[oi]);
          if (length < 1) continue;
          if (setHasIntersection(new Set(ca.slice(0, length)), new Set(cb.slice(0, length)))) continue;
          pairResults.push([length, base, starts[oi]]);
        }
        if (starts.length > 2) {
          for (let i = 1; i < Math.min(starts.length, 8); i++) {
            for (let j = i + 1; j < Math.min(starts.length, 12); j++) {
              const [length, ca, cb] = commonLength(starts[i], starts[j]);
              if (length >= 1 &&
                  !setHasIntersection(new Set(ca.slice(0, length)), new Set(cb.slice(0, length)))) {
                pairResults.push([length, starts[i], starts[j]]);
              }
            }
          }
        }
        for (const [length, a, b] of pairResults) {
          const idsA = this._chainIds(blocks, a, length);
          const idsB = this._chainIds(blocks, b, length);
          if (idsA.length < length || idsB.length < length) continue;
          const key = seqKey(idsA);
          if (key !== seqKey(idsB)) continue;
          const subA = new Set();
          for (const cid of idsA) addAll(subA, this._collectSubgraph(blocks, cid, false));
          let bad = false;
          for (const cid of subA) {
            const cb = blocks[cid];
            if (!isDict(cb)) continue;
            const op = cb.opcode;
            if (!isStr(op) || EXTRACT_FORBIDDEN_OPS.has(op) || Compressor._isHatOpcode(op)) {
              bad = true; break;
            }
          }
          if (bad) continue;
          const params = chainParams(idsA);
          if (params === null) continue;
          let owner = null;
          if (params.length) {
            owner = owners.get(a);
            if (owner === undefined) continue;
            const known = defArgNames.get(owner) || new Set();
            if (params.some(([name]) => !known.has(name))) continue;
          }

          const selected = [];
          const used = new Set();
          for (const cand of starts) {
            const cids = this._chainIds(blocks, cand, length);
            if (cids.length < length || seqKey(cids) !== key) continue;
            if (params.length) {
              if (owners.get(cand) !== owner) continue;
              if (!this._paramsEq(chainParams(cids), params)) continue;
            }
            const csub = new Set();
            for (const cid of cids) addAll(csub, this._collectSubgraph(blocks, cid, false));
            if (setHasIntersection(csub, used)) continue;
            selected.push(cand);
            addAll(used, csub);
          }
          if (selected.length < 2) continue;
          const copyBlocks = new Set();
          for (const cid of this._chainIds(blocks, selected[0], length)) {
            addAll(copyBlocks, this._collectSubgraph(blocks, cid, false));
          }
          const blocksPerCopy = copyBlocks.size;
          const savings = (selected.length - 1) * blocksPerCopy -
            selected.length - 2 - selected.length * params.length;
          if (savings <= 0) continue;
          const score = [savings, length, selected.length];
          const candSig = (context ? "1" : "0") + "\u0000" + length + "\u0000" + key;
          if (banned.has(candSig)) continue;
          if (best === null || cmpTuple(score, best.score) > 0) {
            best = { score, selected, length, context, params, sig: candSig };
          }
        }
      }
      if (best === null) return null;
      return {
        starts: best.selected, length: best.length, warp: best.context,
        params: best.params, sig: best.sig
      };
    }

    _restoreBlocks(blocks, before) {
      for (const k of Object.keys(blocks)) delete blocks[k];
      Object.assign(blocks, before);
    }

    _extractDuplicates(blocks) {
      const st = this.stats;
      const banned = new Set();
      for (let pass = 0; pass < 200; pass++) {
        if (this.cancelled()) throw new Error("Cancelled");
        const found = this._findDuplicateGroup(blocks, banned);
        if (!found) break;
        const before = deepCopy(blocks);
        const oldCount = Object.keys(before).length;
        const oldSize = jlen(before);
        if (!this._applyDuplicateGroup(blocks, found.starts, found.length,
            found.warp, found.params)) {
          this._restoreBlocks(blocks, before);
          banned.add(found.sig);
          continue;
        }
        const newCount = Object.keys(blocks).length;
        const newSize = jlen(blocks);
        if (newCount >= oldCount || newSize >= oldSize) {
          this._restoreBlocks(blocks, before);
          banned.add(found.sig);
          continue;
        }
        st.duplicates_extracted += 1;
        st.dup_blocks_saved += oldCount - newCount;
      }
    }

    _applyDuplicateGroup(blocks, starts, length, warp, params) {
      if (starts.length < 2) return false;
      const donor = starts[0];
      const donorIds = this._chainIds(blocks, donor, length);
      if (donorIds.length < length) return false;
      const infos = [];
      for (const start of starts) {
        const ids = this._chainIds(blocks, start, length);
        if (ids.length < length) return false;
        const first = blocks[start];
        const last = blocks[ids[ids.length - 1]];
        if (!isDict(first) || !isDict(last)) return false;
        const prev = first.parent;
        const cont = last.next;
        infos.push({
          start, ids,
          prev: isStr(prev) && has(blocks, prev) ? prev : null,
          cont: isStr(cont) && has(blocks, cont) ? cont : null,
          top: first.topLevel === true,
          x: first.x === undefined ? 0 : first.x,
          y: first.y === undefined ? 0 : first.y
        });
      }

      const reserved = new Set(Object.keys(blocks));
      const newId = () => {
        const bid = shortestFreeId(reserved);
        reserved.add(bid);
        return bid;
      };

      const existingCodes = new Set();
      const inputKeys = new Set();
      const oldArgIds = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (blk.opcode === "procedures_prototype" || blk.opcode === "procedures_call") {
          const code = (blk.mutation || {}).proccode;
          if (isStr(code)) existingCodes.add(code);
          const argIds = parseArray((blk.mutation || {}).argumentids);
          if (argIds) for (const a of argIds) if (isStr(a)) oldArgIds.add(a);
        }
        if (isDict(blk.inputs)) {
          for (const key of Object.keys(blk.inputs)) inputKeys.add(key);
        }
      }
      const placeholders = params.map(([, isBool]) => isBool ? "%b" : "%s").join(" ");
      const suffix = placeholders ? " " + placeholders : "";
      let codeSeq = 0;
      let proccode;
      do {
        codeSeq += 1;
        proccode = encodeId(codeSeq) + suffix;
      } while (existingCodes.has(proccode));

      // Argument ids only have to avoid the input keys that are not themselves
      // argument ids; this mirrors `_shortenArgumentIds`.
      const argReserved = new Set();
      for (const key of inputKeys) if (!oldArgIds.has(key)) argReserved.add(key);
      const newArgIds = [];
      for (let k = 0; k < params.length; k++) {
        const aid = shortestFreeId(argReserved);
        argReserved.add(aid);
        newArgIds.push(aid);
      }

      const argIdsJson = JSON.stringify(newArgIds);
      const argNamesJson = JSON.stringify(params.map(([name]) => name));
      const argDefaultsJson = JSON.stringify(params.map(([, isBool]) => isBool ? false : ""));

      const defId = newId();
      const protoId = newId();
      const callIds = infos.map(() => newId());

      const ownerCall = new Map();
      for (let idx = 0; idx < infos.length; idx++) {
        const callId = callIds[idx];
        for (const cid of infos[idx].ids) {
          if (!ownerCall.has(cid)) ownerCall.set(cid, callId);
          for (const sub of this._collectSubgraph(blocks, cid, false)) {
            if (!ownerCall.has(sub)) ownerCall.set(sub, callId);
          }
        }
      }

      const bodyFirst = blocks[donor];
      bodyFirst.parent = defId;
      delete bodyFirst.topLevel;
      delete bodyFirst.x;
      delete bodyFirst.y;
      blocks[donorIds[donorIds.length - 1]].next = null;

      blocks[defId] = {
        opcode: "procedures_definition",
        next: donor,
        parent: null,
        inputs: { custom_block: [1, protoId] },
        fields: {},
        shadow: false,
        topLevel: true,
        x: 0,
        y: 1000 + this.stats.duplicates_extracted * 100
      };
      blocks[protoId] = {
        opcode: "procedures_prototype",
        next: null,
        parent: defId,
        inputs: {},
        fields: {},
        shadow: true,
        topLevel: false,
        mutation: {
          tagName: "mutation",
          children: [],
          proccode,
          argumentids: argIdsJson,
          argumentnames: argNamesJson,
          argumentdefaults: argDefaultsJson,
          warp: warp ? "true" : "false"
        }
      };

      for (let idx = 0; idx < infos.length; idx++) {
        const info = infos[idx];
        const callId = callIds[idx];
        const start = info.start;
        const prev = ownerCall.has(info.prev) ? ownerCall.get(info.prev) : info.prev;
        const cont = ownerCall.has(info.cont) ? ownerCall.get(info.cont) : info.cont;
        if (idx !== 0) {
          const sub = new Set();
          for (const cid of info.ids) addAll(sub, this._collectSubgraph(blocks, cid, false));
          for (const cid of sub) delete blocks[cid];
        }
        const callInputs = {};
        for (let k = 0; k < params.length; k++) {
          const [argName, isBool] = params[k];
          const reporterId = newId();
          blocks[reporterId] = {
            opcode: isBool ? "argument_reporter_boolean" : "argument_reporter_string_number",
            next: null,
            parent: callId,
            inputs: {},
            fields: { VALUE: [argName, null] },
            shadow: false,
            topLevel: false
          };
          if (isBool) callInputs[newArgIds[k]] = [2, reporterId];
          else callInputs[newArgIds[k]] = [3, reporterId, [10, ""]];
        }
        const call = {
          opcode: "procedures_call",
          next: cont,
          parent: prev,
          inputs: callInputs,
          fields: {},
          shadow: false,
          topLevel: !!(info.top && prev === null),
          mutation: {
            tagName: "mutation",
            children: [],
            proccode,
            argumentids: argIdsJson,
            warp: warp ? "true" : "false"
          }
        };
        if (call.topLevel) { call.x = info.x; call.y = info.y; }
        blocks[callId] = call;
        if (prev !== null && has(blocks, prev)) {
          const parent = blocks[prev];
          let replaced = false;
          if (isDict(parent)) {
            if (parent.next === start) { parent.next = callId; replaced = true; }
            else if (parent.next === callId) replaced = true;
            if (!replaced && isDict(parent.inputs)) {
              for (const value of Object.values(parent.inputs)) {
                if (!isArr(value)) continue;
                for (let i = 1; i < value.length; i++) {
                  if (value[i] === start) { value[i] = callId; replaced = true; }
                }
              }
            }
          }
          if (!replaced) { call.parent = null; call.topLevel = true; }
        }
        if (cont !== null && has(blocks, cont) && !ownerCall.has(cont)) {
          blocks[cont].parent = callId;
        }
      }
      return true;
    }

    _nearHole(entry) {
      if (isArr(entry) && entry.length === 2 && entry[0] === 1 &&
          isArr(entry[1]) && entry[1].length >= 2 &&
          LITERAL_PRIMITIVE_TYPES.has(entry[1][0])) {
        return { type: entry[1][0], value: entry[1][1] };
      }
      return null;
    }

    _nearCanon(blocks, bid, cache) {
      if (!cache) cache = new Map();
      // A near-duplicate group copies its start block together with every
      // nested input, and a nested SUBSTACK brings the rest of that substack's
      // `next` chain along as well.  The signature and the hole list therefore
      // have to follow `next` inside the merged subtree -- otherwise two
      // C-blocks whose bodies differ after the first block look identical and
      // the merge deletes one of the bodies.  The root block's own `next` is
      // deliberately excluded: it stays in the surrounding script.
      const canon = (current, stack, followNext) => {
        const ck = followNext ? current + "\u0000n" : current + "\u0000r";
        if (cache.has(ck)) return cache.get(ck);
        if (stack.has(current)) return { sig: "cycle", holes: [] };
        const blk = blocks[current];
        let value;
        if (isArr(blk)) {
          value = { sig: "prim:" + this._hashCanon(this._freeze(blk)), holes: [] };
          cache.set(ck, value);
          return value;
        }
        if (!isDict(blk)) {
          value = { sig: "missing", holes: [] };
          cache.set(ck, value);
          return value;
        }
        const nstack = new Set(stack);
        nstack.add(current);
        const fieldKeys = Object.keys(blk.fields || {}).sort();
        const fields = fieldKeys.map((k) => [k, this._freeze(blk.fields[k])]);
        const holes = [];
        const inputs = [];
        for (const key of Object.keys(blk.inputs || {}).sort()) {
          const entry = blk.inputs[key];
          const hole = this._nearHole(entry);
          if (hole) {
            holes.push({ parent: current, entry, type: hole.type, value: hole.value });
            inputs.push([key, ["literal"]]);
            continue;
          }
          if (!isArr(entry)) {
            inputs.push([key, ["value", this._freeze(entry)]]);
            continue;
          }
          const parts = [];
          for (const item of entry) {
            if (isStr(item) && has(blocks, item)) {
              const child = canon(item, nstack, true);
              parts.push(["ref", child.sig]);
              for (const h of child.holes) holes.push(h);
            } else if (isArr(item)) {
              parts.push(["list", this._freeze(item)]);
            } else {
              parts.push(["value", item === undefined ? null : item]);
            }
          }
          inputs.push([key, parts]);
        }
        let tail = null;
        if (followNext && isStr(blk.next) && has(blocks, blk.next)) {
          const rest = canon(blk.next, nstack, true);
          tail = rest.sig;
          for (const h of rest.holes) holes.push(h);
        }
        value = {
          sig: this._hashCanon(["NB", blk.opcode === undefined ? null : blk.opcode,
            fields, inputs, this._freeze(blk.mutation || {}), !!blk.shadow, tail]),
          holes
        };
        cache.set(ck, value);
        return value;
      };
      return canon(bid, new Set(), false);
    }

    _findNearDuplicateGroup(blocks, banned) {
      if (!isDict(blocks)) return null;
      banned = banned || new Set();
      const cache = new Map();

      const warpBodies = new Set();
      const owners = new Map();
      const ownerConflicts = new Set();
      const defArgNames = new Map();
      for (const [bid, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.opcode !== "procedures_definition") continue;
        const cb = (blk.inputs || {}).custom_block;
        const pid = isArr(cb) && cb.length > 1 ? cb[1] : null;
        const proto = isStr(pid) ? blocks[pid] : null;
        const mut = (proto || {}).mutation || {};
        const names = parseArray(mut.argumentnames) || [];
        defArgNames.set(bid, new Set(names.filter(isStr)));
        const body = blk.next;
        if (isStr(body) && has(blocks, body)) {
          for (const cid of this._collectSubgraph(blocks, body, true)) {
            if (owners.has(cid) && owners.get(cid) !== bid) ownerConflicts.add(cid);
            else owners.set(cid, bid);
          }
        }
        if (mut.warp === true || mut.warp === "true") {
          const wbody = blk.next;
          if (isStr(wbody) && has(blocks, wbody)) {
            addAll(warpBodies, this._collectSubgraph(blocks, wbody, true));
          }
        }
      }
      for (const cid of ownerConflicts) owners.delete(cid);

      const reporterIds = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.inputs)) continue;
        for (const [key, value] of Object.entries(blk.inputs)) {
          if (!isArr(value) || value.length < 2 || !isStr(value[1])) continue;
          if (key !== "SUBSTACK" && key !== "SUBSTACK2") reporterIds.add(value[1]);
        }
      }

      const groups = new Map();
      for (const [bid, blk] of Object.entries(blocks)) {
        if (!isDict(blk) || blk.shadow === true) continue;
        const op = blk.opcode;
        if (!isStr(op) || EXTRACT_EXCLUDE_OPS.has(op)) continue;
        if (op.startsWith("argument_reporter")) continue;
        if (reporterIds.has(bid)) continue;
        if (Compressor._isHatOpcode(op)) continue;
        const sigObj = this._nearCanon(blocks, bid, cache);
        if (!sigObj.holes.length) continue;
        const context = warpBodies.has(bid);
        const key = (context ? "1" : "0") + "\u0000" + sigObj.sig;
        if (!groups.has(key)) groups.set(key, { context, sig: sigObj.sig, starts: [] });
        groups.get(key).starts.push(bid);
      }

      let best = null;
      for (const [key, group] of groups) {
        const { context, sig, starts } = group;
        if (starts.length < 2 || banned.has(key)) continue;
        const selected = [];
        const used = new Set();
        const info = [];
        for (const cand of starts) {
          const sub = this._collectSubgraph(blocks, cand, false);
          if (setHasIntersection(sub, used)) continue;
          let forbidden = false;
          for (const cid of sub) {
            const cb = blocks[cid];
            if (!isDict(cb)) continue;
            const cop = cb.opcode;
            if (!isStr(cop) || EXTRACT_FORBIDDEN_OPS.has(cop) ||
                Compressor._isHatOpcode(cop)) {
              forbidden = true;
              break;
            }
          }
          if (forbidden) continue;
          selected.push(cand);
          addAll(used, sub);
          info.push([cand, sub]);
        }
        if (selected.length < 2) continue;

        const base = selected[0];
        const params = this._chainArgumentParams(blocks, [base]);
        if (params === null) continue;
        if (params.length) {
          const owner = owners.get(base);
          if (owner === undefined) continue;
          const known = defArgNames.get(owner) || new Set();
          if (params.some(([name]) => !known.has(name))) continue;
          if (selected.some((cand) => owners.get(cand) !== owner)) continue;
        }

        const holeLists = selected.map((cand) => this._nearCanon(blocks, cand, cache).holes);
        const count = holeLists[0].length;
        if (holeLists.some((h) => h.length !== count)) continue;
        const diffIdx = [];
        for (let i = 0; i < count; i++) {
          const values = new Set(holeLists.map((h) => JSON.stringify([h[i].type, h[i].value])));
          if (values.size > 1) diffIdx.push(i);
        }
        if (!diffIdx.length) continue;

        const size = info[0][1].size;
        const n = selected.length;
        const savings = (n - 1) * size - (2 + n + n * params.length + diffIdx.length);
        if (savings <= 0) continue;
        const score = [savings, size, n];
        if (best === null || cmpTuple(score, best.score) > 0) {
          best = { score, selected, diffIdx, params, context, sig: key };
        }
      }
      if (best === null) return null;
      return {
        starts: best.selected, diffIdx: best.diffIdx, params: best.params,
        warp: best.context, sig: best.sig
      };
    }

    _extractNearDuplicates(blocks) {
      const st = this.stats;
      const banned = new Set();
      for (let pass = 0; pass < 200; pass++) {
        if (this.cancelled()) throw new Error("Cancelled");
        const found = this._findNearDuplicateGroup(blocks, banned);
        if (!found) break;
        const before = deepCopy(blocks);
        const oldCount = Object.keys(before).length;
        const oldSize = jlen(before);
        if (!this._applyNearDuplicateGroup(blocks, found.starts, found.diffIdx,
            found.params, found.warp)) {
          this._restoreBlocks(blocks, before);
          banned.add(found.sig);
          continue;
        }
        const newCount = Object.keys(blocks).length;
        const newSize = jlen(blocks);
        if (newCount >= oldCount || newSize >= oldSize) {
          this._restoreBlocks(blocks, before);
          banned.add(found.sig);
          continue;
        }
        st.near_duplicates_extracted += 1;
        st.near_blocks_saved += oldCount - newCount;
      }
    }

    _applyNearDuplicateGroup(blocks, starts, diffIdx, params, warp) {
      if (starts.length < 2) return false;
      const infos = [];
      const cache = new Map();
      for (const start of starts) {
        const blk = blocks[start];
        if (!isDict(blk)) return false;
        const sigObj = this._nearCanon(blocks, start, cache);
        const holes = sigObj.holes;
        if (holes.length < Math.max(...diffIdx) + 1) return false;
        const prev = blk.parent;
        const cont = blk.next;
        infos.push({
          start,
          sub: this._collectSubgraph(blocks, start, false),
          holes,
          prev: isStr(prev) && has(blocks, prev) ? prev : null,
          cont: isStr(cont) && has(blocks, cont) ? cont : null,
          top: blk.topLevel === true,
          x: blk.x === undefined ? 0 : blk.x,
          y: blk.y === undefined ? 0 : blk.y
        });
      }

      const reserved = new Set(Object.keys(blocks));
      const newId = () => {
        const bid = shortestFreeId(reserved);
        reserved.add(bid);
        return bid;
      };

      const existingCodes = new Set();
      const inputKeys = new Set();
      const oldArgIds = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (blk.opcode === "procedures_prototype" || blk.opcode === "procedures_call") {
          const mut = blk.mutation || {};
          const code = mut.proccode;
          if (isStr(code)) existingCodes.add(code);
          const argIds = parseArray(mut.argumentids);
          if (argIds) for (const a of argIds) if (isStr(a)) oldArgIds.add(a);
        }
        if (isDict(blk.inputs)) {
          for (const key of Object.keys(blk.inputs)) inputKeys.add(key);
        }
      }

      const usedNames = new Set(params.map(([name]) => name));
      const litNames = [];
      while (litNames.length < diffIdx.length) {
        const name = shortestFreeId(usedNames);
        usedNames.add(name);
        litNames.push(name);
      }
      const allParams = params.concat(litNames.map((name) => [name, false]));

      const placeholders = allParams.map(([, isBool]) => isBool ? "%b" : "%s").join(" ");
      const suffix = placeholders ? " " + placeholders : "";
      let codeSeq = 0;
      let proccode;
      do {
        codeSeq += 1;
        proccode = encodeId(codeSeq) + suffix;
      } while (existingCodes.has(proccode));

      // Argument ids only have to avoid the input keys that are not themselves
      // argument ids; this mirrors `_shortenArgumentIds`.
      const argReserved = new Set();
      for (const key of inputKeys) if (!oldArgIds.has(key)) argReserved.add(key);
      const newArgIds = [];
      for (let k = 0; k < allParams.length; k++) {
        const aid = shortestFreeId(argReserved);
        argReserved.add(aid);
        newArgIds.push(aid);
      }

      const argIdsJson = JSON.stringify(newArgIds);
      const argNamesJson = JSON.stringify(allParams.map(([name]) => name));
      const argDefaultsJson = JSON.stringify(allParams.map(([, isBool]) => isBool ? false : ""));

      const defId = newId();
      const protoId = newId();
      const callIds = infos.map(() => newId());
      const bodyReporterIds = diffIdx.map(() => newId());
      const callReporterIds = infos.map(() => params.map(() => newId()));

      const donor = starts[0];
      const body = blocks[donor];
      body.parent = defId;
      delete body.topLevel;
      delete body.x;
      delete body.y;
      body.next = null;
      for (let j = 0; j < diffIdx.length; j++) {
        const hole = infos[0].holes[diffIdx[j]];
        const rid = bodyReporterIds[j];
        blocks[rid] = {
          opcode: "argument_reporter_string_number",
          next: null,
          parent: hole.parent,
          inputs: {},
          fields: { VALUE: [litNames[j], null] },
          shadow: false,
          topLevel: false
        };
        hole.entry.splice(0, hole.entry.length, 2, rid);
      }

      blocks[defId] = {
        opcode: "procedures_definition",
        next: donor,
        parent: null,
        inputs: { custom_block: [1, protoId] },
        fields: {},
        shadow: false,
        topLevel: true,
        x: 0,
        y: 1000 + (this.stats.duplicates_extracted +
          this.stats.near_duplicates_extracted) * 100
      };
      blocks[protoId] = {
        opcode: "procedures_prototype",
        next: null,
        parent: defId,
        inputs: {},
        fields: {},
        shadow: true,
        topLevel: false,
        mutation: {
          tagName: "mutation",
          children: [],
          proccode,
          argumentids: argIdsJson,
          argumentnames: argNamesJson,
          argumentdefaults: argDefaultsJson,
          warp: warp ? "true" : "false"
        }
      };

      for (let idx = 0; idx < infos.length; idx++) {
        const info = infos[idx];
        const callId = callIds[idx];
        const reporterIds = callReporterIds[idx];
        const callInputs = {};
        for (let p = 0; p < params.length; p++) {
          const [argName, isBool] = params[p];
          const rid = reporterIds[p];
          blocks[rid] = {
            opcode: isBool ? "argument_reporter_boolean" : "argument_reporter_string_number",
            next: null,
            parent: callId,
            inputs: {},
            fields: { VALUE: [argName, null] },
            shadow: false,
            topLevel: false
          };
          const aid = newArgIds[p];
          if (isBool) callInputs[aid] = [2, rid];
          else callInputs[aid] = [3, rid, [10, ""]];
        }
        for (let j = 0; j < litNames.length; j++) {
          const aid = newArgIds[params.length + j];
          const hole = info.holes[diffIdx[j]];
          callInputs[aid] = [1, [hole.type, hole.value]];
        }
        blocks[callId] = {
          opcode: "procedures_call",
          next: null,
          parent: null,
          inputs: callInputs,
          fields: {},
          shadow: false,
          topLevel: false,
          mutation: {
            tagName: "mutation",
            children: [],
            proccode,
            argumentids: argIdsJson,
            warp: warp ? "true" : "false"
          }
        };
      }

      const ownerCall = new Map();
      for (let idx = 0; idx < infos.length; idx++) {
        for (const cid of infos[idx].sub) {
          if (!ownerCall.has(cid)) ownerCall.set(cid, callIds[idx]);
        }
      }
      for (let idx = 1; idx < infos.length; idx++) {
        for (const cid of infos[idx].sub) delete blocks[cid];
      }

      for (let idx = 0; idx < infos.length; idx++) {
        const info = infos[idx];
        const callId = callIds[idx];
        const start = info.start;
        const prev = ownerCall.has(info.prev) ? ownerCall.get(info.prev) : info.prev;
        const cont = ownerCall.has(info.cont) ? ownerCall.get(info.cont) : info.cont;
        const call = blocks[callId];
        call.next = cont;
        call.parent = prev;
        if (info.top && prev === null) {
          call.topLevel = true;
          call.x = info.x;
          call.y = info.y;
        }
        if (prev !== null && has(blocks, prev)) {
          const parent = blocks[prev];
          let replaced = false;
          if (isDict(parent)) {
            if (parent.next === start) { parent.next = callId; replaced = true; }
            else if (parent.next === callId) replaced = true;
            if (!replaced && isDict(parent.inputs)) {
              for (const value of Object.values(parent.inputs)) {
                if (!isArr(value)) continue;
                for (let i = 1; i < value.length; i++) {
                  if (value[i] === start) { value[i] = callId; replaced = true; }
                }
              }
            }
          }
          if (!replaced) { call.parent = null; call.topLevel = true; }
        }
        if (cont !== null && has(blocks, cont) && !ownerCall.has(cont)) {
          blocks[cont].parent = callId;
        }
      }
      return true;
    }

    _compressProcs(blocks) {
      const st = this.stats;
      const protos = new Map();
      const defs = [];
      const calls = [];
      const reporters = new Set();
      for (const [bid, b] of Object.entries(blocks)) {
        if (!isDict(b)) continue;
        const op = b.opcode;
        if (op === "procedures_prototype") {
          protos.set(bid, b);
        } else if (op === "procedures_definition") {
          const cb = (b.inputs || {}).custom_block;
          const pid = isArr(cb) && cb.length > 1 && isStr(cb[1]) ? cb[1] : null;
          if (pid) defs.push([bid, pid]);
        } else if (op === "procedures_call") {
          calls.push(b);
        } else if (isStr(op) && op.startsWith("argument_reporter")) {
          reporters.add(bid);
        }
      }
      if (!protos.size || !defs.length) return;

      const groups = new Map();
      for (const [hat, pid] of defs) {
        const p = protos.get(pid);
        const mut = (p || {}).mutation || {};
        const old = mut.proccode;
        if (isStr(old) && old) {
          if (!groups.has(old)) groups.set(old, []);
          groups.get(old).push([hat, pid]);
        }
      }

      const retained = new Set();
      const renameCodes = new Set();
      for (const [old, group] of groups) {
        if (group.length > 1) retained.add(old);
        else renameCodes.add(old);
      }
      const procMap = new Map();
      const argMaps = new Map();
      // Only codes that survive unchanged must block a new name.  A unique
      // definition's own code is about to move, so reserving it (and the code
      // of calls that move with it) would bump every custom block one letter
      // longer than necessary.
      const reservedCodes = new Set(retained);
      for (const p of protos.values()) {
        const code = isDict(p) ? (p.mutation || {}).proccode : null;
        if (isStr(code) && !renameCodes.has(code)) reservedCodes.add(code);
      }
      for (const b of calls) {
        const code = isDict(b) ? (b.mutation || {}).proccode : null;
        if (isStr(code) && !renameCodes.has(code)) reservedCodes.add(code);
      }
      const assignedCodes = new Set();
      let i = 0;
      for (const [old, group] of groups) {
        if (group.length > 1) continue;
        const placeholders = proccodePlaceholders(old);
        const suffix = placeholders.length ? " " + placeholders.join(" ") : "";
        let newCode;
        do {
          i++;
          newCode = encodeId(i) + suffix;
        } while (reservedCodes.has(newCode) || assignedCodes.has(newCode));
        assignedCodes.add(newCode);
        procMap.set(old, newCode);
        if (newCode !== old) st.procs_renamed += 1;
      }

      for (const [, pid] of defs) {
        const p = protos.get(pid);
        if (!p) continue;
        const mut = p.mutation;
        if (!isDict(mut)) continue;
        const oldCode = mut.proccode;
        if (procMap.has(oldCode)) mut.proccode = procMap.get(oldCode);
        const names = parseArray(mut.argumentnames);
        if (!names || !names.length) continue;
        const newNames = names.map((_, j) => encodeId(j + 1));
        const amap = new Map();
        for (let j = 0; j < names.length; j++) {
          if (names[j] !== newNames[j]) amap.set(names[j], newNames[j]);
        }
        if (amap.size) {
          argMaps.set(pid, amap);
          st.args_renamed += amap.size;
        }
        mut.argumentnames = JSON.stringify(newNames);
      }

      for (const b of calls) {
        const mut = b.mutation;
        if (isDict(mut) && procMap.has(mut.proccode)) mut.proccode = procMap.get(mut.proccode);
      }

      for (const [hat, pid] of defs) {
        const amap = argMaps.get(pid);
        if (!amap || !amap.size) continue;
        const stack = [hat];
        const visited = new Set();
        while (stack.length) {
          const cur = stack.pop();
          if (visited.has(cur)) continue;
          visited.add(cur);
          const blk = blocks[cur];
          if (!isDict(blk)) continue;
          if (reporters.has(cur)) {
            const fv = (blk.fields || {}).VALUE;
            if (isArr(fv) && fv.length && amap.has(fv[0])) fv[0] = amap.get(fv[0]);
          }
          if (isDict(blk.inputs)) {
            for (const v of Object.values(blk.inputs)) {
              if (!isArr(v)) continue;
              for (let j = 1; j < v.length; j++) if (isStr(v[j])) stack.push(v[j]);
            }
          }
          if (isStr(blk.next) && blk.next) stack.push(blk.next);
        }
      }
    }

    _normalizeMutations(blocks) {
      // scratch-vm's Blocks.mutationToXML() reads `mutation.tagName` and
      // iterates `mutation.children`, so every mutation must carry both.
      // Exported projects sometimes drop them; without them the Scratch editor
      // and any VM that emits a workspace update fail to load the project.
      const st = this.stats;
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.mutation)) continue;
        const mut = blk.mutation;
        if (!isStr(mut.tagName)) {
          mut.tagName = "mutation";
          st.mutation_keys_added += 1;
        }
        if (!isArr(mut.children)) {
          mut.children = [];
          st.mutation_keys_added += 1;
        }
      }
    }

    _shortenArgumentIds(blocks) {
      const st = this.stats;
      const oldIds = new Map();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (blk.opcode !== "procedures_call" && blk.opcode !== "procedures_prototype") continue;
        if (!isDict(blk.mutation)) continue;
        const raw = blk.mutation.argumentids;
        if (!isStr(raw)) continue;
        let ids = null;
        try {
          ids = JSON.parse(raw);
        } catch (_) {
          ids = null;
        }
        if (!isArr(ids)) continue;
        for (const a of ids) {
          if (isStr(a) && a && !oldIds.has(a)) oldIds.set(a, true);
        }
      }
      if (!oldIds.size) return;

      const reserved = new Set();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.inputs)) continue;
        for (const k of Object.keys(blk.inputs)) {
          if (!oldIds.has(k)) reserved.add(k);
        }
      }
      const newMap = new Map();
      let n = 0;
      for (const old of oldIds.keys()) {
        let cand;
        do {
          n += 1;
          cand = encodeId(n);
        } while (reserved.has(cand));
        reserved.add(cand);
        newMap.set(old, cand);
      }
      st.arg_ids_shortened += newMap.size;

      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (isDict(blk.mutation) && isStr(blk.mutation.argumentids)) {
          let ids = null;
          try {
            ids = JSON.parse(blk.mutation.argumentids);
          } catch (_) {
            ids = null;
          }
          if (isArr(ids)) {
            blk.mutation.argumentids = JSON.stringify(
              ids.map((a) => (isStr(a) && newMap.has(a)) ? newMap.get(a) : a));
          }
        }
        if (isDict(blk.inputs)) {
          const renamed = {};
          for (const [k, v] of Object.entries(blk.inputs)) {
            renamed[newMap.has(k) ? newMap.get(k) : k] = v;
          }
          blk.inputs = renamed;
        }
        // Note: deliberately leave `fields.VALUE` alone.  On an
        // `argument_reporter_*` block that field holds the argument *name*, not
        // an argument id, and names are not renamed here.  Argument ids live in
        // a separate namespace that is local to each custom block, so renaming
        // a name that happens to equal some other block's argument id (e.g.
        // "x", "y", "index") would make that reporter resolve to nothing.
      }
    }

    _stripComments(tgt) {
      const st = this.stats;
      let keptIds = new Set();
      if (isDict(tgt.comments)) {
        const kept = {};
        for (const [cid, c] of Object.entries(tgt.comments)) {
          if (!isTwConfigComment(tgt, c)) continue;
          kept[cid] = c;
          keptIds.add(cid);
        }
        st.comments_removed += Object.keys(tgt.comments).length - keptIds.size;
        if (keptIds.size) tgt.comments = kept;
        else delete tgt.comments;
      }
      if (isDict(tgt.blocks)) {
        for (const blk of Object.values(tgt.blocks)) {
          if (!isDict(blk) || !has(blk, "comment")) continue;
          if (keptIds.has(blk.comment)) continue;
          delete blk.comment;
        }
      }
    }

    _scriptSize(blocks, start) {
      let total = 0;
      const seen = new Set();
      const stack = [start];
      while (stack.length) {
        const bid = stack.pop();
        if (seen.has(bid)) continue;
        seen.add(bid);
        const blk = blocks[bid];
        if (!isDict(blk)) continue;
        total += 1;
        if (isStr(blk.next) && blk.next) stack.push(blk.next);
        if (isDict(blk.inputs)) {
          for (const key of ["SUBSTACK", "SUBSTACK2"]) {
            const value = blk.inputs[key];
            if (!isArr(value)) continue;
            for (let i = 1; i < value.length; i++) {
              if (isStr(value[i])) stack.push(value[i]);
            }
          }
        }
      }
      return total;
    }

    _compactWorkspace(tgt) {
      const st = this.stats;
      const blocks = tgt.blocks;
      if (!isDict(blocks) || !Object.keys(blocks).length) return;
      const roots = Object.keys(blocks).filter(
        (bid) => isDict(blocks[bid]) && blocks[bid].topLevel === true);
      if (!roots.length) return;
      const columns = new Map();
      for (const bid of roots) {
        const x = blocks[bid].x;
        const key = (typeof x === "number" && Number.isFinite(x)) ? x : 0;
        if (!columns.has(key)) columns.set(key, []);
        columns.get(key).push(bid);
      }
      const xs = [...columns.keys()].sort((a, b) => a - b);
      xs.forEach((oldX, ci) => {
        const newX = 40 + ci * 340;
        let y = 40;
        const ordered = columns.get(oldX).slice().sort((a, b) => {
          const ya = (typeof blocks[a].y === "number") ? blocks[a].y : 0;
          const yb = (typeof blocks[b].y === "number") ? blocks[b].y : 0;
          if (ya !== yb) return ya - yb;
          return a < b ? -1 : (a > b ? 1 : 0);
        });
        for (const bid of ordered) {
          const blk = blocks[bid];
          if (blk.x !== newX || blk.y !== y) {
            blk.x = newX;
            blk.y = y;
            st.workspace_compacted += 1;
          }
          y += 60 + 52 * this._scriptSize(blocks, bid);
        }
      });
      if (isDict(tgt.comments)) {
        for (const c of Object.values(tgt.comments)) {
          if (!isDict(c) || !isStr(c.blockId)) continue;
          const blk = blocks[c.blockId];
          if (isDict(blk) && has(blk, "x")) {
            c.x = blk.x + 200;
            c.y = blk.y;
          }
        }
      }
    }

    _normalizeParentMarkers(blocks) {
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || blk.parent === null || blk.parent === undefined) continue;
        delete blk.topLevel;
        delete blk.x;
        delete blk.y;
      }
    }

    _stripBlockDefaults(blocks) {
      const st = this.stats;
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        if (blk.shadow === false) {
          delete blk.shadow;
          st.fields_removed += 1;
        }
        if (blk.topLevel !== true && has(blk, "topLevel")) {
          delete blk.topLevel;
          st.fields_removed += 1;
        }
        for (const key of ["inputs", "fields"]) {
          if (has(blk, key) && isDict(blk[key]) && Object.keys(blk[key]).length === 0) {
            delete blk[key];
            st.fields_removed += 1;
          }
        }
      }
    }

    _renameBlocks(blocks, tgt) {
      const o = this.options;
      const st = this.stats;
      const tname = isDict(tgt) && isStr(tgt.name) ? tgt.name : null;
      const localV = tname ? this.varByTarget.get(tname) : null;
      const localL = tname ? this.listByTarget.get(tname) : null;
      const stageV = this.stageName ? this.varByTarget.get(this.stageName) : null;
      const stageL = this.stageName ? this.listByTarget.get(this.stageName) : null;
      // A bare name resolves in the target first and then (for a sprite) in
      // the stage, matching the VM's lookup order.  Generated names may repeat
      // in different targets, so the global maps are only a last resort.
      const varByName = (name) =>
        (localV && localV.get(name)) ||
        (tname !== this.stageName && stageV && stageV.get(name)) ||
        this.varByName.get(name);
      const listByName = (name) =>
        (localL && localL.get(name)) ||
        (tname !== this.stageName && stageL && stageL.get(name)) ||
        this.listByName.get(name);
      const idMap = new Map();
      const processed = new Set();
      const counts = new Map();
      const seen = new Map();
      const touch = (key, pos) => {
        if (counts.has(key)) counts.set(key, counts.get(key) + 1);
        else { counts.set(key, 1); seen.set(key, pos); }
      };
      let pos = 0;
      for (const [bid, blk] of Object.entries(blocks)) {
        touch(bid, pos);
        pos += 1;
        if (!isDict(blk)) continue;
        if (isDict(blk.inputs)) {
          for (const v of Object.values(blk.inputs)) {
            if (!isArr(v)) continue;
            for (let i = 1; i < v.length; i++) {
              if (isStr(v[i])) touch(v[i], pos);
            }
          }
        }
        if (isStr(blk.next) && blk.next) touch(blk.next, pos);
        if (isStr(blk.parent) && blk.parent) touch(blk.parent, pos);
      }

      let ordered;
      if (o.freqIds) {
        ordered = [...counts.keys()].sort((a, b) =>
          (counts.get(b) - counts.get(a)) || (seen.get(a) - seen.get(b)));
      } else {
        ordered = [...counts.keys()].sort((a, b) => seen.get(a) - seen.get(b));
      }
      for (let i = 0; i < ordered.length; i++) idMap.set(ordered[i], encodeId(i + 1));
      const counter = [ordered.length];
      const nid = (old) => {
        if (idMap.has(old)) return idMap.get(old);
        counter[0] += 1;
        const m = encodeId(counter[0]);
        idMap.set(old, m);
        return m;
      };

      const mapPrimitive = (p) => {
        if (!isArr(p) || !p.length) return p;
        const t = p[0];
        if (t === 11) {
          const name = p.length > 1 ? p[1] : "";
          const pid = p.length > 2 ? p[2] : null;
          let m = pid ? this.bcMap.get(pid) : null;
          if (!m) m = this.bcByName.get(name);
          if (!m) return p;
          if (isStr(pid)) return [11, m[1], m[0], ...p.slice(3)];
          return [11, m[1], ...p.slice(2)];
        }
        if (t === 12 || t === 13) {
          const name = p.length > 1 ? p[1] : "";
          const pid = p.length > 2 ? p[2] : null;
          const kind = t === 12 ? "v" : "l";
          const byName = t === 12 ? varByName : listByName;
          let m = this._storeMappingFor(tgt, kind, pid);
          if (!m) m = byName(name);
          if (!m) return p;
          return [t, m[1], m[0], ...p.slice(3)];
        }
        return p;
      };

      const sensingObjectName = (blk) => {
        const f = (blk.fields || {}).OBJECT;
        if (isArr(f) && f.length) return f[0];
        const inp = (blk.inputs || {}).OBJECT;
        if (!isArr(inp)) return null;
        // Scratch encodes a shadowed input as [3, realBlock, shadowBlock].
        // The shadow menu is only a UI fallback when a real reporter is
        // connected; it must not be mistaken for the selected sprite.
        for (let i = 1; i < inp.length; i++) {
          if (!isStr(inp[i]) || !has(blocks, inp[i])) continue;
          const candidate = blocks[inp[i]];
          if (!isDict(candidate)) continue;
          if (candidate.opcode === "sensing_of_object_menu") {
            const mf = (candidate.fields || {}).OBJECT;
            if (isArr(mf) && mf.length) return mf[0];
            continue;
          }
          if (candidate.shadow !== true) return null;
        }
        return null;
      };

      const processFrom = (oldStart, reachable = false) => {
        const work = [[oldStart, reachable]];
        while (work.length) {
          const [old, isReach] = work.pop();
          if (processed.has(old)) continue;
          nid(old);
          const blk = blocks[old];
          if (isArr(blk)) {
            processed.add(old);
            blocks[old] = mapPrimitive(blk);
            continue;
          }
          if (!isDict(blk)) continue;
          processed.add(old);

          const senseObj = blk.opcode === "sensing_of" ? sensingObjectName(blk) : null;

          if (isDict(blk.inputs)) {
            for (const [k, v] of Object.entries(blk.inputs)) {
              if (!isArr(v) || v.length < 2) continue;
              const out = [v[0]];
              let changed = false;
              for (let i = 1; i < v.length; i++) {
                const item = v[i];
                if (isStr(item)) {
                  out.push(nid(item));
                  work.push([item, isReach]);
                  changed = true;
                } else if (isArr(item) && item.length && isInt(item[0])) {
                  out.push(mapPrimitive(item));
                  changed = true;
                } else {
                  out.push(item);
                }
              }
              if (changed) blk.inputs[k] = out;
            }
            if (Object.keys(blk.inputs).length === 0) {
              delete blk.inputs;
              st.fields_removed += 1;
            }
          }

          if (isDict(blk.fields)) {
            for (const [k, fv] of Object.entries(blk.fields)) {
              if (!isArr(fv) || !fv.length) continue;
              const name = fv[0];
              const fid = fv.length > 1 ? fv[1] : null;
              if (k === "PROPERTY" && blk.opcode === "sensing_of") {
                let objName = senseObj;
                if (objName === "_stage_") objName = this.stageName;
                if (isStr(objName)) {
                  if (objName === this.stageName) {
                    if (SENSING_STAGE_PROPERTIES.has(name)) continue;
                  } else if (SENSING_SPRITE_PROPERTIES.has(name)) {
                    continue;
                  }
                }
                const vScope = isStr(objName) ? this.varByTarget.get(objName) : null;
                const lScope = isStr(objName) ? this.listByTarget.get(objName) : null;
                const sm = (vScope && vScope.get(name)) || (lScope && lScope.get(name));
                if (sm) blk.fields[k] = [sm[1], ...fv.slice(1)];
                continue;
              }
              let m = null;
              if (k === "VARIABLE") {
                m = this._storeMappingFor(tgt, "v", fid) || varByName(name);
              } else if (k === "LIST") {
                m = this._storeMappingFor(tgt, "l", fid) || listByName(name);
              } else if (k === "BROADCAST_OPTION") {
                m = (fid ? this.bcMap.get(fid) : null) || this.bcByName.get(name);
              }
              if (m) blk.fields[k] = [m[1], m[0], ...fv.slice(2)];
            }
            if (Object.keys(blk.fields).length === 0) {
              delete blk.fields;
              st.fields_removed += 1;
            }
          }

          if (blk.shadow === false) {
            delete blk.shadow;
            st.fields_removed += 1;
          }
          if (blk.topLevel !== true && has(blk, "topLevel")) {
            delete blk.topLevel;
            st.fields_removed += 1;
          }

          if (isStr(blk.next) && blk.next) {
            const oldNext = blk.next;
            blk.next = nid(oldNext);
            work.push([oldNext, isReach]);
          } else if (isReach) {
            blk.next = null;
          } else {
            delete blk.next;
          }
        }
      };

      const tops = Object.keys(blocks).filter((bid) => isDict(blocks[bid]) && blocks[bid].topLevel === true);
      for (const top of tops) processFrom(top, true);
      for (const old of Object.keys(blocks)) {
        if (!processed.has(old)) processFrom(old, false);
      }

      for (const blk of Object.values(blocks)) {
        if (!isDict(blk)) continue;
        const p = blk.parent;
        if (isStr(p) && idMap.has(p)) blk.parent = idMap.get(p);
        else if (p === null || p === undefined) blk.parent = null;
      }

      if (this.options.compactMenuShadows) {
      // Compact only tested Scratch 3 menu shadows with one parent input reference.
      // Field dropdowns stored directly in parent.fields are not shadow blocks
      // and therefore are outside this transformation.
      const inputRefs = new Map();
      for (const blk of Object.values(blocks)) {
        if (!isDict(blk) || !isDict(blk.inputs)) continue;
        for (const input of Object.values(blk.inputs)) {
          if (!isArr(input)) continue;
          for (let i = 1; i < input.length; i++) {
            if (isStr(input[i])) inputRefs.set(input[i], (inputRefs.get(input[i]) || 0) + 1);
          }
        }
      }
      const compactableMenus = new Map();
      const compactedMenuIds = [];
      for (const [id, menu] of Object.entries(blocks)) {
        const newId = idMap.get(id) || id;
        if (!isDict(menu) || menu.shadow !== true ||
            inputRefs.get(newId) !== 1 || !isStr(menu.parent) || !isDict(menu.fields)) continue;
        if (menu.opcode === "event_broadcast_menu") {
          const field = menu.fields.BROADCAST_OPTION;
          if (!isArr(field) || !isStr(field[0]) || !isStr(field[1])) continue;
          compactableMenus.set(newId, [11, field[0], field[1]]);
          compactedMenuIds.push(id);
          continue;
        }
        const fieldName = TEXT_MENU_SHADOW_FIELDS.get(menu.opcode);
        const field = fieldName && menu.fields[fieldName];
        if (!isArr(field) || !isStr(field[0])) continue;
        compactableMenus.set(newId, [10, field[0]]);
        compactedMenuIds.push(id);
      }
      if (compactableMenus.size) {
        for (const blk of Object.values(blocks)) {
          if (!isDict(blk) || !isDict(blk.inputs)) continue;
          for (const input of Object.values(blk.inputs)) {
            if (!isArr(input)) continue;
            for (let i = 1; i < input.length; i++) {
              const primitive = compactableMenus.get(input[i]);
              if (primitive) input[i] = primitive;
            }
          }
        }
        for (const id of compactedMenuIds) delete blocks[id];
        st.menu_shadows_compacted += compactableMenus.size;
      }
      }

      st.blocks_renamed += counter[0];
      const newBlocks = {};
      for (const [k, v] of Object.entries(blocks)) {
        newBlocks[idMap.has(k) ? idMap.get(k) : k] = v;
      }
      if (Object.keys(newBlocks).length !== Object.keys(blocks).length) {
        throw new CompressError("Internal error: block ID collision during renaming");
      }
      return [newBlocks, idMap];
    }

    _processMonitors(project) {
      const mons = project.monitors;
      if (!isArr(mons)) return;
      const st = this.stats;
      const referenced = new Set([...this.showVarIds, ...this.showListIds]);
      const keptMons = [];
      for (const mon of mons) {
        if (!isDict(mon)) { keptMons.push(mon); continue; }
        const op = mon.opcode;
        if (op === "data_variable" || op === "data_listcontents") {
          const mid = mon.id;
          let table, byname, dropped, pkey;
          if (op === "data_variable") {
            table = this.varMap; byname = this.varNameIds;
            dropped = this.droppedVarIds; pkey = "VARIABLE";
          } else {
            table = this.listMap; byname = this.listNameIds;
            dropped = this.droppedListIds; pkey = "LIST";
          }
          const pname = (mon.params || {})[pkey];
          if (isStr(mid) && dropped.has(mid)) continue;
          if (!(isStr(mid) && table.has(mid)) && pname !== null && pname !== undefined) {
            const ids = byname.get(pname);
            if (ids && ids.size && [...ids].every((id) => dropped.has(id))) continue;
          }
          if (this.options.removeUnused && this.options.removeMonitors && mon.visible === false) {
            const ids = new Set();
            if (isStr(mid)) ids.add(mid);
            const byName = (pname !== null && pname !== undefined) ? byname.get(pname) : null;
            if (byName) for (const id of byName) ids.add(id);
            let hits = false;
            for (const id of ids) if (referenced.has(id)) { hits = true; break; }
            if (!hits) {
              st.monitors_removed += 1;
              continue;
            }
          }
        }
        if (this.options.shortenIds && (op === "data_variable" || op === "data_listcontents")) {
          const table = op === "data_variable" ? this.varMap : this.listMap;
          const byname = op === "data_variable" ? this.varByName : this.listByName;
          const pkey = op === "data_variable" ? "VARIABLE" : "LIST";
          const pname = (mon.params || {})[pkey];
          const mid = mon.id;
          const mname = isStr(mon.spriteName) && mon.spriteName !== "_stage_" ? mon.spriteName : this.stageName;
          const localScope = op === "data_variable"
            ? this.varByTarget.get(mname) : this.listByTarget.get(mname);
          const stageScope = op === "data_variable"
            ? this.varByTarget.get(this.stageName) : this.listByTarget.get(this.stageName);
          let m = null;
          if (pname !== null && pname !== undefined) {
            // Resolve by target scope before the global ID map: Scratch IDs can
            // be reused by different sprites, while monitor params carry the
            // sprite name needed to select the correct store mapping.
            m = (localScope && localScope.get(pname)) ||
              (mname !== this.stageName && stageScope && stageScope.get(pname)) ||
              byname.get(pname);
          }
          if (!m && isStr(mid)) m = table.get(mid);
          if (m) {
            const before = mon.id;
            const beforeName = (mon.params || {})[pkey];
            mon.id = m[0];
            const params = mon.params || (mon.params = {});
            if (pkey in params) params[pkey] = m[1];
            if (before !== m[0] || beforeName !== m[1]) st.monitors_updated += 1;
          }
        }
        if (this.options.stripDefaults) {
          // The cached value cannot be dropped: a monitor shown from a script
          // mid-step is rendered from this cache before its monitor block has
          // run once, and a null value makes the list monitor throw
          // (`value.length`), which unmounts the whole monitor layer. 0/[] are
          // the exact placeholders TurboWarp writes when serializing monitors,
          // so both are already known to be safe. `x`/`y` (the monitor's saved
          // position) is never touched.
          mon.value = (mon.opcode === "data_listcontents" || mon.mode === "list") ? [] : 0;
          for (const [key, dflt] of MONITOR_DEFAULTS) {
            if (has(mon, key) && looseEq(mon[key], dflt)) {
              delete mon[key];
              st.fields_removed += 1;
            }
          }
        }
        keptMons.push(mon);
      }
      project.monitors = keptMons;
      if (!keptMons.length) delete project.monitors;
    }

    _processRoot(project) {
      const st = this.stats;
      if (isArr(project.extensions) && project.extensions.length === 0) {
        delete project.extensions;
        st.fields_removed += 1;
      }
      const meta = project.meta;
      if (isDict(meta)) {
        for (const key of ["vm", "agent"]) {
          if (has(meta, key)) {
            delete meta[key];
            st.fields_removed += 1;
          }
        }
        if (!Object.keys(meta).length) delete project.meta;
      }
    }

    // ------------------------------------------------------------------
    // Proposal 1: Remove dead assets (costumes, sounds, sprites)
    // ------------------------------------------------------------------
    // Proposal 1: remove costumes, sounds and sprites nothing can use.
    //
    // Every reference is resolved the way scratch-vm resolves it, and every
    // resolution that is not statically known keeps the whole list:
    //   * `looks_switchcostumeto` / `looks_switchbackdropto` read the field of
    //     the menu block they point at.  A reporter, a joined string, a numeric
    //     index and `next` / `previous` / `random` are position dependent, so
    //     they keep every costume; a plain name keeps just that costume;
    //   * `looks_nextbackdrop` and the backdrop switches act on the Stage even
    //     when a sprite runs them (`getTargetForStage`), and a
    //     `when backdrop switches to [X]` hat needs X to exist;
    //   * `sensing_of` resolves OBJECT to a target, and `costume #` /
    //     `backdrop #` / `background #` report an index, so that target keeps
    //     all of its costumes;
    //   * `sound_play` / `sound_playuntildone` name their sound through the
    //     menu; the other sound blocks work on the target as a whole;
    //   * a sprite is kept while anything names it (monitor, `goto`, `touching`,
    //     `distance to`, `create clone of`, `sensing_of`) or while a menu that
    //     should name it is computed at run time.
    _removeDeadAssets(targets, monitors) {
      const st = this.stats;
      const stage = targets.find((tgt) => isDict(tgt) && !!tgt.isStage) || null;

      // Value of a dropdown input: the field of the menu block it points at, or
      // null when the input is computed at run time (or is missing).
      const menuFieldValue = (blocks, blk, key) => {
        const entry = isDict(blk.inputs) ? blk.inputs[key] : null;
        if (isArr(entry) && entry.length > 1) {
          const ref = entry[1];
          if (!isStr(ref)) return null;
          const menu = blocks[ref];
          const fv = isDict(menu) && isDict(menu.fields) ? menu.fields[key] : null;
          return isArr(fv) && isStr(fv[0]) ? fv[0] : null;
        }
        const fv = isDict(blk.fields) ? blk.fields[key] : null;
        return isArr(fv) && isStr(fv[0]) ? fv[0] : null;
      };

      const byName = new Map();
      for (const tgt of targets) {
        if (isDict(tgt) && isStr(tgt.name) && !byName.has(tgt.name)) byName.set(tgt.name, tgt);
      }

      const ALL_COSTUME_WORDS = new Set(["next costume", "previous costume", "random costume"]);
      const ALL_BACKDROP_WORDS = new Set(["next backdrop", "previous backdrop", "random backdrop"]);
      const SPRITE_MENU_KEYS = new Set(["TO", "TOWARDS", "TOUCHINGOBJECTMENU",
        "DISTANCETOMENU", "CLONE_OPTION", "OBJECT"]);
      const SOUND_NO_MENU_OPS = new Set(["sound_stopallsounds", "sound_seteffectto",
        "sound_changeeffectby", "sound_cleareffects", "sound_setvolumeto",
        "sound_changevolumeby", "sound_volume"]);
      // `_setCostume` tries a name first and then casts to a number, so a
      // numeric string is an index as well; the slot it lands on must not move.
      const isIndexLike = (name) => isStr(name) && name.trim() !== "" &&
        Number.isFinite(Number(name));

      const analyze = (list) => {
        const refs = {
          allCostumes: new Set(), allSounds: new Set(),
          costumes: new Map(), sounds: new Map(),
          sprites: new Set(), dynamicSprites: false, direct: true
        };
        const wantCostume = (tgt, name) => {
          if (!isDict(tgt) || !isStr(name)) return;
          if (!refs.costumes.has(tgt)) refs.costumes.set(tgt, new Set());
          refs.costumes.get(tgt).add(name);
        };
        const wantSound = (tgt, name) => {
          if (!isDict(tgt) || !isStr(name)) return;
          if (!refs.sounds.has(tgt)) refs.sounds.set(tgt, new Set());
          refs.sounds.get(tgt).add(name);
        };
        for (const tgt of list) {
          if (!isDict(tgt)) continue;
          const blocks = isDict(tgt.blocks) ? tgt.blocks : {};
          for (const blk of Object.values(blocks)) {
            if (!isDict(blk) || !isStr(blk.opcode)) continue;
            const op = blk.opcode;

            // Any sprite-name field names another target.  Values such as
            // `_mouse_`, `_myself_` and `_random_` are not sprite names.
            if (isDict(blk.fields)) {
              for (const [key, fv] of Object.entries(blk.fields)) {
                if (!SPRITE_MENU_KEYS.has(key) || !isArr(fv) || !isStr(fv[0])) continue;
                if (!fv[0].startsWith("_")) refs.sprites.add(fv[0]);
              }
            }
            // A reporter in a sprite menu can name any sprite at run time.
            // `create clone of` is the usual case, but `goto`, `point
            // towards`, `touching`, `distance to` and `sensing_of` all take a
            // sprite menu as well, and a project edited outside the editor can
            // hold a reporter in any of them.
            if (isDict(blk.inputs)) {
              for (const key of SPRITE_MENU_KEYS) {
                if (has(blk.inputs, key) && menuFieldValue(blocks, blk, key) === null) {
                  refs.dynamicSprites = true;
                  refs.direct = false;
                }
              }
            }

            if (op === "looks_nextcostume") {
              refs.allCostumes.add(tgt);
            } else if (op === "looks_nextbackdrop") {
              if (stage) refs.allCostumes.add(stage);
            } else if (op === "looks_costumenumbername") {
              const fv = isDict(blk.fields) ? blk.fields.NUMBER_NAME : null;
              // `number` reports a slot, so every costume has to keep its own.
              if (!isArr(fv) || fv[0] !== "name") { refs.allCostumes.add(tgt); refs.direct = false; }
            } else if (op === "looks_backdropnumbername") {
              const fv = isDict(blk.fields) ? blk.fields.NUMBER_NAME : null;
              if (!isArr(fv) || fv[0] !== "name") {
                if (stage) refs.allCostumes.add(stage);
              }
            } else if (op === "looks_switchcostumeto") {
              const name = menuFieldValue(blocks, blk, "COSTUME");
              if (name === null || isIndexLike(name) || ALL_COSTUME_WORDS.has(name)) {
                refs.allCostumes.add(tgt);
              } else {
                wantCostume(tgt, name);
              }
            } else if (op === "looks_switchbackdropto" ||
                       op === "looks_switchbackdroptoandwait") {
              const name = menuFieldValue(blocks, blk, "BACKDROP");
              if (name === null || isIndexLike(name) || ALL_BACKDROP_WORDS.has(name)) {
                if (stage) refs.allCostumes.add(stage);
              } else {
                wantCostume(stage, name);
              }
            } else if (op === "event_whenbackdropswitchesto") {
              // The hat only fires while the backdrop it names still exists.
              const fv = isDict(blk.fields) ? blk.fields.BACKDROP : null;
              if (isArr(fv)) wantCostume(stage, fv[0]);
            } else if (op === "sensing_of") {
              const prop = isDict(blk.fields) && isArr(blk.fields.PROPERTY)
                ? blk.fields.PROPERTY[0] : null;
              // OBJECT is an input pointing at a `sensing_of_object_menu`
              // shadow, and its value is the target name (`_stage_` for the
              // Stage).  A reporter there can name any target at run time.
              const obj = menuFieldValue(blocks, blk, "OBJECT");
              const indexed = prop === "costume #" || prop === "backdrop #" ||
                prop === "background #";
              if (indexed) {
                if (obj === null) {
                  for (const other of list) {
                    if (isDict(other)) refs.allCostumes.add(other);
                  }
                } else {
                  const owner = obj === "_stage_" ? stage : byName.get(obj);
                  if (isDict(owner)) { refs.allCostumes.add(owner); refs.direct = false; }
                }
              }
            }

            if (op === "sound_play" || op === "sound_playuntildone") {
              const name = menuFieldValue(blocks, blk, "SOUND_MENU");
              // `_getSoundIndex` tries the name first and then
              // `parseInt(name, 10)` as a 1-based index, clamped to the list,
              // so a numeric name reaches a position dependent sound.
              if (name === null || !Number.isNaN(parseInt(name, 10))) {
                refs.allSounds.add(tgt);
              } else {
                wantSound(tgt, name);
              }
            } else if (!blk.shadow && op.startsWith("sound_") && !SOUND_NO_MENU_OPS.has(op)) {
              // A sound block we do not know could name a sound we cannot see.
              // Menu shadows (`sound_sounds_menu`) never execute, so they are
              // covered by the `sound_play` branch above.
              refs.allSounds.add(tgt);
            }
          }
        }
        // Every asset reference must be a literal menu value.  If any call
        // can pick a costume or sound at run time, dropping anything could
        // remove the asset it lands on, so the whole pass is skipped.
        refs.direct = refs.direct && refs.allCostumes.size === 0 && refs.allSounds.size === 0;
        return refs;
      };

      const monitoredSprites = new Set();
      for (const mon of (isArr(monitors) ? monitors : [])) {
        if (isDict(mon) && isStr(mon.spriteName)) monitoredSprites.add(mon.spriteName);
      }

      // A sprite can be the only thing that names another sprite, so dropping
      // one can make the next one dead: settle the survivors first.
      let alive = targets.slice();
      let refs = analyze(alive);
      // The option only runs when every costume and sound reference is a
      // literal, statically known menu value.  A computed name or an index
      // makes the target of a switch unknowable, so skip the pass entirely.
      if (!refs.direct) {
        st.dead_assets_skipped += 1;
        return targets;
      }
      for (let round = 0; round < 8; round++) {
        if (refs.dynamicSprites) break;
        const next = alive.filter((tgt) => {
          if (!isDict(tgt) || tgt.isStage) return true;
          if (isDict(tgt.blocks) && Object.keys(tgt.blocks).length) return true;
          if (tgt.visible !== false) return true;
          return refs.sprites.has(tgt.name) || monitoredSprites.has(tgt.name);
        });
        if (next.length === alive.length) break;
        st.dead_sprites_removed += alive.length - next.length;
        alive = next;
        refs = analyze(alive);
      }

      const EMPTY = new Set();
      for (const tgt of alive) {
        if (!isDict(tgt)) continue;
        if (isArr(tgt.costumes) && tgt.costumes.length) {
          const list = tgt.costumes;
          const curIdx = Number.isInteger(tgt.currentCostume) ? tgt.currentCostume : 0;
          const cur = list[curIdx];
          const curName = isDict(cur) ? cur.name : null;
          let kept = list;
          if (!refs.allCostumes.has(tgt)) {
            const wanted = refs.costumes.get(tgt) || EMPTY;
            kept = list.filter((c) => isDict(c) && (c.name === curName || wanted.has(c.name)));
            // A target always needs at least one costume to render.
            if (!kept.length) kept = [list[0]];
          }
          if (kept.length !== list.length) {
            st.dead_costumes_removed += list.length - kept.length;
            // Dropping a costume shifts the indices, so the saved current
            // costume has to be re-pointed at the survivor it named.
            const idx = kept.findIndex((c) => isDict(c) && c.name === curName);
            if (Number.isInteger(tgt.currentCostume)) tgt.currentCostume = idx >= 0 ? idx : 0;
          }
          tgt.costumes = kept;
        }
        if (isArr(tgt.sounds) && tgt.sounds.length) {
          const list = tgt.sounds;
          let kept = list;
          if (!refs.allSounds.has(tgt)) {
            const wanted = refs.sounds.get(tgt) || EMPTY;
            kept = list.filter((s) => isDict(s) && wanted.has(s.name));
          }
          if (kept.length !== list.length) {
            st.dead_sounds_removed += list.length - kept.length;
          }
          tgt.sounds = kept;
        }
      }

      return alive;
    }

    // ------------------------------------------------------------------
    // Proposal 2: remove stores that are written but never read.
    //
    // A store counts as read when a reporter, a list reader, a standalone
    // reporter, a visible monitor, or `sensing_of` can reach it.
    // `scratch3_sensing.getAttributeOf` falls through to
    // `lookupVariableByNameAndType(PROPERTY, "", true)` when PROPERTY is not a
    // sprite attribute, so `sensing_of [<name>] of [<sprite>]` really does read
    // a scalar variable; those ids come from `sensedVarIds`.  Fields the scanner
    // could not classify and stores behind a kept monitor survive as well.
    //
    // Only the store's own writers and hiders are deleted, so a C-block that
    // owns a substack is never dropped.  Value inputs that were attached to a
    // deleted writer become unreachable and are swept afterwards.
    _removeWriteOnly(targets, monitors) {
      const st = this.stats;
      const keepV = union(this.readVarIds, this.showVarIds, this.visibleVarIds,
        this.standaloneVarIds, this.sensedVarIds, this.unknownReadVarIds,
        this.keptMonVarIds);
      const keepL = union(this.readListIds, this.showListIds, this.visibleListIds,
        this.standaloneListIds, this.unknownReadListIds, this.keptMonListIds);
      const blocksOf = (tgt) => (isDict(tgt) && isDict(tgt.blocks) ? tgt.blocks : {});
      const fieldId = (blk, key) => {
        const fv = isDict(blk) && isDict(blk.fields) ? blk.fields[key] : null;
        return isArr(fv) && isStr(fv[1]) ? fv[1] : null;
      };

      // Writers/hiders of a removed store.  Every opcode here is a plain stack
      // command, so deleting one can never take a substack with it.
      const varCmd = new Set([...VAR_WRITE_OPS, "data_hidevariable"]);
      const listCmd = new Set([...LIST_WRITE_OPS, "data_hidelist"]);

      // `control_for_each` owns its variable: scratch-vm calls
      // lookupOrCreateVariable on every iteration, so dropping the store would
      // only make the block recreate it under the name it still carries.
      const loopV = new Set();
      // Anything that mentions a store from a block we are not going to delete
      // also keeps it.  The scanner's read sets are the primary gate; this is
      // the belt-and-braces one.
      const referencedV = new Set();
      const referencedL = new Set();
      const scanPrim = (node) => {
        if (!isArr(node)) return;
        if (node.length > 2 && (node[0] === 12 || node[0] === 13) && isStr(node[2])) {
          (node[0] === 12 ? referencedV : referencedL).add(node[2]);
          return;
        }
        for (const item of node) scanPrim(item);
      };
      for (const tgt of targets) {
        for (const blk of Object.values(blocksOf(tgt))) {
          if (!isDict(blk)) continue;
          const op = blk.opcode;
          if (op === "control_for_each") {
            const id = fieldId(blk, "VARIABLE");
            if (isStr(id)) loopV.add(id);
          }
          if (varCmd.has(op) || listCmd.has(op)) continue;
          const vid = fieldId(blk, "VARIABLE");
          if (isStr(vid)) referencedV.add(vid);
          const lid = fieldId(blk, "LIST");
          if (isStr(lid)) referencedL.add(lid);
          if (isDict(blk.inputs)) {
            for (const v of Object.values(blk.inputs)) scanPrim(v);
          }
        }
      }

      // An id is only removable when every target that declares it agrees.
      // A sprite may reuse one id for an unrelated local store, so deleting
      // the id globally after finding one write-only copy could take the other
      // target's writer with it.  Block the whole id if any declaration is
      // read, cloud-backed, loop-owned, or not written.
      const blockedV = new Set();
      const blockedL = new Set();
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (isDict(tgt.variables)) {
          for (const [id, ent] of Object.entries(tgt.variables)) {
            const name = isArr(ent) && ent.length ? ent[0] : String(ent);
            if (isStr(name) && name.startsWith(CLOUD_PREFIX)) {
              blockedV.add(id);
            } else if (keepV.has(id) || loopV.has(id) ||
                referencedV.has(id) || !this.writeVarIds.has(id)) {
              blockedV.add(id);
            }
          }
        }
        if (isDict(tgt.lists)) {
          for (const id of Object.keys(tgt.lists)) {
            if (keepL.has(id) || referencedL.has(id) ||
                !this.writeListIds.has(id)) {
              blockedL.add(id);
            }
          }
        }
      }

      const removedV = new Set();
      const removedL = new Set();
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        if (isDict(tgt.variables)) {
          for (const id of Object.keys(tgt.variables)) {
            if (blockedV.has(id)) continue;
            delete tgt.variables[id];
            st.writeonly_vars_removed += 1;
            removedV.add(id);
          }
        }
        if (isDict(tgt.lists)) {
          for (const id of Object.keys(tgt.lists)) {
            if (blockedL.has(id)) continue;
            delete tgt.lists[id];
            st.writeonly_lists_removed += 1;
            removedL.add(id);
          }
        }
      }
      if (!removedV.size && !removedL.size) return;

      for (const tgt of targets) {
        if (!isDict(tgt.blocks)) continue;
        const blocks = tgt.blocks;
        const gone = new Map();
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!isDict(blk)) continue;
          const op = blk.opcode;
          const key = varCmd.has(op) ? "VARIABLE" : listCmd.has(op) ? "LIST" : null;
          if (key === null) continue;
          const id = fieldId(blk, key);
          const removed = key === "VARIABLE" ? removedV : removedL;
          if (isStr(id) && removed.has(id)) gone.set(bid, blk);
        }
        if (!gone.size) continue;
        const kept = {};
        for (const [bid, blk] of Object.entries(blocks)) {
          if (!gone.has(bid)) kept[bid] = blk;
        }
        const isKept = (id) => isStr(id) && has(kept, id);
        // Removed blocks can sit next to each other (two write-only stores in a
        // row), so every link is walked past the whole run: stopping at the
        // neighbouring removed block would leave a dangling `next`/`parent` and
        // detach the rest of the script.
        const nextPastRemoved = (id) => {
          let cur = id;
          const seen = new Set();
          while (isStr(cur) && gone.has(cur) && !seen.has(cur)) {
            seen.add(cur);
            const blk = gone.get(cur);
            cur = isStr(blk.next) ? blk.next : null;
          }
          return isKept(cur) ? cur : null;
        };
        // Walk up to the nearest surviving parent.  `promote` is the removed
        // block that headed the script when the whole ancestor run was cut
        // away: the survivor then has to become a script head of its own.
        const parentPastRemoved = (id) => {
          let cur = id;
          let promote = null;
          const seen = new Set();
          while (isStr(cur) && gone.has(cur) && !seen.has(cur)) {
            seen.add(cur);
            const blk = gone.get(cur);
            if (blk.topLevel === true) promote = blk;
            cur = isStr(blk.parent) ? blk.parent : null;
          }
          return { parent: isKept(cur) ? cur : null, promote: promote };
        };
        for (const blk of Object.values(kept)) {
          if (!isDict(blk)) continue;
          if (isStr(blk.next) && !isKept(blk.next)) blk.next = nextPastRemoved(blk.next);
          if (isStr(blk.parent) && !isKept(blk.parent)) {
            const up = parentPastRemoved(blk.parent);
            blk.parent = up.parent;
            if (up.parent === null && up.promote !== null) {
              blk.topLevel = true;
              if (has(up.promote, "x")) blk.x = up.promote.x;
              if (has(up.promote, "y")) blk.y = up.promote.y;
            }
          }
          if (isDict(blk.inputs)) {
            for (const k of Object.keys(blk.inputs)) {
              const v = blk.inputs[k];
              if (isArr(v) && v.length >= 2 && isStr(v[1]) && !isKept(v[1])) {
                v[1] = nextPastRemoved(v[1]);
              }
            }
          }
        }
        tgt.blocks = kept;
        this._pruneDetachedBlocks(tgt);
      }

      // A monitor is tied to its store by id, so only an exact id match goes.
      // Resolving by name would also drop another sprite's monitor for a local
      // variable that happens to share the name.
      if (isArr(monitors)) {
        const keptMons = monitors.filter((mon) => {
          if (!isDict(mon) || !isStr(mon.id)) return true;
          const removed = mon.opcode === "data_listcontents" || mon.mode === "list"
            ? removedL : removedV;
          return !removed.has(mon.id);
        });
        if (keptMons.length !== monitors.length) {
          monitors.length = 0;
          for (const m of keptMons) monitors.push(m);
        }
      }
    }

    // Drop blocks that no script head can reach any more.  A writer that was
    // just removed may have been the only owner of a value reporter; leaving it
    // behind would keep dead JSON and a dangling `parent` in the project.
    _pruneDetachedBlocks(tgt) {
      const blocks = isDict(tgt) ? tgt.blocks : null;
      if (!isDict(blocks)) return;
      const roots = [];
      for (const [bid, blk] of Object.entries(blocks)) {
        if (isDict(blk) && blk.topLevel === true) roots.push(bid);
      }
      // No head at all means the target was already unusual; keep it as it is.
      if (!roots.length) return;
      const seen = new Set();
      const stack = roots.slice();
      while (stack.length) {
        const id = stack.pop();
        if (!isStr(id) || seen.has(id)) continue;
        const blk = blocks[id];
        if (!isDict(blk)) continue;
        seen.add(id);
        if (isStr(blk.next)) stack.push(blk.next);
        const inputs = isDict(blk.inputs) ? blk.inputs : {};
        for (const v of Object.values(inputs)) {
          if (!isArr(v)) continue;
          if (isStr(v[1])) stack.push(v[1]);
          if (isStr(v[2])) stack.push(v[2]);
        }
      }
      if (seen.size === Object.keys(blocks).length) return;
      for (const bid of Object.keys(blocks)) {
        if (!seen.has(bid)) delete blocks[bid];
      }
    }
    // Proposal 4: Normalize types and representations
    _stripNullFieldIds(targets) {
      if (!isArr(targets)) return;
      for (const tgt of targets) {
        if (!isDict(tgt)) continue;
        const blocks = isDict(tgt.blocks) ? tgt.blocks : {};
        for (const blk of Object.values(blocks)) {
          if (!isDict(blk) || !isDict(blk.fields)) continue;
          for (const key of Object.keys(blk.fields)) {
            const f = blk.fields[key];
            if (Array.isArray(f) && f.length === 2 && f[1] === null) {
              blk.fields[key] = [f[0]];
            }
          }
        }
      }
    }

    _zeroTopLevelCoords(project) {
      if (!isDict(project) || !isArr(project.targets)) return;
      for (const tgt of project.targets) {
        if (!isDict(tgt)) continue;
        const blocks = isDict(tgt.blocks) ? tgt.blocks : {};
        for (const blk of Object.values(blocks)) {
          if (!isDict(blk)) continue;
          if (blk.topLevel === true) {
            blk.x = 0;
            blk.y = 0;
          }
        }
        const comments = tgt.comments;
        if (isDict(comments)) {
          for (const c of Object.values(comments)) {
            if (!isDict(c)) continue;
            c.x = 0;
            c.y = 0;
          }
        }
      }
    }


    _normalizeTypes(project) {
      const st = this.stats;

      // Remove a redundant `md5ext` from costumes.  Both scratch-vm and
      // TurboWarp rebuild the asset name from `assetId` + "." + `dataFormat`
      // when the key is missing, so dropping it is safe -- but only when it
      // really is that exact name, otherwise the file would be looked up
      // under a different id.
      //
      // Sounds must keep `md5ext`: `sb3.js` reads `sound.md5 = soundSource.md5ext`
      // with no fallback at all, and `loadSound` then calls
      // `splitFirst(sound.md5, ".")` which throws on `undefined`.
      for (const tgt of project.targets) {
        if (!isDict(tgt)) continue;

        if (isArr(tgt.costumes)) {
          for (const c of tgt.costumes) {
            if (!isDict(c) || !has(c, "md5ext")) continue;
            if (isStr(c.assetId) && isStr(c.dataFormat) &&
                c.md5ext === c.assetId + "." + c.dataFormat) {
              delete c.md5ext;
              st.md5ext_removed += 1;
            }
          }
        }
      }

      // Normalize numeric strings to numbers in variables and lists
      for (const tgt of project.targets) {
        if (!isDict(tgt)) continue;

        if (isDict(tgt.variables)) {
          for (const [id, ent] of Object.entries(tgt.variables)) {
            if (!isArr(ent) || !ent.length) continue;
            const val = ent[1];
            if (isStr(val)) {
              const num = Number(val);
              if (!Number.isNaN(num) && String(num) === val) {
                ent[1] = num;
                st.numeric_strings_normalized += 1;
              }
            }
          }
        }

        if (isDict(tgt.lists)) {
          for (const [id, ent] of Object.entries(tgt.lists)) {
            if (!isArr(ent) || !ent.length) continue;
            const arr = ent[1];
            if (isArr(arr)) {
              for (let i = 0; i < arr.length; i++) {
                const val = arr[i];
                if (isStr(val)) {
                  const num = Number(val);
                  if (!Number.isNaN(num) && String(num) === val) {
                    arr[i] = num;
                    st.numeric_strings_normalized += 1;
                  }
                }
              }
            }
          }
        }
      }

      // Clear meta.agent (already done in _processRoot, but count here if normalizeTypes is enabled)
      const meta = project.meta;
      if (isDict(meta) && has(meta, "agent")) {
        delete meta.agent;
        st.meta_agent_cleared += 1;
      }
    }

    // __PART6__
  }

  // ------------------------------------------------------------------
  // file I/O and the public API

  let JSZipLib = (typeof JSZip !== "undefined") ? JSZip : null;
  function setJSZip(lib) { JSZipLib = lib; }
  function getJSZip() {
    if (!JSZipLib) throw new CompressError("The ZIP library is not loaded.");
    return JSZipLib;
  }

  function decodeUtf8(bytes) {
    let arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (arr.length >= 3 && arr[0] === 0xEF && arr[1] === 0xBB && arr[2] === 0xBF) {
      arr = arr.subarray(3);
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(arr);
    } catch (e) {
      throw new CompressError("Could not decode project.json as UTF-8.");
    }
  }

  async function loadInput(buffer, filename, progress) {
    const name = filename || "project.sb3";
    progress("load", 0.2, `Loading: ${name}`);
    let raw;
    if (buffer instanceof Uint8Array) raw = buffer;
    else raw = new Uint8Array(buffer);
    progress("load", 1.0, `Loaded (${humanSize(raw.length)})`);

    const lower = name.toLowerCase();
    let entries = [];
    let pjRaw = raw;
    let container;
    if (lower.endsWith(".json")) {
      entries = [];
      container = "json";
    } else {
      let zip;
      try {
        zip = await getJSZip().loadAsync(raw);
      } catch (e) {
        throw new CompressError(lower.endsWith(".sb3")
          ? "Could not read the .sb3 file. Is it a valid Scratch project?"
          : "Unsupported format. Expected .sb3 or project.json (.json)");
      }
      const pj = zip.file("project.json");
      if (!pj) throw new CompressError("project.json was not found inside the .sb3 file");
      pjRaw = await pj.async("uint8array");
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (entryName === "project.json" || entry.dir) continue;
        entries.push({ name: entryName, data: await entry.async("uint8array") });
      }
      container = entries.length || lower.endsWith(".sb3") ? "sb3" : "json";
    }

    const text = decodeUtf8(pjRaw);
    progress("parse", 0.4, "Parsing JSON...");
    let project;
    try {
      project = JSON.parse(text);
    } catch (e) {
      throw new CompressError("JSON parse error: " + e.message);
    }
    if (!isDict(project)) {
      throw new CompressError("The root of the JSON document is not an object");
    }
    progress("parse", 1.0, `JSON parsed (${humanSize(pjRaw.length)})`);
    return { project, container, pjRaw, entries };
  }

  // ------------------------------------------------------------------
  // ZIP-friendly output (opt-in): make the .sb3 archive itself smaller.
  //
  // ZIP deflates every entry separately with a 32 KiB window, so
  // project.json compresses better when similar chunks sit next to each
  // other: group each target's id-keyed maps (blocks, variables, lists,
  // broadcasts, comments) by their serialized value, and optionally
  // canonicalize object key order so every block reads the same way.
  // Which arrangement wins depends on the project, so each candidate is
  // trial-deflated with JSZip (the same deflater used for packing) and
  // the smallest result is kept; ties keep the plain serialization.
  // Media that is already compressed (PNG/JPEG/MP3 and friends) is
  // stored uncompressed instead of being deflated a second time, which
  // only adds overhead.  Entry bytes are never changed: the Scratch VM
  // resolves blocks and stores by id, so only their order in the file
  // changes (hat/script start order may differ in race-sensitive
  // projects, which is why this stays off by default).

  const ZIP_ID_MAP_KEYS = ["blocks", "variables", "lists", "broadcasts", "comments"];
  const ZIP_STORED_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "gif", "webp", "avif",
    "mp3", "ogg", "oga", "opus", "aac", "flac", "m4a", "mp4",
    "zip", "gz", "bz2", "xz", "7z", "br", "woff", "woff2"
  ]);

  function zipEntryExtension(name) {
    const match = /\.([0-9a-z]+)$/i.exec(String(name || ""));
    return match ? match[1].toLowerCase() : "";
  }

  function sortedKeysCopy(value) {
    if (isArr(value)) return value.map(sortedKeysCopy);
    if (isDict(value)) {
      const out = {};
      for (const key of Object.keys(value).sort()) out[key] = sortedKeysCopy(value[key]);
      return out;
    }
    return value;
  }

  // Reorder a cloned project's id-keyed maps so entries whose JSON text
  // is alike become neighbours in the file.  Mutates the clone.
  function reorderZipIdMaps(project) {
    if (!isDict(project) || !isArr(project.targets)) return;
    for (const tgt of project.targets) {
      if (!isDict(tgt)) continue;
      for (const key of ZIP_ID_MAP_KEYS) {
        const map = tgt[key];
        if (!isDict(map)) continue;
        const decorated = Object.entries(map).map(([id, value]) => ({
          id, value, text: JSON.stringify(value) || ""
        }));
        if (decorated.length < 2) continue;
        decorated.sort((a, b) =>
          a.text < b.text ? -1 : a.text > b.text ? 1
            : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        const out = {};
        for (const entry of decorated) out[entry.id] = entry.value;
        tgt[key] = out;
      }
    }
  }

  function zipCandidateTexts(project) {
    const plain = JSON.stringify(project);
    const texts = [plain];
    const reordered = JSON.parse(plain);
    reorderZipIdMaps(reordered);
    texts.push(JSON.stringify(reordered));
    const sorted = sortedKeysCopy(JSON.parse(plain));
    reorderZipIdMaps(sorted);
    texts.push(JSON.stringify(sorted));
    return texts.filter((text, i) => texts.indexOf(text) === i);
  }

  // Byte length of a one-entry archive holding `bytes` as project.json.
  // The entry name and raw length are identical for every candidate, so
  // the header overhead cancels out and lengths compare directly.
  async function deflatedZipSize(bytes) {
    const zip = new JSZipLib();
    zip.file("project.json", bytes, { binary: true });
    const out = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 9 }
    });
    return out.length;
  }

  async function dumpsForZip(project, progress) {
    const report = typeof progress === "function" ? progress : () => {};
    const encoder = new TextEncoder();
    const candidates = zipCandidateTexts(project).map((text) => encoder.encode(text));
    if (candidates.length < 2 || !JSZipLib) return { bytes: candidates[0], savedBytes: 0 };
    report("serialize", 0.65, "Trying ZIP-friendly orderings...");
    let best = 0;
    let bestSize = Infinity;
    let plainSize = 0;
    for (let i = 0; i < candidates.length; i++) {
      const size = await deflatedZipSize(candidates[i]);
      if (i === 0) plainSize = size;
      if (size < bestSize) { bestSize = size; best = i; }
    }
    report("serialize", 0.9, "ZIP-friendly ordering chosen");
    return { bytes: candidates[best], savedBytes: Math.max(0, plainSize - bestSize) };
  }

  async function packageSb3(entries, projectBytes, progress, zipFriendly) {
    const zip = new (getJSZip())();
    const total = entries.length + 1;
    let storedEntries = 0;
    // Entries small enough to trial-deflate are stored only when the
    // trial actually wins; larger already-compressed media fall back to
    // the extension heuristic so packing stays fast on big projects.
    let trialBudget = 8 * 1024 * 1024;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const fileOptions = { binary: true };
      if (zipFriendly && ZIP_STORED_EXTENSIONS.has(zipEntryExtension(entry.name))) {
        let store = true;
        const dataLength = entry.data && entry.data.length ? entry.data.length : 0;
        if (dataLength <= 2 * 1024 * 1024 && trialBudget >= dataLength) {
          trialBudget -= dataLength;
          const sizes = [];
          for (const compression of ["STORE", "DEFLATE"]) {
            const trial = new (getJSZip())();
            trial.file(entry.name, entry.data, {
              binary: true, compression, compressionOptions: { level: 9 }
            });
            const out = await trial.generateAsync({
              type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 }
            });
            sizes.push(out.length);
          }
          store = sizes[0] <= sizes[1];
        }
        if (store) {
          fileOptions.compression = "STORE";
          storedEntries += 1;
        }
      }
      zip.file(entry.name, entry.data, fileOptions);
      progress("package", i / total, "Repacking .sb3...");
    }
    zip.file("project.json", projectBytes, {
      binary: true, compression: "DEFLATE", compressionOptions: { level: 9 }
    });
    const out = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 9 }
    });
    progress("package", 1.0, "Repack complete");
    return { bytes: out, storedEntries };
  }

  function dumpsCompact(project) {
    const text = JSON.stringify(project);
    return new TextEncoder().encode(text);
  }

  function defaultOutputName(inPath) {
    const base = String(inPath || "project.sb3").split(/[\\/]/).pop() || "project.sb3";
    const dot = base.lastIndexOf(".");
    const root = dot > 0 ? base.slice(0, dot) : base;
    let ext = dot > 0 ? base.slice(dot).toLowerCase() : ".sb3";
    if (ext !== ".sb3" && ext !== ".json") ext = ".sb3";
    return root + "_compressed" + ext;
  }

  function compressProject(project, options, progress) {
    const comp = new Compressor(options, progress);
    const out = comp.run(project);
    return { project: out, stats: comp.stats };
  }

  // Asset file name of every costume and sound the project still points at.
  // `assetId` + `dataFormat` is what scratch-vm reads; `md5ext` is only an
  // editor convenience, so both spellings are accepted when it is present.
  function collectAssetNames(project) {
    const names = new Set();
    const add = (assetId, dataFormat, md5ext) => {
      if (isStr(md5ext) && md5ext) names.add(md5ext);
      if (!isStr(assetId) || !assetId) return;
      names.add(isStr(dataFormat) && dataFormat ? assetId + "." + dataFormat : assetId);
    };
    const targets = isDict(project) && isArr(project.targets) ? project.targets : [];
    for (const tgt of targets) {
      if (!isDict(tgt)) continue;
      for (const c of (isArr(tgt.costumes) ? tgt.costumes : [])) {
        if (isDict(c)) add(c.assetId, c.dataFormat, c.md5ext);
      }
      for (const s of (isArr(tgt.sounds) ? tgt.sounds : [])) {
        if (isDict(s)) add(s.assetId, s.dataFormat, s.md5ext);
      }
    }
    return names;
  }

  // Only real asset files look like `<32 hex>.<ext>`, so extra files a project
  // carries next to project.json are always repacked untouched.
  const ASSET_FILE_NAME = /^[0-9a-f]{32}\.[0-9a-z]+$/i;

  // Drop zip entries that no costume or sound names any more.  Without this the
  // dead-asset pass only shortens project.json and the zip keeps the bytes.
  function pruneAssetEntries(entries, project) {
    if (!isArr(entries) || !entries.length) return isArr(entries) ? entries : [];
    const keep = collectAssetNames(project);
    const kept = [];
    for (const entry of entries) {
      if (!isDict(entry)) { kept.push(entry); continue; }
      const base = String(entry.name || "").split(/[\\/]/).pop();
      if (ASSET_FILE_NAME.test(base) && !keep.has(base)) continue;
      kept.push(entry);
    }
    return kept;
  }

  async function compressBuffer(buffer, filename, options, progress) {
    const report = typeof progress === "function" ? progress : () => {};
    const loaded = await loadInput(buffer, filename, report);
    const comp = new Compressor(options, report);
    let project = comp.run(loaded.project);
    let entries = loaded.entries;
    let watermark = null;

    if (loaded.container === "sb3") {
      // Filter dead assets before watermarking so a removed SVG cannot be
      // re-added to the archive.
      if (comp.options.removeDeadAssets) entries = pruneAssetEntries(entries, project);
      if (watermarkApi && typeof watermarkApi.applyToProject === "function") {
        const marked = watermarkApi.applyToProject(project, entries, {
          kind: "project",
          name: filename,
          version: watermarkApi.VERSION,
          options: comp.options
        });
        project = marked.project;
        entries = marked.entries;
        watermark = {
          watermarked: marked.watermarked,
          skipped: marked.skipped,
          optionsHex: marked.payload.o,
          time: marked.payload.t,
          name: marked.payload.n,
          version: marked.payload.v
        };
        comp.stats.watermark_svgs = marked.watermarked;
        comp.stats.watermark_skipped = marked.skipped;
      }
    }

    report("serialize", 0.5, "Serializing JSON...");
    let outBytes;
    if (comp.options.zipFriendly) {
      const prepared = await dumpsForZip(project, report);
      outBytes = prepared.bytes;
      comp.stats.zip_reorder_saved_bytes = prepared.savedBytes;
    } else {
      outBytes = dumpsCompact(project);
    }
    report("serialize", 1.0, `JSON serialized (${humanSize(outBytes.length)})`);
    let finalBytes = outBytes;
    if (loaded.container === "sb3") {
      const packed = await packageSb3(entries, outBytes, report, comp.options.zipFriendly);
      finalBytes = packed.bytes;
      comp.stats.zip_entries_stored = packed.storedEntries;
    }
    const origJson = loaded.pjRaw.length;
    const newJson = outBytes.length;
    return {
      container: loaded.container,
      finalBytes,
      outputName: defaultOutputName(filename),
      origJsonSize: origJson,
      newJsonSize: newJson,
      origFileSize: buffer.byteLength !== undefined ? buffer.byteLength : buffer.length,
      newFileSize: finalBytes.length,
      ratio: origJson ? (1 - newJson / origJson) * 100 : 0,
      stats: comp.stats,
      watermark
    };
  }

  const PROGRESS_WEIGHTS = {
    load: [4, 0], parse: [6, 4], collect: [10, 10], targets: [55, 20],
    finalize: [5, 75], serialize: [10, 80], package: [10, 90]
  };
  function progressPercent(phase, frac) {
    const entry = PROGRESS_WEIGHTS[phase];
    if (!entry) return 90;
    return entry[1] + entry[0] * Math.min(Math.max(frac, 0), 1);
  }

  return {
    Options,
    Compressor,
    CompressError,
    compressProject,
    compressBuffer,
    collectAssetNames,
    pruneAssetEntries,
    dumpsCompact,
    defaultOutputName,
    humanSize,
    progressPercent,
    setJSZip,
    setWatermark
  };
});
