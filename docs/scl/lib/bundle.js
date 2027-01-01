/* SCL bundle writer/reader over an in-memory file map (path -> Uint8Array).
 * Port of scratch_hl/bundle.py -- no filesystem or server required.
 */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};
  const {
    SclError, splitProject, joinProject, decodeDataUri,
    utf8Encode, utf8Decode, b64Encode, md5, sha256, codePointCompare,
  } = SCL;

  const BUNDLE_FORMAT = 'scl-bundle/1';
  const SAFE_NAME = /[^A-Za-z0-9_.-]/g;
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof SCL.RawNum);
  const sorted = (arr, cmp = codePointCompare) => arr.slice().sort(cmp);

  function dumpJson(obj) {
    return utf8Encode(canonicalPretty(obj) + '\n');
  }
  function canonicalPretty(obj) {
    if (obj === null) return 'null';
    const t = typeof obj;
    if (t === 'boolean') return obj ? 'true' : 'false';
    if (t === 'number') return SCL.formatPyNumber(obj);
    if (obj instanceof SCL.RawNum) return obj.raw;
    if (t === 'string') return JSON.stringify(obj);
    if (Array.isArray(obj)) {
      if (!obj.length) return '[]';
      return '[\n' + obj.map(v => '  ' + canonicalPretty(v).replace(/\n/g, '\n  ')).join(',\n') + '\n]';
    }
    if (t === 'object') {
      const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort(codePointCompare);
      if (!keys.length) return '{}';
      return '{\n' + keys.map(k => '  ' + JSON.stringify(k) + ': ' + canonicalPretty(obj[k]).replace(/\n/g, '\n  ')).join(',\n') + '\n}';
    }
    throw new SclError('cannot serialize value: ' + t);
  }

  // Python: ext = "." + media_type.split("/", 1)[-1].split(";", 1)[0].replace(...)
  function assetFilename(ref, raw, mediaType) {
    const md5ext = ref.md5ext;
    if (typeof md5ext === 'string' && md5ext) {
      const name = md5ext.replace(SAFE_NAME, '_');
      if (!name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..') return name;
    }
    const subtype = mediaType.includes('/') ? mediaType.split('/').slice(1).join('/') : mediaType;
    const ext = '.' + subtype.split(';', 1)[0].replace('+xml', '').replace('x-wav', 'wav');
    return md5(raw) + ext.replace(SAFE_NAME, '_');
  }

  function safeSb3Name(name) {
    const base = name.split('/').pop();
    let safe = base;
    if (!safe || safe !== name || safe === '.' || safe === '..') {
      safe = sha256(utf8Encode(name)) + '_' + base.replace(SAFE_NAME, '_');
    }
    return safe;
  }

  /** Returns Map<string, Uint8Array> of bundle files. */
  function writeBundle(project, sb3Extras) {
    const files = new Map();
    const [sclText, sidecars] = splitProject(project);
    files.set('project.scl', utf8Encode(sclText));
    files.set('state/targets.json', dumpJson(sidecars.state));
    files.set('state/variables.json', dumpJson(sidecars.variables));
    files.set('state/lists.json', dumpJson(sidecars.lists));
    if (hasKey(sidecars, 'monitors')) files.set('state/monitors.json', dumpJson(sidecars.monitors));

    const assets = sidecars.assets;
    const assetFiles = assets.assetFiles || (assets.assetFiles = {});
    for (const key of sorted(Object.keys(assets.assetRefs))) {
      const ref = assets.assetRefs[key];
      const dataUri = ref.data;
      const { bytes: raw, encoding, mediaType, header } = decodeDataUri(dataUri);
      const fname = assetFilename(ref, raw, mediaType);
      files.set('assets/' + fname, raw);
      const entry = { file: 'assets/' + fname, encoding, dataUriHeader: header };
      const payload = dataUri.slice(dataUri.indexOf(',') + 1);
      if (encoding !== 'base64' || payload !== b64Encode(raw)) entry.verbatimData = dataUri;
      assets.assetRefs[key] = entry;
      assetFiles[fname] = {
        dataFormat: ref.dataFormat === undefined ? null : ref.dataFormat,
        md5ext: ref.md5ext === undefined ? null : ref.md5ext,
        encoding, bytes: raw.length,
      };
    }
    files.set('assets/assets.json', dumpJson(assets));

    const sb3Names = [];
    if (sb3Extras) {
      for (const name of sorted(Object.keys(sb3Extras))) {
        const safe = safeSb3Name(name);
        files.set('sb3_entries/' + safe, sb3Extras[name]);
        sb3Names.push(name);
      }
    }
    const hashes = {};
    for (const path of sorted([...files.keys()])) {
      hashes[path] = sha256(files.get(path));
    }
    files.set('manifest.json', dumpJson({ format: BUNDLE_FORMAT, sb3Entries: sb3Names, files: hashes }));
    return files;
  }
  SCL.writeBundle = writeBundle;

  function hasKey(o, k) { return isObj(o) && Object.prototype.hasOwnProperty.call(o, k); }

  /** Verify manifest checksums and reconstruct project + sb3 extras. */
  function readBundle(files, verifyChecksums = true) {
    if (!files.has('project.scl')) throw new SclError('missing project.scl in bundle');
    let manifest = null;
    if (files.has('manifest.json')) {
      manifest = SCL.parseJson(utf8Decode(files.get('manifest.json')));
      if (verifyChecksums) {
        for (const [rel, digest] of Object.entries(manifest.files || {})) {
          if (!files.has(rel)) throw new SclError('missing bundle file: ' + rel);
          if (sha256(files.get(rel)) !== digest) throw new SclError('checksum mismatch for bundle file: ' + rel);
        }
      }
    }
    const loadJsonFile = path => {
      if (!files.has(path)) throw new SclError('missing bundle file: ' + path);
      return SCL.parseJson(utf8Decode(files.get(path)));
    };
    const sidecars = {
      state: loadJsonFile('state/targets.json'),
      variables: loadJsonFile('state/variables.json'),
      lists: loadJsonFile('state/lists.json'),
      assets: loadJsonFile('assets/assets.json'),
    };
    if (files.has('state/monitors.json')) sidecars.monitors = loadJsonFile('state/monitors.json');
    const assets = sidecars.assets;
    for (const [key, entry] of Object.entries(assets.assetRefs || {})) {
      let dataUri;
      if (hasKey(entry, 'verbatimData')) dataUri = entry.verbatimData;
      else {
        if (!files.has(entry.file)) throw new SclError('missing asset file: ' + entry.file);
        dataUri = entry.dataUriHeader + b64Encode(files.get(entry.file));
      }
      const [idx, kind, itemIdx] = key.split(':');
      assets.targets[Number(idx)][kind][Number(itemIdx)].data = dataUri;
    }
    const project = joinProject(utf8Decode(files.get('project.scl')), sidecars);
    const extras = {};
    if (manifest) {
      for (const name of manifest.sb3Entries || []) {
        const safe = safeSb3Name(name);
        if (!files.has('sb3_entries/' + safe)) throw new SclError('missing sb3 entry: ' + name);
        extras[name] = files.get('sb3_entries/' + safe);
      }
    }
    return { project, extras, manifest };
  }
  SCL.readBundle = readBundle;
  SCL.BUNDLE_FORMAT = BUNDLE_FORMAT;
  SCL.dumpJson = dumpJson;

  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
