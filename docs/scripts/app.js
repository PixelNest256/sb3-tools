/* SB3 Script Image Exporter — page controller. */
(function () {
  "use strict";

  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";
  var ENGINE = window.SB3_SCRIPT_IMAGES;

  var STRINGS = {
    en: {
      ready: "Ready",
      reading: "Reading {name}…",
      parsing: "Reading project data…",
      fetchingMeta: "Looking up project #{id}…",
      fetchingProject: "Downloading project…",
      fetchInvalidId: "Enter a Scratch project ID (digits) or a project URL.",
      fetchNoToken: "Scratch did not return a project token. The project may be unshared.",
      fetchNotFound: "Scratch project #{id} was not found or is not shared.",
      fetchStatus: "Could not fetch {what} (HTTP {status}).",
      fetchFailed: "Could not fetch {what}: {error}",
      fetchEmptyProject: "The Scratch project data was empty.",
      metaResource: "project information",
      projectResource: "project data",
      invalidFile: "Choose an .sb3 file.",
      emptyFile: "That file is empty. Choose a Scratch project.",
      noProject: "project.json was not found inside the archive.",
      badProject: "Could not read project.json: {error}",
      noScripts: "This project has no scripts to export.",
      exportDone: "ZIP ready: {n} image(s).",
      exportFailed: "Could not export scripts: {error}",
      building: "Building ZIP…",
      complete: "Complete",
      failed: "Failed",
      statusReady: "—",
      statusOk: "Ready to export",
      statusNoScripts: "No scripts",
      statusReadError: "Read error",
      noteChoose: "Choose a project to export its scripts as images.",
      noteNoScripts: "This project has no scripts to export.",
      noteOk: "{n} script(s) in {s} sprite(s) ready to export.",
      noteOkSprite: "{s} sprite(s) with scripts ready to export (one image per sprite).",
      downloadZip: "Download ZIP",
      exporting: "Exporting…",
    },
    ja: {
      ready: "準備完了",
      reading: "{name} を読み込んでいます…",
      parsing: "プロジェクトデータを読み込んでいます…",
      fetchingMeta: "プロジェクト #{id} を照会しています…",
      fetchingProject: "プロジェクトをダウンロードしています…",
      fetchInvalidId: "Scratch のプロジェクト ID（数字）またはプロジェクト URL を入力してください。",
      fetchNoToken: "Scratch からプロジェクトトークンが返りませんでした。非公開プロジェクトの可能性があります。",
      fetchNotFound: "Scratch プロジェクト #{id} が見つからないか、共有されていません。",
      fetchStatus: "{what} を取得できませんでした（HTTP {status}）。",
      fetchFailed: "{what} を取得できませんでした: {error}",
      fetchEmptyProject: "Scratch のプロジェクトデータが空です。",
      metaResource: "プロジェクト情報",
      projectResource: "プロジェクトデータ",
      invalidFile: ".sb3 ファイルを選んでください。",
      emptyFile: "ファイルが空です。Scratch プロジェクトを選んでください。",
      noProject: "アーカイブ内に project.json が見つかりません。",
      badProject: "project.json を読み込めませんでした: {error}",
      noScripts: "このプロジェクトには書き出せるスクリプトがありません。",
      exportDone: "ZIP ができました: {n} 枚。",
      exportFailed: "スクリプトを書き出せませんでした: {error}",
      building: "ZIP を作成しています…",
      complete: "完了",
      failed: "失敗",
      statusReady: "—",
      statusOk: "書き出し可能",
      statusNoScripts: "スクリプトなし",
      statusReadError: "読み込みエラー",
      noteChoose: "プロジェクトを選ぶとスクリプトを画像として書き出せます。",
      noteNoScripts: "このプロジェクトには書き出せるスクリプトがありません。",
      noteOk: "{s} スプライト内の {n} 個のスクリプトを書き出せます。",
      noteOkSprite: "スクリプトのある {s} スプライトを書き出せます（1スプライト1画像）。",
      downloadZip: "ZIP をダウンロード",
      exporting: "書き出し中…",
    }
  };

  var L = STRINGS[LANG];
  var $ = function (id) { return document.getElementById(id); };
  var THEME_KEY = "sb3-scripts-theme-v1";
  var FETCH_TIMEOUT = 60000;
  var SCRATCH_META = [
    "https://trampoline.turbowarp.org/api/projects/",
    "https://trampoline.turbowarp.xyz/api/projects/"
  ];
  var SCRATCH_PROJECT = "https://projects.scratch.mit.edu/";

  var state = {
    project: null,
    scripts: [],
    spriteCount: 0,
    scriptCount: 0,
    zipBase: "project",
    loaded: false,
    busy: false,
  };
  var runId = 0;

  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (_, key) {
      return values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : "";
    });
  }
  function humanSize(n) {
    var units = ["B", "KB", "MB", "GB"];
    var value = Number(n) || 0;
    for (var i = 0; i < units.length; i++) {
      if (Math.abs(value) < 1024 || i === units.length - 1) {
        return (i === 0 ? Math.round(value) : value.toFixed(1)) + " " + units[i];
      }
      value /= 1024;
    }
    return Math.round(value) + " B";
  }
  function fileNameOf(path) { return String(path || "").split(/[\\\/]/).pop() || ""; }
  function setPhase(text) { $("phaseLabel").textContent = text; }
  function setStatus(text, note, kind) {
    $("statusValue").textContent = text;
    $("statusNote").textContent = note;
    var tag = $("statusTag");
    if (kind) { tag.hidden = false; tag.textContent = kind; } else { tag.hidden = true; }
  }
  function showInputError(message) {
    var el = $("inputError");
    if (el) { el.textContent = message; el.hidden = !message; }
  }
  function showError(message) {
    setStatus(L.statusReadError, message, "ERROR");
    setPhase(L.failed);
    showInputError(message);
  }

  function getFormat() {
    var els = document.querySelectorAll('input[name="format"]');
    for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
    return "svg";
  }
  function getScope() {
    var els = document.querySelectorAll('input[name="scope"]');
    for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
    return "script";
  }
  function getScriptLang() {
    var els = document.querySelectorAll('input[name="outlang"]');
    for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
    return LANG;
  }
  var jaPackPromise = null;
  function ensureJapanesePack() {
    if (jaPackPromise) return jaPackPromise;
    var url = (LANG === "ja" ? "../vendor/scratchblocks-ja.js" : "vendor/scratchblocks-ja.js");
    jaPackPromise = new Promise(function (resolve, reject) {
      var sc = document.createElement("script");
      sc.src = url;
      sc.onload = function () { resolve(); };
      sc.onerror = function () { jaPackPromise = null; reject(new Error("Failed to load Japanese block language data.")); };
      document.head.appendChild(sc);
    });
    return jaPackPromise;
  }
  function getLayout() {
    var els = document.querySelectorAll('input[name="layout"]');
    for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
    return "deep";
  }

  function syncOptionState() {
    var scope = getScope();
    var format = getFormat();
    var perSprite = scope === "sprite";

    // Layout disabled when per-sprite
    var deep = $("layoutDeep");
    var flat = $("layoutFlat");
    deep.disabled = perSprite;
    flat.disabled = perSprite;
    $("layoutDeepOpt").classList.toggle("opt-disabled", perSprite);
    $("layoutFlatOpt").classList.toggle("opt-disabled", perSprite);
    $("layoutNote").hidden = !perSprite;

    // SVG-only option
    var svgOnly = format === "svg";
    $("optTextToPaths").disabled = !svgOnly;
    $("textPathOpt").classList.toggle("opt-disabled", !svgOnly);

    // Scale relevant for raster
    var raster = format === "png" || format === "jpeg";
    $("optScale").disabled = !raster;
    $("scaleOpt").classList.toggle("opt-disabled", !raster);

    $("formatValue").textContent = format.toUpperCase();
  }

  function render() {
    var scope = getScope();
    var perSprite = scope === "sprite";
    $("spriteValue").textContent = state.loaded ? String(state.spriteCount) : "—";
    $("scriptValue").textContent = state.loaded ? String(state.scriptCount) : "—";
    $("optionsPanel").hidden = !state.loaded;

    var canDownload = state.loaded && state.scriptCount > 0 && !state.busy;
    $("downloadZipBtn").disabled = !canDownload;
    $("downloadZipBtnSide").disabled = !canDownload;

    if (!state.loaded) return;
    if (state.scriptCount === 0) {
      setStatus(L.statusNoScripts, L.noteNoScripts, "NONE");
    } else if (perSprite) {
      // count sprites that have scripts
      var spritesWithScripts = 0;
      var seen = {};
      state.scripts.forEach(function (s) {
        var k = s.targetIndex;
        if (!seen[k]) { seen[k] = true; spritesWithScripts++; }
      });
      setStatus(L.statusOk, fmt(L.noteOkSprite, { s: spritesWithScripts }), "OK");
    } else {
      setStatus(L.statusOk, fmt(L.noteOk, { n: state.scriptCount, s: state.spriteCount }), "OK");
    }
  }

  function resetReport() {
    state.project = null;
    state.scripts = [];
    state.spriteCount = 0;
    state.scriptCount = 0;
    state.loaded = false;
    state.busy = false;
    $("fileValue").textContent = "—";
    $("spriteValue").textContent = "—";
    $("scriptValue").textContent = "—";
    $("optionsPanel").hidden = true;
    setStatus(L.statusReady, L.noteChoose, null);
    setPhase(L.ready);
    $("downloadZipBtn").disabled = true;
    $("downloadZipBtnSide").disabled = true;
    showInputError("");
  }

  function setBusy(busy) {
    state.busy = busy;
    $("fetchBtn").disabled = busy;
    $("downloadZipBtn").textContent = busy ? L.exporting : L.downloadZip;
    $("downloadZipBtnSide").textContent = busy ? L.exporting : L.downloadZip;
    render();
  }

  function finishLoad(project, zipBase, sourceLabel) {
    state.project = project;
    state.zipBase = zipBase || "project";
    state.scripts = ENGINE.collectScripts(project);
    // sprite count = targets count
    var targets = ENGINE.getTargets(project);
    state.spriteCount = targets.length;
    state.scriptCount = state.scripts.length;
    state.loaded = true;
    $("fileValue").textContent = sourceLabel;
    setPhase(L.ready);
    render();
  }

  async function loadLocalFile(file, myRun) {
    setPhase(fmt(L.reading, { name: file.name }));
    var buffer = await file.arrayBuffer();
    if (myRun !== runId) return;
    if (!buffer.byteLength) throw new Error(L.emptyFile);
    var project;
    try {
      project = await ENGINE.loadProjectFromArrayBuffer(buffer);
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: error.message || error }));
    }
    if (myRun !== runId) return;
    var base = file.name.replace(/\.sb3$/i, "") || "project";
    finishLoad(project, base, humanSize(buffer.byteLength));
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
      throw new Error(fmt(L.fetchFailed, { what: what, error: String(error && error.message || error) }));
    });
  }

  async function fetchMeta(id) {
    var lastError = null;
    for (var i = 0; i < SCRATCH_META.length; i++) {
      try {
        var text = await request(SCRATCH_META[i] + encodeURIComponent(id), L.metaResource, "text");
        var meta = JSON.parse(text);
        if (meta && typeof meta.project_token === "string" && meta.project_token) return meta;
        lastError = new Error(L.fetchNoToken);
      } catch (error) {
        lastError = error;
        if (error && error.status === 404) throw new Error(fmt(L.fetchNotFound, { id: id }));
      }
    }
    throw lastError || new Error(L.fetchNoToken);
  }

  async function loadRemoteProject(raw, myRun) {
    var id = ENGINE.parseProjectId(raw);
    if (!id) throw new Error(L.fetchInvalidId);

    setPhase(fmt(L.fetchingMeta, { id: id }));
    var meta = await fetchMeta(id);
    if (myRun !== runId) return;
    var token = meta && meta.project_token;
    if (!token) throw new Error(L.fetchNoToken);

    setPhase(L.fetchingProject);
    var url = SCRATCH_PROJECT + encodeURIComponent(id) + "?token=" + encodeURIComponent(token);
    var text = await request(url, L.projectResource, "text");
    if (myRun !== runId) return;
    if (!text) throw new Error(L.fetchEmptyProject);
    var project;
    try {
      project = JSON.parse(text);
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: error.message || error }));
    }
    if (myRun !== runId) return;
    var title = (meta && meta.title) ? String(meta.title) : ("project-" + id);
    finishLoad(project, ENGINE.sanitizeName(title) || ("project-" + id), "Scratch #" + id);
  }

  async function downloadZip() {
    if (!state.loaded || !state.project || state.busy) return;
    if (state.scriptCount === 0) { showInputError(L.noScripts); return; }
    var myRun = ++runId;
    showInputError("");
    setBusy(true);
    try {
      var options = {
        format: getFormat(),
        scope: getScope(),
        layout: getLayout(),
        scale: parseFloat($("optScale").value) || 2,
        textToPaths: $("optTextToPaths").checked,
        lang: getScriptLang(),
        fontUrl: (LANG === "ja" ? "../vendor/NotoSans-Regular.woff2" : "vendor/NotoSans-Regular.woff2"),
        pathFontUrl: (LANG === "ja" ? "../vendor/NotoSans-Regular.ttf" : "vendor/NotoSans-Regular.ttf"),
      };
      setPhase(L.exporting);
      if (getScriptLang() === "ja") await ensureJapanesePack();
      var result = await ENGINE.exportScripts(state.project, options, function (p) {
        if (myRun !== runId) return;
        if (p && p.message) setPhase(p.message);
      });
      if (myRun !== runId) return;
      var name = (state.zipBase || "project") + "-scripts.zip";
      var a = document.createElement("a");
      var url = URL.createObjectURL(result.blob);
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setStatus(L.statusOk, fmt(L.exportDone, { n: result.exportedCount }), "OK");
      setPhase(L.complete);
    } catch (error) {
      if (myRun !== runId) return;
      showError(fmt(L.exportFailed, { error: error && error.message || error }));
    } finally {
      if (myRun === runId) setBusy(false);
    }
  }

  function openFilePicker() { $("fileInput").click(); }

  function handleFiles(files) {
    var file = files && files[0];
    if (!file) return;
    if (!/\.sb3$/i.test(file.name)) {
      showInputError(L.invalidFile);
      return;
    }
    showInputError("");
    $("fileRow").hidden = false;
    $("fileName").textContent = file.name;
    $("fileSize").textContent = humanSize(file.size);
    var myRun = ++runId;
    resetReport();
    // keep fileRow visible
    $("fileRow").hidden = false;
    $("fileName").textContent = file.name;
    $("fileSize").textContent = humanSize(file.size);
    setBusy(true);
    loadLocalFile(file, myRun).catch(function (error) {
      if (myRun !== runId) return;
      showError(error && error.message || String(error));
    }).finally(function () {
      if (myRun === runId) setBusy(false);
    });
  }

  function clearInput() {
    $("fileInput").value = "";
    $("fileRow").hidden = true;
    $("fileName").textContent = "project.sb3";
    $("fileSize").textContent = "—";
    showInputError("");
    runId++;
    resetReport();
  }

  function setupDropzone() {
    var dz = $("dropzone");
    dz.addEventListener("click", openFilePicker);
    dz.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFilePicker(); }
    });
    dz.addEventListener("dragover", function (e) { e.preventDefault(); dz.classList.add("is-dragover"); });
    dz.addEventListener("dragleave", function () { dz.classList.remove("is-dragover"); });
    dz.addEventListener("drop", function (e) {
      e.preventDefault();
      dz.classList.remove("is-dragover");
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });
    $("fileInput").addEventListener("change", function (e) { handleFiles(e.target.files); });
    $("clearBtn").addEventListener("click", clearInput);
  }

  function setupIdForm() {
    $("idForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var raw = $("projectId").value.trim();
      if (!raw) { showInputError(L.fetchInvalidId); return; }
      showInputError("");
      var myRun = ++runId;
      resetReport();
      setBusy(true);
      loadRemoteProject(raw, myRun).catch(function (error) {
        if (myRun !== runId) return;
        showError(error && error.message || String(error));
      }).finally(function () {
        if (myRun === runId) setBusy(false);
      });
    });
  }

  function setupOptions() {
    var inputs = document.querySelectorAll('input[name="format"], input[name="scope"], input[name="layout"], input[name="outlang"], #optTextToPaths, #optScale');
    for (var i = 0; i < inputs.length; i++) {
      inputs[i].addEventListener("change", function () {
        syncOptionState();
        render();
      });
    }
  }

  function setupDownload() {
    $("downloadZipBtn").addEventListener("click", downloadZip);
    $("downloadZipBtnSide").addEventListener("click", downloadZip);
  }

  function setupTheme() {
    var btns = document.querySelectorAll("[data-theme-set]");
    function apply(theme) {
      document.documentElement.setAttribute("data-theme", theme);
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme === "dark" ? "#161615" : "#f4f4f2");
      try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
      for (var i = 0; i < btns.length; i++) {
        btns[i].setAttribute("aria-pressed", btns[i].getAttribute("data-theme-set") === theme ? "true" : "false");
      }
    }
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function () { apply(this.getAttribute("data-theme-set")); });
    }
    var current = document.documentElement.getAttribute("data-theme") || "light";
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute("aria-pressed", btns[j].getAttribute("data-theme-set") === current ? "true" : "false");
    }
  }

  function init() {
    if ($("engineVersion")) $("engineVersion").textContent = "v" + (ENGINE.VERSION || "1.0");
    setupDropzone();
    setupIdForm();
    setupOptions();
    setupDownload();
    setupTheme();
    syncOptionState();
    resetReport();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
