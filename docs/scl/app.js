/* SB3 SCL Converter — page controller.
 *
 * Wraps the zero-dependency SCL/1 client runtime in docs/scl/lib/ with the
 * SB3 Tools layout: local .sb3 / project.json or public Scratch projects in,
 * readable SCL bundle or compact sclc/1 out, and lossless restore with
 * checksum + canonical JSON verification.
 */
(function () {
  "use strict";

  var SCL = window.SCL;
  var SB3Remote = window.SB3Remote;
  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";
  var THEME_KEY = "sb3-scl-theme-v1";
  var JSZIP_URL = LANG === "ja" ? "../jszip.min.js" : "jszip.min.js";
  var CHUNK = 1200;

  var STRINGS = {
    en: {
      ready: "Ready",
      reading: "Reading {name}…",
      fetching: "Loading project…",
      converting: "Converting inside the browser…",
      verifying: "Verifying round trip…",
      packing: "Building ZIP…",
      restoring: "Verifying checksums and restoring…",
      complete: "Complete",
      failed: "Failed",
      idleNoteSplit: "Choose a project to convert it to SCL.",
      idleNoteJoin: "Choose an SCL bundle, .sclc, or extracted folder to restore it.",
      idleNoteAbout: "All conversion and verification run in your browser.",
      statusExact: "Exact match",
      statusRestored: "Restored",
      statusError: "Error",
      statusReady: "—",
      badFile: "Choose an .sb3 or project.json file.",
      badJoinFile: "Choose an SCL bundle ZIP, .sclc archive, or extracted bundle folder.",
      emptyFile: "That file is empty. Choose a Scratch project.",
      badProject: "Could not read project.json: {error}",
      badBundle: "Could not read the SCL bundle: {error}",
      roundtripFail: "Round-trip verification failed.",
      compactRoundtripFail: "Compressed round-trip verification failed.",
      joinCompactFail: "Re-compression verification failed.",
      joinStructureFail: "Structural re-verification failed.",
      fetchInvalidId: "Enter a Scratch project ID (digits) or a project URL.",
      copy: "Copy",
      copied: "Copied",
      copyFailed: "Copy failed",
      save: "Save",
      showMore: "Show more",
      linesInfo: "{shown} / {total} lines",
      noPreview: "Select a file on the left to inspect it.",
      imageAsset: "Decoded image asset · {size}",
      audioAsset: "Decoded audio asset · {size}",
      binaryAsset: "Binary asset: {path} ({size}). Use Save to download it.",
      compactAssetTitle: "sclc/1 compressed archive",
      compactAssetDesc: "Shared string dictionary + binary block records + a single DEFLATE stream. Internal block and comment IDs are removed and short sequential IDs are regenerated on restore. Save this file and load it in the SCL → Scratch tab.",
      verifyCompactDetail: "The restored project matches the original canonical JSON after normalizing internal block/comment IDs. SHA-256 check passed. Archive: {orig} → {out} ({pct}%, {ratioText}). Project data: project.json {json} → {dataLabel} {data} ({dataPct}%, {dataRatioText}).",
      verifyBundleDetail: "Split → restore project.json matches as canonical JSON. manifest.json SHA-256 check passed; SCL {scl} / bundle {bundle}. Archive: {orig} → {out} ({pct}%, {ratioText}). Project data: project.json {json} → {dataLabel} {data} ({dataPct}%, {dataRatioText}).",
      extrasIncluded: "Includes {n} original .sb3 media/extra entries so the restored .sb3 is complete.",
      dataCompact: "sclc/1 (project only)",
      dataReadable: "SCL + JSON",
      labelProjectJson: "project.json",
      labelCompressedData: "compressed data",
      labelDataRatio: "data ratio",
      ratioSmaller: "{factor}× smaller",
      ratioLarger: "{factor}× larger",
      ratioSame: "about the same size",
      verifyJoinTitle: "Restored — checksum and structure verified (OK)",
      verifyJoinDetail: "{prefix} Behavior-equivalent canonical JSON exact match: ✓. Output: {file} ({size}).",
      joinPrefixCompact: "sclc/1 SHA-256 check passed.",
      joinPrefixBundle: "manifest.json SHA-256 check passed.",
      statTargets: "Targets",
      statBlocks: "Blocks",
      statVariables: "Variables",
      statLists: "Lists ({n} items)",
      statAssets: "Assets",
      statExtensions: "Extensions",
      statJson: "Source JSON",
      downloadCompact: "Download project.sclc",
      downloadBundle: "Download bundle ZIP",
      downloadScl: "Download project.scl",
      downloadJoinedSb3: "Download rebuilt.sb3",
      downloadJoinedJson: "Download project.json",
      tabSplitResult: "Split result",
      tabJoinResult: "Restore result",
      stepReadingFile: "Reading {name}…",
      stepRemote: "Loading Scratch project…",
      stepParsing: "Reading project data…",
      stepDone: "Complete",
    },
    ja: {
      ready: "準備完了",
      reading: "{name} を読み込んでいます…",
      fetching: "プロジェクトを読み込んでいます…",
      converting: "ブラウザ内で変換しています…",
      verifying: "ラウンドトリップを検証しています…",
      packing: "ZIP を作成しています…",
      restoring: "チェックサムを検証して復元しています…",
      complete: "完了",
      failed: "失敗",
      idleNoteSplit: "プロジェクトを選ぶと SCL に変換できます。",
      idleNoteJoin: "SCL バンドル・.sclc・展開済みフォルダを選ぶと復元できます。",
      idleNoteAbout: "変換と検証はすべてブラウザ内で実行されます。",
      statusExact: "完全一致",
      statusRestored: "復元完了",
      statusError: "エラー",
      statusReady: "—",
      badFile: ".sb3 または project.json を選んでください。",
      badJoinFile: "SCL バンドル ZIP・.sclc・展開済みバンドルフォルダを選んでください。",
      emptyFile: "ファイルが空です。Scratch プロジェクトを選んでください。",
      badProject: "project.json を読み込めませんでした: {error}",
      badBundle: "SCL バンドルを読み込めませんでした: {error}",
      roundtripFail: "ラウンドトリップ検証に失敗しました。",
      compactRoundtripFail: "圧縮ラウンドトリップ検証に失敗しました。",
      joinCompactFail: "再圧縮検証に失敗しました。",
      joinStructureFail: "構造再検証に失敗しました。",
      fetchInvalidId: "Scratch のプロジェクト ID（数字）またはプロジェクト URL を入力してください。",
      copy: "コピー",
      copied: "コピー済み",
      copyFailed: "コピー失敗",
      save: "保存",
      showMore: "さらに表示",
      linesInfo: "{shown} / {total} 行",
      noPreview: "左のファイル一覧からファイルを選ぶと内容を表示します。",
      imageAsset: "デコード済み画像資産 · {size}",
      audioAsset: "デコード済み音声資産 · {size}",
      binaryAsset: "バイナリ資産: {path}（{size}）。「保存」からダウンロードできます。",
      compactAssetTitle: "sclc/1 圧縮アーカイブ",
      compactAssetDesc: "共有文字列辞書 + バイナリブロック記録 + 単一 DEFLATE ストリーム。内部ブロック ID・コメント ID は除去され、復元時に短い連番 ID が再生成されます。保存して「SCL → Scratch」タブに読み込んでください。",
      verifyCompactDetail: "sclc/1 から復元したプロジェクトは、内部ブロック／コメント ID を正規化した正規化 JSON が元と完全一致しました。SHA-256 検証通過。アーカイブ: {orig} → {out}（{pct}%、{ratioText}）。プロジェクトデータ: project.json {json} → {dataLabel} {data}（{dataPct}%、{dataRatioText}）。",
      verifyBundleDetail: "分解 → 復元後の project.json が正規化 JSON で完全一致しました。manifest.json の SHA-256 検証通過。SCL {scl} / バンドル {bundle}。アーカイブ: {orig} → {out}（{pct}%、{ratioText}）。プロジェクトデータ: project.json {json} → {dataLabel} {data}（{dataPct}%、{dataRatioText}）。",
      extrasIncluded: "元の .sb3 のメディア／追加エントリ {n} 件を、復元後の .sb3 を完全にするため出力に含めています。",
      dataCompact: "sclc/1（project のみ）",
      dataReadable: "SCL + JSON",
      labelProjectJson: "project.json",
      labelCompressedData: "圧縮データ",
      labelDataRatio: "データ比率",
      ratioSmaller: "{factor} 倍圧縮",
      ratioLarger: "{factor} 倍に増加",
      ratioSame: "ほぼ同じサイズ",
      verifyJoinTitle: "復元完了：チェックサムと構造を検証しました（OK）",
      verifyJoinDetail: "{prefix} 動作等価の正規化 JSON 完全一致：✓。出力：{file}（{size}）。",
      joinPrefixCompact: "sclc/1 の SHA-256 検証に通過しました。",
      joinPrefixBundle: "manifest.json の SHA-256 検証に通過しました。",
      statTargets: "ターゲット",
      statBlocks: "ブロック",
      statVariables: "変数",
      statLists: "リスト（{n} 項目）",
      statAssets: "アセット",
      statExtensions: "拡張",
      statJson: "元 JSON",
      downloadCompact: "project.sclc をダウンロード",
      downloadBundle: "バンドル ZIP をダウンロード",
      downloadScl: "project.scl をダウンロード",
      downloadJoinedSb3: "復元した .sb3 をダウンロード",
      downloadJoinedJson: "project.json をダウンロード",
      tabSplitResult: "分解結果",
      tabJoinResult: "復元結果",
      stepReadingFile: "{name} を読み込んでいます…",
      stepRemote: "Scratch プロジェクトを読み込んでいます…",
      stepParsing: "プロジェクトデータを読み取っています…",
      stepDone: "完了",
    }
  };

  var L = STRINGS[LANG];

  function $(id) { return document.getElementById(id); }
  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (_, key) {
      return values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : "";
    });
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c];
    });
  }
  function fmtSize(n) {
    var value = Number(n) || 0;
    var units = ["B", "KB", "MB", "GB"];
    for (var i = 0; i < units.length; i++) {
      if (Math.abs(value) < 1024 || i === units.length - 1) {
        return (i === 0 ? Math.round(value) : value.toFixed(1)) + " " + units[i];
      }
      value /= 1024;
    }
    return Math.round(value) + " B";
  }
  function nextTick() { return new Promise(function (resolve) { setTimeout(resolve, 30); }); }
  function setPhase(text) { $("phaseLabel").textContent = text; }
  function showInputError(message) {
    var el = $("inputError");
    if (el) { el.textContent = message || ""; el.hidden = !message; }
  }
  function showJoinInputError(message) {
    var el = $("joinError");
    if (el) { el.textContent = message || ""; el.hidden = !message; }
  }
  function setStatus(text, note, tag) {
    $("statusValue").textContent = text;
    if (note != null) $("statusNote").textContent = note;
    var tagEl = $("statusTag");
    if (tag) { tagEl.hidden = false; tagEl.textContent = tag; }
    else { tagEl.hidden = true; tagEl.textContent = ""; }
  }
  function errorText(error) {
    if (!error) return String(error);
    return error.message ? error.message : String(error);
  }

  function radioValue(name, fallback) {
    var els = document.querySelectorAll('input[name="' + name + '"]');
    for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
    return fallback;
  }
  function ratioPhrase(ratio) {
    if (!(ratio > 0)) return "—";
    var factor = 1 / ratio;
    if (factor >= 1.05) return fmt(L.ratioSmaller, { factor: factor.toFixed(1) });
    if (factor <= 0.95) return fmt(L.ratioLarger, { factor: factor.toFixed(1) });
    return L.ratioSame;
  }
  function getSplitMode() { return radioValue("splitMode", "compact"); }
  function getJoinFormat() { return radioValue("joinFormat", "sb3"); }

  var state = {
    activeTab: "split",
    split: {
      project: null,
      extras: null,
      projectJsonBytes: 0,
      inputBytes: 0,
      inputLabel: "—",
      result: null,
      resultUrls: [],
      busy: false,
      runId: 0,
    },
    join: {
      base: null,
      result: null,
      resultUrls: [],
      inputLabel: "—",
      inputBytes: 0,
      busy: false,
      runId: 0,
      pendingFormatRun: 0,
    },
    viewer: {
      files: null,
      path: null,
      text: "",
      lines: [],
      shown: 0,
      urls: [],
      currentFileUrl: null,
    },
  };

  function revokeList(list) {
    for (var i = 0; i < list.length; i++) {
      try { URL.revokeObjectURL(list[i]); } catch (_) {}
    }
    list.length = 0;
  }
  function resetResultUrls(bucket) {
    revokeList(bucket.resultUrls);
  }
  function makeResultUrl(bucket, blob) {
    var url = URL.createObjectURL(blob);
    bucket.resultUrls.push(url);
    return url;
  }

  // ---------------------------------------------------------------- viewer

  function revokeViewerUrls() {
    revokeList(state.viewer.urls);
    state.viewer.currentFileUrl = null;
  }
  function makeViewerUrl(blob) {
    var url = URL.createObjectURL(blob);
    state.viewer.urls.push(url);
    return url;
  }
  function mimeOf(path) {
    if (/\.svg$/i.test(path)) return "image/svg+xml";
    if (/\.png$/i.test(path)) return "image/png";
    if (/\.gif$/i.test(path)) return "image/gif";
    if (/\.jpe?g$/i.test(path)) return "image/jpeg";
    if (/\.wav$/i.test(path)) return "audio/wav";
    if (/\.mp3$/i.test(path)) return "audio/mpeg";
    if (/\.ogg$/i.test(path)) return "audio/ogg";
    if (/\.(scl|json|txt|md)$/i.test(path)) return "text/plain;charset=utf-8";
    return "application/octet-stream";
  }
  function iconFor(path) {
    if (/\.sclc$/i.test(path)) return "SCLC";
    if (/\.scl$/i.test(path)) return "SCL";
    if (/\.json$/i.test(path)) return "JSON";
    if (/\.svg$/i.test(path)) return "SVG";
    if (/\.(png|jpe?g|gif)$/i.test(path)) return "IMG";
    if (/\.(wav|mp3|ogg)$/i.test(path)) return "AUD";
    return "BIN";
  }
  function highlight(text, isJson) {
    var src = esc(text);
    var re = isJson
      ? /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g
      : /(\/\/[^\n]*)|(@[A-Za-z_]+)|("(?:\\.|[^"\\])*")|\b(when_flag_clicked|when_i_receive|when_key_pressed|when_started_as_clone|when_clicked|when_stage_clicked|if|else|repeat|repeat_until|forever|while|wait|wait_until|set|change|move|say|say_for_secs|broadcast|broadcast_and_wait|define|call|add|sub|mul|div|gt|lt|eq|and|or|not|join|var|list|item|arg|arg_bool|until|stop|play|hide|show|create_clone_of|stage|sprite|true|false|null)\b|(-?\d+(?:\.\d+)?)|([{}()[\]])/g;
    var out = "";
    var last = 0;
    var m;
    while ((m = re.exec(src)) !== null) {
      out += src.slice(last, m.index);
      if (isJson) {
        if (m[1] && m[2]) out += '<span class="tok-key">' + m[1] + "</span>" + m[2];
        else if (m[1]) out += '<span class="tok-str">' + m[1] + "</span>";
        else if (m[3]) out += '<span class="tok-kw">' + m[3] + "</span>";
        else out += '<span class="tok-num">' + m[4] + "</span>";
      } else {
        var cls = m[1] ? "tok-cmt" : m[2] ? "tok-at" : m[3] ? "tok-str" : m[4] ? "tok-kw" : m[5] ? "tok-num" : "tok-p";
        out += '<span class="' + cls + '">' + m[0] + "</span>";
      }
      last = re.lastIndex;
    }
    return out + src.slice(last);
  }
  function renderMore() {
    var v = state.viewer;
    var end = Math.min(v.shown + CHUNK, v.lines.length);
    var html = "";
    var isJson = /\.json$/i.test(v.path || "");
    for (var i = v.shown; i < end; i++) {
      html += '<span class="ln">' + (i + 1) + "</span>" + highlight(v.lines[i], isJson) + "\n";
    }
    var pre = $("code");
    if (pre) pre.insertAdjacentHTML("beforeend", html);
    v.shown = end;
    var moreBtn = $("btnMore");
    var moreInfo = $("moreInfo");
    if (moreBtn) moreBtn.hidden = v.shown >= v.lines.length;
    if (moreInfo) moreInfo.textContent = fmt(L.linesInfo, { shown: v.shown.toLocaleString(), total: v.lines.length.toLocaleString() });
  }
  function renderText(text, path) {
    var v = state.viewer;
    v.text = text;
    v.lines = text.split("\n");
    v.shown = 0;
    $("viewerBody").innerHTML =
      '<pre id="code" class="scl-code" tabindex="0"></pre>' +
      '<div class="scl-more" id="moreBox"><span class="scl-more-info" id="moreInfo"></span>' +
      '<button type="button" class="btn-line scl-mini-btn" id="btnMore">' + esc(L.showMore) + "</button></div>";
    $("btnMore").addEventListener("click", renderMore);
    $("moreBox").hidden = v.lines.length <= CHUNK;
    renderMore();
  }
  function selectFile(path) {
    var v = state.viewer;
    if (!v.files || !v.files.has(path)) return;
    v.path = path;
    var items = document.querySelectorAll(".scl-fitem");
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle("active", items[i].getAttribute("data-path") === path);
    }
    var size = v.files.get(path).length;
    $("viewName").textContent = path + "  (" + fmtSize(size) + ")";
    if (v.currentFileUrl) { URL.revokeObjectURL(v.currentFileUrl); v.currentFileUrl = null; }
    var url = makeViewerUrl(new Blob([v.files.get(path)], { type: mimeOf(path) }));
    v.currentFileUrl = url;
    $("dlCurrent").href = url;
    $("dlCurrent").download = path.split("/").pop();
    var isText = /\.(scl|json|txt|md)$/i.test(path);
    $("btnCopy").hidden = !isText;
    var body = $("viewerBody");
    if (isText) {
      renderText(SCL.utf8Decode(v.files.get(path)), path);
    } else if (/\.(svg|png|jpe?g|gif)$/i.test(path)) {
      v.text = "";
      body.innerHTML = '<div class="scl-asset-preview"><img src="' + url + '" alt="' + esc(path) + '">' +
        '<span class="scl-asset-caption">' + esc(fmt(L.imageAsset, { size: fmtSize(size) })) + "</span></div>";
    } else if (/\.(wav|mp3|ogg)$/i.test(path)) {
      v.text = "";
      body.innerHTML = '<div class="scl-asset-preview"><audio controls src="' + url + '"></audio>' +
        '<span class="scl-asset-caption">' + esc(fmt(L.audioAsset, { size: fmtSize(size) })) + "</span></div>";
    } else if (/\.sclc$/i.test(path)) {
      v.text = "";
      body.innerHTML = '<div class="scl-empty"><strong>' + esc(L.compactAssetTitle) + "</strong> (" + esc(fmtSize(size)) + ")<br>" +
        esc(L.compactAssetDesc) + "</div>";
    } else {
      v.text = "";
      body.innerHTML = '<div class="scl-empty">' + esc(fmt(L.binaryAsset, { path: path, size: fmtSize(size) })) + "</div>";
    }
  }
  function renderFileList(files, initialPath) {
    var list = $("filelist");
    var paths = Array.from(files.keys()).sort(SCL.codePointCompare);
    list.innerHTML = paths.map(function (path) {
      var size = files.get(path).length;
      return '<button type="button" class="scl-fitem" data-path="' + esc(path) + '">' +
        '<span class="ic">' + esc(iconFor(path)) + "</span>" +
        '<span class="fname">' + esc(path) + "</span>" +
        '<span class="sz">' + esc(fmtSize(size)) + "</span></button>";
    }).join("");
    var items = list.querySelectorAll(".scl-fitem");
    for (var i = 0; i < items.length; i++) {
      items[i].addEventListener("click", function () {
        selectFile(this.getAttribute("data-path"));
      });
    }
    $("fileCount").textContent = "(" + files.size + ")";
    if (initialPath && files.has(initialPath)) selectFile(initialPath);
  }

  // ------------------------------------------------------------- readout

  function statsOf(project) {
    var targets = project.targets || [];
    var blocks = 0, variables = 0, lists = 0, listItems = 0, assets = 0;
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i] || {};
      blocks += Object.keys(t.blocks || {}).length;
      variables += Object.keys(t.variables || {}).length;
      var lvals = Object.values(t.lists || {});
      for (var j = 0; j < lvals.length; j++) {
        lists++;
        if (Array.isArray(lvals[j])) listItems += Math.max(0, lvals[j].length - 1);
      }
      assets += (t.costumes || []).length + (t.sounds || []).length;
    }
    return {
      targets: targets.length,
      blocks: blocks,
      variables: variables,
      lists: lists,
      listItems: listItems,
      assets: assets,
      extensions: project.extensions || [],
      projectJsonBytes: SCL.utf8Encode(SCL.canonical(project)).length,
    };
  }
  function renderStats(el, s) {
    var items = [
      [s.targets, L.statTargets],
      [s.blocks, L.statBlocks],
      [s.variables, L.statVariables],
      [s.lists, fmt(L.statLists, { n: s.listItems })],
      [s.assets, L.statAssets],
      [s.extensions.length, L.statExtensions],
      [fmtSize(s.projectJsonBytes), L.statJson],
    ];
    el.innerHTML = items.map(function (item) {
      return '<div class="scl-stat"><div class="n">' + esc(item[0]) + '</div><div class="l">' + esc(item[1]) + "</div></div>";
    }).join("");
  }
  function verifyCard(el, ok, title, detail) {
    el.innerHTML = '<div class="scl-verify ' + (ok ? "ok" : "bad") + '">' +
      '<span class="scl-verify-icon" aria-hidden="true">' + (ok ? "✓" : "!") + "</span>" +
      '<div><strong>' + esc(title) + "</strong><p>" + esc(detail) + "</p></div></div>";
  }
  function setStatFields(s) {
    $("targetValue").textContent = s ? String(s.targets) : "—";
    $("blockValue").textContent = s ? String(s.blocks) : "—";
    $("assetValue").textContent = s ? String(s.assets) : "—";
    $("extValue").textContent = s ? String(s.extensions.length) : "—";
  }
  function applySideDownload(label, url, fileName) {
    var link = $("sideDownload");
    if (label && url) {
      link.hidden = false;
      link.textContent = label;
      link.href = url;
      link.download = fileName;
    } else {
      link.hidden = true;
      link.removeAttribute("href");
      link.removeAttribute("download");
      link.textContent = "Download";
    }
  }
  function refreshReadout() {
    var tab = state.activeTab;
    $("readoutTitle") && ($("readoutTitle").textContent = tab === "join" ? L.tabJoinResult : tab === "split" ? (LANG === "ja" ? "SCL 変換" : "SCL Converter") : (LANG === "ja" ? "SCL 変換" : "SCL Converter"));
    if (tab === "split" && state.split.result) {
      var r = state.split.result;
      var s = statsOf(r.project);
      $("fileLabel").textContent = LANG === "ja" ? "入力" : "input";
      $("outLabel").textContent = LANG === "ja" ? "出力" : "output";
      $("fileValue").textContent = r.inputLabel;
      $("outValue").textContent = fmtSize(r.outBytes);
      var pct = r.ratio * 100;
      $("ratioValue").textContent = pct.toFixed(1) + "% · " + ratioPhrase(r.ratio);
      $("formatValue").textContent = r.badge;
      $("badgeFormat").textContent = r.badge;
      $("jsonValue").textContent = fmtSize(r.projectJsonBytes);
      $("dataLabel").textContent = r.dataLabel;
      $("dataValue").textContent = fmtSize(r.dataBytes);
      var dataPct = r.dataRatio * 100;
      $("dataRatioValue").textContent = dataPct.toFixed(1) + "% · " + ratioPhrase(r.dataRatio);
      $("dataCompare").hidden = false;
      setStatFields(s);
      setStatus(L.statusExact, r.shortNote || r.detail, "OK");
      setPhase(L.complete);
      applySideDownload(r.primaryLabel, r.downloadUrl, r.downloadName);
      return;
    }
    if (tab === "join" && state.join.result) {
      var jr = state.join.result;
      var js = statsOf(jr.project);
      $("fileLabel").textContent = LANG === "ja" ? "入力" : "input";
      $("outLabel").textContent = LANG === "ja" ? "出力" : "output";
      $("fileValue").textContent = state.join.inputLabel;
      $("outValue").textContent = fmtSize(jr.blob.size);
      $("ratioValue").textContent = "—";
      $("formatValue").textContent = jr.format === "json" ? "project.json" : ".sb3";
      $("badgeFormat").textContent = jr.format === "json" ? "JSON" : "SB3";
      $("dataCompare").hidden = true;
      setStatFields(js);
      setStatus(L.statusRestored, jr.detail, "OK");
      setPhase(L.complete);
      applySideDownload(jr.format === "json" ? L.downloadJoinedJson : L.downloadJoinedSb3, jr.url, jr.fileName);
      return;
    }
    setStatFields(null);
    $("fileLabel").textContent = LANG === "ja" ? "入力" : "input";
    $("outLabel").textContent = LANG === "ja" ? "出力" : "output";
    $("fileValue").textContent = tab === "split" && state.split.project ? state.split.inputLabel : "—";
    $("outValue").textContent = "—";
    $("ratioValue").textContent = "—";
    $("formatValue").textContent = tab === "join" ? ".sb3" : (getSplitMode() === "readable" ? "scl/1" : "sclc/1");
    $("badgeFormat").textContent = getSplitMode() === "readable" ? "scl/1" : "sclc/1";
    $("dataCompare").hidden = true;
    setStatus(L.statusReady, tab === "join" ? L.idleNoteJoin : tab === "about" ? L.idleNoteAbout : L.idleNoteSplit, null);
    setPhase(L.ready);
    applySideDownload(null, null, "");
  }

  // --------------------------------------------------------------- split

  function setSplitBusy(on) {
    state.split.busy = on;
    $("fetchBtn").disabled = on;
    $("btnSample").disabled = on;
    $("modeCompact").disabled = on;
    $("modeReadable").disabled = on;
    $("dropSplit").classList.toggle("is-busy", on);
  }
  function resetSplitReport() {
    state.split.result = null;
    resetResultUrls(state.split);
    revokeViewerUrls();
    state.viewer.files = null;
    state.viewer.path = null;
    state.viewer.text = "";
    $("splitReport").hidden = true;
    $("splitStats").innerHTML = "";
    $("filelist").innerHTML = "";
    $("viewerBody").innerHTML = "";
    $("dlZip").hidden = true;
    $("dlScl").hidden = true;
    $("dlZip").removeAttribute("href");
    $("dlScl").removeAttribute("href");
    $("viewName").textContent = "project.scl";
    showInputError("");
    if (state.activeTab === "split") refreshReadout();
  }
  function showSplitError(message) {
    setPhase(L.failed);
    showInputError(message);
    if (state.activeTab === "split") {
      $("statusValue").textContent = L.statusError;
      $("statusNote").textContent = message;
      var tag = $("statusTag");
      tag.hidden = false; tag.textContent = "ERROR";
    }
  }
  async function parseProjectFile(file) {
    var bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length) throw new Error(L.emptyFile);
    var name = (file.name || "").toLowerCase();
    var isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (isZip || /\.sb3$/i.test(name)) {
      return await SCL.readSb3(bytes);
    }
    try {
      return { project: SCL.parseJson(SCL.utf8Decode(bytes).replace(/^\uFEFF/, "")), extras: {}, projectJsonBytes: bytes.length };
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: errorText(error) }));
    }
  }
  function setInputFileLabel(name, size) {
    $("fileName").textContent = name;
    $("fileSize").textContent = size;
    $("fileRow").hidden = false;
  }
  async function showSplitResult(project, extras, originalBytes, mode, payload) {
    resetSplitReport();
    var inputLabel = state.split.inputLabel;
    var s = statsOf(project);
    var extrasCount = extras ? Object.keys(extras).length : 0;
    var extrasNote = extrasCount ? " " + fmt(L.extrasIncluded, { n: extrasCount }) : "";
    var projectJsonBytes = state.split.projectJsonBytes || SCL.utf8Encode(SCL.canonical(project)).length;
    s.projectJsonBytes = projectJsonBytes;
    if (mode === "compact") {
      var sclcBytes = payload;
      var files = new Map([["project.sclc", sclcBytes]]);
      var ratio = sclcBytes.length / Math.max(1, originalBytes);
      var pct = ratio * 100;
      var dataLabel = L.dataCompact;
      var dataBytes = sclcBytes.length;
      if (extrasCount) {
        try { dataBytes = (await SCL.encodeCompact(project, {})).length; } catch (_) {}
      }
      var dataRatio = dataBytes / Math.max(1, projectJsonBytes);
      var dataPct = dataRatio * 100;
      var detail = fmt(L.verifyCompactDetail, {
        orig: fmtSize(originalBytes),
        out: fmtSize(sclcBytes.length),
        pct: pct.toFixed(1),
        ratioText: ratioPhrase(ratio),
        json: fmtSize(projectJsonBytes),
        dataLabel: dataLabel,
        data: fmtSize(dataBytes),
        dataPct: dataPct.toFixed(1),
        dataRatioText: ratioPhrase(dataRatio),
      }) + extrasNote;
      var blob = new Blob([sclcBytes], { type: "application/octet-stream" });
      var url = makeResultUrl(state.split, blob);
      var result = {
        mode: "compact",
        project: project,
        extras: extras,
        files: files,
        outBytes: sclcBytes.length,
        ratio: ratio,
        projectJsonBytes: projectJsonBytes,
        dataBytes: dataBytes,
        dataLabel: dataLabel,
        dataRatio: dataRatio,
        badge: "sclc/1",
        inputLabel: inputLabel,
        detail: detail,
        shortNote: detail,
        downloadBlob: blob,
        downloadName: "project.sclc",
        downloadUrl: url,
        primaryLabel: L.downloadCompact,
      };
      state.split.result = result;
      renderStats($("splitStats"), s);
      $("fileCount").textContent = "(1)";
      $("filelist").innerHTML = '<button type="button" class="scl-fitem active" data-path="project.sclc">' +
        '<span class="ic">SCLC</span><span class="fname">project.sclc</span><span class="sz">' +
        esc(fmtSize(sclcBytes.length)) + "</span></button>";
      $("filelist").querySelector(".scl-fitem").addEventListener("click", function () { selectFile("project.sclc"); });
      state.viewer.files = files;
      state.viewer.path = null;
      $("dlScl").hidden = true;
      $("dlZip").hidden = false;
      $("dlZip").textContent = L.downloadCompact;
      $("dlZip").href = url;
      $("dlZip").download = "project.sclc";
      $("splitReport").hidden = false;
      selectFile("project.sclc");
    } else {
      var bundleFiles = payload.files;
      var zipBytes = payload.zipBytes;
      var bRatio = zipBytes.length / Math.max(1, originalBytes);
      var bPct = bRatio * 100;
      var bDataLabel = L.dataReadable;
      var bDataBytes = 0;
      bundleFiles.forEach(function (buf, name) {
        if (name === "project.scl" || name === "manifest.json" || name === "assets/assets.json" ||
            name.indexOf("state/") === 0) {
          bDataBytes += buf.length;
        }
      });
      var bDataRatio = bDataBytes / Math.max(1, projectJsonBytes);
      var bDataPct = bDataRatio * 100;
      var bDetail = fmt(L.verifyBundleDetail, {
        scl: SCL.FORMAT,
        bundle: SCL.BUNDLE_FORMAT,
        orig: fmtSize(originalBytes),
        out: fmtSize(zipBytes.length),
        pct: bPct.toFixed(1),
        ratioText: ratioPhrase(bRatio),
        json: fmtSize(projectJsonBytes),
        dataLabel: bDataLabel,
        data: fmtSize(bDataBytes),
        dataPct: bDataPct.toFixed(1),
        dataRatioText: ratioPhrase(bDataRatio),
      }) + extrasNote;
      var zipBlob = new Blob([zipBytes], { type: "application/zip" });
      var zipUrl = makeResultUrl(state.split, zipBlob);
      var sclBlob = new Blob([bundleFiles.get("project.scl")], { type: "text/plain;charset=utf-8" });
      var sclUrl = makeResultUrl(state.split, sclBlob);
      var bResult = {
        mode: "readable",
        project: project,
        extras: extras,
        files: bundleFiles,
        outBytes: zipBytes.length,
        ratio: bRatio,
        projectJsonBytes: projectJsonBytes,
        dataBytes: bDataBytes,
        dataLabel: bDataLabel,
        dataRatio: bDataRatio,
        badge: SCL.FORMAT,
        inputLabel: inputLabel,
        detail: bDetail,
        shortNote: bDetail,
        downloadBlob: zipBlob,
        downloadName: "scl-bundle.zip",
        downloadUrl: zipUrl,
        sclUrl: sclUrl,
        primaryLabel: L.downloadBundle,
      };
      state.split.result = bResult;
      renderStats($("splitStats"), s);
      state.viewer.files = bundleFiles;
      state.viewer.path = null;
      renderFileList(bundleFiles, "project.scl");
      $("dlZip").hidden = false;
      $("dlZip").textContent = L.downloadBundle;
      $("dlZip").href = zipUrl;
      $("dlZip").download = "scl-bundle.zip";
      $("dlScl").hidden = false;
      $("dlScl").textContent = L.downloadScl;
      $("dlScl").href = sclUrl;
      $("dlScl").download = "project.scl";
      $("splitReport").hidden = false;
    }
    if (state.activeTab === "split") refreshReadout();
  }
  async function convertSplit(project, extras, originalBytes, myRun) {
    var mode = getSplitMode();
    setPhase(L.converting);
    await nextTick();
    if (myRun !== state.split.runId) return;
    if (mode === "compact") {
      var data = await SCL.encodeCompact(project, extras);
      if (myRun !== state.split.runId) return;
      setPhase(L.verifying);
      var restored = await SCL.decodeCompact(data);
      if (myRun !== state.split.runId) return;
      var exact = SCL.canonEq(SCL.normalizeBlockIds(restored.project), SCL.normalizeBlockIds(project));
      if (!exact) throw new Error(L.compactRoundtripFail);
      await showSplitResult(project, extras, originalBytes, "compact", data);
    } else {
      var files = SCL.writeBundle(project, extras);
      var check = SCL.readBundle(files, true);
      if (!SCL.canonEq(check.project, project)) throw new Error(L.roundtripFail);
      if (myRun !== state.split.runId) return;
      setPhase(L.packing);
      var zipBytes = await SCL.writeZip(files);
      if (myRun !== state.split.runId) return;
      await showSplitResult(project, extras, originalBytes, "readable", { files: files, zipBytes: zipBytes });
    }
  }
  async function runSplitConversion(myRun) {
    var split = state.split;
    if (!split.project) return;
    setSplitBusy(true);
    try {
      await convertSplit(split.project, split.extras, split.inputBytes, myRun);
      if (myRun === split.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === split.runId) showSplitError(errorText(error));
    } finally {
      if (myRun === split.runId) setSplitBusy(false);
    }
  }
  async function handleSplitFile(file) {
    if (!file) return;
    if (!/\.(sb3|json)$/i.test(file.name || "")) {
      // Accept zip data even if the extension is unusual.
      var probe = new Uint8Array(await file.arrayBuffer());
      var zipMagic = probe.length >= 4 && probe[0] === 0x50 && probe[1] === 0x4b;
      if (!zipMagic) {
        var probeText = "";
        try { probeText = SCL.utf8Decode(probe).trimStart(); } catch (_) {}
        if (!probeText || probeText[0] !== "{") {
          showInputError(L.badFile);
          return;
        }
      }
      file = new File([probe], /\.json$/i.test(file.name || "") ? file.name : "project.json", { type: "" });
    }
    var myRun = ++state.split.runId;
    resetSplitReport();
    showInputError("");
    setInputFileLabel(file.name, fmtSize(file.size));
    setSplitBusy(true);
    setPhase(fmt(L.stepReadingFile, { name: file.name }));
    try {
      await nextTick();
      var parsed = await parseProjectFile(file);
      if (myRun !== state.split.runId) return;
      state.split.project = parsed.project;
      state.split.extras = parsed.extras || {};
      state.split.projectJsonBytes = parsed.projectJsonBytes || SCL.utf8Encode(SCL.canonical(parsed.project)).length;
      state.split.inputBytes = file.size;
      state.split.inputLabel = fmtSize(file.size);
      await convertSplit(parsed.project, state.split.extras, state.split.inputBytes, myRun);
      if (myRun === state.split.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === state.split.runId) showSplitError(errorText(error));
    } finally {
      if (myRun === state.split.runId) setSplitBusy(false);
    }
  }
  async function handleRemoteProject(raw) {
    if (!raw) { showInputError(L.fetchInvalidId); return; }
    if (!SB3Remote) { showInputError(L.failed); return; }
    var myRun = ++state.split.runId;
    resetSplitReport();
    showInputError("");
    setSplitBusy(true);
    setPhase(L.stepRemote);
    try {
      var fetched = await SB3Remote.fetchProjectFile(raw, {
        jszipUrl: JSZIP_URL,
        onPhase: function (text) {
          if (myRun === state.split.runId) setPhase(text);
        },
      });
      if (myRun !== state.split.runId) return;
      if (!fetched || !fetched.file) throw new Error(L.failed);
      setInputFileLabel(fetched.file.name, fmtSize(fetched.file.size));
      state.split.inputLabel = "Scratch #" + fetched.id;
      setPhase(L.stepParsing);
      var parsed = await parseProjectFile(fetched.file);
      if (myRun !== state.split.runId) return;
      state.split.project = parsed.project;
      state.split.extras = parsed.extras || {};
      state.split.projectJsonBytes = parsed.projectJsonBytes || SCL.utf8Encode(SCL.canonical(parsed.project)).length;
      state.split.inputBytes = fetched.file.size;
      await convertSplit(parsed.project, state.split.extras, state.split.inputBytes, myRun);
      if (myRun === state.split.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === state.split.runId) showSplitError(errorText(error));
    } finally {
      if (myRun === state.split.runId) setSplitBusy(false);
    }
  }
  async function loadSample() {
    var myRun = ++state.split.runId;
    resetSplitReport();
    setSplitBusy(true);
    setInputFileLabel("sample_project.sb3", LANG === "ja" ? "内蔵サンプル" : "built-in sample");
    var project = SCL.sampleProject();
    var extras = SCL.sampleSb3Extras();
    state.split.project = project;
    state.split.extras = extras;
    state.split.projectJsonBytes = SCL.utf8Encode(SCL.canonical(project)).length;
    state.split.inputBytes = SCL.utf8Encode(SCL.canonical(project)).length;
    state.split.inputLabel = LANG === "ja" ? "サンプル" : "sample";
    try {
      await nextTick();
      await convertSplit(project, extras, state.split.inputBytes, myRun);
      if (myRun === state.split.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === state.split.runId) showSplitError(errorText(error));
    } finally {
      if (myRun === state.split.runId) setSplitBusy(false);
    }
  }
  function clearSplit() {
    state.split.runId++;
    state.split.project = null;
    state.split.extras = null;
    state.split.projectJsonBytes = 0;
    state.split.inputBytes = 0;
    state.split.inputLabel = "—";
    $("fileSplit").value = "";
    $("fileRow").hidden = true;
    $("fileName").textContent = "project.sb3";
    $("fileSize").textContent = "—";
    resetSplitReport();
  }

  // ---------------------------------------------------------------- join

  function setJoinBusy(on) {
    state.join.busy = on;
    $("btnDir").disabled = on;
    $("joinSb3").disabled = on;
    $("joinJson").disabled = on;
    $("joinClearBtn").disabled = on;
    $("dropJoin").classList.toggle("is-busy", on);
  }
  function resetJoinReport() {
    state.join.base = null;
    state.join.result = null;
    resetResultUrls(state.join);
    $("joinReport").hidden = true;
    $("verifyJoin").innerHTML = "";
    $("joinStats").innerHTML = "";
    $("dlJoined").hidden = true;
    $("dlJoined").removeAttribute("href");
    showJoinInputError("");
    if (state.activeTab === "join") refreshReadout();
  }
  function showJoinError(message) {
    setPhase(L.failed);
    showJoinInputError(message);
    if (state.activeTab === "join") {
      $("statusValue").textContent = L.statusError;
      $("statusNote").textContent = message;
      var tag = $("statusTag");
      tag.hidden = false; tag.textContent = "ERROR";
    }
  }
  function setJoinFileLabel(name, size) {
    $("joinFileName").textContent = name;
    $("joinFileSize").textContent = size;
    $("joinFileRow").hidden = false;
  }
  async function buildJoinOutput(myRun) {
    var base = state.join.base;
    if (!base) return;
    var format = getJoinFormat();
    var blob, fileName;
    if (format === "json") {
      blob = new Blob([SCL.utf8Encode(SCL.canonical(base.project))], { type: "application/json" });
      fileName = "project.json";
    } else {
      var sb3 = await SCL.writeSb3(base.project, base.extras);
      if (myRun !== state.join.runId) return;
      blob = new Blob([sb3], { type: "application/zip" });
      fileName = "rebuilt.sb3";
    }
    if (myRun !== state.join.runId) return;
    resetResultUrls(state.join);
    var url = makeResultUrl(state.join, blob);
    var detail = fmt(L.verifyJoinDetail, {
      prefix: base.detailPrefix,
      file: fileName,
      size: fmtSize(blob.size),
    });
    state.join.result = {
      project: base.project,
      extras: base.extras,
      blob: blob,
      fileName: fileName,
      format: format,
      url: url,
      detail: detail,
      detailPrefix: base.detailPrefix,
    };
    verifyCard($("verifyJoin"), true, L.verifyJoinTitle, detail);
    renderStats($("joinStats"), statsOf(base.project));
    $("dlJoined").hidden = false;
    $("dlJoined").textContent = format === "json" ? L.downloadJoinedJson : L.downloadJoinedSb3;
    $("dlJoined").href = url;
    $("dlJoined").download = fileName;
    $("joinReport").hidden = false;
    if (state.activeTab === "join") refreshReadout();
  }
  async function finishJoin(project, extras, myRun, detailPrefix) {
    state.join.base = { project: project, extras: extras, detailPrefix: detailPrefix };
    await buildJoinOutput(myRun);
  }
  async function joinCompact(bytes, myRun) {
    var res = await SCL.decodeCompact(bytes);
    if (myRun !== state.join.runId) return;
    setPhase(L.verifying);
    var again = await SCL.encodeCompact(res.project, res.extras);
    if (myRun !== state.join.runId) return;
    if (!SCL.canonEq(again, bytes)) throw new Error(L.joinCompactFail);
    await finishJoin(res.project, res.extras, myRun, L.joinPrefixCompact);
  }
  async function joinBundle(files, myRun) {
    var res = SCL.readBundle(files, true);
    if (myRun !== state.join.runId) return;
    setPhase(L.verifying);
    var pair = SCL.splitProject(res.project);
    var scl = pair[0];
    var rebuilt = SCL.joinProject(scl, {
      state: SCL.parseJson(SCL.utf8Decode(files.get("state/targets.json"))),
      variables: SCL.parseJson(SCL.utf8Decode(files.get("state/variables.json"))),
      lists: SCL.parseJson(SCL.utf8Decode(files.get("state/lists.json"))),
      assets: SCL.parseJson(SCL.utf8Decode(files.get("assets/assets.json"))),
      monitors: files.has("state/monitors.json")
        ? SCL.parseJson(SCL.utf8Decode(files.get("state/monitors.json")))
        : undefined,
    });
    if (!SCL.canonEq(rebuilt, res.project)) throw new Error(L.joinStructureFail);
    await finishJoin(res.project, res.extras, myRun, L.joinPrefixBundle);
  }
  function isSclcBytes(bytes) {
    return bytes.length >= 5 && bytes[0] === 0x53 && bytes[1] === 0x43 && bytes[2] === 0x4c && bytes[3] === 0x43 && bytes[4] === 0x01;
  }
  function isZipBytes(bytes) {
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  }
  async function handleJoinBytes(bytes, inputName, inputSize, myRun) {
    resetJoinReport();
    showJoinInputError("");
    state.join.inputLabel = inputName + " · " + fmtSize(inputSize);
    state.join.inputBytes = inputSize;
    setJoinBusy(true);
    setPhase(L.restoring);
    try {
      await nextTick();
      if (isSclcBytes(bytes)) {
        await joinCompact(bytes, myRun);
      } else if (isZipBytes(bytes)) {
        var files = await SCL.readZip(bytes);
        if (myRun !== state.join.runId) return;
        await joinBundle(files, myRun);
      } else {
        throw new Error(L.badJoinFile);
      }
      if (myRun === state.join.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === state.join.runId) showJoinError(errorText(error));
    } finally {
      if (myRun === state.join.runId) setJoinBusy(false);
    }
  }
  async function handleJoinFile(file) {
    if (!file) return;
    var myRun = ++state.join.runId;
    resetJoinReport();
    showJoinInputError("");
    setJoinFileLabel(file.name, fmtSize(file.size));
    var bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      showJoinError(errorText(error));
      return;
    }
    if (!bytes.length) { showJoinError(L.emptyFile); return; }
    await handleJoinBytes(bytes, file.name, bytes.length, myRun);
  }
  async function handleJoinDirectory(fileList) {
    if (!fileList || !fileList.length) return;
    var myRun = ++state.join.runId;
    resetJoinReport();
    showJoinInputError("");
    var files = new Map();
    var total = 0;
    var folderName = "";
    setJoinBusy(true);
    setPhase(L.restoring);
    try {
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        var rawPath = (f.webkitRelativePath || f.name).replace(/\\/g, "/");
        if (!folderName && rawPath.indexOf("/") >= 0) folderName = rawPath.split("/")[0];
        var rel = rawPath.replace(/^[^/]+\//, "");
        if (!rel) continue;
        var data = new Uint8Array(await f.arrayBuffer());
        files.set(rel, data);
        total += data.length;
      }
      if (myRun !== state.join.runId) return;
      if (!files.has("project.scl")) throw new Error(L.badBundle.replace("{error}", "missing project.scl"));
      setJoinFileLabel(folderName || "scl-bundle", LANG === "ja" ? "フォルダ" : "folder");
      state.join.inputLabel = (folderName || "scl-bundle") + " · " + (LANG === "ja" ? "フォルダ" : "folder");
      state.join.inputBytes = total;
      await nextTick();
      await joinBundle(files, myRun);
      if (myRun === state.join.runId) setPhase(L.complete);
    } catch (error) {
      if (myRun === state.join.runId) showJoinError(errorText(error));
    } finally {
      if (myRun === state.join.runId) setJoinBusy(false);
    }
  }
  function clearJoin() {
    state.join.runId++;
    state.join.inputLabel = "—";
    state.join.inputBytes = 0;
    $("fileJoin").value = "";
    $("dirJoin").value = "";
    $("joinFileRow").hidden = true;
    $("joinFileName").textContent = "scl-bundle.zip";
    $("joinFileSize").textContent = "—";
    resetJoinReport();
  }

  // ---------------------------------------------------------------- tabs

  function setTab(tab) {
    if (tab !== "split" && tab !== "join" && tab !== "about") tab = "split";
    state.activeTab = tab;
    var buttons = document.querySelectorAll(".scl-tab");
    for (var i = 0; i < buttons.length; i++) {
      var on = buttons[i].getAttribute("data-tab") === tab;
      buttons[i].setAttribute("aria-selected", on ? "true" : "false");
      buttons[i].tabIndex = on ? 0 : -1;
    }
    var panels = document.querySelectorAll(".scl-tab-panel");
    for (var j = 0; j < panels.length; j++) {
      panels[j].hidden = panels[j].id !== "panel-" + tab;
    }
    refreshReadout();
  }
  function setupTabs() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll(".scl-tab"));
    buttons.forEach(function (btn, index) {
      btn.addEventListener("click", function () { setTab(btn.getAttribute("data-tab")); });
      btn.addEventListener("keydown", function (event) {
        var next = null;
        if (event.key === "ArrowRight") next = buttons[(index + 1) % buttons.length];
        else if (event.key === "ArrowLeft") next = buttons[(index - 1 + buttons.length) % buttons.length];
        else if (event.key === "Home") next = buttons[0];
        else if (event.key === "End") next = buttons[buttons.length - 1];
        if (next) {
          event.preventDefault();
          next.focus();
          setTab(next.getAttribute("data-tab"));
        }
      });
    });
  }

  // --------------------------------------------------------------- setup

  function setupDropzone(zone, input, onFiles) {
    zone.addEventListener("click", function () { input.click(); });
    zone.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        input.click();
      }
    });
    zone.addEventListener("dragover", function (event) {
      event.preventDefault();
      zone.classList.add("is-dragging");
    });
    zone.addEventListener("dragleave", function () { zone.classList.remove("is-dragging"); });
    zone.addEventListener("drop", function (event) {
      event.preventDefault();
      zone.classList.remove("is-dragging");
      if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]) {
        onFiles(event.dataTransfer.files);
      }
    });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) onFiles(input.files);
      input.value = "";
    });
  }
  function setupSplit() {
    setupDropzone($("dropSplit"), $("fileSplit"), function (files) {
      handleSplitFile(files[0]);
    });
    $("clearBtn").addEventListener("click", clearSplit);
    $("idForm").addEventListener("submit", function (event) {
      event.preventDefault();
      handleRemoteProject($("projectId").value.trim());
    });
    $("btnSample").addEventListener("click", loadSample);
    var modeInputs = document.querySelectorAll('input[name="splitMode"]');
    for (var i = 0; i < modeInputs.length; i++) {
      modeInputs[i].addEventListener("change", function () {
        if (!state.split.project || state.split.busy) {
          if (state.activeTab === "split") refreshReadout();
          return;
        }
        var myRun = ++state.split.runId;
        runSplitConversion(myRun);
      });
    }
  }
  function setupJoin() {
    setupDropzone($("dropJoin"), $("fileJoin"), function (files) {
      handleJoinFile(files[0]);
    });
    $("joinClearBtn").addEventListener("click", clearJoin);
    $("btnDir").addEventListener("click", function () { $("dirJoin").click(); });
    $("dirJoin").addEventListener("change", function () {
      if ($("dirJoin").files && $("dirJoin").files.length) handleJoinDirectory($("dirJoin").files);
      $("dirJoin").value = "";
    });
    var formatInputs = document.querySelectorAll('input[name="joinFormat"]');
    for (var i = 0; i < formatInputs.length; i++) {
      formatInputs[i].addEventListener("change", function () {
        if (!state.join.base || state.join.busy) return;
        var myRun = ++state.join.runId;
        buildJoinOutput(myRun).catch(function (error) {
          if (myRun === state.join.runId) showJoinError(errorText(error));
        });
      });
    }
  }
  function setupViewer() {
    $("btnCopy").addEventListener("click", function () {
      var btn = $("btnCopy");
      var text = state.viewer.text || "";
      var done = function (ok) {
        btn.textContent = ok ? L.copied : L.copyFailed;
        setTimeout(function () { btn.textContent = L.copy; }, 1200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        done(false);
      }
    });
  }
  function setupTheme() {
    var buttons = document.querySelectorAll("[data-theme-set]");
    function apply(theme, persist) {
      document.documentElement.setAttribute("data-theme", theme);
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme === "dark" ? "#161615" : "#f4f4f2");
      if (persist) { try { localStorage.setItem(THEME_KEY, theme); } catch (_) {} }
      for (var i = 0; i < buttons.length; i++) {
        buttons[i].setAttribute("aria-pressed", buttons[i].getAttribute("data-theme-set") === theme ? "true" : "false");
      }
    }
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener("click", function () { apply(this.getAttribute("data-theme-set"), true); });
    }
    apply(document.documentElement.getAttribute("data-theme") || "light", false);
  }

  function init() {
    if (!$("splitReport")) return;
    if ($("engineVersion")) $("engineVersion").textContent = "v1.0";
    setupTabs();
    setupSplit();
    setupJoin();
    setupViewer();
    setupTheme();
    setTab("split");
    refreshReadout();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
