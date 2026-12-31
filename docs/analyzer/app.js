/* SB3 Analyzer — page controller. */
(function () {
  "use strict";

  var LANG = /^ja\b/i.test(document.documentElement.lang || "") ? "ja" : "en";

  var STRINGS = {
    en: {
      ready: "Ready",
      chooseProject: "Choose a project to analyze.",
      analyzing: "Analyzing {name}…",
      complete: "Complete",
      failed: "Failed",
      invalidFile: "Choose an .sb3 file.",
      emptyFile: "That file is empty. Choose a Scratch project.",
      analyzeFailed: "Analysis failed.",
      projectJson: "project.json",
      mediaBytes: "media bytes",
      assetsCount: "assets",
      blocks: "blocks",
      fileSize: ".sb3 file",
      statusLabel: "status",
      statusOk: "No issues",
      statusWarn: "{n} warning(s)",
      limitText: "{size} / 5.0 MB ({pct}%)",
      overLimit: "over limit",
      limitNote: "Scratch upload limits: project.json 5 MB, each asset 10 MB.",
      secWarnings: "Warnings",
      secMedia: "Media by sprite",
      secBlocks: "Blocks by sprite",
      noWarnings: "No issues detected against the Scratch limits.",
      stage: "Stage", unreferenced: "unreferenced",
      warnProjectJsonTitle: "project.json over the limit",
      warnProjectJson: "project.json is {size}, which exceeds Scratch's 5 MB limit ({over} over).",
      warnAssetTitle: "Asset over the limit",
      warnAsset: "{name} is {size}, which exceeds Scratch's 10 MB per-asset limit (owner: {owner}).",
      unknownOwner: "unreferenced",
      // charts
      mediaSizeChart: "Media size by sprite",
      mediaCountChart: "Assets by sprite",
      blocksChart: "Blocks by sprite",
      others: "Others",
      total: "total",
      noData: "No data to chart.",
      jsonOnlyNote: "Media sizes are unavailable: Scratch returned project.json only, without the .sb3 media files. Block counts and internal IDs are still shown.",
      // internal IDs
      idsBlocks: "Blocks",
      idsVariables: "Variables",
      idsLists: "Lists",
      idsBroadcasts: "Broadcasts",
      idsArguments: "Procedure arguments",
      idsMonitors: "Monitors",
      idsComments: "Comments",
      idsTruncated: "Showing the first {shown} of {total}.",
      idStyleLabel: "ID style",
      idStyleScratch: "Likely Scratch",
      idStyleCompressed: "Likely shortened",
      idStyleTurbowarp: "Likely TurboWarp",
      idStyleMixed: "Likely mixed",
      idStyleOther: "Unknown style",
      idStyleInsufficient: "Too few IDs",
      idLikelyScratch: "Likely created or saved in Scratch with no ID compression applied — {p}% of IDs are Scratch-style 20-character strings.",
      idLikelyCompressed: "Likely processed by an ID-shortening tool — {p}% of IDs are short (4 characters or fewer).",
      idShortSequential: "The short IDs form a packed sequence (A, B, C, …), as produced by renumbering compressors.",
      idLikelyTurbowarp: "Likely saved by TurboWarp — {p}% of block IDs are short, packed TurboWarp-style IDs, while variable, list, and broadcast IDs remain long Scratch-style IDs (TurboWarp renumbers only block and comment IDs on save).",
      idLikelyTurbowarpNoStores: "Likely saved by TurboWarp — most block IDs are short, packed TurboWarp-style IDs (TurboWarp renumbers only block and comment IDs on save).",
      idLikelyMixed: "Likely only partly processed, or edited after processing — Scratch-style 20-character IDs ({p20}%) and short IDs ({ps}%) are mixed. Editing again in an editor can produce such a mix.",
      idLikelyOther: "The ID style is uncommon, so the likely origin is unclear — possibly a third-party editor or tool.",
      idLikelyInsufficient: "Too few IDs ({n}) to judge the likely origin.",
      // public Scratch project fetch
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
      remoteSource: "Scratch project #{id}",
      footerLeft: "SB3 Analyzer · everything runs in your browser; files are never uploaded.",
      footerRight: "MIT License"
    },
    ja: {
      ready: "準備完了",
      chooseProject: "プロジェクトを選ぶと解析します。",
      analyzing: "{name} を解析しています…",
      complete: "完了",
      failed: "失敗",
      invalidFile: ".sb3 を選んでください。",
      emptyFile: "ファイルが空です。Scratch プロジェクトを選んでください。",
      analyzeFailed: "解析に失敗しました。",
      projectJson: "project.json",
      mediaBytes: "メディア",
      assetsCount: "アセット数",
      blocks: "ブロック数",
      fileSize: ".sb3 ファイル",
      statusLabel: "状態",
      statusOk: "問題なし",
      statusWarn: "警告 {n} 件",
      limitText: "{size} / 5.0 MB（{pct}%）",
      overLimit: "上限超過",
      limitNote: "Scratch の上限: project.json は 5 MB、アセット1件あたり 10 MB。",
      secWarnings: "警告",
      secMedia: "スプライト別メディア",
      secBlocks: "スプライト別ブロック数",
      noWarnings: "Scratch の上限に対して問題は見つかりませんでした。",
      stage: "ステージ", unreferenced: "未参照",
      warnProjectJsonTitle: "project.json が上限超過",
      warnProjectJson: "project.json は {size} で、Scratch の 5 MB 制限を {over} 超えています。",
      warnAssetTitle: "アセットが上限超過",
      warnAsset: "{name} は {size} で、Scratch のアセット上限 10 MB を超えています（所有: {owner}）。",
      unknownOwner: "未参照",
      mediaSizeChart: "スプライト別メディア容量",
      mediaCountChart: "スプライト別アセット数",
      blocksChart: "スプライト別ブロック数",
      others: "その他",
      total: "合計",
      noData: "表示できるデータがありません。",
      jsonOnlyNote: "メディア容量は表示できません。Scratch から project.json のみが返され、.sb3 のメディアファイルが含まれていません。ブロック数と内部IDは表示しています。",
      idsBlocks: "ブロック",
      idsVariables: "変数",
      idsLists: "リスト",
      idsBroadcasts: "放送",
      idsArguments: "手続きの引数",
      idsMonitors: "モニター",
      idsComments: "コメント",
      idsTruncated: "合計 {total} 件のうち、先頭 {shown} 件を表示しています。",
      idStyleLabel: "ID形式",
      idStyleScratch: "Scratchの可能性高",
      idStyleCompressed: "短縮加工の可能性高",
      idStyleTurbowarp: "TurboWarpの可能性高",
      idStyleMixed: "混在の可能性高",
      idStyleOther: "形式不明",
      idStyleInsufficient: "ID不足",
      idLikelyScratch: "Scratchで作成・保存され、ID圧縮はされていない可能性が高いです（20文字のScratch形式IDが{p}%）。",
      idLikelyCompressed: "IDを短縮するツールで加工された可能性が高いです（4文字以下の短いIDが{p}%）。",
      idShortSequential: "短いIDがA・B・C…の連番になっており、振り直し型の圧縮で見られる形です。",
      idLikelyTurbowarp: "TurboWarpで保存された可能性が高いです（ブロックIDの{p}%がTurboWarp形式の短い連番で、変数・リスト・放送IDは長いScratch形式のままです。TurboWarpは保存時にブロックとコメントのIDだけを振り直します）。",
      idLikelyTurbowarpNoStores: "TurboWarpで保存された可能性が高いです（ブロックIDの多くがTurboWarp形式の短い連番です。TurboWarpは保存時にブロックとコメントのIDだけを振り直します）。",
      idLikelyMixed: "一部だけ加工されたか、加工後に編集された可能性が高いです（20文字ID {p20}%／短いID {ps}%）。エディタで編集し直すとこうした混在が生じます。",
      idLikelyOther: "IDの形式が一般的ではないため可能性は判断できません。サードパーティ製のエディタやツールで作られた可能性があります。",
      idLikelyInsufficient: "IDが{n}件しかないため、作られた可能性は判定できません。",
      fetchingMeta: "プロジェクト #{id} を検索しています…",
      fetchingProject: "プロジェクトをダウンロードしています…",
      fetchInvalidId: "Scratch プロジェクトの ID（数字）または URL を入力してください。",
      fetchNoToken: "Scratch からプロジェクトトークンを取得できませんでした。プロジェクトが非公開の可能性があります。",
      fetchNotFound: "Scratch プロジェクト #{id} が見つからないか、公開されていません。",
      fetchStatus: "{what} を取得できませんでした（HTTP {status}）。",
      fetchFailed: "{what} を取得できませんでした: {error}",
      fetchEmptyProject: "Scratch プロジェクトのデータが空でした。",
      metaResource: "プロジェクト情報",
      projectResource: "プロジェクトデータ",
      remoteSource: "Scratch プロジェクト #{id}",
      footerLeft: "SB3 Analyzer · すべてブラウザ内で処理され、ファイルは送信されません。",
      footerRight: "MIT ライセンス"
    }
  };

  var L = STRINGS[LANG];

  function fmt(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, function (match, key) {
      return vars && Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
    });
  }

  var APP_BASE = (function () {
    var script = document.currentScript;
    var src = script && script.src ? script.src : window.location.href;
    try { return new URL(".", src).href; } catch (_) { return ""; }
  })();

  var THEME_KEY = "sb3-analyzer-theme-v1";

  var el = {
    dropzone: document.getElementById("dropzone"),
    fileInput: document.getElementById("fileInput"),
    fileRow: document.getElementById("fileRow"),
    fileName: document.getElementById("fileName"),
    fileSize: document.getElementById("fileSize"),
    clearBtn: document.getElementById("clearBtn"),
    idForm: document.getElementById("idForm"),
    projectId: document.getElementById("projectId"),
    fetchBtn: document.getElementById("fetchBtn"),
    inputError: document.getElementById("inputError"),
    report: document.getElementById("report"),
    jsonValue: document.getElementById("jsonValue"),
    jsonLimitFill: document.getElementById("jsonLimitFill"),
    jsonLimitText: document.getElementById("jsonLimitText"),
    jsonTag: document.getElementById("jsonTag"),
    mediaValue: document.getElementById("mediaValue"),
    assetValue: document.getElementById("assetValue"),
    blockValue: document.getElementById("blockValue"),
    fileValue: document.getElementById("fileValue"),
    statusValue: document.getElementById("statusValue"),
    statusTag: document.getElementById("statusTag"),
    idStyleValue: document.getElementById("idStyleValue"),
    idStyleNote: document.getElementById("idStyleNote"),
    warnBox: document.getElementById("warnBox"),
    mediaCharts: document.getElementById("mediaCharts"),
    blocksChart: document.getElementById("blocksChart"),
    idsSection: document.getElementById("idsSection"),
    idsBox: document.getElementById("idsBox"),
    phaseLabel: document.getElementById("phaseLabel")
  };

  var themeButtons = Array.prototype.slice.call(document.querySelectorAll("button[data-theme-set]"));

  var currentFile = null;
  var running = false;
  var runId = 0;

  var humanSize = (n) => window.ANALYZE.humanSize(n);
  function pct(value, total) { return window.ANALYZE.percent(value, total); }
  function countText(n) { return Number(n || 0).toLocaleString("en-US"); }

  // ------------------------------------------------------------- helpers

  function setPhase(text) { el.phaseLabel.textContent = text; }

  function clearError() {
    if (!el.inputError) return;
    el.inputError.hidden = true;
    el.inputError.textContent = "";
  }

  function showError(message) {
    setPhase(L.failed);
    if (el.inputError) {
      el.inputError.textContent = message;
      el.inputError.hidden = false;
    }
  }

  // -------------------------------------------------------------- charts

  var CHART_COLORS = [
    "#d1400d", "#1f8a70", "#2f6fb2", "#7c5cbf",
    "#c2185b", "#b7791f", "#5a7d2a", "#00838f"
  ];
  var OTHERS_COLOR = "#9a9a94";
  var CHART_TOP = 8;
  var SVG_NS = "http://www.w3.org/2000/svg";

  function sliceColor(slice, index) {
    return slice.others ? OTHERS_COLOR : CHART_COLORS[index % CHART_COLORS.length];
  }

  // Keep the largest CHART_TOP sprites as slices; fold the rest into "Others".
  // Sprites with a zero value are left out entirely.
  function makeSlices(rows, getValue) {
    var sorted = rows.slice().sort(function (a, b) { return getValue(b) - getValue(a); });
    var positive = sorted.filter(function (row) { return getValue(row) > 0; });
    var slices = positive.slice(0, CHART_TOP).map(function (row) {
      return { name: row.name, isStage: !!row.isStage, value: getValue(row), others: false };
    });
    if (positive.length > CHART_TOP) {
      var rest = positive.slice(CHART_TOP).reduce(function (sum, row) { return sum + getValue(row); }, 0);
      if (rest > 0) slices.push({ name: L.others, isStage: false, value: rest, others: true });
    }
    return slices;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var key in attrs) node.setAttribute(key, attrs[key]);
    return node;
  }

  function chartCard(title, slices, total, formatValue, wide) {
    var card = document.createElement("div");
    card.className = "chart-card" + (wide ? " wide" : "");

    var heading = document.createElement("h3");
    heading.className = "chart-title";
    heading.textContent = title;
    card.appendChild(heading);

    if (!slices.length || !(total > 0)) {
      var empty = document.createElement("p");
      empty.className = "chart-empty";
      empty.textContent = L.noData;
      card.appendChild(empty);
      return card;
    }

    var body = document.createElement("div");
    body.className = "chart-body";

    var wrap = document.createElement("div");
    wrap.className = "donut-wrap";
    var svg = svgEl("svg", {
      viewBox: "0 0 120 120", role: "img",
      "aria-label": title + ": " + formatValue(total)
    });
    var radius = 44;
    var circumference = 2 * Math.PI * radius;
    svg.appendChild(svgEl("circle", {
      cx: 60, cy: 60, r: radius, fill: "none", "stroke-width": 17, "class": "donut-track"
    }));
    var group = svgEl("g", { transform: "rotate(-90 60 60)" });
    var offset = 0;
    slices.forEach(function (slice, index) {
      var len = (slice.value / total) * circumference;
      var gap = slices.length > 1 && len > 4 ? 2 : 0;
      var dash = Math.max(0, len - gap);
      var seg = svgEl("circle", {
        cx: 60, cy: 60, r: radius, fill: "none", "stroke-width": 17,
        stroke: sliceColor(slice, index),
        "stroke-dasharray": dash + " " + (circumference - dash),
        "stroke-dashoffset": -offset
      });
      var tip = svgEl("title", {});
      tip.textContent = slice.name + ": " + formatValue(slice.value) +
        " (" + pct(slice.value, total).toFixed(1) + "%)";
      seg.appendChild(tip);
      group.appendChild(seg);
      offset += len;
    });
    svg.appendChild(group);
    wrap.appendChild(svg);

    var center = document.createElement("div");
    center.className = "donut-center";
    center.setAttribute("aria-hidden", "true");
    var totalEl = document.createElement("span");
    totalEl.className = "donut-total";
    totalEl.textContent = formatValue(total);
    var captionEl = document.createElement("span");
    captionEl.className = "donut-caption";
    captionEl.textContent = L.total;
    center.appendChild(totalEl);
    center.appendChild(captionEl);
    wrap.appendChild(center);
    body.appendChild(wrap);

    var legend = document.createElement("ul");
    legend.className = "chart-legend";
    slices.forEach(function (slice, index) {
      var row = document.createElement("li");
      row.className = "chart-legend-row";

      var swatch = document.createElement("span");
      swatch.className = "chart-swatch";
      swatch.style.background = sliceColor(slice, index);
      swatch.setAttribute("aria-hidden", "true");
      row.appendChild(swatch);

      var name = document.createElement("span");
      name.className = "chart-legend-name";
      if (slice.isStage) {
        var badge = document.createElement("span");
        badge.className = "badge-sprite";
        badge.textContent = L.stage;
        name.appendChild(badge);
      }
      var nameText = document.createElement("span");
      nameText.className = "chart-legend-text";
      nameText.textContent = slice.name;
      name.appendChild(nameText);
      name.title = slice.name;
      row.appendChild(name);

      var value = document.createElement("span");
      value.className = "chart-legend-value";
      value.textContent = formatValue(slice.value);
      row.appendChild(value);

      var share = document.createElement("span");
      share.className = "chart-legend-pct";
      share.textContent = pct(slice.value, total).toFixed(1) + "%";
      row.appendChild(share);

      legend.appendChild(row);
    });
    body.appendChild(legend);
    card.appendChild(body);
    return card;
  }

  function renderCharts(report) {
    el.mediaCharts.textContent = "";
    el.blocksChart.textContent = "";

    if (report.jsonOnly) {
      var note = document.createElement("p");
      note.className = "chart-note";
      note.textContent = L.jsonOnlyNote;
      el.mediaCharts.appendChild(note);
    } else {
      var mediaGrid = document.createElement("div");
      mediaGrid.className = "chart-grid";
      mediaGrid.appendChild(chartCard(
        L.mediaSizeChart,
        makeSlices(report.targets, function (t) { return t.mediaBytes; }),
        report.referencedTotal, humanSize, false
      ));
      mediaGrid.appendChild(chartCard(
        L.mediaCountChart,
        makeSlices(report.targets, function (t) { return t.mediaCount; }),
        report.referencedCount, countText, false
      ));
      el.mediaCharts.appendChild(mediaGrid);
    }

    var blocksGrid = document.createElement("div");
    blocksGrid.className = "chart-grid single";
    blocksGrid.appendChild(chartCard(
      L.blocksChart,
      makeSlices(report.targets, function (t) { return t.blocks; }),
      report.blockTotal, countText, true
    ));
    el.blocksChart.appendChild(blocksGrid);
  }

  // ----------------------------------------------------------- internal IDs

  var ID_GROUP_TITLES = {
    blocks: "idsBlocks", variables: "idsVariables", lists: "idsLists",
    broadcasts: "idsBroadcasts", arguments: "idsArguments",
    monitors: "idsMonitors", comments: "idsComments"
  };

  var ID_STYLE_LABELS = {
    scratch: "idStyleScratch", compressed: "idStyleCompressed",
    turbowarp: "idStyleTurbowarp",
    mixed: "idStyleMixed", other: "idStyleOther",
    insufficient: "idStyleInsufficient"
  };

  function idStyleSentence(style) {
    if (!style) return "";
    var vars = {
      p: Math.round(style.scratchUidPct),
      ps: Math.round(style.shortPct),
      p20: Math.round(style.scratchUidPct),
      n: style.total
    };
    if (style.verdict === "scratch") return fmt(L.idLikelyScratch, vars);
    if (style.verdict === "turbowarp") {
      return style.storesTotal > 0
        ? fmt(L.idLikelyTurbowarp, { p: Math.round(style.blocksShortPct) })
        : L.idLikelyTurbowarpNoStores;
    }
    if (style.verdict === "compressed") {
      var text = fmt(L.idLikelyCompressed, { p: Math.round(style.shortPct) });
      return style.sequentialShort ? text + " " + L.idShortSequential : text;
    }
    if (style.verdict === "mixed") return fmt(L.idLikelyMixed, vars);
    if (style.verdict === "insufficient") return fmt(L.idLikelyInsufficient, vars);
    return L.idLikelyOther;
  }

  function renderIds(report) {
    if (el.idStyleNote) el.idStyleNote.textContent = idStyleSentence(report.idStyle);
    el.idsBox.textContent = "";
    var groups = (report.idGroups || []).filter(function (g) { return g.total > 0; });
    el.idsSection.hidden = groups.length === 0;
    groups.forEach(function (group, groupIndex) {
      var details = document.createElement("details");
      details.className = "id-group";
      if (groupIndex === 0) details.open = true;

      var summary = document.createElement("summary");
      var title = document.createElement("span");
      title.className = "id-group-title";
      title.textContent = L[ID_GROUP_TITLES[group.key]] || group.key;
      summary.appendChild(title);
      var count = document.createElement("span");
      count.className = "id-count";
      count.textContent = countText(group.total);
      summary.appendChild(count);
      details.appendChild(summary);

      var list = document.createElement("div");
      list.className = "id-list";
      group.items.forEach(function (item) {
        var row = document.createElement("div");
        row.className = "id-item";

        var main = document.createElement("div");
        main.className = "id-main";
        var label = document.createElement("span");
        label.className = "id-label-text";
        label.textContent = item.label || "—";
        label.title = item.label || "";
        main.appendChild(label);
        if (item.detail) {
          var detail = document.createElement("span");
          detail.className = "id-detail";
          detail.textContent = item.detail;
          detail.title = item.detail;
          main.appendChild(detail);
        }
        if (item.sprite) {
          var spriteText = document.createElement("span");
          spriteText.className = "id-sprite";
          if (item.isStage) {
            var badge = document.createElement("span");
            badge.className = "badge-sprite";
            badge.textContent = L.stage;
            spriteText.appendChild(badge);
          }
          spriteText.appendChild(document.createTextNode(item.sprite));
          main.appendChild(spriteText);
        }
        row.appendChild(main);

        var idValue = document.createElement("span");
        idValue.className = "id-value";
        idValue.textContent = item.id;
        idValue.title = item.id;
        row.appendChild(idValue);

        list.appendChild(row);
      });
      if (group.total > group.items.length) {
        var truncated = document.createElement("p");
        truncated.className = "id-truncated";
        truncated.textContent = fmt(L.idsTruncated, {
          shown: group.items.length, total: countText(group.total)
        });
        list.appendChild(truncated);
      }
      details.appendChild(list);
      el.idsBox.appendChild(details);
    });
  }

  // ------------------------------------------------------------- render

  function render(report) {
    clearError();
    el.report.hidden = false;
    setPhase(L.complete);

    // readout
    el.jsonValue.textContent = humanSize(report.projectJsonSize);
    var jsonPct = pct(report.projectJsonSize, report.limits.projectJson);
    el.jsonLimitFill.style.width = Math.max(0, Math.min(100, jsonPct)) + "%";
    el.jsonLimitFill.classList.toggle("is-over", report.projectJsonSize > report.limits.projectJson);
    el.jsonLimitText.textContent = fmt(L.limitText, {
      size: humanSize(report.projectJsonSize),
      pct: jsonPct.toFixed(0)
    });
    el.jsonTag.hidden = report.projectJsonSize <= report.limits.projectJson;
    el.jsonTag.textContent = L.overLimit;

    if (report.jsonOnly) {
      el.mediaValue.textContent = "—";
      el.assetValue.textContent = "—";
    } else {
      el.mediaValue.textContent = humanSize(report.referencedTotal);
      el.assetValue.textContent = report.referencedCount + " / " + report.totalAssetCount;
    }
    el.blockValue.textContent = countText(report.blockTotal);
    el.fileValue.textContent = humanSize(report.fileSize);
    el.statusValue.textContent = report.warnings.length ? fmt(L.statusWarn, { n: report.warnings.length }) : L.statusOk;
    el.statusTag.hidden = report.warnings.length === 0;
    if (report.warnings.length) el.statusTag.textContent = L.overLimit;
    if (el.idStyleValue && report.idStyle && L[ID_STYLE_LABELS[report.idStyle.verdict]]) {
      el.idStyleValue.textContent = L[ID_STYLE_LABELS[report.idStyle.verdict]];
    }

    // warnings
    el.warnBox.textContent = "";
    if (report.warnings.length) {
      report.warnings.forEach(function (w) {
        var item = document.createElement("div");
        item.className = "warn-item";
        var tag = document.createElement("span");
        tag.className = "tag";
        var p = document.createElement("p");
        if (w.kind === "projectJson") {
          tag.textContent = L.overLimit;
          p.textContent = fmt(L.warnProjectJson, {
            size: humanSize(w.bytes),
            over: humanSize(w.bytes - w.limit)
          });
        } else {
          tag.textContent = L.overLimit;
          p.textContent = fmt(L.warnAsset, {
            name: w.name,
            size: humanSize(w.bytes),
            owner: w.owner || L.unknownOwner
          });
        }
        item.appendChild(tag);
        item.appendChild(p);
        el.warnBox.appendChild(item);
      });
    } else {
      var ok = document.createElement("div");
      ok.className = "ok-line";
      ok.textContent = L.noWarnings;
      el.warnBox.appendChild(ok);
    }

    renderCharts(report);
    renderIds(report);
  }

  // --------------------------------------------------------------- file

  function chooseFile() { el.fileInput.value = ""; el.fileInput.click(); }
  function isSb3(name) { return /\.sb3$/i.test(name || ""); }

  function resetReport() {
    el.report.hidden = true;
    clearError();
    el.warnBox.textContent = "";
    el.mediaCharts.textContent = "";
    el.blocksChart.textContent = "";
    el.idsBox.textContent = "";
    el.idsSection.hidden = true;
    el.jsonValue.textContent = "—";
    el.jsonLimitFill.style.width = "0%";
    el.jsonLimitFill.classList.remove("is-over");
    el.jsonLimitText.textContent = "—";
    el.jsonTag.hidden = true;
    el.mediaValue.textContent = "—";
    el.assetValue.textContent = "—";
    el.blockValue.textContent = "—";
    el.fileValue.textContent = "—";
    el.statusValue.textContent = "—";
    el.statusTag.hidden = true;
    if (el.idStyleValue) el.idStyleValue.textContent = "—";
    if (el.idStyleNote) el.idStyleNote.textContent = "";
    setPhase(L.ready);
  }

  function runAnalysis(promise, myRun) {
    promise.then(function (report) {
      if (myRun !== runId) return;
      running = false;
      if (el.fetchBtn) el.fetchBtn.disabled = false;
      render(report);
    }).catch(function (error) {
      if (myRun !== runId) return;
      running = false;
      if (el.fetchBtn) el.fetchBtn.disabled = false;
      el.report.hidden = true;
      showError(error && error.message ? error.message : L.analyzeFailed);
    });
  }

  function handleFile(file) {
    if (!file) return;
    if (!isSb3(file.name)) { showError(L.invalidFile); return; }
    if (!file.size) { showError(L.emptyFile); return; }
    runId += 1;
    var myRun = runId;
    running = true;
    currentFile = file;
    el.fileName.textContent = file.name;
    el.fileSize.textContent = humanSize(file.size);
    el.fileRow.hidden = false;
    resetReport();
    el.fileSize.textContent = humanSize(file.size);
    setPhase(fmt(L.analyzing, { name: file.name }));

    runAnalysis(file.arrayBuffer().then(function (buffer) {
      if (myRun !== runId) return null;
      return window.ANALYZE.analyzeBuffer(buffer, file.name);
    }), myRun);
  }

  // --------------------------------------------- public Scratch project fetch

  var SCRATCH_META = [
    "https://trampoline.turbowarp.org/api/projects/",
    "https://trampoline.turbowarp.xyz/api/projects/"
  ];
  var SCRATCH_PROJECT = "https://projects.scratch.mit.edu/";
  var FETCH_TIMEOUT = 60000;

  function parseProjectId(value) {
    if (window.ANALYZE && window.ANALYZE.parseProjectId) {
      return window.ANALYZE.parseProjectId(value);
    }
    var text = String(value || "").trim();
    if (/^\d{1,20}$/.test(text)) return text;
    var match = text.match(/(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i);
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

  async function fetchReport(value) {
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

    setPhase(L.fetchingProject);
    var buffer = await request(
      SCRATCH_PROJECT + encodeURIComponent(id) + "?token=" + encodeURIComponent(meta.project_token),
      L.projectResource, "arrayBuffer"
    );
    if (!buffer || !buffer.byteLength) throw new Error(L.fetchEmptyProject);
    el.fileSize.textContent = humanSize(buffer.byteLength);

    // Scratch may answer with a full .sb3 ZIP or with bare project.json.
    var bytes = new Uint8Array(buffer.slice(0, 2));
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return window.ANALYZE.analyzeBuffer(buffer, "scratch-" + id + ".sb3");
    }
    return window.ANALYZE.analyzeJson(buffer, "project.json", buffer.byteLength);
  }

  function fetchProject(value) {
    if (running) return;
    var id = parseProjectId(value);
    if (!id) {
      resetReport();
      showError(L.fetchInvalidId);
      return;
    }
    runId += 1;
    var myRun = runId;
    running = true;
    currentFile = null;
    if (el.fetchBtn) el.fetchBtn.disabled = true;
    resetReport();
    el.fileName.textContent = fmt(L.remoteSource, { id: id });
    el.fileSize.textContent = "";
    el.fileRow.hidden = false;
    runAnalysis(fetchReport(value), myRun);
  }

  // ---------------------------------------------------------------- theme

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }
  function setTheme(theme, persist) {
    var dark = theme === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#15180f" : "#e7e8e1");
    themeButtons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-set") === (dark ? "dark" : "light")));
    });
    if (persist) { try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch (_) { /* ignore */ } }
  }
  function storedTheme() {
    try { var v = localStorage.getItem(THEME_KEY); return v === "dark" || v === "light" ? v : null; }
    catch (_) { return null; }
  }

  // --------------------------------------------------------------- events

  el.dropzone.addEventListener("click", chooseFile);
  el.dropzone.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") { event.preventDefault(); chooseFile(); }
  });
  el.fileInput.addEventListener("change", function () { handleFile(el.fileInput.files && el.fileInput.files[0]); });
  el.clearBtn.addEventListener("click", function () {
    runId += 1; running = false;
    currentFile = null;
    if (el.fetchBtn) el.fetchBtn.disabled = false;
    el.fileRow.hidden = true;
    el.fileInput.value = "";
    if (el.projectId) el.projectId.value = "";
    el.fileName.textContent = "project.sb3";
    el.fileSize.textContent = "—";
    resetReport();
  });
  if (el.idForm) {
    el.idForm.addEventListener("submit", function (event) {
      event.preventDefault();
      fetchProject(el.projectId.value);
    });
  }

  themeButtons.forEach(function (button) {
    button.addEventListener("click", function () { setTheme(button.getAttribute("data-theme-set"), true); });
  });

  var dragDepth = 0;
  function hasFiles(event) {
    var types = event.dataTransfer && event.dataTransfer.types;
    if (!types) return false;
    for (var i = 0; i < types.length; i++) if (types[i] === "Files") return true;
    return false;
  }
  window.addEventListener("dragenter", function (e) { if (!hasFiles(e)) return; e.preventDefault(); dragDepth += 1; el.dropzone.classList.add("is-dragging"); });
  window.addEventListener("dragover", function (e) { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  window.addEventListener("dragleave", function (e) { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) el.dropzone.classList.remove("is-dragging"); });
  window.addEventListener("drop", function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; el.dropzone.classList.remove("is-dragging");
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  // ---------------------------------------------------------------- boot

  setTheme(currentTheme(), false);
  var scheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  if (scheme) {
    var onScheme = function (event) { if (storedTheme()) return; setTheme(event.matches ? "dark" : "light", false); };
    if (scheme.addEventListener) scheme.addEventListener("change", onScheme);
    else if (scheme.addListener) scheme.addListener(onScheme);
  }
  resetReport();

  window._analyzerLoad = function (buffer, name) {
    return window.ANALYZE.analyzeBuffer(buffer, name).then(function (report) {
      render(report);
      return report;
    });
  };
})();
