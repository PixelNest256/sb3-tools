/* SCL/1 encoder & decoder -- lossless high-level source for Scratch projects.
 * Port of scratch_hl/scl.py. Self-verifies with canonical JSON on every target.
 */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};
  const {
    SclError, Cursor, tokenize, canonEq, canonical: jlit, q,
    parseJson, parseJsonLiteral, tokenStr, identOk, isReserved, codePointCompare,
  } = SCL;
  const { SPECS, BY_KEYWORD, SUBSTACK_KEYS } = SCL;

  const FORMAT = 'scl/1';
  SCL.FORMAT = FORMAT;
  const STANDARD_KEYS = new Set(['opcode', 'next', 'parent', 'inputs', 'fields', 'shadow', 'topLevel', 'x', 'y', 'mutation']);

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof SCL.RawNum);
  const isArr = Array.isArray;
  const isStr = v => typeof v === 'string';
  const isNum = v => typeof v === 'number' || v instanceof SCL.RawNum;
  const numOf = v => v instanceof SCL.RawNum ? Number(v.raw) : Number(v);
  const numEq = (v, k) => numOf(v) === k;
  const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
  const sortedKeys = (o, cmp = codePointCompare) => Object.keys(o).sort(cmp);
  const sorted = (arr, cmp = codePointCompare) => arr.slice().sort(cmp);
  const litSugar = (text, litType) => {
    if (!isStr(text)) return null;
    if ([4, 5, 6, 7, 8].includes(litType)) {
      return /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(text) ? text : null;
    }
    return q(text);
  };
  const isSubstackInput = (key, arr) => isArr(arr) && arr.length >= 2 && SUBSTACK_KEYS.has(key) && isStr(arr[1]);

  // -------------------------------------------------------------------------
  // Project split / join
  // -------------------------------------------------------------------------

  function splitProject(project) {
    if (!isObj(project) || !isArr(project.targets)) {
      throw new SclError("not a Scratch project.json (missing 'targets' list)");
    }
    const sidecars = {
      state: { format: 'scl-state/1', targets: [] },
      variables: { format: 'scl-state/1', targets: [] },
      lists: { format: 'scl-state/1', targets: [] },
      assets: { format: 'scl-assets/1', targets: [], assetRefs: {} },
    };
    const lines = [
      `// SCL ${FORMAT} -- lossless high-level source of a Scratch 3.0 project`,
      `@format ${q(FORMAT)}`,
    ];
    const rootExtra = {};
    for (const [k, v] of Object.entries(project)) {
      if (!['targets', 'monitors', 'extensions', 'meta'].includes(k)) rootExtra[k] = v;
    }
    if (has(project, 'meta')) lines.push(`@meta ${jlit(project.meta)}`);
    if (has(project, 'extensions')) lines.push(`@extensions ${jlit(project.extensions)}`);
    if (has(project, 'monitors')) {
      const monitors = project.monitors;
      sidecars.monitors = {
        format: 'scl-state/1',
        values: monitors.map(m => isObj(m) ? m.value : undefined),
        hasValue: monitors.map(m => isObj(m) && has(m, 'value')),
      };
      const sanitized = monitors.map(m => {
        const copy = { ...m }; delete copy.value; return copy;
      });
      lines.push(`@monitors ${jlit(sanitized)}`);
      lines.push(`@monitor_values_ref ${q('state/monitors.json')}`);
    }
    if (Object.keys(rootExtra).length) lines.push(`@extra ${jlit(rootExtra)}`);

    for (let idx = 0; idx < project.targets.length; idx++) {
      const target = project.targets[idx];
      if (!isObj(target)) throw new SclError('invalid target at index ' + idx);
      const kind = target.isStage ? 'stage' : 'sprite';
      lines.push('');
      lines.push(`${kind} ${q(target.name)} {`);
      lines.push(`  @target ${idx} @state_ref ${q('state/targets.json')} #${idx}`);
      lines.push(`  @data_ref ${q('state/variables.json')} #${idx} @data_ref ${q('state/lists.json')} #${idx}`);
      lines.push(`  @assets_ref ${q('assets/assets.json')} #${idx}`);
      lines.push(`  @isStage(${jlit(Boolean(target.isStage))})`);
      if (has(target, 'comments')) lines.push(`  @comments(${jlit(target.comments)})`);

      const variables = has(target, 'variables') ? target.variables : {};
      const lists = has(target, 'lists') ? target.lists : {};
      const varNames = {}, listNames = {};
      for (const [vid, entry] of Object.entries(variables)) {
        if (!(isArr(entry) && entry.length >= 2)) throw new SclError(`unexpected variable entry ${vid}`);
        varNames[vid] = entry[0];
      }
      for (const [lid, entry] of Object.entries(lists)) {
        if (!(isArr(entry) && entry.length >= 2)) throw new SclError(`unexpected list entry ${lid}`);
        listNames[lid] = entry[0];
      }
      lines.push(`  @variables(${jlit(varNames)})`);
      lines.push(`  @lists(${jlit(listNames)})`);

      const stateCopy = {};
      for (const [k, v] of Object.entries(target)) {
        if (!['isStage', 'name', 'blocks', 'comments', 'variables', 'lists', 'costumes', 'sounds'].includes(k)) stateCopy[k] = v;
      }
      sidecars.state.targets.push(stateCopy);
      sidecars.variables.targets.push(has(target, 'variables') ? { ...variables } : null);
      sidecars.lists.targets.push(has(target, 'lists') ? { ...lists } : null);
      const assetsEntry = {};
      for (const key of ['costumes', 'sounds']) {
        if (has(target, key)) {
          assetsEntry[key] = target[key];
          for (let i = 0; i < target[key].length; i++) {
            const item = target[key][i];
            if (isObj(item) && isStr(item.data)) {
              sidecars.assets.assetRefs[`${idx}:${key}:${i}`] = {
                data: item.data, dataFormat: item.dataFormat, md5ext: item.md5ext,
              };
            }
          }
        }
      }
      sidecars.assets.targets.push(assetsEntry);

      const blocks = has(target, 'blocks') ? target.blocks : {};
      if (!isObj(blocks)) throw new SclError(`target ${JSON.stringify(target.name)}: 'blocks' is not an object`);
      lines.push(encodeBlocks(blocks, 2));
      lines.push('}');
    }
    return [lines.join('\n') + '\n', sidecars];
  }
  SCL.splitProject = splitProject;

  function joinProject(source, sidecars) {
    const [header, targetNodes] = parseDocument(source);
    const project = {};
    if (has(header, 'meta')) project.meta = header.meta;
    if (has(header, 'extensions')) project.extensions = header.extensions;
    if (has(header, 'monitors')) {
      let monitors = header.monitors;
      const monState = sidecars.monitors;
      if (monState !== undefined && monState !== null) {
        if (monState.values.length !== monitors.length) throw new SclError('monitor values count does not match SCL document');
        monitors = monitors.map((m, i) => {
          const copy = { ...m };
          if (monState.hasValue[i]) copy.value = monState.values[i];
          return copy;
        });
      }
      project.monitors = monitors;
    }
    Object.assign(project, header.extra || {});

    const stateTargets = sidecars.state.targets;
    const varTargets = sidecars.variables.targets;
    const listTargets = sidecars.lists.targets;
    const assetTargets = sidecars.assets.targets;
    if (!(stateTargets.length === varTargets.length && stateTargets.length === listTargets.length &&
          stateTargets.length === assetTargets.length && stateTargets.length === targetNodes.length)) {
      throw new SclError('sidecar target count does not match SCL document');
    }
    const targets = [];
    for (let idx = 0; idx < targetNodes.length; idx++) {
      const node = targetNodes[idx];
      if (varTargets[idx] !== null) {
        const names = {};
        for (const [k, v] of Object.entries(varTargets[idx])) names[k] = v[0];
        if (!canonEq(node.variables, names)) throw new SclError(`variable names in SCL do not match state/variables.json for target ${idx}`);
      }
      if (listTargets[idx] !== null) {
        const names = {};
        for (const [k, v] of Object.entries(listTargets[idx])) names[k] = v[0];
        if (!canonEq(node.lists, names)) throw new SclError(`list names in SCL do not match state/lists.json for target ${idx}`);
      }
      const target = { isStage: node.is_stage, name: node.name };
      Object.assign(target, stateTargets[idx]);
      if (has(node, 'comments')) target.comments = node.comments;
      if (varTargets[idx] !== null) target.variables = varTargets[idx];
      if (listTargets[idx] !== null) target.lists = listTargets[idx];
      const assets = assetTargets[idx];
      for (const key of ['costumes', 'sounds']) if (has(assets, key)) target[key] = assets[key];
      target.blocks = node.blocks;
      targets.push(target);
    }
    project.targets = targets;
    return project;
  }
  SCL.joinProject = joinProject;

  // -------------------------------------------------------------------------
  // Document parser
  // -------------------------------------------------------------------------

  function parseDocument(source) {
    const c = new Cursor(tokenize(source));
    const header = { extra: {} };
    if (!c.atAt('format')) throw new SclError('missing @format header');
    c.next();
    const fmt = c.expectStr();
    if (fmt !== FORMAT) throw new SclError(`unsupported SCL format ${JSON.stringify(fmt)} (expected ${JSON.stringify(FORMAT)})`);

    while (!c.atEnd()) {
      const t = c.peek();
      if (t.kind === 'at' && ['meta', 'extensions', 'monitors', 'extra'].includes(t.text)) {
        const key = c.next().text;
        const val = c.parseJsonValue();
        if (key === 'extra') Object.assign(header.extra, val);
        else header[key] = val;
      } else if (t.kind === 'at' && t.text === 'monitor_values_ref') {
        c.next(); c.expectStr();
      } else if (t.kind === 'id' && ['sprite', 'stage'].includes(t.text)) {
        break;
      } else {
        throw new SclError(`unexpected header token ${JSON.stringify(t.text)} at line ${t.line}`);
      }
    }

    const targets = [];
    while (!c.atEnd()) {
      const kind = c.next();
      if (kind.kind !== 'id' || !['sprite', 'stage'].includes(kind.text)) {
        throw new SclError(`expected 'sprite' or 'stage', got ${JSON.stringify(kind.text)} at line ${kind.line}`);
      }
      const name = c.expectStr();
      c.expectPunct('{');
      const node = { is_stage: kind.text === 'stage', name, blocks: {} };
      while (!c.atPunct('}')) {
        if (c.atEnd()) throw new SclError('unterminated target block');
        const t = c.next();
        if (t.kind === 'at' && t.text === 'target') {
          c.expectNum();
        } else if (t.kind === 'at' && ['state_ref', 'data_ref', 'assets_ref'].includes(t.text)) {
          c.expectStr(); c.expectPunct('#'); c.expectNum();
        } else if (t.kind === 'at' && t.text === 'isStage') {
          c.expectPunct('('); node.is_stage = c.parseJsonValue() === true; c.expectPunct(')');
        } else if (t.kind === 'at' && t.text === 'comments') {
          c.expectPunct('('); node.comments = c.parseJsonValue(); c.expectPunct(')');
        } else if (t.kind === 'at' && ['variables', 'lists'].includes(t.text)) {
          c.expectPunct('('); node[t.text] = c.parseJsonValue(); c.expectPunct(')');
        } else if (t.kind === 'at' && t.text === 'chain') {
          c.pos -= 1; parseChain(c, node.blocks);
        } else if (t.kind === 'at' && t.text === 'ledger') {
          c.expectPunct('{');
          while (!c.atPunct('}')) {
            if (c.atEnd()) throw new SclError('unterminated @ledger');
            parseLedgerBlock(c, node.blocks);
          }
          c.expectPunct('}');
        } else if (t.kind === 'at' && t.text === 'opaque') {
          c.pos -= 1; parseOpaque(c, node.blocks);
        } else {
          throw new SclError(`unexpected target item ${JSON.stringify(t.text)} at line ${t.line}`);
        }
      }
      c.expectPunct('}');
      targets.push(node);
    }
    return [header, targets];
  }

  // -------------------------------------------------------------------------
  // Block decoder
  // -------------------------------------------------------------------------

  class DecodeCtx {
    constructor(blocks) { this.blocks = blocks; this.counter = 0; }
    freshId() {
      let name;
      do { this.counter++; name = '@scl_auto_' + this.counter; } while (has(this.blocks, name));
      return name;
    }
  }

  function parseAnnotations(c, ctx) {
    const out = {};
    while (c.peek() !== null && c.peek().kind === 'at') {
      if (['op', 'chain', 'ledger', 'block'].includes(c.peek().text)) break;
      const key = c.next().text;
      if (key === 'id') {
        c.expectPunct('('); out.id = c.expectStrOrId(); c.expectPunct(')');
      } else if (key === 'pos') {
        c.expectPunct('('); const x = c.parseJsonValue(); c.expectPunct(','); const y = c.parseJsonValue(); c.expectPunct(')');
        out.pos = [x, y];
      } else if (key === 'nottop' || key === 'noshadow') {
        out[key === 'nottop' ? 'top' : 'shadow'] = false;
      } else if (key === 'top' || key === 'shadow') {
        if (!c.atPunct('(')) { out[key] = true; continue; }
        const inner = c.balanced('(', ')');
        if (inner.length === 1 && inner[0].kind === 'kw' && ['true', 'false'].includes(inner[0].text)) {
          out[key] = inner[0].text === 'true';
        } else {
          if (key !== 'shadow') throw new SclError('@top only accepts a boolean');
          out.expr_shadow = parseInputTerm(new Cursor(inner), ctx, null);
        }
      } else if (key === 'parent' || key === 'next') {
        c.expectPunct('('); out[key] = c.parseJsonValue(); c.expectPunct(')');
      } else if (['mut', 'extra', 'subkeys'].includes(key)) {
        c.expectPunct('('); out[key] = c.parseJsonValue(); c.expectPunct(')');
      } else if (['subflag', 'subshadow', 'field', 'flag', 'num'].includes(key)) {
        c.expectPunct('(');
        const fname = c.expectStr();
        c.expectPunct(',');
        let fval = c.parseJsonValue();
        c.expectPunct(')');
        if (key === 'subflag') (out.subflags ||= {})[fname] = fval;
        else if (key === 'subshadow') (out.subshadows ||= {})[fname] = fval;
        else if (key === 'field') (out.field_overrides ||= {})[fname] = fval;
        else if (key === 'flag') (out.flags ||= {})[fname] = Boolean(fval);
        else (out.nums ||= {})[fname] = fval;
      } else if (key === 'input') {
        c.expectPunct('(');
        const iname = c.expectStr();
        c.expectPunct(',');
        const ival = parseInputTerm(c, ctx, null);
        c.expectPunct(')');
        (out.input_overrides ||= {})[iname] = ival;
      } else {
        throw new SclError(`unknown annotation @${key}`);
      }
    }
    return out;
  }

  function buildBlock(ctx, opcode, ann, inputs, fields, defaultParent, defaultNext, defaultTop, forcedId) {
    const bid = forcedId || ann.id || ctx.freshId();
    if (has(ctx.blocks, bid)) throw new SclError(`duplicate block id ${JSON.stringify(bid)}`);
    const block = { opcode };
    if (has(ann, 'parent')) block.parent = ann.parent;
    else if (defaultParent !== undefined && defaultParent !== null) block.parent = defaultParent;
    if (has(ann, 'next')) block.next = ann.next;
    else if (defaultNext !== undefined && defaultNext !== null) block.next = defaultNext;
    block.inputs = inputs ? { ...inputs } : {};
    block.fields = fields ? { ...fields } : {};
    for (const [k, v] of Object.entries(ann.input_overrides || {})) block.inputs[k] = v;
    for (const [k, v] of Object.entries(ann.field_overrides || {})) block.fields[k] = v;
    if (has(ann, 'shadow')) block.shadow = Boolean(ann.shadow);
    const top = has(ann, 'top') ? ann.top : defaultTop;
    if (top === true) block.topLevel = true;
    else if (top === false) block.topLevel = false;
    if (has(ann, 'pos')) { block.x = ann.pos[0]; block.y = ann.pos[1]; }
    for (const [k, v] of Object.entries(ann.flags || {})) block[k] = Boolean(v);
    for (const [k, v] of Object.entries(ann.nums || {})) block[k] = v;
    if (has(ann, 'mut')) block.mutation = ann.mut;
    if (has(ann, 'extra')) Object.assign(block, ann.extra);
    ctx.blocks[bid] = block;
    return bid;
  }

  function parseFieldSlot(tokens) {
    const c = new Cursor(tokens);
    if (c.atAt('field')) {
      c.next(); c.expectPunct('(');
      const val = c.parseJsonValue();
      c.expectPunct(')');
      if (!c.atEnd()) throw new SclError('extra tokens in @field slot');
      return val;
    }
    const t = c.peek();
    let val;
    if (t !== null && ['str', 'num', 'kw'].includes(t.kind)) val = c.parseJsonValue();
    else val = c.expectStrOrId();
    const out = [val, null];
    if (c.atAt('id')) {
      c.next(); c.expectPunct('('); out[1] = c.expectStr(); c.expectPunct(')');
    }
    if (!c.atEnd()) throw new SclError('extra tokens in field slot');
    return out;
  }

  function parseTermValue(c) {
    if (c.atAt('b')) { c.next(); return c.expectStr(); }
    return c.parseJsonValue();
  }

  function parseInputTerm(c, ctx, litType) {
    const t = c.peek();
    if (t === null) throw new SclError('empty input slot');
    if (c.atAt('in')) {
      c.next(); c.expectPunct('(');
      const flag = c.expectNum();
      c.expectPunct(',');
      const val = parseTermValue(c);
      const arr = [flag, val];
      if (c.eatPunct(',')) arr.push(parseTermValue(c));
      c.expectPunct(')');
      return arr;
    }
    if (c.atAt('lit')) {
      c.next(); c.expectPunct('(');
      const val = c.parseJsonValue();
      c.expectPunct(')');
      return [1, val];
    }
    if (c.atAt('b')) { c.next(); return [1, c.expectStr()]; }
    if (c.atAt('shadow')) {
      c.next();
      const inner = c.balanced('(', ')');
      const sub = parseInputTerm(new Cursor(inner), ctx, litType);
      if (sub[0] !== 1 || !c.atEnd()) throw new SclError('invalid @shadow input');
      return [2, sub[1]];
    }
    const inline = tryParseInlineBlock(c, ctx);
    if (inline !== null) {
      const [bid, shadow] = inline;
      if (shadow !== null && shadow !== undefined) return [3, bid, shadow[1]];
      return [1, bid];
    }
    if (t.kind === 'str') {
      const text = JSON.parse(c.next().text);
      if (litType === null || litType === undefined) throw new SclError('bare string literal needs @lit or expected type at line ' + t.line);
      return [1, [litType, text]];
    }
    if (t.kind === 'num') {
      const raw = c.next().text;
      if (litType === null || litType === undefined) throw new SclError('bare number literal needs @lit or expected type at line ' + t.line);
      return [1, [litType, raw]];
    }
    throw new SclError(`unsupported input slot content ${JSON.stringify(t.text)} at line ${t.line}`);
  }

  function tryParseInlineBlock(c, ctx) {
    const t = c.peek();
    if (t === null) return null;
    if (c.atAt('op')) {
      const [bid, ann] = parseOpBlock(c, ctx, true);
      return [bid, ann.expr_shadow !== undefined ? ann.expr_shadow : null];
    }
    if (t.kind === 'id' && has(BY_KEYWORD, t.text)) {
      const start = c.pos;
      const snapshot = { ...ctx.blocks };
      for (const spec of BY_KEYWORD[t.text]) {
        if (spec.kind === 'stmt') continue;
        try {
          const [bid, ann] = parseSpecBlock(c, ctx, spec, true);
          return [bid, ann.expr_shadow !== undefined ? ann.expr_shadow : null];
        } catch (e) {
          if (!(e instanceof SclError)) throw e;
          c.pos = start; ctx.blocks = snapshot;
        }
      }
      c.pos = start; ctx.blocks = snapshot;
    }
    return null;
  }

  function applySubOverrides(inputs, ann, keys) {
    const flags = ann.subflags || {};
    const shadows = ann.subshadows || {};
    for (const key of keys) {
      if (!has(inputs, key) || (!has(flags, key) && !has(shadows, key))) continue;
      const arr = inputs[key].slice();
      if (has(flags, key)) arr[0] = flags[key];
      if (has(shadows, key)) {
        if (arr.length >= 3) arr[2] = shadows[key];
        else arr.push(shadows[key]);
      }
      inputs[key] = arr;
    }
  }

  const matchLit = (c, text) => {
    const t = c.peek();
    return t !== null && t.kind !== 'str' && t.text === text;
  };

  function parseSpecBlock(c, ctx, spec, inline, defaultParent) {
    const kw = c.next();
    if (kw.text !== spec.keyword) throw new SclError(`expected ${JSON.stringify(spec.keyword)}, got ${JSON.stringify(kw.text)}`);
    const inputs = {}, fields = {};
    const inlineParts = [];
    for (const part of spec.parts) {
      if (part.t === 'Sub') break;
      inlineParts.push(part);
    }
    const trailingLits = [];
    while (inlineParts.length && inlineParts[inlineParts.length - 1].t === 'Lit') trailingLits.unshift(inlineParts.pop());

    for (const part of inlineParts) {
      if (part.t === 'Lit') {
        if (!matchLit(c, part.text)) throw new SclError(`expected literal ${JSON.stringify(part.text)} in ${spec.opcode}`);
        c.next();
      } else if (part.t === 'In') {
        const inner = c.balanced('(', ')');
        inputs[part.name] = parseInputTerm(new Cursor(inner), ctx, part.litType);
      } else if (part.t === 'Fld') {
        const inner = c.balanced('[', ']');
        fields[part.name] = parseFieldSlot(inner);
      }
    }
    for (const part of trailingLits) {
      if (!matchLit(c, part.text)) throw new SclError(`expected literal ${JSON.stringify(part.text)} in ${spec.opcode}`);
      c.next();
    }

    const ann = parseAnnotations(c, ctx);
    const bid = ann.id || ctx.freshId();
    const rest = spec.parts.slice(inlineParts.length + trailingLits.length);
    const overrides = ann.input_overrides || {};
    for (let idx = 0; idx < rest.length; idx++) {
      const part = rest[idx];
      if (part.t === 'Lit') {
        if (rest.slice(idx + 1).some(p => p.t === 'Sub' && !has(overrides, p.name))) {
          if (!matchLit(c, part.text)) throw new SclError(`expected literal ${JSON.stringify(part.text)} in ${spec.opcode}`);
          c.next();
        }
      } else if (part.t === 'Sub') {
        if (has(overrides, part.name)) continue;
        const inner = c.balanced('{', '}');
        const first = parseChainStatements(new Cursor(inner), ctx, bid);
        if (first === null) throw new SclError('empty substack');
        inputs[part.name] = [1, first];
      }
    }
    if (inline && spec.parts.some(p => p.t === 'Sub')) throw new SclError('substacks not allowed in inline expression');
    applySubOverrides(inputs, ann, spec.parts.filter(p => p.t === 'Sub').map(p => p.name));
    const finalId = buildBlock(ctx, spec.opcode, ann, inputs, fields, defaultParent, undefined, undefined, bid);
    return [finalId, ann];
  }

  function parseOpBlock(c, ctx, inline, defaultParent) {
    c.expectAt('op');
    const opcode = c.expectStr();
    const ann = parseAnnotations(c, ctx);
    const bid = ann.id || ctx.freshId();
    const subKeys = has(ann, 'subkeys') ? ann.subkeys : [];
    const subBlocks = [];
    while (c.atPunct('{')) {
      const inner = c.balanced('{', '}');
      const first = parseChainStatements(new Cursor(inner), ctx, bid);
      if (first === null) throw new SclError('empty substack');
      subBlocks.push(first);
    }
    if (subBlocks.length > subKeys.length) throw new SclError(`too many substacks in @op ${JSON.stringify(opcode)}`);
    for (let i = 0; i < subBlocks.length; i++) {
      (ann.input_overrides ||= {})[subKeys[i]] = [1, subBlocks[i]];
    }
    applySubOverrides(ann.input_overrides || {}, ann, subKeys);
    if (inline && subBlocks.length) throw new SclError('substacks not allowed in inline @op');
    const finalId = buildBlock(ctx, opcode, ann, undefined, undefined, defaultParent, undefined, undefined, bid);
    return [finalId, ann];
  }

  function parseStmt(c, ctx, defaultParent) {
    const t = c.peek();
    if (t === null) throw new SclError('expected statement, got end of input');
    if (c.atAt('op')) return parseOpBlock(c, ctx, false, defaultParent)[0];
    if (t.kind === 'id' && has(BY_KEYWORD, t.text)) {
      const start = c.pos;
      const snapshot = { ...ctx.blocks };
      for (const spec of BY_KEYWORD[t.text]) {
        if (spec.kind === 'expr') continue;
        try { return parseSpecBlock(c, ctx, spec, false, defaultParent)[0]; }
        catch (e) {
          if (!(e instanceof SclError)) throw e;
          c.pos = start; ctx.blocks = snapshot;
        }
      }
      c.pos = start; ctx.blocks = snapshot;
    }
    throw new SclError(`unknown statement keyword ${JSON.stringify(t.text)} at line ${t.line}`);
  }

  function parseChainStatements(c, ctx, defaultParent) {
    let first = null, last = null;
    while (!c.atEnd()) {
      if (c.atPunct(';')) { c.next(); continue; }
      const bid = parseStmt(c, ctx, first === null ? defaultParent : last);
      if (first === null) first = bid;
      else ctx.blocks[last].next = bid;
      last = bid;
    }
    return first;
  }

  function parseChain(c, blocks) {
    c.expectAt('chain');
    c.expectStrOrId();
    const ctx = new DecodeCtx(blocks);
    const ann = parseAnnotations(c, ctx);
    const inner = c.balanced('{', '}');
    const first = parseChainStatements(new Cursor(inner), ctx, has(ann, 'parent') ? ann.parent : undefined);
    if (first === null) throw new SclError('empty @chain');
    const firstBlock = ctx.blocks[first];
    if (has(ann, 'top')) {
      if (ann.top === true) firstBlock.topLevel = true;
      else if (ann.top === false) firstBlock.topLevel = false;
    }
    if (has(ann, 'pos')) { firstBlock.x = ann.pos[0]; firstBlock.y = ann.pos[1]; }
    for (const [k, v] of Object.entries(ann.flags || {})) firstBlock[k] = Boolean(v);
    for (const [k, v] of Object.entries(ann.nums || {})) firstBlock[k] = v;
    if (has(ann, 'extra')) Object.assign(firstBlock, ann.extra);
    Object.assign(blocks, ctx.blocks);
  }

  function parseLedgerBlock(c, blocks) {
    c.expectAt('block');
    const bid = c.expectStrOrId();
    const opcode = c.expectStrOrId();
    const inner = c.balanced('{', '}');
    const ctx = new DecodeCtx(blocks);
    const ann = parseAnnotations(new Cursor(inner), ctx);
    ann.id = bid;
    buildBlock(ctx, opcode, ann, undefined, undefined, undefined, undefined, undefined, bid);
  }

  function parseOpaque(c, blocks) {
    c.expectAt('opaque');
    c.expectPunct('{');
    while (!c.atPunct('}')) {
      if (c.atEnd()) throw new SclError('unterminated @opaque');
      c.expectAt('raw');
      const bid = c.expectStr();
      blocks[bid] = c.parseJsonValue();
    }
    c.expectPunct('}');
  }

  function decodeBlocks(source) {
    const c = new Cursor(tokenize(source));
    const blocks = {};
    while (!c.atEnd()) {
      if (c.atAt('chain')) parseChain(c, blocks);
      else if (c.atAt('ledger')) {
        c.next(); c.expectPunct('{');
        while (!c.atPunct('}')) {
          if (c.atEnd()) throw new SclError('unterminated @ledger');
          parseLedgerBlock(c, blocks);
        }
        c.expectPunct('}');
      } else if (c.atAt('opaque')) parseOpaque(c, blocks);
      else throw new SclError('unexpected block item at line ' + (c.peek() ? c.peek().line : 0));
    }
    return blocks;
  }
  SCL.decodeBlocks = decodeBlocks;

  // -------------------------------------------------------------------------
  // Block encoder
  // -------------------------------------------------------------------------

  class EncodeCtx {
    constructor(blocks) { this.blocks = blocks; this.seen = new Set(); }
    canInline(bid) {
      if (!has(this.blocks, bid) || this.seen.has(bid)) return false;
      const b = this.blocks[bid];
      if (b.next !== undefined && b.next !== null || b.topLevel || has(b, 'x') || has(b, 'y')) return false;
      for (const [k, v] of Object.entries(b.inputs || {})) if (isSubstackInput(k, v)) return false;
      return true;
    }
  }

  function annCommon(bid, b, expectedParent, expectedNext, chain, inline, chainHead) {
    const nul = v => v === undefined ? null : v;
    const eq = (a, c) => canonEq(nul(a), nul(c));
    const ann = [`@id(${tokenStr(bid)})`];
    if (!chainHead) {
      if (has(b, 'x') && has(b, 'y')) ann.push(`@pos(${jlit(b.x)}, ${jlit(b.y)})`);
      if (has(b, 'topLevel')) ann.push(b.topLevel ? '@top' : '@nottop');
    }
    if (has(b, 'shadow')) ann.push(b.shadow ? '@shadow' : '@noshadow');
    const parent = nul(b.parent);
    if (has(b, 'parent') && parent === null) ann.push('@parent(null)');
    else if (!eq(parent, expectedParent)) ann.push(`@parent(${jlit(parent)})`);
    const nxt = nul(b.next);
    if (chain) {
      if (has(b, 'next') && nxt === null && nul(expectedNext) === null) ann.push('@next(null)');
      else if (!eq(nxt, expectedNext) && nxt !== null) ann.push(`@next(${jlit(nxt)})`);
    } else {
      if (has(b, 'next') && nxt === null) ann.push('@next(null)');
      else if (nxt !== null) ann.push(`@next(${jlit(nxt)})`);
    }
    if (has(b, 'mutation')) ann.push(`@mut(${jlit(b.mutation)})`);
    const extra = {};
    for (const [k, v] of Object.entries(b)) if (!STANDARD_KEYS.has(k)) extra[k] = v;
    if (Object.keys(extra).length) ann.push(`@extra(${jlit(extra)})`);
    return ann;
  }

  function renderField(arr) {
    if (isArr(arr) && arr.length === 2 && isStr(arr[0])) {
      const val = (identOk(arr[0]) && !isReserved(arr[0])) ? arr[0] : q(arr[0]);
      return arr[1] === null ? `[${val}]` : `[${val} @id(${q(arr[1])})]`;
    }
    return `[@field(${jlit(arr)})]`;
  }

  function renderInput(arr, litType, ctx, indent) {
    if (isArr(arr) && arr.length === 2 && numEq(arr[0], 1)) {
      const val = arr[1];
      if (isArr(val) && val.length === 2 && litType !== null && litType !== undefined && numEq(val[0], litType)) {
        const sugar = litSugar(val[1], litType);
        if (sugar !== null) return sugar;
      }
      if (isStr(val) && ctx.canInline(val)) return renderBlock(val, ctx, indent, true);
      if (isStr(val) && has(ctx.blocks, val)) return `@b${q(val)}`;
      return `@in(1, ${jlit(val)})`;
    }
    if (isArr(arr) && arr.length === 2 && numEq(arr[0], 2)) {
      return `@shadow(${renderInput([1, arr[1]], litType, ctx, indent)})`;
    }
    if (isArr(arr) && arr.length === 3 && numEq(arr[0], 3)) {
      const val = arr[1], shadow = arr[2];
      if (isStr(val) && ctx.canInline(val)) {
        return `${renderBlock(val, ctx, indent, true)} @shadow(@lit(${jlit(shadow)}))`;
      }
    }
    return arr.length >= 3
      ? `@in(${jlit(arr[0])}, ${jlit(arr[1])}, ${jlit(arr[2])})`
      : `@in(${jlit(arr[0])}, ${jlit(arr[1])})`;
  }

  function pickSpec(opcode, b, inline) {
    const spec = SPECS[opcode];
    if (!spec) return null;
    if (inline ? spec.kind === 'stmt' : spec.kind === 'expr') return null;
    const inputs = b.inputs || {}, fields = b.fields || {};
    let ok = true;
    for (const part of spec.parts) {
      if (part.t === 'In' && !has(inputs, part.name)) { ok = false; break; }
      if (part.t === 'Fld' && !has(fields, part.name)) { ok = false; break; }
      if (part.t === 'Sub' && (inline || !isSubstackInput(part.name, inputs[part.name]))) { ok = false; break; }
    }
    return ok ? spec : null;
  }

  function renderBlock(bid, ctx, indent, inline, expectedParent, expectedNext, chain, chainHead) {
    const b = ctx.blocks[bid];
    ctx.seen.add(bid);
    const opcode = b.opcode;
    const inputs = b.inputs || {}, fields = b.fields || {};
    const spec = pickSpec(opcode, b, inline);
    const pad = '  '.repeat(indent);
    const consumedIn = new Set(), consumedFld = new Set();
    const partsOut = [], substacksOut = [];
    let restParts = [];

    if (spec !== null) {
      partsOut.push(spec.keyword);
      const firstSub = spec.parts.findIndex(p => p.t === 'Sub');
      const end = firstSub < 0 ? spec.parts.length : firstSub;
      const inlineParts = spec.parts.slice(0, end);
      restParts = spec.parts.slice(end);
      for (const part of restParts) {
        if (part.t !== 'Sub') continue;
        const arr = inputs[part.name];
        if (isArr(arr) && arr.length >= 2 && isStr(arr[1]) && !ctx.seen.has(arr[1])) consumedIn.add(part.name);
      }
      let pendingLit = null;
      for (const part of inlineParts) {
        if (part.t === 'Lit') {
          if (pendingLit !== null) partsOut.push(pendingLit);
          pendingLit = part.text;
          continue;
        }
        if (pendingLit !== null) { partsOut.push(pendingLit); pendingLit = null; }
        if (part.t === 'In') {
          consumedIn.add(part.name);
          partsOut.push(`(${renderInput(inputs[part.name], part.litType, ctx, indent)})`);
        } else if (part.t === 'Fld') {
          consumedFld.add(part.name);
          partsOut.push(renderField(fields[part.name]));
        }
      }
      if (pendingLit !== null) partsOut.push(pendingLit);
    } else {
      partsOut.push(`@op ${q(opcode)}`);
    }

    const ann = annCommon(bid, b, expectedParent, expectedNext, chain, inline, chainHead);
    const genericSubkeys = [];
    for (const key of sortedKeys(inputs)) {
      const arr = inputs[key];
      if (consumedIn.has(key)) continue;
      if (!inline && isSubstackInput(key, arr) && !ctx.seen.has(arr[1])) {
        consumedIn.add(key);
        genericSubkeys.push(key);
        substacksOut.push([null, renderChain(arr[1], ctx, indent + 1, bid)]);
      } else {
        ann.push(`@input(${q(key)}, ${exactInputTerm(arr)})`);
      }
    }
    if (genericSubkeys.length) ann.push(`@subkeys(${jlit(genericSubkeys)})`);
    const subNames = new Set([
      ...restParts.filter(p => p.t === 'Sub').map(p => p.name),
      ...genericSubkeys,
    ]);
    for (const key of sorted([...subNames].filter(k => consumedIn.has(k)))) {
      const arr = inputs[key];
      if (!numEq(arr[0], 1)) ann.push(`@subflag(${q(key)}, ${jlit(arr[0])})`);
      if (arr.length >= 3) ann.push(`@subshadow(${q(key)}, ${jlit(arr[2])})`);
    }
    for (const key of sortedKeys(fields)) {
      if (!consumedFld.has(key)) ann.push(`@field(${q(key)}, ${jlit(fields[key])})`);
    }

    const head = (inline ? '' : pad) + partsOut.concat(ann).join(' ');
    if ((substacksOut.length || restParts.some(p => p.t === 'Sub')) && inline) {
      throw new SclError('inline block with substacks');
    }
    const lines = [head];
    let pendingLit = null;
    for (let idx = 0; idx < restParts.length; idx++) {
      const part = restParts[idx];
      if (part.t === 'Lit') {
        if (restParts.slice(idx + 1).some(p => p.t === 'Sub' && consumedIn.has(p.name))) pendingLit = part.text;
      } else if (part.t === 'Sub') {
        if (!consumedIn.has(part.name)) continue;
        if (pendingLit !== null) { lines.push(pad + pendingLit); pendingLit = null; }
        lines.push(renderChain(inputs[part.name][1], ctx, indent + 1, bid));
      }
    }
    for (const [, body] of substacksOut) lines.push(body);
    return lines.join('\n');
  }

  function exactInputTerm(arr) {
    return arr.length >= 3
      ? `@in(${jlit(arr[0])}, ${jlit(arr[1])}, ${jlit(arr[2])})`
      : `@in(${jlit(arr[0])}, ${jlit(arr[1])})`;
  }

  function renderChain(start, ctx, indent, expectedParent, headerHasFlags) {
    const pad = '  '.repeat(indent);
    const lines = [pad + '{'];
    let cur = start, prev = null;
    while (cur !== null && cur !== undefined && has(ctx.blocks, cur) && !ctx.seen.has(cur)) {
      const nxt = ctx.blocks[cur].next;
      let expNext = null, follow = null;
      if (isStr(nxt) && has(ctx.blocks, nxt) && !ctx.seen.has(nxt) && nxt !== cur) {
        expNext = nxt; follow = nxt;
      }
      const expParent = prev === null ? expectedParent : prev;
      lines.push(renderBlock(cur, ctx, indent + 1, false, expParent, expNext, true,
                             Boolean(headerHasFlags) && prev === null));
      prev = cur; cur = follow;
    }
    lines.push(pad + '}');
    return lines.join('\n');
  }

  function renderLedgerBlock(bid, b, indent) {
    const pad = '  '.repeat(indent);
    const body = annCommon(bid, b, undefined, undefined, false, false);
    for (const key of sortedKeys(b.inputs || {})) body.push(`@input(${q(key)}, ${exactInputTerm(b.inputs[key])})`);
    for (const key of sortedKeys(b.fields || {})) body.push(`@field(${q(key)}, ${jlit(b.fields[key])})`);
    return [`${pad}@block ${tokenStr(bid)} ${q(b.opcode)} {`,
            `${pad}  ` + body.join(' '),
            `${pad}}`].join('\n');
  }

  function renderOpaque(opaque, indent) {
    const pad = '  '.repeat(indent);
    const lines = [pad + '@opaque {'];
    for (const bid of sortedKeys(opaque)) lines.push(`${pad}  @raw ${q(bid)} ${jlit(opaque[bid])}`);
    lines.push(pad + '}');
    return lines.join('\n');
  }

  function encodeBlocks(blocks, indent = 0) {
    const normal = {}, opaque = {};
    for (const [k, v] of Object.entries(blocks)) {
      if (isObj(v)) normal[k] = v; else opaque[k] = v;
    }
    const suffix = Object.keys(opaque).length ? '\n' + renderOpaque(opaque, indent) : '';
    let body = encodeBlocksHighLevel(normal, indent) + suffix;
    try {
      if (canonEq(decodeBlocks(body), blocks)) return body;
    } catch (e) {
      if (!(e instanceof SclError)) throw e;
    }
    body = encodeBlocksLedger(normal, indent) + suffix;
    if (!canonEq(decodeBlocks(body), blocks)) throw new SclError('internal error: ledger encoding failed round-trip verification');
    return body;
  }
  SCL.encodeBlocks = encodeBlocks;

  function encodeBlocksHighLevel(blocks, indent) {
    const ctx = new EncodeCtx(blocks);
    const lines = [];
    const inBlocks = bid => has(blocks, bid);
    let roots = sortedKeys(blocks).filter(bid => blocks[bid].topLevel === true || !inBlocks(blocks[bid].parent));
    const rootSet = new Set(roots);
    roots = roots.concat(sortedKeys(blocks).filter(bid => !rootSet.has(bid)));

    for (const root of roots) {
      if (ctx.seen.has(root)) continue;
      const b = blocks[root];
      const chainAnn = [];
      if (has(b, 'x') && has(b, 'y')) chainAnn.push(`@pos(${jlit(b.x)}, ${jlit(b.y)})`);
      if (has(b, 'topLevel')) chainAnn.push(b.topLevel ? '@top' : '@nottop');
      lines.push('  '.repeat(indent) + `@chain ${tokenStr(root)} ` + chainAnn.join(' ') + ' {');
      let cur = root, prev = null;
      while (cur !== null && cur !== undefined && has(blocks, cur) && !ctx.seen.has(cur)) {
        const nxt = blocks[cur].next;
        let expNext = null, follow = null;
        if (isStr(nxt) && has(blocks, nxt) && !ctx.seen.has(nxt) && nxt !== cur) {
          expNext = nxt; follow = nxt;
        }
        const expParent = prev === null ? undefined : prev;
        lines.push(renderBlock(cur, ctx, indent + 1, false, expParent, expNext, true, false));
        prev = cur; cur = follow;
      }
      lines.push('  '.repeat(indent) + '}');
    }
    const leftover = sortedKeys(blocks).filter(bid => !ctx.seen.has(bid));
    if (leftover.length) {
      lines.push('  '.repeat(indent) + '@ledger {');
      for (const bid of leftover) lines.push(renderLedgerBlock(bid, blocks[bid], indent + 1));
      lines.push('  '.repeat(indent) + '}');
    }
    return lines.join('\n');
  }
  SCL.encodeBlocksHighLevel = encodeBlocksHighLevel;

  function encodeBlocksLedger(blocks, indent) {
    const lines = ['  '.repeat(indent) + '@ledger {'];
    for (const bid of sortedKeys(blocks)) lines.push(renderLedgerBlock(bid, blocks[bid], indent + 1));
    lines.push('  '.repeat(indent) + '}');
    return lines.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
