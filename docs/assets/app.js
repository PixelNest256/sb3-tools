/* SB3 Asset Downloader — page controller. */
(function () {
  "use strict";

  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";
  var ENGINE = window.SB3_ASSETS;

  var STRINGS = {
    en: {
      ready: "Ready",
      reading: "Reading {name}…",
      extractingAssets: "Extracting assets from the .sb3…",
      buildingZip: "Building the ZIP…",
      complete: "Complete",
      failed: "Failed",
      invalidFile: "Choose an .sb3 file.",
      emptyFile: "That file is empty. Choose a Scratch project.",
      noProject: "project.json was not found inside the archive.",
      badProject: "Could not parse project.json: {error}",
      missingTargets: "missing targets",
      zipFailed: "Could not build the ZIP: {error}",
      zipDone: "ZIP ready: {n} file(s), {size}.",
      zipDoneMissing: "ZIP ready: {n} file(s), {size}. {m} asset(s) were missing and skipped.",
      noAssetsSelected: "Nothing is selected to download. Enable at least one asset type above.",
      noAssetsDownloadable: "No selected asset could be read, so there is nothing to download.",
      // Scratch project fetch
      fetchingMeta: "Looking up project #{id}…",
      fetchingProject: "Downloading project…",
      fetchingAssets: "Downloading assets from Scratch ({done}/{total})…",
      fetchInvalidId: "Enter a Scratch project ID (digits) or a project URL.",
      fetchNoToken: "Scratch did not return a project token. The project may be unshared.",
      fetchNotFound: "Scratch project #{id} was not found or is not shared.",
      fetchStatus: "Could not fetch {what} (HTTP {status}).",
      fetchFailed: "Could not fetch {what}: {error}",
      fetchEmptyProject: "The Scratch project data was empty.",
      fetchAllAssetsFailed: "None of the project's assets could be downloaded from Scratch.",
      metaResource: "project information",
      projectResource: "project data",
      assetResource: "assets",
      remoteSource: "Scratch project #{id}",
      // readout / report
      input: "input",
      downloaded: "downloaded",
      assets: "assets",
      costumes: "costumes",
      sounds: "sounds",
      totalSize: "total size",
      statusLabel: "status",
      statusReady: "—",
      statusOk: "Ready to download",
      statusNoAssets: "No assets",
      statusReadError: "Read error",
      noteChoose: "Choose a project to download its assets.",
      noteNoAssets: "This project has no costumes, sounds, or files to export.",
      noteMissing: "{m} asset(s) are missing from the input and will be skipped.",
      noteOk: "{n} asset(s) selected. The ZIP uses the names shown in the editor.",
      downloadZip: "Download ZIP"
    },
    ja: {
      ready: "準備完了",
      reading: "{name} を読み込んでいます…",
      extractingAssets: ".sb3 からアセットを抽出しています…",
      buildingZip: "ZIP を作成しています…",
      complete: "完了",
      failed: "失敗",
      invalidFile: ".sb3 を選んでください。",
      emptyFile: "ファイルが空です。Scratch プロジェクトを選んでください。",
      noProject: "アーカイブ内に project.json が見つかりません。",
      badProject: "project.json を解析できませんでした: {error}",
      missingTargets: "targets がありません",
      zipFailed: "ZIP を作成できませんでした: {error}",
      zipDone: "ZIP ができました: {n} 件、{size}。",
      zipDoneMissing: "ZIP ができました: {n} 件、{size}。{m} 件のアセットが見つからず除外されました。",
      noAssetsSelected: "ダウンロードするものが選択されていません。上のアセット種別を1つ以上有効にしてください。",
      noAssetsDownloadable: "選択されたアセットを読み取れなかったため、ダウンロードできるものがありません。",
      // Scratch プロジェクトの取得
      fetchingMeta: "プロジェクト #{id} を照会しています…",
      fetchingProject: "プロジェクトをダウンロードしています…",
      fetchingAssets: "Scratch からアセットをダウンロードしています（{done}/{total}）…",
      fetchInvalidId: "Scratch のプロジェクト ID（数字）またはプロジェクト URL を入力してください。",
      fetchNoToken: "Scratch からプロジェクトトークンが返りませんでした。非公開プロジェクトの可能性があります。",
      fetchNotFound: "Scratch プロジェクト #{id} が見つからないか、共有されていません。",
      fetchStatus: "{what} を取得できませんでした（HTTP {status}）。",
      fetchFailed: "{what} を取得できませんでした: {error}",
      fetchEmptyProject: "Scratch のプロジェクトデータが空です。",
      fetchAllAssetsFailed: "プロジェクトのアセットを Scratch から1件もダウンロードできませんでした。",
      metaResource: "プロジェクト情報",
      projectResource: "プロジェクトデータ",
      assetResource: "アセット",
      remoteSource: "Scratch プロジェクト #{id}",
      // readout / report
      input: "入力",
      downloaded: "取得量",
      assets: "アセット",
      costumes: "コスチューム",
      sounds: "音声",
      totalSize: "合計サイズ",
      statusLabel: "状態",
      statusReady: "—",
      statusOk: "ダウンロード可能",
      statusNoAssets: "アセットなし",
      statusReadError: "読み込みエラー",
      noteChoose: "プロジェクトを選ぶとアセットをダウンロードできます。",
      noteNoAssets: "このプロジェクトには書き出せるコスチューム・音声・ファイルがありません。",
      noteMissing: "{m} 件のアセットが入力に見つからず、除外されます。",
      noteOk: "{n} 件のアセットを選択中です。ZIP 内のファイル名はエディタの表示名で付けられます。",
      downloadZip: "ZIP をダウンロード"
    }
  };

  var L = STRINGS[LANG];
  var $ = function (id) { return document.getElementById(id); };
  var THEME_KEY = "sb3-assets-theme-v1";
  var ASSET_CONCURRENCY = 32;
  var FETCH_TIMEOUT = 60000;

  var state = {
    assets: [],
    bytesByKey: new Map(), // lower-cased md5ext / file name -> Uint8Array
    zipBase: "project",
    loaded: false,
    busy: false,
    objectUrl: null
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
  function fileNameOf(path) {
    return String(path || "").split(/[\\\/]/).pop() || "";
  }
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

  function bytesFor(asset) {
    var key = String((asset && asset.md5ext) || "").toLowerCase();
    return state.bytesByKey.get(key) || null;
  }

  function selectedAssets() {
    var includeCostumes = $("optCostumes").checked;
    var includeSounds = $("optSounds").checked;
    var includeFiles = $("optFiles").checked;
    return state.assets.filter(function (asset) {
      if (asset.type === "costume" || asset.type === "backdrop") return includeCostumes;
      if (asset.type === "sound") return includeSounds;
      return includeFiles; // unreferenced files
    });
  }

  function selectedWithPaths() {
    return ENGINE.assignExportNames(selectedAssets(), {
      groupBySprite: $("layoutSprite").checked
    });
  }

  function render() {
    var selected = selectedWithPaths();
    var downloadable = selected.filter(function (asset) { return !!bytesFor(asset); });
    var missing = selected.length - downloadable.length;
    var totalSize = downloadable.reduce(function (sum, asset) {
      return sum + bytesFor(asset).byteLength;
    }, 0);
    var costumeCount = selected.filter(function (a) {
      return a.type === "costume" || a.type === "backdrop";
    }).length;
    var soundCount = selected.filter(function (a) { return a.type === "sound"; }).length;

    $("optionsPanel").hidden = !state.loaded;
    $("assetValue").textContent = state.loaded
      ? selected.length + " / " + state.assets.length : "—";
    $("costumeValue").textContent = state.loaded ? costumeCount : "—";
    $("soundValue").textContent = state.loaded ? soundCount : "—";
    $("sizeValue").textContent = state.loaded && downloadable.length ? humanSize(totalSize) : "—";

    $("downloadZipBtn").disabled = !state.loaded || !selected.length || state.busy;
    $("downloadZipBtnSide").disabled = !state.loaded || !selected.length || state.busy;

    if (!state.loaded) return;

    if (!state.assets.length) {
      setStatus(L.statusNoAssets, L.noteNoAssets, "NONE");
    } else if (!selected.length) {
      setStatus(L.statusReady, L.noAssetsSelected, null);
    } else {
      setStatus(
        L.statusOk,
        missing ? fmt(L.noteMissing, { m: missing }) : fmt(L.noteOk, { n: selected.length }),
        missing ? "WARN" : "OK"
      );
    }
  }

  function resetReport() {
    state.assets = [];
    state.bytesByKey = new Map();
    state.loaded = false;
    state.busy = false;
    $("fileValue").textContent = "—";
    $("assetValue").textContent = "—";
    $("costumeValue").textContent = "—";
    $("soundValue").textContent = "—";
    $("sizeValue").textContent = "—";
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
    if (state.loaded) render();
  }

  // ---------------------------------------------------------- local .sb3

  async function loadFromZip(zip, zipBase, myRun) {
    var names = Object.keys(zip.files);
    var projectName = null;
    names.forEach(function (name) {
      if (zip.files[name].dir) return;
      if (/^project\.json$/i.test(name)) projectName = name;
    });
    if (!projectName) {
      names.forEach(function (name) {
        if (!projectName && !zip.files[name].dir && /(^|\/)project\.json$/i.test(name)) {
          projectName = name;
        }
      });
    }
    if (!projectName) throw new Error(L.noProject);
    var project;
    try {
      project = JSON.parse(await zip.file(projectName).async("text"));
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: error.message || error }));
    }
    if (!project || !Array.isArray(project.targets)) {
      throw new Error(fmt(L.badProject, { error: L.missingTargets }));
    }

    setPhase(L.extractingAssets);
    var entryNames = names.filter(function (name) { return !zip.files[name].dir; });
    var bytesByKey = new Map();
    for (var i = 0; i < entryNames.length; i++) {
      if (myRun !== runId) return null;
      var entryName = entryNames[i];
      var base = fileNameOf(entryName);
      if (/^project\.json$/i.test(base)) continue;
      var key = base.toLowerCase();
      if (bytesByKey.has(key)) continue;
      try {
        bytesByKey.set(key, await zip.file(entryName).async("uint8array"));
      } catch (_) { /* unreadable entry: assets referencing it stay missing */ }
    }
    if (myRun !== runId) return null;
    return {
      project: project,
      assets: ENGINE.collectAssets(project, entryNames),
      bytesByKey: bytesByKey,
      zipBase: zipBase
    };
  }

  async function loadLocalFile(file, myRun) {
    setPhase(fmt(L.reading, { name: file.name }));
    var buffer = await file.arrayBuffer();
    if (!buffer.byteLength) throw new Error(L.emptyFile);
    var zip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: error.message || error }));
    }
    var result = await loadFromZip(zip, file.name.replace(/\.sb3$/i, ""), myRun);
    if (!result || myRun !== runId) return;
    finishLoad(result);
    $("fileLabel").textContent = L.input;
    $("fileValue").textContent = humanSize(buffer.byteLength);
  }

  // --------------------------------------------- public Scratch project

  var SCRATCH_META = [
    "https://trampoline.turbowarp.org/api/projects/",
    "https://trampoline.turbowarp.xyz/api/projects/"
  ];
  var SCRATCH_PROJECT = "https://projects.scratch.mit.edu/";
  var SCRATCH_ASSET = "https://assets.scratch.mit.edu/internalapi/asset/";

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

  function eachLimit(items, limit, worker) {
    var next = 0;
    var runners = [];
    var count = Math.min(limit, items.length);
    for (var i = 0; i < count; i++) {
      runners.push((async function () {
        while (true) {
          var index = next++;
          if (index >= items.length) return;
          await worker(items[index], index);
        }
      })());
    }
    return Promise.all(runners);
  }

  async function fetchMeta(id) {
    var lastError = null;
    for (var i = 0; i < SCRATCH_META.length; i++) {
      try {
        return JSON.parse(await request(
          SCRATCH_META[i] + encodeURIComponent(id), L.metaResource, "text"
        ));
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error(fmt(L.fetchNotFound, { id: id }));
  }

  async function loadScratchProject(id, myRun) {
    setPhase(fmt(L.fetchingMeta, { id: id }));
    var meta;
    try {
      meta = await fetchMeta(id);
    } catch (error) {
      if (error && error.status === 404) throw new Error(fmt(L.fetchNotFound, { id: id }));
      throw error;
    }
    if (!meta || !meta.project_token) {
      if (meta && (meta.id || meta.title)) throw new Error(fmt(L.fetchNoToken, {}));
      throw new Error(fmt(L.fetchNotFound, { id: id }));
    }
    if (myRun !== runId) return;
    $("fileName").textContent = String(meta.title || fmt(L.remoteSource, { id: id }));
    $("fileSize").textContent = "#" + id;

    setPhase(L.fetchingProject);
    var buffer = await request(
      SCRATCH_PROJECT + encodeURIComponent(id) + "?token=" + encodeURIComponent(meta.project_token),
      L.projectResource, "arrayBuffer"
    );
    if (!buffer || !buffer.byteLength) throw new Error(L.fetchEmptyProject);
    if (myRun !== runId) return;
    $("fileLabel").textContent = L.downloaded;
    $("fileValue").textContent = humanSize(buffer.byteLength);
    var zipBase = String(meta.title || "").trim() || ("scratch-" + id);

    // Scratch may answer with a full .sb3 ZIP or with bare project.json.
    var head = new Uint8Array(buffer.slice(0, 2));
    if (head[0] === 0x50 && head[1] === 0x4b) {
      var zip = await JSZip.loadAsync(buffer);
      var zipResult = await loadFromZip(zip, zipBase, myRun);
      if (!zipResult || myRun !== runId) return;
      finishLoad(zipResult);
      return;
    }

    var project;
    try {
      project = JSON.parse(new TextDecoder("utf-8").decode(buffer));
    } catch (error) {
      throw new Error(fmt(L.badProject, { error: error.message || error }));
    }
    if (!project || !Array.isArray(project.targets)) {
      throw new Error(fmt(L.badProject, { error: L.missingTargets }));
    }

    var assets = ENGINE.collectAssets(project, null);
    var md5exts = ENGINE.uniqueMd5exts(assets);
    var bytesByKey = new Map();
    var done = 0;
    if (md5exts.length) {
      setPhase(fmt(L.fetchingAssets, { done: 0, total: md5exts.length }));
      await eachLimit(md5exts, ASSET_CONCURRENCY, async function (md5ext) {
        try {
          var data = await request(
            SCRATCH_ASSET + encodeURIComponent(md5ext) + "/get/", L.assetResource, "arrayBuffer"
          );
          bytesByKey.set(String(md5ext).toLowerCase(), new Uint8Array(data));
        } catch (_) { /* stays missing; the rest still export */ }
        done += 1;
        if (myRun === runId) {
          setPhase(fmt(L.fetchingAssets, { done: done, total: md5exts.length }));
        }
      });
    }
    if (myRun !== runId) return;
    if (md5exts.length && !bytesByKey.size) throw new Error(L.fetchAllAssetsFailed);
    finishLoad({ project: project, assets: assets, bytesByKey: bytesByKey, zipBase: zipBase });
  }

  function finishLoad(result) {
    state.assets = result.assets;
    state.bytesByKey = result.bytesByKey;
    state.zipBase = result.zipBase || "project";
    state.loaded = true;
    setBusy(false);
    render();
    setPhase(L.complete);
  }

  function handleError(error, myRun) {
    if (myRun !== runId) return;
    state.loaded = false;
    $("optionsPanel").hidden = true;
    setBusy(false);
    showError(String(error && error.message || error));
    render();
  }

  // ------------------------------------------------------------ download

  async function downloadZip() {
    if (state.busy || !state.loaded) return;
    var selected = selectedWithPaths();
    if (!selected.length) { showError(L.noAssetsSelected); return; }
    var downloadable = selected.filter(function (asset) { return !!bytesFor(asset); });
    if (!downloadable.length) { showError(L.noAssetsDownloadable); return; }

    setBusy(true);
    setPhase(L.buildingZip);
    try {
      var built = await ENGINE.buildZip(selected, function (asset) {
        return bytesFor(asset);
      }, JSZip);
      var blob = new Blob([built.buffer], { type: "application/zip" });
      if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = state.objectUrl;
      link.download = ENGINE.sanitizeComponent(state.zipBase, "project") + "-assets.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () {
        if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
        state.objectUrl = null;
      }, 4000);
      setPhase(built.missing
        ? fmt(L.zipDoneMissing, { n: built.included, size: humanSize(blob.size), m: built.missing })
        : fmt(L.zipDone, { n: built.included, size: humanSize(blob.size) }));
    } catch (error) {
      setPhase(fmt(L.zipFailed, { error: error && error.message || error }));
    }
    setBusy(false);
    render();
  }

  // --------------------------------------------------------------- events

  function setFile(file) {
    if (!file) return;
    if (!/\.sb3$/i.test(file.name)) { showError(L.invalidFile); return; }
    if (!file.size) { showError(L.emptyFile); return; }
    runId += 1;
    var myRun = runId;
    resetReport();
    $("fileName").textContent = file.name;
    $("fileSize").textContent = humanSize(file.size);
    $("fileRow").hidden = false;
    setBusy(true);
    loadLocalFile(file, myRun).then(function () {
      if (myRun === runId) setBusy(false);
    }).catch(function (error) { handleError(error, myRun); });
  }

  function fetchById(value) {
    if (state.busy) return;
    var id = ENGINE.parseProjectId(value);
    if (!id) {
      resetReport();
      showError(L.fetchInvalidId);
      $("projectId").focus();
      return;
    }
    runId += 1;
    var myRun = runId;
    resetReport();
    $("fileName").textContent = fmt(L.remoteSource, { id: id });
    $("fileSize").textContent = "";
    $("fileRow").hidden = false;
    setBusy(true);
    loadScratchProject(id, myRun).then(function () {
      if (myRun === runId) setBusy(false);
    }).catch(function (error) { handleError(error, myRun); });
  }

  var dropzone = $("dropzone");
  var input = $("fileInput");
  dropzone.addEventListener("click", function () { input.click(); });
  dropzone.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });
  input.addEventListener("change", function () {
    var file = input.files && input.files[0];
    input.value = "";
    setFile(file);
  });
  ["dragenter", "dragover"].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      dropzone.classList.add("is-drag");
    });
  });
  ["dragleave", "drop"].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      dropzone.classList.remove("is-drag");
    });
  });
  dropzone.addEventListener("drop", function (event) {
    var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    setFile(file);
  });
  window.addEventListener("dragover", function (event) { event.preventDefault(); });
  window.addEventListener("drop", function (event) { event.preventDefault(); });

  $("clearBtn").addEventListener("click", function () {
    runId += 1;
    resetReport();
    $("fileRow").hidden = true;
    $("fileName").textContent = "project.sb3";
    $("fileSize").textContent = "—";
    $("projectId").value = "";
    input.value = "";
    setBusy(false);
  });

  $("idForm").addEventListener("submit", function (event) {
    event.preventDefault();
    fetchById($("projectId").value);
  });

  ["optCostumes", "optSounds", "optFiles", "layoutSprite", "layoutFlat"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      if (state.loaded) render();
    });
  });

  $("downloadZipBtn").addEventListener("click", downloadZip);
  $("downloadZipBtnSide").addEventListener("click", downloadZip);

  // Theme switch.
  var themeButtons = Array.prototype.slice.call(
    document.querySelectorAll("button[data-theme-set]")
  );
  function setTheme(theme, persist) {
    var dark = theme === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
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
  setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", false);

  if (!ENGINE || typeof JSZip === "undefined") {
    showError(L.ready);
    return;
  }
  $("engineVersion").textContent = "v" + ENGINE.VERSION;
  resetReport();
})();
