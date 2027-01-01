/* sclc/1: compression-optimized client-side Scratch format (port of scratch_hl/compact.py).
 * Container: b"SCLC\x01" + sha256(payload) + deflate_raw(payload)
 * Internal block/comment IDs are regenerated on restore; scratch-vm only uses
 * them as internal map keys referenced by parent/next/inputs/comments.blockId.
 */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};
  const { SclError, decodeDataUri, b64Encode, sha256, codePointCompare } = SCL;
  const MAGIC = [0x53, 0x43, 0x4c, 0x43, 0x01]; // "SCLC\1"
  const STANDARD_KEYS = new Set(['opcode', 'next', 'parent', 'inputs', 'fields', 'shadow',
                                 'topLevel', 'x', 'y', 'mutation']);

  const T_NULL = 0, T_FALSE = 1, T_TRUE = 2, T_INT = 3, T_FLOAT = 4, T_STR = 5, T_ARR = 6, T_OBJ = 7;
  const T_BLOCKS = 8, T_COMMENTS = 9, T_DATAURI = 10;

  const B_OPAQUE = 1 << 0, B_NEXT = 1 << 1, B_PARENT = 1 << 2, B_SHADOW = 1 << 3,
        B_TOPLEVEL = 1 << 4, B_X = 1 << 5, B_Y = 1 << 6, B_MUT = 1 << 7,
        B_EXTRA = 1 << 8, B_INPUTS = 1 << 9, B_FIELDS = 1 << 10;

  const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof SCL.RawNum);
  const isInt = v => (typeof v === 'number' && Number.isInteger(v)) || (v instanceof SCL.RawNum && !/[.eE]/.test(v.raw));
  const numVal = v => v instanceof SCL.RawNum ? Number(v.raw) : v;
  const toBig = v => v instanceof SCL.RawNum ? BigInt(v.raw) : BigInt(v);
  const sortedKeys = o => Object.keys(o).sort(codePointCompare);
  const base36 = n => {
    n = BigInt(n);
    if (n === 0n) return '0';
    let s = '';
    while (n > 0n) { s = DIGITS[Number(n % 36n)] + s; n /= 36n; }
    return s;
  };
  function idsFor(count, prefix) {
    const w = Math.max(4, base36(count - 1).length);
    const out = [];
    for (let i = 0; i < count; i++) out.push(prefix + base36(i).padStart(w, '0'));
    return out;
  }

  class Writer {
    constructor(dictionary) {
      this.buf = [];
      this.idx = new Map(dictionary.map((s, i) => [s, i]));
    }
    u8(v) { this.buf.push(v & 0xff); }
    varint(v) {
      v = toBig(v);
      if (v < 0n) throw new Error('negative varint');
      while (v >= 128n) {
        this.buf.push(Number((v & 127n) | 128n));
        v >>= 7n;
      }
      this.buf.push(Number(v));
    }
    zigzag(v) {
      v = toBig(v);
      this.varint(v >= 0n ? v * 2n : (-v) * 2n - 1n);
    }
    sref(s) {
      const i = this.idx.get(s);
      if (i === undefined) throw new SclError('string missing from dictionary: ' + s.slice(0, 60));
      this.varint(i);
    }
    f64(v) {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setFloat64(0, v, false);
      for (const b of bytes) this.buf.push(b);
    }
    raw(bytes) { for (const b of bytes) this.buf.push(b); }
    result() { return new Uint8Array(this.buf); }
  }

  class Reader {
    constructor(data, dict) {
      this.data = data;
      this.pos = 0;
      this.dict = dict || [];
    }
    u8() {
      if (this.pos >= this.data.length) throw new SclError('unexpected end of sclc payload');
      return this.data[this.pos++];
    }
    varint() {
      let v = 0n, shift = 0n;
      while (true) {
        const b = this.u8();
        v |= BigInt(b & 0x7f) << shift;
        if (!(b & 0x80)) return v;
        shift += 7n;
      }
    }
    varintNum() { return Number(this.varint()); }
    zigzag() {
      const u = this.varint();
      return (u >> 1n) ^ -(u & 1n);
    }
    sref() { return this.dict[Number(this.varint())]; }
    f64() {
      if (this.pos + 8 > this.data.length) throw new SclError('truncated float');
      const v = new DataView(this.data.buffer, this.data.byteOffset + this.pos, 8).getFloat64(0, false);
      this.pos += 8;
      return v;
    }
    raw(n) {
      if (this.pos + n > this.data.length) throw new SclError('truncated blob');
      const out = this.data.subarray(this.pos, this.pos + n);
      this.pos += n;
      return out;
    }
  }

  function collectStrings(project, extras) {
    const counts = new Map();
    const add = s => counts.set(s, (counts.get(s) || 0) + 1);
    const scanValue = v => {
      if (v === null || typeof v === 'boolean' || typeof v === 'number' || v instanceof SCL.RawNum) return;
      if (typeof v === 'string') {
        if (v.startsWith('data:')) {
          const comma = v.indexOf(',');
          add(v.slice(0, comma + 1));
          if (!v.slice(5, comma).split(';').includes('base64')) add(v.slice(comma + 1));
        } else add(v);
      } else if (Array.isArray(v)) {
        for (const x of v) scanValue(x);
      } else if (isObj(v)) {
        for (const [k, val] of Object.entries(v)) { add(k); scanValue(val); }
      }
    };
    const scanBlocks = blocks => {
      const keys = new Set(Object.keys(blocks));
      for (const v of Object.values(blocks)) {
        if (!isObj(v)) { scanValue(v); continue; }
        for (const [k, val] of Object.entries(v)) {
          if (k === 'parent' || k === 'next') {
            if (typeof val === 'string' && !keys.has(val)) add(val);
            continue;
          }
          add(k);
          if (k === 'inputs' && isObj(val)) {
            for (const [iname, arr] of Object.entries(val)) {
              add(iname);
              if (Array.isArray(arr)) {
                for (const elem of arr.slice(1)) {
                  if (typeof elem === 'string') { if (!keys.has(elem)) add(elem); }
                  else scanValue(elem);
                }
              }
            }
          } else if (k === 'fields' && isObj(val)) {
            for (const [fname, arr] of Object.entries(val)) { add(fname); scanValue(arr); }
          } else scanValue(val);
        }
      }
    };
    for (const [k, v] of Object.entries(project)) {
      if (k === 'targets') {
        add(k);
        for (const t of v) {
          const bkeys = new Set(Object.keys(t.blocks || {}));
          for (const [tk, tv] of Object.entries(t)) {
            if (tk === 'blocks') { add(tk); scanBlocks(tv); }
            else if (tk === 'comments') {
              add(tk);
              for (const c of Object.values(tv)) {
                for (const [ck, cv] of Object.entries(c)) {
                  if (ck === 'blockId') { if (typeof cv === 'string' && !bkeys.has(cv)) add(cv); }
                  else { add(ck); scanValue(cv); }
                }
              }
            } else { add(tk); scanValue(tv); }
          }
        }
      } else { add(k); scanValue(v); }
    }
    for (const name of Object.keys(extras || {})) add(name);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || codePointCompare(a[0], b[0]))
      .map(([s]) => s);
  }

  function encRef(w, ref, blockIndex) {
    if (ref === null || ref === undefined) w.varint(0);
    else if (blockIndex.has(ref)) w.varint(blockIndex.get(ref) + 1);
    else { w.varint(blockIndex.size + 1); w.sref(ref); }
  }
  function encNum(w, v) {
    if (typeof v === 'boolean') encVal(w, v);
    else if (isInt(v)) { w.u8(T_INT); w.zigzag(v instanceof SCL.RawNum ? v.raw : v); }
    else { w.u8(T_FLOAT); w.f64(numVal(v)); }
  }
  function encVal(w, v, ctx) {
    if (v === null || v === undefined) w.u8(T_NULL);
    else if (v === false) w.u8(T_FALSE);
    else if (v === true) w.u8(T_TRUE);
    else if (isInt(v)) { w.u8(T_INT); w.zigzag(v instanceof SCL.RawNum ? v.raw : v); }
    else if (typeof v === 'number' || v instanceof SCL.RawNum) { w.u8(T_FLOAT); w.f64(numVal(v)); }
    else if (typeof v === 'string') {
      if (v.startsWith('data:')) {
        const comma = v.indexOf(',');
        const header = v.slice(0, comma + 1), payload = v.slice(comma + 1);
        w.u8(T_DATAURI);
        w.sref(header);
        if (header.slice(5, -1).split(';').includes('base64')) {
          const { bytes } = decodeDataUri(v);
          w.u8(0); w.varint(bytes.length); w.raw(bytes);
        } else { w.u8(1); w.sref(payload); }
      } else { w.u8(T_STR); w.sref(v); }
    } else if (Array.isArray(v)) {
      w.u8(T_ARR); w.varint(v.length);
      for (const x of v) encVal(w, x, ctx);
    } else if (isObj(v)) {
      w.u8(T_OBJ);
      const keys = sortedKeys(v).filter(k => v[k] !== undefined);
      w.varint(keys.length);
      for (const k of keys) {
        w.sref(k);
        const val = v[k];
        if (k === 'blocks' && ctx && isObj(val)) { w.u8(T_BLOCKS); encBlocks(w, val, ctx); }
        else if (k === 'comments' && ctx && isObj(val)) { w.u8(T_COMMENTS); encComments(w, val, ctx); }
        else encVal(w, val, ctx);
      }
    } else throw new SclError('cannot encode value');
  }
  function encElem(w, elem, ctx) {
    if (typeof elem === 'string') { w.u8(0); encRef(w, elem, ctx.blocks); }
    else if (Array.isArray(elem) && elem.length === 2 && isInt(elem[0]) && typeof elem[1] === 'string') {
      w.u8(1); w.varint(elem[0]); w.sref(elem[1]);
    } else { w.u8(2); encVal(w, elem, ctx); }
  }
  function encBlocks(w, blocks, ctx) {
    const keys = sortedKeys(blocks);
    const blockIndex = new Map(keys.map((k, i) => [k, i]));
    ctx.blocks = blockIndex;
    w.varint(keys.length);
    for (const bid of keys) {
      const b = blocks[bid];
      if (!isObj(b)) { w.varint(B_OPAQUE); encVal(w, b, ctx); continue; }
      let flags = 0;
      for (const [key, bit] of [['next', B_NEXT], ['parent', B_PARENT], ['shadow', B_SHADOW],
                                ['topLevel', B_TOPLEVEL], ['x', B_X], ['y', B_Y],
                                ['mutation', B_MUT], ['inputs', B_INPUTS], ['fields', B_FIELDS]]) {
        if (Object.prototype.hasOwnProperty.call(b, key)) flags |= bit;
      }
      const extra = {};
      for (const [k, val] of Object.entries(b)) if (!STANDARD_KEYS.has(k)) extra[k] = val;
      if (Object.keys(extra).length) flags |= B_EXTRA;
      w.varint(flags);
      w.sref(b.opcode);
      if (flags & B_NEXT) encRef(w, b.next, blockIndex);
      if (flags & B_PARENT) encRef(w, b.parent, blockIndex);
      if (flags & B_SHADOW) w.u8(b.shadow ? 1 : 0);
      if (flags & B_TOPLEVEL) w.u8(b.topLevel ? 1 : 0);
      if (flags & B_X) encNum(w, b.x);
      if (flags & B_Y) encNum(w, b.y);
      if (flags & B_MUT) encVal(w, b.mutation, ctx);
      if (flags & B_INPUTS) {
        const ikeys = sortedKeys(b.inputs);
        w.varint(ikeys.length);
        for (const name of ikeys) {
          w.sref(name);
          const arr = b.inputs[name];
          w.varint(Array.isArray(arr) ? arr[0] : 0);
          w.varint(Array.isArray(arr) ? Math.max(0, arr.length - 1) : 0);
          if (Array.isArray(arr)) for (const elem of arr.slice(1)) encElem(w, elem, ctx);
        }
      }
      if (flags & B_FIELDS) {
        const fkeys = sortedKeys(b.fields);
        w.varint(fkeys.length);
        for (const name of fkeys) { w.sref(name); encVal(w, b.fields[name], ctx); }
      }
      if (flags & B_EXTRA) encVal(w, extra, ctx);
    }
  }
  function encComments(w, comments, ctx) {
    const keys = sortedKeys(comments);
    const blockIndex = ctx.blocks || new Map();
    w.varint(keys.length);
    for (const cid of keys) {
      const c = comments[cid];
      if (!Object.prototype.hasOwnProperty.call(c, 'blockId')) w.varint(0);
      else if (c.blockId === null) w.varint(1);
      else if (blockIndex.has(c.blockId)) w.varint(blockIndex.get(c.blockId) + 2);
      else { w.varint(blockIndex.size + 2); w.sref(c.blockId); }
      const rest = {};
      for (const [k, val] of Object.entries(c)) if (k !== 'blockId') rest[k] = val;
      const rkeys = sortedKeys(rest);
      w.varint(rkeys.length);
      for (const k of rkeys) { w.sref(k); encVal(w, rest[k], ctx); }
    }
  }

  /** Encode to *uncompressed* sclc/1 payload (used for cross-language byte parity). */
  function encodeCompactPayload(project, extras) {
    if (!isObj(project) || !Array.isArray(project.targets)) throw new SclError('not a Scratch project.json');
    extras = extras || {};
    const dict = collectStrings(project, extras);
    const w = new Writer(dict);
    w.varint(dict.length);
    for (const s of dict) { const b = SCL.utf8Encode(s); w.varint(b.length); w.raw(b); }
    w.u8(T_OBJ);
    w.varint(Object.keys(project).length);
    for (const k of sortedKeys(project)) {
      w.sref(k);
      if (k === 'targets') {
        w.u8(T_ARR); w.varint(project.targets.length);
        for (const t of project.targets) encVal(w, t, {});
      } else encVal(w, project[k], null);
    }
    const enames = sortedKeys(extras);
    w.varint(enames.length);
    for (const name of enames) { w.sref(name); w.varint(extras[name].length); w.raw(extras[name]); }
    return w.result();
  }

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const wr = ds.writable.getWriter();
    wr.write(bytes).catch(() => {});
    wr.close().catch(() => {});
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }
  async function deflateRaw(bytes) {
    const cs = new CompressionStream('deflate-raw');
    const wr = cs.writable.getWriter();
    wr.write(bytes).catch(() => {});
    wr.close().catch(() => {});
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }

  /** Encode to a compressed sclc/1 file (Uint8Array). */
  async function encodeCompact(project, extras) {
    const payload = encodeCompactPayload(project, extras);
    const comp = await deflateRaw(payload);
    const out = new Uint8Array(MAGIC.length + 32 + comp.length);
    out.set(MAGIC, 0);
    for (let i = 0; i < 32; i++) out[MAGIC.length + i] = parseInt(sha256(payload).slice(i * 2, i * 2 + 2), 16);
    out.set(comp, MAGIC.length + 32);
    return out;
  }

  function decRef(r, ids, ctx) {
    const v = r.varint();
    if (v === 0n) return null;
    if (v === BigInt(ids.length + 1)) return r.sref();
    return ids[Number(v) - 1];
  }
  function pyFloatStr(f) {
    return (f === 0 && 1 / f === -Infinity) ? '-0.0' : SCL.formatPyFloat(f);
  }
  function decNum(r) {
    const tag = r.u8();
    if (tag === T_INT) return new SCL.RawNum(String(r.zigzag()));
    if (tag === T_FLOAT) return new SCL.RawNum(pyFloatStr(r.f64()));
    throw new SclError('expected number tag');
  }
  function decSub(r, tag, ctx) {
    if (tag === T_DATAURI) {
      const header = r.sref(), kind = r.u8();
      const payload = kind === 0 ? b64Encode(r.raw(r.varintNum())) : r.sref();
      return header + payload;
    }
    if (tag === T_BLOCKS) return decBlocks(r, ctx);
    if (tag === T_COMMENTS) return decComments(r, ctx);
    throw new SclError('unexpected sclc tag ' + tag);
  }
  function decVal(r, ctx) {
    const tag = r.u8();
    if (tag === T_NULL) return null;
    if (tag === T_FALSE) return false;
    if (tag === T_TRUE) return true;
    if (tag === T_INT) return new SCL.RawNum(String(r.zigzag()));
    if (tag === T_FLOAT) return new SCL.RawNum(pyFloatStr(r.f64()));
    if (tag === T_STR) return r.sref();
    if (tag === T_ARR) {
      const n = r.varintNum(), out = [];
      for (let i = 0; i < n; i++) out.push(decVal(r, ctx));
      return out;
    }
    if (tag === T_OBJ) {
      const n = r.varintNum(), out = {};
      for (let i = 0; i < n; i++) {
        const k = r.sref();
        const sub = r.data[r.pos];
        if (sub === T_BLOCKS) { r.pos++; out[k] = decBlocks(r, ctx); }
        else if (sub === T_COMMENTS) { r.pos++; out[k] = decComments(r, ctx); }
        else out[k] = decVal(r, ctx);
      }
      return out;
    }
    return decSub(r, tag, ctx);
  }
  function decElem(r, ids, ctx) {
    const tag = r.u8();
    if (tag === 0) return decRef(r, ids, ctx);
    if (tag === 1) return [r.varintNum(), r.sref()];
    if (tag === 2) return decVal(r, ctx);
    throw new SclError('bad input element tag');
  }
  function decBlocks(r, ctx) {
    const n = r.varintNum();
    const ids = idsFor(n, 'b');
    ctx.ids = ids;
    const blocks = {};
    for (const bid of ids) {
      const flags = r.varintNum();
      if (flags & B_OPAQUE) { blocks[bid] = decVal(r, ctx); continue; }
      const b = { opcode: r.sref() };
      if (flags & B_NEXT) b.next = decRef(r, ids, ctx);
      if (flags & B_PARENT) b.parent = decRef(r, ids, ctx);
      if (flags & B_SHADOW) b.shadow = Boolean(r.u8());
      if (flags & B_TOPLEVEL) b.topLevel = Boolean(r.u8());
      if (flags & B_X) b.x = decNum(r);
      if (flags & B_Y) b.y = decNum(r);
      if (flags & B_MUT) b.mutation = decVal(r, ctx);
      if (flags & B_INPUTS) {
        const inputs = {}, cnt = r.varintNum();
        for (let i = 0; i < cnt; i++) {
          const name = r.sref(), flag = r.varintNum(), elen = r.varintNum();
          const arr = [flag];
          for (let j = 0; j < elen; j++) arr.push(decElem(r, ids, ctx));
          inputs[name] = arr;
        }
        b.inputs = inputs;
      }
      if (flags & B_FIELDS) {
        const fields = {}, cnt = r.varintNum();
        for (let i = 0; i < cnt; i++) { const name = r.sref(); fields[name] = decVal(r, ctx); }
        b.fields = fields;
      }
      if (flags & B_EXTRA) Object.assign(b, decVal(r, ctx));
      blocks[bid] = b;
    }
    return blocks;
  }
  function decComments(r, ctx) {
    const ids = ctx.ids || [];
    const n = r.varintNum(), cids = idsFor(n, 'c');
    const out = {};
    for (const cid of cids) {
      const bref = r.varintNum();
      const c = {};
      if (bref === 1) c.blockId = null;
      else if (bref === ids.length + 2) c.blockId = r.sref();
      else if (bref >= 2) c.blockId = ids[bref - 2];
      const cnt = r.varintNum();
      for (let i = 0; i < cnt; i++) { const k = r.sref(); c[k] = decVal(r, ctx); }
      out[cid] = c;
    }
    return out;
  }

  /** Decode an *uncompressed* sclc/1 payload (used for cross-language byte parity). */
  function decodeCompactPayload(payload) {
    const r = new Reader(payload);
    const n = r.varintNum();
    r.dict = [];
    for (let i = 0; i < n; i++) r.dict.push(SCL.utf8Decode(r.raw(r.varintNum())));
    const project = decVal(r, {});
    const extraCount = r.varintNum();
    const extras = {};
    for (let i = 0; i < extraCount; i++) extras[r.sref()] = r.raw(r.varintNum()).slice();
    if (r.pos !== payload.length) throw new SclError('trailing bytes in sclc/1 payload');
    return { project, extras };
  }

  /** Decode a compressed sclc/1 file (Uint8Array). */
  async function decodeCompact(data) {
    if (data.length < 37 || !MAGIC.every((b, i) => data[i] === b)) throw new SclError('not a sclc/1 archive');
    let expected = '';
    for (let i = 0; i < 32; i++) expected += data[5 + i].toString(16).padStart(2, '0');
    const payload = await inflateRaw(data.subarray(37));
    if (sha256(payload) !== expected) throw new SclError('sclc/1 checksum mismatch');
    return decodeCompactPayload(payload);
  }

  /** Replace internal block/comment IDs with positional markers for strict
   * behavior-equivalence checks (all non-ID data compared canonically). */
  function normalizeBlockIds(project) {
    const out = SCL.parseJson(SCL.canonical(project));
    for (const t of out.targets || []) {
      const blocks = t.blocks || {};
      const bkeys = sortedKeys(blocks);
      const bmap = new Map(bkeys.map((k, i) => [k, '#' + i]));
      const cmap = new Map(sortedKeys(t.comments || {}).map((k, i) => [k, '@c' + i]));
      const nb = {};
      for (const bid of bkeys) {
        const b = blocks[bid];
        if (!isObj(b)) { nb[bmap.get(bid)] = b; continue; }
        if (typeof b.parent === 'string' && bmap.has(b.parent)) b.parent = bmap.get(b.parent);
        if (typeof b.next === 'string' && bmap.has(b.next)) b.next = bmap.get(b.next);
        for (const arr of Object.values(b.inputs || {})) {
          if (Array.isArray(arr)) {
            for (const i of [1, 2]) if (arr.length > i && typeof arr[i] === 'string' && bmap.has(arr[i])) arr[i] = bmap.get(arr[i]);
          }
        }
        nb[bmap.get(bid)] = b;
      }
      t.blocks = nb;
      const nc = {};
      for (const cid of sortedKeys(t.comments || {})) {
        const c = t.comments[cid];
        nc[cmap.get(cid)] = { ...c, blockId: (bmap.has(c.blockId) ? bmap.get(c.blockId) : c.blockId) };
      }
      t.comments = nc;
    }
    return out;
  }
  SCL.normalizeBlockIds = normalizeBlockIds;
  SCL.encodeCompactPayload = encodeCompactPayload;
  SCL.decodeCompactPayload = decodeCompactPayload;
  SCL.encodeCompact = encodeCompact;
  SCL.decodeCompact = decodeCompact;
  SCL.SCLC_MAGIC = new Uint8Array(MAGIC);
  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
