/* Minimal zero-dependency ZIP reader/writer using CompressionStream/DecompressionStream
 * ('deflate-raw'), with STORE fallback for writing. Works in modern browsers & Node 20+.
 */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};
  const { utf8Encode, utf8Decode, SclError, codePointCompare } = SCL;

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new SclError('This browser does not support deflate-raw decompression');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const ab = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(ab);
  }
  async function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const ab = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(ab);
  }

  /** Returns Map<string, Uint8Array>. Verifies CRC-32 for every member. */
  async function readZip(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new SclError('valid ZIP archive not found');
    const count = dv.getUint16(eocd + 10, true);
    let cdOff = dv.getUint32(eocd + 16, true);
    const out = new Map();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(cdOff, true) !== 0x02014b50) throw new SclError('corrupt ZIP central directory');
      const method = dv.getUint16(cdOff + 10, true);
      const crc = dv.getUint32(cdOff + 16, true);
      const compSize = dv.getUint32(cdOff + 20, true);
      const nameLen = dv.getUint16(cdOff + 28, true);
      const extraLen = dv.getUint16(cdOff + 30, true);
      const commentLen = dv.getUint16(cdOff + 32, true);
      const localOff = dv.getUint32(cdOff + 42, true);
      const name = utf8Decode(bytes.subarray(cdOff + 46, cdOff + 46 + nameLen));
      cdOff += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      if (dv.getUint32(localOff, true) !== 0x04034b50) throw new SclError('corrupt ZIP local header');
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const comp = bytes.subarray(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = comp.slice();
      else if (method === 8) data = await inflateRaw(comp);
      else throw new SclError('unsupported ZIP compression method: ' + method);
      if (crc32(data) !== crc) throw new SclError('CRC mismatch in ZIP entry: ' + name);
      out.set(name, data);
    }
    return out;
  }
  SCL.readZip = readZip;

  /** Returns Uint8Array of ZIP archive from Map<string, Uint8Array> (or plain object). */
  async function writeZip(files) {
    const entries = files instanceof Map ? [...files.entries()] : Object.entries(files);
    const ordered = [];
    if (files instanceof Map && files.has('project.json')) ordered.push(['project.json', files.get('project.json')]);
    else if (!(files instanceof Map) && Object.prototype.hasOwnProperty.call(files, 'project.json')) ordered.push(['project.json', files['project.json']]);
    for (const [name, data] of entries) {
      if (name === 'project.json') continue;
      ordered.push([name, data instanceof Uint8Array ? data : utf8Encode(String(data))]);
    }
    const chunks = [], central = [];
    let offset = 0;
    for (const [name, data] of ordered) {
      const nameBytes = utf8Encode(name);
      const compressed = await deflateRaw(data);
      const method = compressed === null ? 0 : 8;
      const payload = compressed === null ? data : compressed;
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(local.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 name
      ldv.setUint16(8, method, true);
      ldv.setUint16(10, 0, true); ldv.setUint16(12, 0x5421, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, payload.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      chunks.push(local, payload);

      const cd = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(cd.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, method, true);
      cdv.setUint16(12, 0, true); cdv.setUint16(14, 0x5421, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, payload.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true); cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true); cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);
      offset += local.length + payload.length;
    }
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, ordered.length, true);
    edv.setUint16(10, ordered.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    const total = offset + cdSize + eocd.length;
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    for (const c of central) { out.set(c, p); p += c.length; }
    out.set(eocd, p);
    return out;
  }
  SCL.writeZip = writeZip;

  /** High-level helpers: .sb3 <-> { project, extras } */
  SCL.readSb3 = async bytes => {
    const files = await readZip(bytes);
    if (!files.has('project.json')) throw new SclError('The .sb3 archive does not contain project.json');
    const projectBytes = files.get('project.json');
    const project = SCL.parseJson(utf8Decode(projectBytes));
    const extras = {};
    for (const [name, data] of files) if (name !== 'project.json') extras[name] = data;
    return { project, extras, projectJsonBytes: projectBytes.length };
  };
  SCL.writeSb3 = async (project, extras) => {
    const files = new Map();
    files.set('project.json', utf8Encode(SCL.canonical(project)));
    for (const name of Object.keys(extras || {}).sort(codePointCompare)) files.set(name, extras[name]);
    return writeZip(files);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
