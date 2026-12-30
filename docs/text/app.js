/* SB3 Text Converter — page controller.
 *
 * Conversion runs in a Web Worker (worker.js -> converter.js + the vendored
 * sb-edit bundle). When a worker cannot start (for example over file://),
 * the same converter code runs on the main thread after lazy-loading the
 * sb-edit bundle. The Markdown preview is capped: only 60k-character
 * slices are ever put into the DOM, so huge projects stay responsive —
 * copy and download always use the full text held in memory.
 */
(function () {
  "use strict";

  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";

  var STRINGS = {
    en: {
      ready: "Ready",
      reading: "Reading {name}…",
      fetchingMeta: "Looking up project #{id}…",
      fetchingProject: "Downloading project data…",
      converting: "Converting blocks to JavaScript…",
      formatting: "Formatting JavaScript…",
      rendering: "Building the Markdown document…",
      parsing: "Parsing project.json…",
      complete: "Complete",
      failed: "Failed",
      busyNote: "Conversion in progress…",
      invalidFile: "Choose an .sb3 file.",
      emptyFile: "That file is empty. Choose a Scratch project.",
      readFileError: "Could not read that file: {error}",
      convertFailed: "Conversion failed.",
      engineMissing: "The converter engine did not load. Reload the page and try again.",
      noProject: "project.json was not found inside the archive.",
      badProject: "Could not parse project.json: {error}",
      mainThreadNote: "Running in this tab instead of a background worker. Keep the tab open.",
      // Scratch fetch
      fetchInvalidId: "Enter a Scratch project ID (digits) or a project URL.",
      fetchNoToken: "Scratch did not return a project token. The project may be unshared.",
      fetchNotFound: "Scratch project #{id} was not found or is not shared.",
      fetchStatus: "Could not fetch {what} (HTTP {status}).",
      fetchFailed: "Could not fetch {what}: {error}",
      fetchEmptyProject: "The Scratch project data was empty.",
      metaResource: "project information",
      projectResource: "project data",
      remoteSource: "Scratch project #{id}",
      localSource: "local file",
      downloaded: "downloaded",
      // summary + readout
      source: "Source",
      title: "Title",
      targets: "Targets (stage + sprites)",
      blocks: "Blocks",
      scripts: "Scripts",
      costumes: "Costumes",
      sounds: "Sounds",
      variablesLists: "Variables / lists",
      todos: "Blocks Leopard cannot translate (TODO)",
      truncatedStrings: "Long strings shortened (first/last 100 chars)",
      truncatedLists: "Long lists shortened (first/last 50 items)",
      markdownSizeSummary: "Markdown size",
      lines: "Lines",
      inputLabel: "input",
      fileLabel: "file",
      statusOk: "Converted",
      statusTodo: "Converted with TODOs",
      noteDone: "The Markdown document is ready. Paste it into an LLM, or download it as a .md file.",
      noteTodo: "{n} block(s) have no JavaScript equivalent in Leopard and are marked TODO in the code.",
      unknown: "—",
      // preview
      previewMetaPartial: "first {shown} of {total} characters",
      previewMetaFull: "{total} characters",
      previewLimited: "Preview is limited to keep the page responsive. Copy or download for the complete Markdown.",
      previewFull: "Showing the complete document.",
      showMore: "Show more",
      // buttons
      copy: "Copy Markdown",
      copied: "Copied",
      copyFailed: "Copy failed — use Download instead.",
      download: "Download Markdown",
      // phases from the converter
      phases: {
        parse: "Parsing project.json…",
        convert: "Converting blocks to JavaScript…",
        format: "Formatting JavaScript…",
        render: "Building the Markdown document…"
      }
    },
    ja: {
      ready: "準備完了",
      reading: "{name} を読み込んでいます…",
      fetchingMeta: "プロジェクト #{id} を照会しています…",
      fetchingProject: "プロジェクトデータをダウンロードしています…",
      converting: "ブロックを JavaScript に変換しています…",
      formatting: "JavaScript を整形しています…",
      rendering: "Markdown ドキュメントを作成しています…",
      parsing: "project.json を解析しています…",
      complete: "完了",
      failed: "失敗",
      busyNote: "変換中です…",
      invalidFile: ".sb3 を選んでください。",
      emptyFile: "ファイルが空です。Scratch プロジェクトを選んでください。",
      readFileError: "ファイルを読み込めませんでした: {error}",
      convertFailed: "変換に失敗しました。",
      engineMissing: "変換エンジンが読み込まれませんでした。ページを再読み込みしてください。",
      noProject: "アーカイブ内に project.json が見つかりません。",
      badProject: "project.json を解析できませんでした: {error}",
      mainThreadNote: "バックグラウンドワーカーの代わりにこのタブで処理しています。タブを開いたままにしてください。",
      // Scratch からの取得
      fetchInvalidId: "Scratch のプロジェクト ID（数字）またはプロジェクト URL を入力してください。",
      fetchNoToken: "Scratch からプロジェクトトークンが返りませんでした。非公開プロジェクトの可能性があります。",
      fetchNotFound: "Scratch プロジェクト #{id} が見つからないか、共有されていません。",
      fetchStatus: "{what} を取得できませんでした（HTTP {status}）。",
      fetchFailed: "{what} を取得できませんでした: {error}",
      fetchEmptyProject: "Scratch のプロジェクトデータが空です。",
      metaResource: "プロジェクト情報",
      projectResource: "プロジェクトデータ",
      remoteSource: "Scratch プロジェクト #{id}",
      localSource: "ローカルファイル",
      downloaded: "取得量",
      // 概要と読み出し
      source: "入力",
      title: "タイトル",
      targets: "ターゲット（ステージ＋スプライト）",
      blocks: "ブロック数",
      scripts: "スクリプト数",
      costumes: "コスチューム数",
      sounds: "音声数",
      variablesLists: "変数 / リスト",
      todos: "Leopard が変換できないブロック（TODO）",
      truncatedStrings: "短縮した長文字列（先頭・末尾100文字）",
      truncatedLists: "短縮した長リスト（先頭・末尾50要素）",
      markdownSizeSummary: "Markdown サイズ",
      lines: "行数",
      inputLabel: "入力",
      fileLabel: "ファイル",
      statusOk: "変換完了",
      statusTodo: "TODO ありで変換完了",
      noteDone: "Markdownドキュメントができました。LLM に貼り付けるか、.md ファイルとしてダウンロードしてください。",
      noteTodo: "{n} 個のブロックには Leopard での JavaScript 相当がなく、コード内で TODO と表示されています。",
      unknown: "—",
      // プレビュー
      previewMetaPartial: "先頭 {shown} / {total} 文字",
      previewMetaFull: "{total} 文字",
      previewLimited: "ページの応答性を保つためプレビューは先頭部分のみです。全文はコピーかダウンロードで取得できます。",
      previewFull: "ドキュメント全文を表示しています。",
      showMore: "もっと表示",
      // ボタン
      copy: "Markdown をコピー",
      copied: "コピーしました",
      copyFailed: "コピーできませんでした。ダウンロードをお使いください。",
      download: "Markdown をダウンロード",
      // 変換エンジンからのフェーズ
      phases: {
        parse: "project.json を解析しています…",
        convert: "ブロックを JavaScript に変換しています…",
        format: "JavaScript を整形しています…",
        render: "Markdown ドキュメントを作成しています…"
      }
    }
  };

  var L = STRINGS[LANG];
  var PREVIEW_CHUNK = 60000;
  var FETCH_TIMEOUT = 60000;
  var THEME_KEY = "sb3-text-theme-v1";

  var APP_BASE = (function () {
    var script = document.currentScript;
    var src = script && script.src ? script.src : window.location.href;
    try { return new URL(".", src).href; } catch (_) { return ""; }
  })();

  function $(id) { return document.getElementById(id); }
  var el = {
    dropzone: $("dropzone"),
    fileInput: $("fileInput"),
    fileRow: $("fileRow"),
    fileName: $("fileName"),
    fileSize: $("fileSize"),
    clearBtn: $("clearBtn"),
    projectId: $("projectId"),
    fetchBtn: $("fetchBtn"),
    report: $("report"),
    summaryGrid: $("summaryGrid"),
    previewSection: $("previewSection"),
    previewBox: $("previewBox"),
    previewMeta: $("previewMeta"),
    previewNote: $("previewNote"),
    showMoreBtn: $("showMoreBtn"),
    fileLabel: $("fileLabel"),
    fileValue: $("fileValue"),
    markdownValue: $("markdownValue"),
    linesValue: $("linesValue"),
    targetValue: $("targetValue"),
    blockValue: $("blockValue"),
    scriptValue: $("scriptValue"),
    costumeValue: $("costumeValue"),
    soundValue: $("soundValue"),
    todoValue: $("todoValue"),
    statusValue: $("statusValue"),
    statusTag: $("statusTag"),
    statusNote: $("statusNote"),
    phaseLabel: $("phaseLabel"),
    copyBtn: $("copyBtn"),
    downloadBtn: $("downloadBtn")
  };

  var state = {
    markdown: "",
    stats: null,
    shown: 0,
    downloadName: "project.md",
    objectUrl: null,
    meta: null
  };
  var busy = false;
  var activeRun = 0;

  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (_, key) {
      return values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : "";
    });
  }

  function humanSize(n) {
    var units = ["B", "KB", "MB", "GB"];
    for (var i = 0; i < units.length; i++) {
      if (Math.abs(n) < 1024 || i === units.length - 1) {
        return (i === 0 ? Math.round(n) : n.toFixed(1)) + " " + units[i];
      }
      n /= 1024;
    }
    return Math.round(n) + " B";
  }

  function stemOf(fileName) {
    return String(fileName || "project").split(/[\\\/]/).pop().replace(/\.sb3$/i, "") || "project";
  }

  function sanitizeDownloadName(name, fallback) {
    var clean = String(name || "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/^[\s.\-]+|[\s.\-]+$/g, "");
    return (clean || fallback || "project") + ".md";
  }

  function setPhase(text) { el.phaseLabel.textContent = text; }

  function setStatus(text, note, tag) {
    el.statusValue.textContent = text;
    el.statusNote.textContent = note;
    if (tag) {
      el.statusTag.hidden = false;
      el.statusTag.textContent = tag;
    } else {
      el.statusTag.hidden = true;
    }
  }

  function localizeError(error) {
    var code = error && error.code ? error.code : "";
    var message = error && error.message ? error.message : String(error || "");
    if (code === "noProject") return L.noProject;
    if (code === "badProject") {
      return fmt(L.badProject, {
        error: message.replace(/^Could not parse project\.json:\s*/, "")
      });
    }
    if (code === "engineMissing") return L.engineMissing;
    return message || L.convertFailed;
  }

  function showFailure(error) {
    el.report.hidden = true;
    el.previewSection.hidden = true;
    setStatus(L.failed, localizeError(error), "ERROR");
    setPhase(L.failed);
  }

  // ------------------------------------------------------------- conversion

  var worker = null;
  var workerBroken = false;
  var pending = null;

  function codedError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function loadVendorScript() {
    if (window.SB3_LEOPARD) return Promise.resolve();
    loadVendorScript.promise = loadVendorScript.promise || new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = APP_BASE + "vendor/sb-edit.js";
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(codedError("engineMissing", "vendor load failed")); };
      document.head.appendChild(script);
    });
    return loadVendorScript.promise;
  }

  function mainThreadConvert(payload, onPhase) {
    if (!window.SB3TEXT) {
      return Promise.reject(codedError("engineMissing", "converter missing"));
    }
    return loadVendorScript().then(function () {
      return window.SB3TEXT.convert(payload, onPhase);
    });
  }

  function workerConvert(payload, onPhase) {
    return new Promise(function (resolve, reject) {
      var runId = activeRun;
      try {
        if (!worker) {
          worker = new Worker(APP_BASE + "worker.js");
          worker.onmessage = function (event) {
            var data = event.data || {};
            if (!pending || data.runId !== pending.runId) return;
            if (data.type === "progress") {
              pending.gotProgress = true;
              if (pending.onPhase) pending.onPhase(data.phase);
            } else if (data.type === "done") {
              var done = pending;
              pending = null;
              done.resolve({ markdown: data.markdown, stats: data.stats });
            } else if (data.type === "error") {
              var failed = pending;
              pending = null;
              failed.reject(codedError(data.code || "", data.message || L.convertFailed));
            }
          };
          worker.onerror = function () {
            // A worker that fails before reporting progress could not load
            // its scripts (typical over file://). Fall back to the tab.
            if (pending && !pending.gotProgress) {
              var failed = pending;
              pending = null;
              workerBroken = true;
              try { worker.terminate(); } catch (_) {}
              worker = null;
              failed.reject(codedError("workerLoad", "worker failed to load"));
            }
          };
        }
      } catch (_) {
        workerBroken = true;
        reject(codedError("workerLoad", "worker unavailable"));
        return;
      }
      pending = { runId: runId, resolve: resolve, reject: reject, onPhase: onPhase, gotProgress: false };
      worker.postMessage({ type: "convert", runId: runId, payload: payload });
    });
  }

  function convertPayload(payload, onPhase) {
    if (workerBroken || !window.Worker) {
      return mainThreadConvert(payload, onPhase);
    }
    return workerConvert(payload, onPhase).catch(function (error) {
      if (error && error.code === "workerLoad") {
        setPhase(L.mainThreadNote);
        return mainThreadConvert(payload, onPhase);
      }
      throw error;
    });
  }

  function phaseLabelFor(phase) {
    return L.phases[phase] || L.converting;
  }

  // ------------------------------------------------------------------ render

  function summaryRow(label, value) {
    var row = document.createElement("div");
    row.className = "summary-row";
    var key = document.createElement("span");
    key.textContent = label;
    var val = document.createElement("span");
    val.textContent = value == null ? L.unknown : String(value);
    row.appendChild(key);
    row.appendChild(val);
    return row;
  }

  function updatePreviewNote() {
    var total = state.markdown.length;
    if (state.shown < total) {
      el.previewMeta.textContent = fmt(L.previewMetaPartial, {
        shown: state.shown.toLocaleString("en-US"),
        total: total.toLocaleString("en-US")
      });
      el.previewNote.textContent = L.previewLimited;
      el.showMoreBtn.hidden = false;
    } else {
      el.previewMeta.textContent = fmt(L.previewMetaFull, {
        total: total.toLocaleString("en-US")
      });
      el.previewNote.textContent = L.previewFull;
      el.showMoreBtn.hidden = true;
    }
  }

  function showNextPreviewChunk() {
    if (state.shown >= state.markdown.length) return;
    var next = state.markdown.slice(state.shown, state.shown + PREVIEW_CHUNK);
    state.shown += next.length;
    el.previewBox.appendChild(document.createTextNode(next));
    updatePreviewNote();
  }

  function renderResult(result, meta, inputBytes, isRemote) {
    state.markdown = result.markdown;
    state.stats = result.stats;
    state.meta = meta;
    state.shown = 0;
    state.downloadName = sanitizeDownloadName(
      isRemote ? (result.stats.title && result.stats.title !== "Scratch project"
        ? result.stats.title : "scratch-" + meta.id) : stemOf(meta.fileName),
      "project"
    );

    var stats = result.stats;
    var markdownBytes = new TextEncoder().encode(result.markdown).length;

    el.report.hidden = false;
    el.summaryGrid.textContent = "";
    var summaryRows = [
      [L.source, isRemote ? fmt(L.remoteSource, { id: meta.id }) : L.localSource],
      [L.title, stats.title],
      [L.targets, stats.targets + " (" + stats.sprites + ")"],
      [L.blocks, stats.blocks.toLocaleString("en-US")],
      [L.scripts, stats.scripts.toLocaleString("en-US")],
      [L.costumes, stats.costumes.toLocaleString("en-US")],
      [L.sounds, stats.sounds.toLocaleString("en-US")],
      [L.variablesLists, stats.variables + " / " + stats.lists],
      [L.todos, stats.todos.toLocaleString("en-US")],
      [L.markdownSizeSummary, humanSize(markdownBytes)],
      [L.lines, stats.markdownLines.toLocaleString("en-US")]
    ];
    if (stats.truncatedStrings > 0) {
      summaryRows.push([L.truncatedStrings,
        stats.truncatedStrings.toLocaleString("en-US")]);
    }
    if (stats.truncatedLists > 0) {
      summaryRows.push([L.truncatedLists,
        stats.truncatedLists.toLocaleString("en-US")]);
    }
    summaryRows.forEach(function (pair) {
      el.summaryGrid.appendChild(summaryRow(pair[0], pair[1]));
    });

    el.previewSection.hidden = false;
    el.previewBox.textContent = "";
    showNextPreviewChunk();

    if (el.fileLabel) el.fileLabel.textContent = isRemote ? L.downloaded : L.fileLabel;
    el.fileValue.textContent = humanSize(inputBytes);
    el.markdownValue.textContent = humanSize(markdownBytes);
    el.linesValue.textContent = stats.markdownLines.toLocaleString("en-US");
    el.targetValue.textContent = stats.targets;
    el.blockValue.textContent = stats.blocks.toLocaleString("en-US");
    el.scriptValue.textContent = stats.scripts.toLocaleString("en-US");
    el.costumeValue.textContent = stats.costumes.toLocaleString("en-US");
    el.soundValue.textContent = stats.sounds.toLocaleString("en-US");
    el.todoValue.textContent = stats.todos.toLocaleString("en-US");

    if (stats.todos > 0) {
      setStatus(L.statusTodo, fmt(L.noteTodo, { n: stats.todos }), "TODO");
    } else {
      setStatus(L.statusOk, L.noteDone, "OK");
    }

    el.copyBtn.disabled = false;
    el.downloadBtn.hidden = false;
    setPhase(L.complete);
  }

  // -------------------------------------------------------------------- flow

  function resetReport() {
    el.report.hidden = true;
    el.previewSection.hidden = true;
    state.markdown = "";
    state.stats = null;
    state.shown = 0;
    el.summaryGrid.textContent = "";
    el.previewBox.textContent = "";
    el.markdownValue.textContent = "—";
    el.linesValue.textContent = "—";
    el.targetValue.textContent = "—";
    el.blockValue.textContent = "—";
    el.scriptValue.textContent = "—";
    el.costumeValue.textContent = "—";
    el.soundValue.textContent = "—";
    el.todoValue.textContent = "—";
    el.copyBtn.disabled = true;
    el.downloadBtn.hidden = true;
    el.statusValue.textContent = "—";
    el.statusTag.hidden = true;
    el.statusNote.textContent = L.ready;
    setPhase(L.ready);
  }

  function setBusy(value) {
    busy = value;
    el.fetchBtn.disabled = value;
    el.dropzone.classList.toggle("is-busy", value);
  }

  function runConversion(payload, meta, inputBytes, isRemote) {
    var myRun = activeRun;
    setBusy(true);
    resetReport();
    setPhase(L.converting);
    return convertPayload(payload, function (phase) {
      if (myRun === activeRun) setPhase(phaseLabelFor(phase));
    }).then(function (result) {
      if (myRun !== activeRun) return;
      setBusy(false);
      renderResult(result, meta, inputBytes, isRemote);
    }).catch(function (error) {
      if (myRun !== activeRun) return;
      setBusy(false);
      showFailure(error);
    });
  }

  function handleFile(file) {
    if (!file || busy) return;
    if (!/\.sb3$/i.test(file.name)) {
      resetReport();
      setStatus(L.failed, L.invalidFile, "ERROR");
      setPhase(L.failed);
      return;
    }
    if (!file.size) {
      resetReport();
      setStatus(L.failed, L.emptyFile, "ERROR");
      setPhase(L.failed);
      return;
    }
    activeRun += 1;
    el.fileName.textContent = file.name;
    el.fileSize.textContent = humanSize(file.size);
    if (el.fileLabel) el.fileLabel.textContent = L.inputLabel;
    el.fileValue.textContent = humanSize(file.size);
    el.fileRow.hidden = false;
    resetReport();
    if (el.fileLabel) el.fileLabel.textContent = L.inputLabel;
    el.fileValue.textContent = humanSize(file.size);
    setPhase(fmt(L.reading, { name: file.name }));
    file.arrayBuffer().then(function (buffer) {
      if (!buffer.byteLength) throw codedError("", L.emptyFile);
      return runConversion(
        {
          buffer: buffer,
          meta: {
            title: stemOf(file.name),
            fileName: file.name,
            sourceType: "file"
          }
        },
        { fileName: file.name },
        buffer.byteLength,
        false
      );
    }).catch(function (error) {
      if (busy) setBusy(false);
      showFailure(error);
    });
  }

  // -------------------------------------------------------- Scratch fetching

  var SCRATCH_META = [
    "https://trampoline.turbowarp.org/api/projects/",
    "https://trampoline.turbowarp.xyz/api/projects/"
  ];
  var SCRATCH_PROJECT = "https://projects.scratch.mit.edu/";

  function parseProjectId(value) {
    var text = String(value || "").trim();
    if (/^\d{1,20}$/.test(text)) return text;
    var match = text.match(
      /(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i
    );
    return match ? match[1] : "";
  }

  function request(url, what, responseType) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT) : null;
    var options = { cache: "no-store" };
    if (controller) options.signal = controller.signal;
    return fetch(url, options).then(function (response) {
      if (timer) clearTimeout(timer);
      if (!response.ok) {
        var error = new Error(fmt(L.fetchStatus, { what: what, status: response.status }));
        error.status = response.status;
        throw error;
      }
      return responseType === "text" ? response.text() : response.arrayBuffer();
    }, function (error) {
      if (timer) clearTimeout(timer);
      throw new Error(fmt(L.fetchFailed, {
        what: what, error: String(error && error.message || error)
      }));
    });
  }

  async function fetchMeta(id) {
    var lastError = null;
    for (var i = 0; i < SCRATCH_META.length; i++) {
      try {
        return JSON.parse(await request(SCRATCH_META[i] + encodeURIComponent(id), L.metaResource, "text"));
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error(fmt(L.fetchNotFound, { id: id }));
  }

  async function fetchPayload(value) {
    var id = parseProjectId(value);
    if (!id) throw new Error(L.fetchInvalidId);
    setPhase(fmt(L.fetchingMeta, { id: id }));
    var meta;
    try {
      meta = await fetchMeta(id);
    } catch (error) {
      if (error && error.status === 404) throw new Error(fmt(L.fetchNotFound, { id: id }));
      throw error;
    }
    if (!meta || !meta.project_token) {
      if (meta && (meta.id || meta.title)) throw new Error(fmt(L.fetchNoToken, { id: id }));
      throw new Error(fmt(L.fetchNotFound, { id: id }));
    }
    el.fileName.textContent = String(meta.title || fmt(L.remoteSource, { id: id }));
    el.fileSize.textContent = "#" + id;
    el.fileRow.hidden = false;
    if (el.fileLabel) el.fileLabel.textContent = L.downloaded;

    setPhase(L.fetchingProject);
    var buffer = await request(
      SCRATCH_PROJECT + encodeURIComponent(id) + "?token=" + encodeURIComponent(meta.project_token),
      L.projectResource,
      "arrayBuffer"
    );
    if (!buffer || !buffer.byteLength) throw new Error(L.fetchEmptyProject);

    // Scratch may answer with a full .sb3 ZIP or with bare project.json.
    var bytes = new Uint8Array(buffer.slice(0, 2));
    var converterMeta = {
      title: String(meta.title || ""),
      sourceType: "scratch",
      id: id,
      sourceUrl: "https://scratch.mit.edu/projects/" + id + "/"
    };
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return {
        payload: { buffer: buffer, meta: converterMeta },
        meta: converterMeta,
        inputBytes: buffer.byteLength
      };
    }
    return {
      payload: {
        projectJsonText: new TextDecoder("utf-8").decode(buffer),
        meta: converterMeta
      },
      meta: converterMeta,
      inputBytes: buffer.byteLength
    };
  }

  function fetchProject(value) {
    if (busy) return;
    var id = parseProjectId(value);
    if (!id) {
      resetReport();
      setStatus(L.failed, L.fetchInvalidId, "ERROR");
      setPhase(L.failed);
      return;
    }
    activeRun += 1;
    setBusy(true);
    resetReport();
    el.fileName.textContent = fmt(L.remoteSource, { id: id });
    el.fileSize.textContent = "";
    el.fileRow.hidden = false;
    fetchPayload(value).then(function (fetched) {
      el.fileValue.textContent = humanSize(fetched.inputBytes);
      return runConversion(fetched.payload, fetched.meta, fetched.inputBytes, true);
    }).catch(function (error) {
      setBusy(false);
      showFailure(error);
    });
  }

  // --------------------------------------------------------------- copy/download

  function fallbackCopy(text, done, failed) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      if (document.execCommand("copy")) done();
      else failed();
    } catch (_) {
      failed();
    }
    area.remove();
  }

  el.copyBtn.addEventListener("click", function () {
    if (!state.markdown) return;
    var button = el.copyBtn;
    var done = function () {
      button.textContent = L.copied;
      setTimeout(function () { button.textContent = L.copy; }, 1600);
    };
    var failed = function () {
      button.textContent = L.copyFailed;
      setTimeout(function () { button.textContent = L.copy; }, 2400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(state.markdown).then(done).catch(function () {
        fallbackCopy(state.markdown, done, failed);
      });
    } else {
      fallbackCopy(state.markdown, done, failed);
    }
  });

  el.downloadBtn.addEventListener("click", function () {
    if (!state.markdown) return;
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.objectUrl = URL.createObjectURL(new Blob([state.markdown], {
      type: "text/markdown;charset=utf-8"
    }));
    this.href = state.objectUrl;
    this.download = state.downloadName;
  });

  el.showMoreBtn.addEventListener("click", showNextPreviewChunk);

  // ------------------------------------------------------------------ events

  el.dropzone.addEventListener("click", function () {
    if (!busy) el.fileInput.click();
  });
  el.dropzone.addEventListener("keydown", function (event) {
    if ((event.key === "Enter" || event.key === " ") && !busy) {
      event.preventDefault();
      el.fileInput.click();
    }
  });
  el.fileInput.addEventListener("change", function () {
    handleFile(el.fileInput.files && el.fileInput.files[0]);
    el.fileInput.value = "";
  });
  ["dragenter", "dragover"].forEach(function (type) {
    el.dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      el.dropzone.classList.add("is-dragging");
    });
  });
  ["dragleave", "drop"].forEach(function (type) {
    el.dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      el.dropzone.classList.remove("is-dragging");
    });
  });
  el.dropzone.addEventListener("drop", function (event) {
    var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    handleFile(file);
  });
  el.clearBtn.addEventListener("click", function () {
    activeRun += 1;
    busy = false;
    el.fetchBtn.disabled = false;
    el.fileInput.value = "";
    el.fileRow.hidden = true;
    el.fileName.textContent = "project.sb3";
    el.fileSize.textContent = "—";
    if (el.fileLabel) el.fileLabel.textContent = L.inputLabel;
    el.fileValue.textContent = "—";
    resetReport();
    el.statusNote.textContent = L.ready;
  });

  $("idForm").addEventListener("submit", function (event) {
    event.preventDefault();
    fetchProject(el.projectId.value);
  });

  // -------------------------------------------------------------------- theme

  var themeButtons = Array.prototype.slice.call(document.querySelectorAll("[data-theme-set]"));
  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }
  function setTheme(theme, persist) {
    var dark = theme === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#161615" : "#f4f4f2");
    themeButtons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-set") === (dark ? "dark" : "light")));
    });
    if (persist) { try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch (_) {} }
  }
  themeButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      setTheme(button.getAttribute("data-theme-set"), true);
    });
  });

  // --------------------------------------------------------------------- boot

  setTheme(currentTheme(), false);
  if (window.SB3TEXT && SB3TEXT.VERSION) {
    $("engineVersion").textContent = "v" + SB3TEXT.VERSION;
  }
  resetReport();
  if (!window.SB3TEXT) {
    showFailure(codedError("engineMissing", "converter missing"));
  }
})();
