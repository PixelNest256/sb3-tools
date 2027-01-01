/* SCL/1 client runtime -- canonical JSON, data URIs, MD5 / SHA-256.
 * Zero dependencies; runs in any browser (including file://) and Node.js.
 * Number tokens are kept as RawNum so canonical output matches Python's
 * json.dumps(sort_keys=True, ensure_ascii=False, separators=(',', ':'))
 * byte-for-byte, including `5.0` vs `5`.
 */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};

  class SclError extends Error {}
  SCL.SclError = SclError;

  class RawNum {
    constructor(raw) { this.raw = raw; }
  }
  SCL.RawNum = RawNum;

  const utf8 = new TextEncoder();
  const utf8dec = new TextDecoder('utf-8', { fatal: false });
  SCL.utf8Encode = s => utf8.encode(s);
  SCL.utf8Decode = b => utf8dec.decode(b);
  SCL.bytesToStr = b => {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, b.subarray(i, Math.min(i + 0x8000, b.length)));
    }
    return s;
  };
  SCL.strToBytes = s => {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  };

  function b64Encode(bytes) {
    const bin = SCL.bytesToStr(bytes);
    return btoa(bin);
  }
  function b64Decode(text) {
    const bin = atob(text.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  SCL.b64Encode = b64Encode;
  SCL.b64Decode = b64Decode;

  function percentDecodeBytes(text) {
    const out = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '%' && i + 2 < text.length && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
        out.push(parseInt(text.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        const cp = text.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        for (const b of utf8.encode(ch)) out.push(b);
        if (cp > 0xffff) i++;
      }
    }
    return new Uint8Array(out);
  }
  SCL.percentDecodeBytes = percentDecodeBytes;

  function decodeDataUri(uri) {
    if (typeof uri !== 'string' || !uri.startsWith('data:')) throw new Error('not a data URI');
    const comma = uri.indexOf(',');
    if (comma < 0) throw new Error('malformed data URI');
    const header = uri.slice(0, comma);
    const payload = uri.slice(comma + 1);
    const parts = header.slice(5).split(';').map(s => s.trim()).filter(Boolean);
    const mediaType = parts.length ? parts[0] : 'application/octet-stream';
    const encoding = parts.slice(1).includes('base64') ? 'base64' : 'uri';
    const bytes = encoding === 'base64' ? b64Decode(payload) : percentDecodeBytes(payload);
    return { bytes, encoding, mediaType, header: header + ',' };
  }
  SCL.decodeDataUri = decodeDataUri;

  /* Python float repr from JS shortest-round-trip digits. */
  function formatPyFloat(n) {
    let s = String(n);
    if (s === 'Infinity' || s === '-Infinity' || s === 'NaN') throw new Error('non-finite number');
    let neg = '';
    if (s[0] === '-') { neg = '-'; s = s.slice(1); }
    let mant = s, exp = 0;
    const e = s.search(/[eE]/);
    if (e >= 0) {
      mant = s.slice(0, e);
      exp = parseInt(s.slice(e + 1), 10);
    }
    const dot = mant.indexOf('.');
    if (dot >= 0) {
      exp += dot - 1;
      mant = mant.replace('.', '');
    } else {
      exp += mant.length - 1;
    }
    const beforeStrip = mant.length;
    mant = mant.replace(/^0+/, '');
    exp -= beforeStrip - mant.length;
    if (!mant) return '0.0';
    // Strip trailing zeros (shortest representation already, but be safe).
    mant = mant.replace(/0+$/, '') || '0';
    const digits = mant;
    if (exp >= 16 || exp < -4) {
      const lead = digits[0];
      const rest = digits.slice(1);
      const esign = exp < 0 ? '-' : '+';
      const eabs = String(Math.abs(exp)).padStart(2, '0');
      return neg + lead + (rest ? '.' + rest : '') + 'e' + esign + eabs;
    }
    if (exp >= 0) {
      const intDigits = digits.length > exp + 1 ? digits.slice(0, exp + 1) : digits.padEnd(exp + 1, '0');
      const frac = digits.length > exp + 1 ? digits.slice(exp + 1) : '';
      return neg + intDigits + (frac ? '.' + frac : '.0');
    }
    return neg + '0.' + '0'.repeat(-exp - 1) + digits;
  }
  SCL.formatPyFloat = formatPyFloat;
  SCL.RawNum = RawNum;

  function formatPyNumber(n) {
    if (typeof n === 'number') {
      if (!Number.isFinite(n)) throw new Error('non-finite number');
      if (Number.isInteger(n) && Math.abs(n) < 1e16) return String(n);
      return formatPyFloat(n);
    }
    return String(n);
  }
  SCL.formatPyNumber = formatPyNumber;

  /* Strict JSON parser preserving number tokens as RawNum. */
  function parseJson(text) {
    let i = 0;
    const n = text.length;
    function ws() { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i++; }
    function fail(msg) { throw new SclError(msg + ' at position ' + i); }
    function str() {
      if (text[i] !== '"') fail('expected string');
      const start = i++;
      while (i < n) {
        const ch = text[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '"') { i++; return JSON.parse(text.slice(start, i)); }
        if (ch.charCodeAt(0) < 0x20) fail('control character in string');
        i++;
      }
      fail('unterminated string');
    }
    function num() {
      const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i));
      if (!m) fail('expected number');
      const raw = m[0];
      i += raw.length;
      if (!/[.eE]/.test(raw)) return new RawNum(raw === '-0' ? '0' : raw);
      const val = Number(raw);
      if (!Number.isFinite(val)) fail('number out of range');
      const negZero = val === 0 && raw.startsWith('-') ? '-' : '';
      return new RawNum(negZero + formatPyFloat(val));
    }
    function value() {
      ws();
      if (i >= n) fail('unexpected end of JSON');
      const ch = text[i];
      if (ch === '"') return str();
      if (ch === '-' || (ch >= '0' && ch <= '9')) return num();
      if (text.startsWith('true', i)) { i += 4; return true; }
      if (text.startsWith('false', i)) { i += 5; return false; }
      if (text.startsWith('null', i)) { i += 4; return null; }
      if (ch === '[') {
        i++;
        const arr = [];
        ws();
        if (text[i] === ']') { i++; return arr; }
        while (true) {
          arr.push(value());
          ws();
          if (text[i] === ',') { i++; continue; }
          if (text[i] === ']') { i++; return arr; }
          fail('expected , or ]');
        }
      }
      if (ch === '{') {
        i++;
        const obj = {};
        ws();
        if (text[i] === '}') { i++; return obj; }
        while (true) {
          ws();
          const key = str();
          ws();
          if (text[i] !== ':') fail('expected :');
          i++;
          obj[key] = value();
          ws();
          if (text[i] === ',') { i++; continue; }
          if (text[i] === '}') { i++; return obj; }
          fail('expected , or }');
        }
      }
      fail('unexpected token');
    }
    const v = value();
    ws();
    if (i !== n) fail('extra data after JSON');
    return v;
  }
  SCL.parseJson = parseJson;

  function codePointCompare(a, b) {
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      const ca = a.codePointAt(i), cb = b.codePointAt(j);
      if (ca !== cb) return ca < cb ? -1 : 1;
      i += ca > 0xffff ? 2 : 1;
      j += cb > 0xffff ? 2 : 1;
    }
    return (a.length - i) === (b.length - j) ? 0 : ((a.length - i) < (b.length - j) ? -1 : 1);
  }
  SCL.codePointCompare = codePointCompare;

  function canonical(obj) {
    if (obj === null) return 'null';
    const t = typeof obj;
    if (t === 'boolean') return obj ? 'true' : 'false';
    if (t === 'number') return formatPyNumber(obj);
    if (obj instanceof RawNum) return obj.raw;
    if (t === 'string') return JSON.stringify(obj);
    if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
    if (t === 'object') {
      const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort(codePointCompare);
      return '{' + keys.map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
    }
    throw new SclError('cannot serialize value: ' + t);
  }
  SCL.canonical = canonical;
  SCL.jlit = canonical;
  SCL.canonEq = (a, b) => canonical(a) === canonical(b);
  SCL.q = s => JSON.stringify(String(s));

  const IDENT_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const RESERVED = new Set(['true', 'false', 'null']);
  SCL.tokenStr = s => (IDENT_OK.test(s) && !RESERVED.has(s)) ? s : SCL.q(s);
  SCL.identOk = s => IDENT_OK.test(s);
  SCL.isReserved = s => RESERVED.has(s);

  /* ---- Pure-JS MD5 (RFC 1321) ---- */
  function md5(bytes) {
    const K = new Uint32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
    const S = [7,12,17,22, 7,12,17,22, 7,12,17,22, 7,12,17,22,
               5,9,14,20, 5,9,14,20, 5,9,14,20, 5,9,14,20,
               4,11,16,23, 4,11,16,23, 4,11,16,23, 4,11,16,23,
               6,10,15,21, 6,10,15,21, 6,10,15,21, 6,10,15,21];
    const bitLen = bytes.length * 8;
    const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 8, bitLen >>> 0, true);
    dv.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const M = new Uint32Array(16);
    for (let off = 0; off < paddedLen; off += 64) {
      for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + K[i] + M[g]) >>> 0;
        A = D; D = C; C = B;
        B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = new Uint8Array(16);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, a0, true); odv.setUint32(4, b0, true);
    odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
    return Array.from(out, b => b.toString(16).padStart(2, '0')).join('');
  }
  SCL.md5 = md5;

  /* ---- Pure-JS SHA-256 (FIPS 180-4) ---- */
  const SHA_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  function sha256(bytes) {
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
                               0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
    dv.setUint32(paddedLen - 4, bitLen >>> 0, false);
    const W = new Uint32Array(64);
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i-15], 7) ^ rotr(W[i-15], 18) ^ (W[i-15] >>> 3);
        const s1 = rotr(W[i-2], 17) ^ rotr(W[i-2], 19) ^ (W[i-2] >>> 10);
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + SHA_K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
    return Array.from(out, b => b.toString(16).padStart(2, '0')).join('');
  }
  SCL.sha256 = sha256;

  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
