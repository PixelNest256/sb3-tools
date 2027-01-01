/* SB3 Tools — shared public Scratch project fetch.
 *
 * Tools that accept a local .sb3 can also accept a Scratch project ID or URL.
 * This module resolves the ID, asks the TurboWarp trampoline for project
 * metadata + token, downloads the project data, and — when Scratch answers
 * with bare project.json instead of a full .sb3 ZIP — downloads every
 * referenced costume/sound and repacks a complete .sb3 in memory.
 *
 * Nothing is uploaded. The returned File is handed to the same local-file
 * pipeline as a file chosen with the file picker.
 */
(function () {
  "use strict";

  var META_HOSTS = [
    "https://trampoline.turbowarp.org/api/projects/",
    "https://trampoline.turbowarp.xyz/api/projects/"
  ];
  var PROJECT_HOST = "https://projects.scratch.mit.edu/";
  var ASSET_HOST = "https://assets.scratch.mit.edu/internalapi/asset/";
  var FETCH_TIMEOUT = 60000;
  var ASSET_CONCURRENCY = 32;

  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";

  var MESSAGES = {
    en: {
      invalidId: "Enter a Scratch project ID (digits) or a project URL.",
      noToken: "Scratch did not return a project token. The project may be unshared.",
      notFound: "Scratch project #{id} was not found or is not shared.",
      status: "Could not fetch {what} (HTTP {status}).",
      failed: "Could not fetch {what}: {error}",
      emptyProject: "The Scratch project data was empty.",
      badProject: "The downloaded project.json could not be read: {error}",
      missingTargets: "The downloaded data is not a Scratch project (no targets).",
      allAssetsFailed: "None of the project's assets could be downloaded from Scratch.",
      metaResource: "project information",
      projectResource: "project data",
      assetResource: "assets",
      fetchingMeta: "Looking up project #{id}…",
      fetchingProject: "Downloading project…",
      fetchingAssets: "Downloading assets from Scratch ({done}/{total})…",
      buildingArchive: "Packing the downloaded project as .sb3…"
    },
    ja: {
      invalidId: "Scratch プロジェクトの ID（数字）またはプロジェクト URL を入力してください。",
      noToken: "Scratch からプロジェクトトークンを取得できませんでした。非公開プロジェクトの可能性があります。",
      notFound: "Scratch プロジェクト #{id} が見つからないか、公開されていません。",
      status: "{what} を取得できませんでした（HTTP {status}）。",
      failed: "{what} を取得できませんでした: {error}",
      emptyProject: "Scratch プロジェクトのデータが空でした。",
      badProject: "ダウンロードした project.json を読み取れませんでした: {error}",
      missingTargets: "ダウンロードしたデータは Scratch プロジェクトではありません（targets がありません）。",
      allAssetsFailed: "プロジェクトのアセットを Scratch から1件もダウンロードできませんでした。",
      metaResource: "プロジェクト情報",
      projectResource: "プロジェクトデータ",
      assetResource: "アセット",
      fetchingMeta: "プロジェクト #{id} を照会しています…",
      fetchingProject: "プロジェクトをダウンロードしています…",
      fetchingAssets: "Scratch からアセットをダウンロードしています（{done}/{total}）…",
      buildingArchive: "ダウンロードしたプロジェクトを .sb3 にまとめています…"
    }
  };

  function msg(key, vars) {
    var template = (MESSAGES[LANG] && MESSAGES[LANG][key]) || MESSAGES.en[key] || key;
    return String(template).replace(/\{(\w+)\}/g, function (match, name) {
      return vars && Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match;
    });
  }

  // Accepts a bare numeric ID or a scratch.mit.edu / TurboWarp project URL.
  function parseProjectId(value) {
    var text = String(value == null ? "" : value).trim();
    if (/^\d{1,20}$/.test(text)) return text;
    var match = text.match(
      /(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i
    );
    return match ? match[1] : "";
  }

  // Turn a project title into a safe file stem; fall back to the numeric ID.
  function safeFileBase(title, id) {
    var base = String(title == null ? "" : title)
      .normalize("NFKC")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "")
      .trim();
    if (!base) base = "scratch-" + id;
    if (base.length > 120) base = base.slice(0, 120).replace(/\s+$/g, "");
    return base || ("scratch-" + id);
  }

  function request(url, what, responseType) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT) : null;
    var options = { cache: "no-store" };
    if (controller) options.signal = controller.signal;
    return fetch(url, options).then(function (response) {
      if (timer) clearTimeout(timer);
      if (!response.ok) {
        var error = new Error(msg("status", { what: what, status: response.status }));
        error.status = response.status;
        throw error;
      }
      return responseType === "text" ? response.text() : response.arrayBuffer();
    }, function (error) {
      if (timer) clearTimeout(timer);
      if (error && error.name === "AbortError") {
        throw new Error(msg("failed", { what: what, error: "timeout" }));
      }
      throw new Error(msg("failed", {
        what: what,
        error: String(error && error.message || error)
      }));
    });
  }

  function fetchMeta(id) {
    var lastError = null;
    function attempt(index) {
      if (index >= META_HOSTS.length) {
        throw lastError || new Error(msg("notFound", { id: id }));
      }
      return request(
        META_HOSTS[index] + encodeURIComponent(id),
        msg("metaResource"),
        "text"
      ).then(function (text) {
        return JSON.parse(text);
      }).catch(function (error) {
        lastError = error;
        return attempt(index + 1);
      });
    }
    return attempt(0);
  }

  // Unique md5ext / assetId.dataFormat references used by costumes & sounds.
  function collectAssetRefs(project) {
    var seen = Object.create(null);
    var refs = [];
    var targets = Array.isArray(project.targets) ? project.targets : [];
    targets.forEach(function (target) {
      if (!target || typeof target !== "object") return;
      ["costumes", "sounds"].forEach(function (kind) {
        var list = Array.isArray(target[kind]) ? target[kind] : [];
        list.forEach(function (asset) {
          if (!asset || typeof asset !== "object") return;
          var md5ext = asset.md5ext ||
            (asset.assetId && asset.dataFormat ? asset.assetId + "." + asset.dataFormat : "");
          md5ext = String(md5ext || "").trim();
          if (!md5ext) return;
          var key = md5ext.toLowerCase();
          if (seen[key]) return;
          seen[key] = true;
          refs.push(md5ext);
        });
      });
    });
    return refs;
  }

  function runWithConcurrency(items, limit, worker) {
    var next = 0;
    var runners = [];
    var count = Math.max(1, Math.min(limit, items.length));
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

  function downloadAssets(refs, onPhase) {
    var bytesByName = new Map();
    var done = 0;
    if (!refs.length) return Promise.resolve(bytesByName);
    return runWithConcurrency(refs, ASSET_CONCURRENCY, function (md5ext) {
      var url = ASSET_HOST + encodeURIComponent(md5ext) + "/get/";
      return request(url, msg("assetResource"), "arrayBuffer").then(function (buffer) {
        if (buffer && buffer.byteLength) {
          bytesByName.set(md5ext, new Uint8Array(buffer));
        }
      }).catch(function () {
        // A single missing asset stays absent; the caller decides whether a
        // total failure is fatal. Repair can placeholder missing media.
      }).then(function () {
        done += 1;
        onPhase(msg("fetchingAssets", { done: done, total: refs.length }));
      });
    }).then(function () { return bytesByName; });
  }

  var jszipPromise = null;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = src;
      script.onload = function () { script.remove(); resolve(); };
      script.onerror = function () {
        script.remove();
        reject(new Error("Could not load " + src));
      };
      document.head.appendChild(script);
    });
  }

  function ensureJSZip(jszipUrl) {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (jszipPromise) return jszipPromise;
    if (!jszipUrl) return Promise.reject(new Error("JSZip is required to repack the project."));
    jszipPromise = loadScript(jszipUrl).then(function () {
      if (!window.JSZip) throw new Error("JSZip did not load.");
      return window.JSZip;
    }).catch(function (error) {
      jszipPromise = null;
      throw error;
    });
    return jszipPromise;
  }

  function isZipBuffer(buffer) {
    if (!buffer || buffer.byteLength < 2) return false;
    var bytes = new Uint8Array(buffer, 0, 2);
    return bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
  }

  /**
   * Resolve `value` (ID or URL) and return `{ file, id, title, jsonOnly,
   * assetCount, downloadedCount }`. `options.onPhase(text)` receives
   * localized progress messages; `options.jszipUrl` points at the tool's
   * vendored jszip.min.js for the JSON-only repack path.
   */
  function fetchProjectFile(value, options) {
    options = options || {};
    var onPhase = typeof options.onPhase === "function" ? options.onPhase : function () {};
    var id = parseProjectId(value);
    if (!id) return Promise.reject(new Error(msg("invalidId")));

    var meta;
    onPhase(msg("fetchingMeta", { id: id }));
    return fetchMeta(id).then(function (fetchedMeta) {
      meta = fetchedMeta;
      if (!meta || !meta.project_token) {
        if (meta && (meta.id || meta.title)) throw new Error(msg("noToken"));
        throw new Error(msg("notFound", { id: id }));
      }
      onPhase(msg("fetchingProject"));
      return request(
        PROJECT_HOST + encodeURIComponent(id) + "?token=" + encodeURIComponent(meta.project_token),
        msg("projectResource"),
        "arrayBuffer"
      );
    }).then(function (buffer) {
      if (!buffer || !buffer.byteLength) throw new Error(msg("emptyProject"));
      var title = meta && meta.title ? String(meta.title) : "";
      var base = safeFileBase(title, id);

      // Full .sb3 ZIP (some proxies return the packaged archive directly).
      if (isZipBuffer(buffer)) {
        return {
          file: new File([buffer], base + ".sb3", { type: "application/zip" }),
          id: id, title: title, jsonOnly: false, assetCount: 0, downloadedCount: 0
        };
      }

      // Bare project.json: parse, fetch every asset, repack a complete .sb3.
      var projectText = new TextDecoder("utf-8").decode(buffer);
      var project;
      try {
        project = JSON.parse(projectText);
      } catch (error) {
        throw new Error(msg("badProject", { error: error && error.message || error }));
      }
      if (!project || !Array.isArray(project.targets)) {
        throw new Error(msg("missingTargets"));
      }
      var refs = collectAssetRefs(project);
      return downloadAssets(refs, onPhase).then(function (assets) {
        if (refs.length && assets.size === 0) throw new Error(msg("allAssetsFailed"));
        onPhase(msg("buildingArchive"));
        return ensureJSZip(options.jszipUrl).then(function (JSZip) {
          var zip = new JSZip();
          // Keep the exact downloaded JSON text to avoid needless reformatting.
          zip.file("project.json", projectText);
          assets.forEach(function (bytes, name) { zip.file(name, bytes); });
          return zip.generateAsync({
            type: "arraybuffer",
            compression: "DEFLATE",
            compressionOptions: { level: 6 }
          });
        }).then(function (zipped) {
          return {
            file: new File([zipped], base + ".sb3", { type: "application/zip" }),
            id: id, title: title, jsonOnly: true,
            assetCount: refs.length, downloadedCount: assets.size
          };
        });
      });
    });
  }

  window.SB3Remote = {
    parseProjectId: parseProjectId,
    safeFileBase: safeFileBase,
    collectAssetRefs: collectAssetRefs,
    fetchProjectFile: fetchProjectFile,
    META_HOSTS: META_HOSTS,
    PROJECT_HOST: PROJECT_HOST,
    ASSET_HOST: ASSET_HOST
  };
})();
