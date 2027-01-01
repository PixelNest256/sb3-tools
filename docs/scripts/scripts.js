/* SB3 Script Image Exporter — engine.
 *
 * Reads scripts from a Scratch/TurboWarp .sb3 (or bare project.json),
 * converts each script to scratchblocks text, renders it as an SVG that
 * matches the Scratch 3 editor look (via scratchblocks), and packages the
 * rendered images into a ZIP.
 *
 * Dependencies (globals, provided by the page):
 *   JSZip         — ZIP read/write
 *   scratchblocks — scratchblocks renderer (vendor/scratchblocks.min.js)
 *
 * Nothing here touches the DOM except scratchblocks' own SVG rendering,
 * which is invoked through renderScriptSVG().
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SB3_SCRIPT_IMAGES = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  const VERSION = "1.0";

  function parseProjectId(value) {
    const text = String(value || "").trim();
    if (/^\d{1,20}$/.test(text)) return text;
    const match = text.match(
      /(?:scratch\.mit\.edu|turbowarp\.org|turbowarp\.xyz)\/(?:projects\/)?(\d{1,20})/i
    );
    return match ? match[1] : "";
  }

  // ------------------------------------------------------ block extraction

  function isObject(value) {
    return value && typeof value === "object" && !Array.isArray(value);
  }

  function getTargets(project) {
    if (!project || !Array.isArray(project.targets)) return [];
    return project.targets.filter((t) => isObject(t));
  }

  // Return top-level script-start blocks in a stable order.
  // Scratch stores blocks as an object keyed by id; "topLevel" blocks with
  // a next (or even without, like a lone reporter) are scripts.
  function getScriptStarts(target) {
    const blocks = isObject(target.blocks) ? target.blocks : {};
    const starts = [];
    for (const id of Object.keys(blocks)) {
      const b = blocks[id];
      if (!isObject(b)) continue; // array-form shadow is not a script start
      if (b.topLevel) starts.push({ id, block: b });
    }
    // Keep stable: sort by y then x (Scratch editor order-ish), fallback to id.
    starts.sort((a, b) => {
      const ay = typeof a.block.y === "number" ? a.block.y : 0;
      const by = typeof b.block.y === "number" ? b.block.y : 0;
      if (ay !== by) return ay - by;
      const ax = typeof a.block.x === "number" ? a.block.x : 0;
      const bx = typeof b.block.x === "number" ? b.block.x : 0;
      if (ax !== bx) return ax - bx;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return starts;
  }

  // Header lines ("define ...") for every custom block in the project.
  // scratchblocks only colours a *call* block as a custom (pink) block
  // when its definition appears in the same parsed document; a call
  // rendered on its own is classified "obsolete" (red #ed4242). We
  // prepend these headers when parsing a script and drop the dummy
  // stacks again before rendering (see parseAndRender), so calls are
  // coloured correctly without extra stacks appearing in the image.
  // Definitions are collected project-wide (they are normally per
  // sprite, but an extra registered header is harmless).
  function collectDefineHeaders(project, lang) {
    const defineWord = lang === "ja" ? "定義" : "define";
    const seen = new Set();
    const headers = [];
    getTargets(project).forEach((target) => {
      const blocks = isObject(target.blocks) ? target.blocks : {};
      Object.keys(blocks).forEach((id) => {
        const block = blocks[id];
        if (!isObject(block) || block.opcode !== "procedures_definition") return;
        const protoId = getInput(blocks, block, "custom_block");
        if (!protoId || !isObject(blocks[protoId])) return;
        const header = defineWord + " " + renderProcProto(blocks, blocks[protoId])
          .replace(/[\r\n]+/g, " ").trim();
        if (!header || header === defineWord || seen.has(header)) return;
        seen.add(header);
        headers.push(header);
      });
    });
    return headers;
  }

  function collectScripts(project) {
    const targets = getTargets(project);
    const result = [];
    targets.forEach((target, targetIndex) => {
      const isStage = !!target.isStage;
      const name = String(target.name || "").trim() || (isStage ? "Stage" : "Sprite " + (targetIndex + 1));
      const starts = getScriptStarts(target);
      starts.forEach((s, scriptIndex) => {
        result.push({
          targetIndex,
          targetName: name,
          isStage,
          scriptIndex: scriptIndex + 1,
          blockId: s.id,
          block: s.block,
          blocks: target.blocks
        });
      });
    });
    return result;
  }

  // ------------------------------------------------------ sb3 -> scratchblocks

  // Input shadow types from sb3
  const INPUT_SAME_BLOCK_SHADOW = 1;
  const INPUT_BLOCK_NO_SHADOW = 2;
  const INPUT_DIFF_BLOCK_SHADOW = 3;

  // Field name -> placeholder hint (used for some menus)
  function escapeText(value) {
    return String(value == null ? "" : value)
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)")
      .replace(/\[/g, "\\[")
      .replace(/\]/g, "\\]")
      .replace(/</g, "\\<")
      .replace(/>/g, "\\>")
      .replace(/@/g, "\\@");
  }

  function escapeDropdown(value) {
    // dropdowns are [value v] in scratchblocks
    return String(value == null ? "" : value)
      .replace(/\\/g, "\\\\")
      .replace(/\]/g, "\\]")
      .replace(/\[/g, "\\[")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
  }

  function isBlockRef(blocks, id) {
    return typeof id === "string" && isObject(blocks[id]);
  }

  function getInput(blocks, block, name) {
    const inp = block.inputs && block.inputs[name];
    if (!inp) return null;
    // inp = [type, value, maybeShadow]
    const type = inp[0];
    if (type === INPUT_SAME_BLOCK_SHADOW || type === INPUT_BLOCK_NO_SHADOW) {
      return inp[1];
    }
    if (type === INPUT_DIFF_BLOCK_SHADOW) {
      // prefer the real block if present, else shadow
      const v = inp[1];
      const shadow = inp[2];
      if (v != null && v !== "") return v;
      return shadow;
    }
    return inp[1];
  }

  function getField(block, name) {
    const f = block.fields && block.fields[name];
    if (!f) return "";
    // f = [value, id?]
    return f[0] == null ? "" : String(f[0]);
  }

  function literalFromShadow(blocks, value) {
    // value can be a block id (string) or an inline literal array [type, value]
    if (Array.isArray(value)) {
      return literalFromArray(value);
    }
    if (typeof value === "string" && isObject(blocks[value])) {
      const b = blocks[value];
      // shadow literal blocks
      if (b.opcode === "math_number" || b.opcode === "math_integer" ||
          b.opcode === "math_positive_number" || b.opcode === "math_whole_number" ||
          b.opcode === "math_angle") {
        return "(" + escapeText(getField(b, "NUM")) + ")";
      }
      if (b.opcode === "text") {
        return "[" + escapeText(getField(b, "TEXT")) + "]";
      }
      if (b.opcode === "colour_picker") {
        return "[" + String(getField(b, "COLOUR") || "#000000") + "]";
      }
      if (b.opcode === "event_broadcast_menu" || b.opcode === "data_variable" ||
          b.opcode === "data_listcontents") {
        // sometimes appear as shadows; render as dropdown/text
        const fieldName = Object.keys(b.fields || {})[0];
        return "[" + escapeDropdown(getField(b, fieldName)) + " v]";
      }
      // menu shadows like motion_goto_menu, motion_glideto_menu, etc.
      if (/_menu$/.test(b.opcode) || isMenuShadow(b.opcode)) {
        const fieldName = Object.keys(b.fields || {})[0];
        return "[" + escapeDropdown(getField(b, fieldName)) + " v]";
      }
      // It's a real reporter/block used as input - render it
      return renderBlock(blocks, b);
    }
    // plain value
    if (value == null) return "[]";
    return "[" + escapeText(value) + "]";
  }

  function literalFromArray(arr) {
    // [type, value] or [type, value, id]
    const type = arr[0];
    const val = arr[1] == null ? "" : String(arr[1]);
    // 4-8 number, 9-10 string, 11 broadcast, 12 var, 13 list
    if (type === 4 || type === 5 || type === 6 || type === 7 || type === 8) {
      return "(" + escapeText(val) + ")";
    }
    if (type === 9 || type === 10) {
      return "[" + escapeText(val) + "]";
    }
    if (type === 11) {
      return "[" + escapeDropdown(val) + " v]";
    }
    if (type === 12) {
      return "(" + escapeText(val) + ")"; // variable reporter
    }
    if (type === 13) {
      return "[" + escapeDropdown(val) + " v]";
    }
    return "[" + escapeText(val) + "]";
  }

  const MENU_SHADOWS = new Set([
    "motion_goto_menu","motion_glideto_menu","motion_pointtowards_menu",
    "looks_costume","looks_backdrops","sound_sounds_menu",
    "control_create_clone_of_menu","sensing_touchingobjectmenu","event_touchingobjectmenu",
    "sensing_distancetomenu","sensing_keyoptions","sensing_of_object_menu",
    "pen_menu_colorParam","music_menu_DRUM","music_menu_INSTRUMENT",
    "note","videoSensing_menu_ATTRIBUTE","videoSensing_menu_SUBJECT",
    "videoSensing_menu_VIDEO_STATE","text2speech_menu_voices",
    "text2speech_menu_languages","translate_menu_languages",
    "makeymakey_menu_KEY","makeymakey_menu_SEQUENCE",
    "microbit_menu_buttons","microbit_menu_gestures","microbit_menu_pinState",
    "microbit_menu_tiltDirection","microbit_menu_tiltDirectionAny",
    "microbit_menu_touchPins","ev3_menu_motorPorts","ev3_menu_sensorPorts",
    "boost_menu_COLOR","boost_menu_MOTOR_ID","boost_menu_MOTOR_REPORTER_ID",
    "boost_menu_MOTOR_DIRECTION","boost_menu_TILT_DIRECTION",
    "boost_menu_TILT_DIRECTION_ANY","wedo2_menu_MOTOR_ID",
    "wedo2_menu_MOTOR_DIRECTION","wedo2_menu_TILT_DIRECTION",
    "wedo2_menu_TILT_DIRECTION_ANY","wedo2_menu_OP","gdxfor_menu_gestureOptions",
    "gdxfor_menu_pushPullOptions","gdxfor_menu_tiltOptions",
    "gdxfor_menu_tiltAnyOptions","gdxfor_menu_axisOptions"
  ]);
  function isMenuShadow(opcode) { return MENU_SHADOWS.has(opcode); }

  // Japanese display strings for menu/field enum values (sb3 stores the
  // English canonical values). Keyed by field/input name; values not in
  // the map (sprite/broadcast/variable names, custom block labels...)
  // are kept as authored.
  const MENU_VALUE_JA = {
    OPERATOR: {abs:"絶対値",floor:"切り下げ",ceiling:"切り上げ",sqrt:"平方根"},
    NUMBER_NAME: {number:"番号",name:"名前"},
    PROPERTY: {"x position":"x座標","y position":"y座標",direction:"向き","costume number":"コスチューム番号","costume name":"コスチューム名",size:"大きさ","backdrop number":"背景番号","backdrop name":"背景名",volume:"音量"},
    CURRENTMENU: {year:"年",month:"月",date:"日付",dayofweek:"曜日",hour:"時",minute:"分",second:"秒"},
    STYLE: {"all around":"全方向","left-right":"左右反転","don't rotate":"回転しない","dont rotate":"回転しない"},
    EFFECT: {color:"色",fisheye:"魚眼",whirl:"渦巻き",pixelate:"ピクセル化",mosaic:"モザイク",brightness:"明るさ",ghost:"透明度",pitch:"ピッチ","pan left/right":"左右の音量"},
    STOP_OPTION: {all:"すべて","this script":"このスクリプト","other scripts in sprite":"このスプライトのほかのスクリプト"},
    DRAG_MODE: {draggable:"できる","not draggable":"できない"},
    FRONT_BACK: {front:"前面",back:"背面"},
    FORWARD_BACKWARD: {forward:"前方",backward:"後方"},
    WHENGREATERTHANMENU: {timer:"タイマー",loudness:"音量"},
    KEY_OPTION: {space:"スペース","up arrow":"上矢印","down arrow":"下矢印","right arrow":"右矢印","left arrow":"左矢印",any:"どれかのキー"},
    COLOR_PARAM: {color:"色相",saturation:"彩度",brightness:"明るさ",transparency:"透明度"},
    VOICE: {squeaky:"甲高い声",robot:"ロボット",kitten:"子猫",nervous:"緊張した声",man:"男性の声",woman:"女性の声"},
    ALIGNMENT: {"bottom-left":"左下","bottom-right":"右下",middle:"中央","top-left":"左上","top-right":"右上"}
  };
  const SPECIAL_MENU_JA = {
    "_mouse_":"マウスポインター","mouse-pointer":"マウスポインター",
    "_edge_":"端",_random_:"ランダムな場所","_myself_":"自分自身","_stage_":"ステージ"
  };
  const SPECIAL_MENU_EN = {
    "_mouse_":"mouse-pointer","_edge_":"edge",_random_:"random position",
    "_myself_":"myself","_stage_":"stage"
  };
  function translateMenuValue(kindKey, value, lang) {
    if (lang !== "ja") return SPECIAL_MENU_EN[value] != null ? SPECIAL_MENU_EN[value] : value;
    const byKind = MENU_VALUE_JA[kindKey];
    if (byKind && byKind[value] != null) return byKind[value];
    if (SPECIAL_MENU_JA[value] != null) return SPECIAL_MENU_JA[value];
    return value;
  }

  function inputNum(blocks, block, name, lang) {
    const v = getInput(blocks, block, name);
    if (v == null) return "()";
    if (typeof v === "string" && isObject(blocks[v])) return renderBlock(blocks, blocks[v], "num", lang);
    if (Array.isArray(v)) return literalFromArray(v);
    return "(" + escapeText(v) + ")";
  }
  // Inputs that are menus (dropdown) when given as literal values
  const MENU_INPUTS = new Set([
    "motion_goto.TO","motion_glideto.TO","motion_pointtowards.TOWARDS",
    "looks_switchcostumeto.COSTUME","looks_switchbackdropto.BACKDROP",
    "looks_switchbackdroptoandwait.BACKDROP",
    "sound_play.SOUND_MENU","sound_playuntildone.SOUND_MENU",
    "control_create_clone_of.CLONE_OPTION",
    "sensing_touchingobject.TOUCHINGOBJECTMENU","sensing_distanceto.DISTANCETOMENU",
    "event_whentouchingobject.TOUCHINGOBJECTMENU",
    "sensing_keypressed.KEY_OPTION","sensing_of.OBJECT",
    "pen_changePenColorParamBy.COLOR_PARAM","pen_setPenColorParamTo.COLOR_PARAM",
    "music_playDrumForBeats.DRUM","music_setInstrument.INSTRUMENT",
    "videoSensing_videoOn.ATTRIBUTE","videoSensing_videoOn.SUBJECT",
    "videoSensing_videoToggle.VIDEO_STATE","videoSensing_setVideoTransparency.TRANSPARENCY",
    "text2speech_setVoice.VOICE","text2speech_setLanguage.LANGUAGE",
    "translate_getTranslate.TRANSLATE","translate_getViewerLanguage.LANGUAGE"
  ]);

  function isMenuInput(opcode, name) { return MENU_INPUTS.has(opcode + "." + name); }

  function inputStr(blocks, block, name, lang) {
    const v = getInput(blocks, block, name);
    if (v == null) return "[]";
    if (typeof v === "string" && isObject(blocks[v])) {
      const b = blocks[v];
      // if it's a plain text shadow but this is a menu input, render as dropdown
      if (b.opcode === "text" && isMenuInput(block.opcode, name)) {
        return "[" + escapeDropdown(translateMenuValue(name, getField(b, "TEXT"), lang)) + " v]";
      }
      return renderBlock(blocks, blocks[v], "str", lang);
    }
    if (Array.isArray(v)) {
      // If it's a string literal in a menu slot, render as dropdown
      if (isMenuInput(block.opcode, name) && (v[0] === 9 || v[0] === 10 || v[0] === 11)) {
        return "[" + escapeDropdown(translateMenuValue(name, String(v[1] == null ? "" : v[1]), lang)) + " v]";
      }
      return literalFromArray(v);
    }
    if (isMenuInput(block.opcode, name)) {
      return "[" + escapeDropdown(translateMenuValue(name, String(v), lang)) + " v]";
    }
    return "[" + escapeText(v) + "]";
  }
  function inputBool(blocks, block, name, lang) {
    const v = getInput(blocks, block, name);
    if (v == null) return "<>";
    if (typeof v === "string" && isObject(blocks[v])) return renderBlock(blocks, blocks[v], "bool", lang);
    return "<>";
  }
  function inputSubstack(blocks, block, name, lang) {
    const v = getInput(blocks, block, name);
    if (v == null || typeof v !== "string" || !isObject(blocks[v])) return "";
    return renderStack(blocks, v, lang);
  }
  function field(block, name) { return escapeDropdown(getField(block, name)); }
  function fieldMenu(block, name, lang) {
    return "[" + escapeDropdown(translateMenuValue(name, getField(block, name), lang)) + " v]";
  }

  function wrapForContext(text, shape, context) {
    // shape: "hat"|"stack"|"cap"|"reporter"|"boolean"
    // context: "num"|"str"|"bool"|"stack"|null
    if (!text) return text;
    if (shape === "boolean") {
      if (context === "bool" || context == null || context === "stack") return text;
      // boolean used where reporter expected - scratchblocks is forgiving
      return text;
    }
    if (shape === "reporter") {
      // already wrapped in () by generator
      return text;
    }
    return text;
  }

  function boolShape(text) { return "<" + text + ">"; }
  function repShape(text) { return "(" + text + ")"; }

  // Literal target for event_whentouchingobject's menu input, or null
  // when the input is a computed reporter (then the direct text is used).
  function whentouchLiteral(bs, b) {
    const v = getInput(bs, b, "TOUCHINGOBJECTMENU");
    if (Array.isArray(v)) return String(v[1] == null ? "" : v[1]);
    if (typeof v === "string" && isObject(bs[v])) {
      const tb = bs[v];
      if (tb.opcode === "text") return getField(tb, "TEXT");
      if (/_menu$/.test(tb.opcode) || tb.opcode === "event_touchingobjectmenu") {
        const fn = Object.keys(tb.fields || {})[0];
        return fn ? getField(tb, fn) : null;
      }
      return null;
    }
    return v == null ? null : String(v);
  }

  // Mapping: opcode -> function(blocks, block) returning { text, shape }
  // shape: "hat","stack","cap","reporter","boolean"
  const OPCODES = {
    // Motion
    motion_movesteps: (bs,b)=>({text:"move "+inputNum(bs,b,"STEPS")+" steps", shape:"stack"}),
    motion_turnright: (bs,b)=>({text:"turn right "+inputNum(bs,b,"DEGREES")+" degrees", shape:"stack"}),
    motion_turnleft: (bs,b)=>({text:"turn left "+inputNum(bs,b,"DEGREES")+" degrees", shape:"stack"}),
    motion_goto: (bs,b)=>({text:"go to "+inputStr(bs,b,"TO"), shape:"stack"}),
    motion_gotoxy: (bs,b)=>({text:"go to x: "+inputNum(bs,b,"X")+" y: "+inputNum(bs,b,"Y"), shape:"stack"}),
    motion_glideto: (bs,b)=>({text:"glide "+inputNum(bs,b,"SECS")+" secs to "+inputStr(bs,b,"TO"), shape:"stack"}),
    motion_glidesecstoxy: (bs,b)=>({text:"glide "+inputNum(bs,b,"SECS")+" secs to x: "+inputNum(bs,b,"X")+" y: "+inputNum(bs,b,"Y"), shape:"stack"}),
    motion_pointindirection: (bs,b)=>({text:"point in direction "+inputNum(bs,b,"DIRECTION"), shape:"stack"}),
    motion_pointtowards: (bs,b)=>({text:"point towards "+inputStr(bs,b,"TOWARDS"), shape:"stack"}),
    motion_changexby: (bs,b)=>({text:"change x by "+inputNum(bs,b,"DX"), shape:"stack"}),
    motion_setx: (bs,b)=>({text:"set x to "+inputNum(bs,b,"X"), shape:"stack"}),
    motion_changeyby: (bs,b)=>({text:"change y by "+inputNum(bs,b,"DY"), shape:"stack"}),
    motion_sety: (bs,b)=>({text:"set y to "+inputNum(bs,b,"Y"), shape:"stack"}),
    motion_ifonedgebounce: ()=>({text:"if on edge, bounce", shape:"stack"}),
    motion_setrotationstyle: (bs,b)=>({text:"set rotation style "+fieldMenu(b,"STYLE"), shape:"stack"}),
    motion_xposition: ()=>({text:"(x position)", shape:"reporter"}),
    motion_yposition: ()=>({text:"(y position)", shape:"reporter"}),
    motion_direction: ()=>({text:"(direction)", shape:"reporter"}),
    motion_scroll_right: (bs,b)=>({text:"scroll right "+inputNum(bs,b,"DISTANCE"), shape:"stack"}),
    motion_scroll_up: (bs,b)=>({text:"scroll up "+inputNum(bs,b,"DISTANCE"), shape:"stack"}),
    motion_align_scene: (bs,b)=>({text:"align scene "+fieldMenu(b,"ALIGNMENT"), shape:"stack"}),
    motion_xscroll: ()=>({text:"(x scroll)", shape:"reporter"}),
    motion_yscroll: ()=>({text:"(y scroll)", shape:"reporter"}),

    // Looks
    looks_sayforsecs: (bs,b)=>({text:"say "+inputStr(bs,b,"MESSAGE")+" for "+inputNum(bs,b,"SECS")+" seconds", shape:"stack"}),
    looks_say: (bs,b)=>({text:"say "+inputStr(bs,b,"MESSAGE"), shape:"stack"}),
    looks_thinkforsecs: (bs,b)=>({text:"think "+inputStr(bs,b,"MESSAGE")+" for "+inputNum(bs,b,"SECS")+" seconds", shape:"stack"}),
    looks_think: (bs,b)=>({text:"think "+inputStr(bs,b,"MESSAGE"), shape:"stack"}),
    looks_switchcostumeto: (bs,b)=>({text:"switch costume to "+inputStr(bs,b,"COSTUME"), shape:"stack"}),
    looks_nextcostume: ()=>({text:"next costume", shape:"stack"}),
    looks_switchbackdropto: (bs,b)=>({text:"switch backdrop to "+inputStr(bs,b,"BACKDROP"), shape:"stack"}),
    looks_switchbackdroptoandwait: (bs,b)=>({text:"switch backdrop to "+inputStr(bs,b,"BACKDROP")+" and wait", shape:"stack"}),
    looks_nextbackdrop: ()=>({text:"next backdrop", shape:"stack"}),
    looks_changesizeby: (bs,b)=>({text:"change size by "+inputNum(bs,b,"CHANGE"), shape:"stack"}),
    looks_setsizeto: (bs,b)=>({text:"set size to "+inputNum(bs,b,"SIZE")+" %", shape:"stack"}),
    looks_changeeffectby: (bs,b)=>({text:"change "+fieldMenu(b,"EFFECT")+" effect by "+inputNum(bs,b,"CHANGE"), shape:"stack"}),
    looks_seteffectto: (bs,b)=>({text:"set "+fieldMenu(b,"EFFECT")+" effect to "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    looks_cleargraphiceffects: ()=>({text:"clear graphic effects", shape:"stack"}),
    looks_show: ()=>({text:"show", shape:"stack"}),
    looks_hide: ()=>({text:"hide", shape:"stack"}),
    looks_gotofrontback: (bs,b)=>({text:"go to "+fieldMenu(b,"FRONT_BACK")+" layer", shape:"stack"}),
    looks_goforwardbackwardlayers: (bs,b)=>({text:"go "+fieldMenu(b,"FORWARD_BACKWARD")+" "+inputNum(bs,b,"NUM")+" layers", shape:"stack"}),
    looks_costumenumbername: (bs,b)=>({text:"(costume "+fieldMenu(b,"NUMBER_NAME")+")", shape:"reporter"}),
    looks_backdropnumbername: (bs,b)=>({text:"(backdrop "+fieldMenu(b,"NUMBER_NAME")+")", shape:"reporter"}),
    looks_size: ()=>({text:"(size)", shape:"reporter"}),
    looks_hideallsprites: ()=>({text:"hide all sprites", shape:"stack"}),
    looks_changestretchby: (bs,b)=>({text:"change stretch by "+inputNum(bs,b,"CHANGE"), shape:"stack"}),
    looks_setstretchto: (bs,b)=>({text:"set stretch to "+inputNum(bs,b,"STRETCH")+" %", shape:"stack"}),

    // Sound
    sound_playuntildone: (bs,b)=>({text:"play sound "+inputStr(bs,b,"SOUND_MENU")+" until done", shape:"stack"}),
    sound_play: (bs,b)=>({text:"start sound "+inputStr(bs,b,"SOUND_MENU"), shape:"stack"}),
    sound_stopallsounds: ()=>({text:"stop all sounds", shape:"stack"}),
    sound_changeeffectby: (bs,b)=>({text:"change "+fieldMenu(b,"EFFECT")+" effect by "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    sound_seteffectto: (bs,b)=>({text:"set "+fieldMenu(b,"EFFECT")+" effect to "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    sound_cleareffects: ()=>({text:"clear sound effects", shape:"stack"}),
    sound_changevolumeby: (bs,b)=>({text:"change volume by "+inputNum(bs,b,"VOLUME"), shape:"stack"}),
    sound_setvolumeto: (bs,b)=>({text:"set volume to "+inputNum(bs,b,"VOLUME")+" %", shape:"stack"}),
    sound_volume: ()=>({text:"(volume)", shape:"reporter"}),

    // Events
    event_whenflagclicked: ()=>({text:"when green flag clicked", shape:"hat"}),
    event_whenkeypressed: (bs,b)=>({text:"when "+fieldMenu(b,"KEY_OPTION")+" key pressed", shape:"hat"}),
    event_whenthisspriteclicked: ()=>({text:"when this sprite clicked", shape:"hat"}),
    event_whenstageclicked: ()=>({text:"when stage clicked", shape:"hat"}),
    event_whenbackdropswitchesto: (bs,b)=>({text:"when backdrop switches to "+fieldMenu(b,"BACKDROP"), shape:"hat"}),
    event_whengreaterthan: (bs,b)=>({text:"when "+fieldMenu(b,"WHENGREATERTHANMENU")+" > "+inputNum(bs,b,"VALUE"), shape:"hat"}),
    event_whenbroadcastreceived: (bs,b)=>({text:"when I receive "+fieldMenu(b,"BROADCAST_OPTION"), shape:"hat"}),
    event_broadcast: (bs,b)=>({text:"broadcast "+inputStr(bs,b,"BROADCAST_INPUT"), shape:"stack"}),
    event_broadcastandwait: (bs,b)=>({text:"broadcast "+inputStr(bs,b,"BROADCAST_INPUT")+" and wait", shape:"stack"}),
    event_whentouchingobject: (bs,b)=>{
      const lit = whentouchLiteral(bs,b);
      if (lit != null) return {text:"when green flag clicked //__hidden__event_whentouchingobject:"+encodeURIComponent(lit), shape:"hat"};
      return {text:"when this sprite touches "+inputStr(bs,b,"TOUCHINGOBJECTMENU"), shape:"hat"};
    },

    // Control
    control_wait: (bs,b)=>({text:"wait "+inputNum(bs,b,"DURATION")+" seconds", shape:"stack"}),
    control_repeat: (bs,b)=>({text:"repeat "+inputNum(bs,b,"TIMES"), shape:"c", sub:"SUBSTACK"}),
    control_forever: ()=>({text:"forever", shape:"c", sub:"SUBSTACK", cap:true}),
    control_if: (bs,b)=>({text:"if "+inputBool(bs,b,"CONDITION")+" then", shape:"c", sub:"SUBSTACK"}),
    control_if_else: (bs,b)=>({text:"if "+inputBool(bs,b,"CONDITION")+" then", shape:"c", sub:"SUBSTACK", sub2:"SUBSTACK2"}),
    control_wait_until: (bs,b)=>({text:"wait until "+inputBool(bs,b,"CONDITION"), shape:"stack"}),
    control_repeat_until: (bs,b)=>({text:"repeat until "+inputBool(bs,b,"CONDITION"), shape:"c", sub:"SUBSTACK"}),
    control_stop: (bs,b)=>({text:"stop "+fieldMenu(b,"STOP_OPTION"), shape:"cap"}),
    control_start_as_clone: ()=>({text:"when I start as a clone", shape:"hat"}),
    control_create_clone_of: (bs,b)=>({text:"create clone of "+inputStr(bs,b,"CLONE_OPTION"), shape:"stack"}),
    control_delete_this_clone: ()=>({text:"delete this clone", shape:"cap"}),
    // Hidden legacy blocks (Scratch 2.0 compat; not in the palette but
    // defined in the Scratch editor and executed by the VM). scratchblocks
    // has no specs for them, so they parse as "obsolete" (red) and are
    // recoloured/restructured in parseAndRender (see HIDDEN_BLOCK_SIGS).
    control_while: (bs,b)=>({text:"repeat until "+inputBool(bs,b,"CONDITION")+" //__hidden__control_while:", shape:"c", sub:"SUBSTACK"}),
    control_for_each: (bs,b)=>({text:"repeat "+inputNum(bs,b,"VALUE")+" //__hidden__control_for_each:"+encodeURIComponent(getField(b,"VARIABLE")), shape:"c", sub:"SUBSTACK"}),
    control_get_counter: ()=>({text:"(counter)", shape:"reporter"}),
    control_incr_counter: ()=>({text:"increment counter", shape:"stack"}),
    control_clear_counter: ()=>({text:"clear counter", shape:"stack"}),
    control_all_at_once: ()=>({text:"if <mouse down?> then //__hidden__control_all_at_once:", shape:"c", sub:"SUBSTACK"}),

    // Sensing
    sensing_touchingobject: (bs,b)=>({text:"<touching "+inputStr(bs,b,"TOUCHINGOBJECTMENU")+"?>", shape:"boolean"}),
    sensing_touchingcolor: (bs,b)=>({text:"<touching color "+inputStr(bs,b,"COLOR")+"?>", shape:"boolean"}),
    sensing_coloristouchingcolor: (bs,b)=>({text:"<color "+inputStr(bs,b,"COLOR")+" is touching "+inputStr(bs,b,"COLOR2")+"?>", shape:"boolean"}),
    sensing_distanceto: (bs,b)=>({text:"(distance to "+inputStr(bs,b,"DISTANCETOMENU")+")", shape:"reporter"}),
    sensing_askandwait: (bs,b)=>({text:"ask "+inputStr(bs,b,"QUESTION")+" and wait", shape:"stack"}),
    sensing_answer: ()=>({text:"(answer)", shape:"reporter"}),
    sensing_keypressed: (bs,b)=>({text:"<key "+inputStr(bs,b,"KEY_OPTION")+" pressed?>", shape:"boolean"}),
    sensing_mousedown: ()=>({text:"<mouse down?>", shape:"boolean"}),
    sensing_mousex: ()=>({text:"(mouse x)", shape:"reporter"}),
    sensing_mousey: ()=>({text:"(mouse y)", shape:"reporter"}),
    sensing_setdragmode: (bs,b)=>({text:"set drag mode "+fieldMenu(b,"DRAG_MODE"), shape:"stack"}),
    sensing_loudness: ()=>({text:"(loudness)", shape:"reporter"}),
    sensing_timer: ()=>({text:"(timer)", shape:"reporter"}),
    sensing_resettimer: ()=>({text:"reset timer", shape:"stack"}),
    sensing_of: (bs,b)=>({text:"("+fieldMenu(b,"PROPERTY")+" of "+inputStr(bs,b,"OBJECT")+")", shape:"reporter"}),
    sensing_current: (bs,b)=>({text:"(current "+fieldMenu(b,"CURRENTMENU")+")", shape:"reporter"}),
    sensing_dayssince2000: ()=>({text:"(days since 2000)", shape:"reporter"}),
    sensing_username: ()=>({text:"(username)", shape:"reporter"}),
    sensing_loud: ()=>({text:"<loud?>", shape:"boolean"}),
    sensing_userid: ()=>({text:"(user id)", shape:"reporter"}),

    // Operators
    operator_add: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1")+" + "+inputNum(bs,b,"NUM2")+")", shape:"reporter"}),
    operator_subtract: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1")+" - "+inputNum(bs,b,"NUM2")+")", shape:"reporter"}),
    operator_multiply: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1")+" * "+inputNum(bs,b,"NUM2")+")", shape:"reporter"}),
    operator_divide: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1")+" / "+inputNum(bs,b,"NUM2")+")", shape:"reporter"}),
    operator_random: (bs,b)=>({text:"(pick random "+inputNum(bs,b,"FROM")+" to "+inputNum(bs,b,"TO")+")", shape:"reporter"}),
    operator_gt: (bs,b)=>({text:"<"+inputNum(bs,b,"OPERAND1")+" > "+inputNum(bs,b,"OPERAND2")+">", shape:"boolean"}),
    operator_lt: (bs,b)=>({text:"<"+inputNum(bs,b,"OPERAND1")+" < "+inputNum(bs,b,"OPERAND2")+">", shape:"boolean"}),
    operator_equals: (bs,b)=>({text:"<"+inputNum(bs,b,"OPERAND1")+" = "+inputNum(bs,b,"OPERAND2")+">", shape:"boolean"}),
    operator_and: (bs,b)=>({text:"<"+inputBool(bs,b,"OPERAND1")+" and "+inputBool(bs,b,"OPERAND2")+">", shape:"boolean"}),
    operator_or: (bs,b)=>({text:"<"+inputBool(bs,b,"OPERAND1")+" or "+inputBool(bs,b,"OPERAND2")+">", shape:"boolean"}),
    operator_not: (bs,b)=>({text:"<not "+inputBool(bs,b,"OPERAND")+">", shape:"boolean"}),
    operator_join: (bs,b)=>({text:"(join "+inputStr(bs,b,"STRING1")+" "+inputStr(bs,b,"STRING2")+")", shape:"reporter"}),
    operator_letter_of: (bs,b)=>({text:"(letter "+inputNum(bs,b,"LETTER")+" of "+inputStr(bs,b,"STRING")+")", shape:"reporter"}),
    operator_length: (bs,b)=>({text:"(length of "+inputStr(bs,b,"STRING")+")", shape:"reporter"}),
    operator_contains: (bs,b)=>({text:"<"+inputStr(bs,b,"STRING1")+" contains "+inputStr(bs,b,"STRING2")+"?>", shape:"boolean"}),
    operator_mod: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1")+" mod "+inputNum(bs,b,"NUM2")+")", shape:"reporter"}),
    operator_round: (bs,b)=>({text:"(round "+inputNum(bs,b,"NUM")+")", shape:"reporter"}),
    operator_mathop: (bs,b)=>({text:"("+fieldMenu(b,"OPERATOR")+" of "+inputNum(bs,b,"NUM")+")", shape:"reporter"}),

    // Variables
    data_variable: (bs,b)=>({text:"("+escapeText(getField(b,"VARIABLE"))+")", shape:"reporter"}),
    data_setvariableto: (bs,b)=>({text:"set "+fieldMenu(b,"VARIABLE")+" to "+inputStr(bs,b,"VALUE"), shape:"stack"}),
    data_changevariableby: (bs,b)=>({text:"change "+fieldMenu(b,"VARIABLE")+" by "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    data_showvariable: (bs,b)=>({text:"show variable "+fieldMenu(b,"VARIABLE"), shape:"stack"}),
    data_hidevariable: (bs,b)=>({text:"hide variable "+fieldMenu(b,"VARIABLE"), shape:"stack"}),

    // Lists
    data_listcontents: (bs,b)=>({text:"("+escapeText(getField(b,"LIST"))+")", shape:"reporter"}),
    data_addtolist: (bs,b)=>({text:"add "+inputStr(bs,b,"ITEM")+" to "+fieldMenu(b,"LIST"), shape:"stack"}),
    data_deleteoflist: (bs,b)=>({text:"delete "+inputStr(bs,b,"INDEX")+" of "+fieldMenu(b,"LIST"), shape:"stack"}),
    data_deletealloflist: (bs,b)=>({text:"delete all of "+fieldMenu(b,"LIST"), shape:"stack"}),
    data_insertatlist: (bs,b)=>({text:"insert "+inputStr(bs,b,"ITEM")+" at "+inputStr(bs,b,"INDEX")+" of "+fieldMenu(b,"LIST"), shape:"stack"}),
    data_replaceitemoflist: (bs,b)=>({text:"replace item "+inputStr(bs,b,"INDEX")+" of "+fieldMenu(b,"LIST")+" with "+inputStr(bs,b,"ITEM"), shape:"stack"}),
    data_itemoflist: (bs,b)=>({text:"(item "+inputStr(bs,b,"INDEX")+" of "+fieldMenu(b,"LIST")+")", shape:"reporter"}),
    data_itemnumoflist: (bs,b)=>({text:"(item # of "+inputStr(bs,b,"ITEM")+" in "+fieldMenu(b,"LIST")+")", shape:"reporter"}),
    data_lengthoflist: (bs,b)=>({text:"(length of "+fieldMenu(b,"LIST")+")", shape:"reporter"}),
    data_listcontainsitem: (bs,b)=>({text:"<"+fieldMenu(b,"LIST")+" contains "+inputStr(bs,b,"ITEM")+"?>", shape:"boolean"}),
    data_showlist: (bs,b)=>({text:"show list "+fieldMenu(b,"LIST"), shape:"stack"}),
    data_hidelist: (bs,b)=>({text:"hide list "+fieldMenu(b,"LIST"), shape:"stack"}),

    // My Blocks
    procedures_definition: (bs,b)=>{
      const protoId = getInput(bs,b,"custom_block");
      if (protoId && isObject(bs[protoId])) {
        return {text:"define "+renderProcProto(bs, bs[protoId]), shape:"hat"};
      }
      return {text:"define", shape:"hat"};
    },
    procedures_prototype: ()=>({text:"", shape:"stack"}), // handled by definition
    procedures_call: (bs,b)=>{
      const mutation = b.mutation || {};
      const proccode = String(mutation.proccode || "");
      if (!proccode) return {text:"call custom block", shape:"stack"};
      // parse proccode: labels and %s %n %b
      let argIds = [];
      try { argIds = JSON.parse(mutation.argumentids || "[]"); } catch (_) { argIds = []; }
      const parts = proccode.split(/(%[sbn])/g);
      let out = "";
      let argIndex = 0;
      for (const part of parts) {
        if (part === "%s" || part === "%n") {
          const id = argIds[argIndex++];
          const inp = id ? getInput(bs,b,id) : null;
          if (inp == null) out += (part === "%n" ? "( )" : "[ ]");
          else if (typeof inp === "string" && isObject(bs[inp])) out += renderBlock(bs, bs[inp], part === "%n" ? "num" : "str");
          else if (Array.isArray(inp)) out += literalFromArray(inp);
          else out += "[" + escapeText(inp) + "]";
        } else if (part === "%b") {
          const id = argIds[argIndex++];
          const inp = id ? getInput(bs,b,id) : null;
          if (inp == null) out += "<>";
          else if (typeof inp === "string" && isObject(bs[inp])) out += renderBlock(bs, bs[inp], "bool");
          else out += "<>";
        } else {
          out += escapeText(part);
        }
      }
      return {text: out.trim(), shape:"stack"};
    },
    argument_reporter_string_number: (bs,b)=>({text:"("+escapeText(getField(b,"VALUE"))+")", shape:"reporter"}),
    argument_reporter_boolean: (bs,b)=>({text:"<"+escapeText(getField(b,"VALUE"))+">", shape:"boolean"}),

    // Pen
    pen_clear: ()=>({text:"erase all", shape:"stack"}),
    pen_stamp: ()=>({text:"stamp", shape:"stack"}),
    pen_penDown: ()=>({text:"pen down", shape:"stack"}),
    pen_penUp: ()=>({text:"pen up", shape:"stack"}),
    pen_setPenColorToColor: (bs,b)=>({text:"set pen color to "+inputStr(bs,b,"COLOR"), shape:"stack"}),
    pen_changePenColorParamBy: (bs,b)=>({text:"change pen "+inputStr(bs,b,"COLOR_PARAM")+" by "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    pen_setPenColorParamTo: (bs,b)=>({text:"set pen "+inputStr(bs,b,"COLOR_PARAM")+" to "+inputNum(bs,b,"VALUE"), shape:"stack"}),
    pen_changePenSizeBy: (bs,b)=>({text:"change pen size by "+inputNum(bs,b,"SIZE"), shape:"stack"}),
    pen_setPenSizeTo: (bs,b)=>({text:"set pen size to "+inputNum(bs,b,"SIZE"), shape:"stack"}),
    pen_setPenShadeToNumber: (bs,b)=>({text:"set pen shade to "+inputNum(bs,b,"SHADE"), shape:"stack"}),
    pen_changePenShadeBy: (bs,b)=>({text:"change pen shade by "+inputNum(bs,b,"SHADE"), shape:"stack"}),
    pen_setPenHueToNumber: (bs,b)=>({text:"set pen color to "+inputNum(bs,b,"HUE"), shape:"stack"}),
    pen_changePenHueBy: (bs,b)=>({text:"change pen color by "+inputNum(bs,b,"HUE"), shape:"stack"}),

    // Music
    music_playDrumForBeats: (bs,b)=>({text:"play drum "+inputStr(bs,b,"DRUM")+" for "+inputNum(bs,b,"BEATS")+" beats", shape:"stack"}),
    music_restForBeats: (bs,b)=>({text:"rest for "+inputNum(bs,b,"BEATS")+" beats", shape:"stack"}),
    music_playNoteForBeats: (bs,b)=>({text:"play note "+inputStr(bs,b,"NOTE")+" for "+inputNum(bs,b,"BEATS")+" beats", shape:"stack"}),
    music_setInstrument: (bs,b)=>({text:"set instrument to "+inputStr(bs,b,"INSTRUMENT"), shape:"stack"}),
    music_setTempo: (bs,b)=>({text:"set tempo to "+inputNum(bs,b,"TEMPO"), shape:"stack"}),
    music_changeTempo: (bs,b)=>({text:"change tempo by "+inputNum(bs,b,"TEMPO"), shape:"stack"}),
    music_getTempo: ()=>({text:"(tempo)", shape:"reporter"}),

    // Text to speech (common extension)
    text2speech_speakAndWait: (bs,b)=>({text:"speak "+inputStr(bs,b,"WORDS"), shape:"stack"}),
    text2speech_setVoice: (bs,b)=>({text:"set voice to "+inputStr(bs,b,"VOICE"), shape:"stack"}),
    text2speech_setLanguage: (bs,b)=>({text:"set language to "+inputStr(bs,b,"LANGUAGE"), shape:"stack"}),
  };

  // Japanese templates, following the scratchblocks ja specs in
  // vendor/scratchblocks-ja.js (e.g. MOTION_MOVESTEPS "%1 歩動かす").
  // Opcodes not listed here fall back to the English template, which
  // still parses correctly with languages ["ja","en"].
  const OPCODES_JA = {
    // Motion
    motion_movesteps: (bs,b)=>({text:inputNum(bs,b,"STEPS","ja")+"歩動かす", shape:"stack"}),
    motion_turnright: (bs,b)=>({text:"@turnRight "+inputNum(bs,b,"DEGREES","ja")+" 度回す", shape:"stack"}),
    motion_turnleft: (bs,b)=>({text:"@turnLeft "+inputNum(bs,b,"DEGREES","ja")+" 度回す", shape:"stack"}),
    motion_goto: (bs,b)=>({text:inputStr(bs,b,"TO","ja")+" へ行く", shape:"stack"}),
    motion_gotoxy: (bs,b)=>({text:"x座標を "+inputNum(bs,b,"X","ja")+" 、y座標を "+inputNum(bs,b,"Y","ja")+" にする", shape:"stack"}),
    motion_glideto: (bs,b)=>({text:inputNum(bs,b,"SECS","ja")+" 秒で "+inputStr(bs,b,"TO","ja")+" へ行く", shape:"stack"}),
    motion_glidesecstoxy: (bs,b)=>({text:inputNum(bs,b,"SECS","ja")+" 秒でx座標を "+inputNum(bs,b,"X","ja")+" に、y座標を "+inputNum(bs,b,"Y","ja")+" に変える", shape:"stack"}),
    motion_pointindirection: (bs,b)=>({text:inputNum(bs,b,"DIRECTION","ja")+" 度に向ける", shape:"stack"}),
    motion_pointtowards: (bs,b)=>({text:inputStr(bs,b,"TOWARDS","ja")+" へ向ける", shape:"stack"}),
    motion_changexby: (bs,b)=>({text:"x座標を "+inputNum(bs,b,"DX","ja")+" ずつ変える", shape:"stack"}),
    motion_setx: (bs,b)=>({text:"x座標を "+inputNum(bs,b,"X","ja")+" にする", shape:"stack"}),
    motion_changeyby: (bs,b)=>({text:"y座標を "+inputNum(bs,b,"DY","ja")+" ずつ変える", shape:"stack"}),
    motion_sety: (bs,b)=>({text:"y座標を "+inputNum(bs,b,"Y","ja")+" にする", shape:"stack"}),
    motion_ifonedgebounce: ()=>({text:"もし端に着いたら、跳ね返る", shape:"stack"}),
    motion_setrotationstyle: (bs,b)=>({text:"回転方法を "+fieldMenu(b,"STYLE","ja")+" にする", shape:"stack"}),
    motion_xposition: ()=>({text:"(x座標)", shape:"reporter"}),
    motion_yposition: ()=>({text:"(y座標)", shape:"reporter"}),
    motion_direction: ()=>({text:"(向き)", shape:"reporter"}),
    motion_scroll_right: (bs,b)=>({text:"右に "+inputNum(bs,b,"DISTANCE","ja")+" スクロールする", shape:"stack"}),
    motion_scroll_up: (bs,b)=>({text:"上に "+inputNum(bs,b,"DISTANCE","ja")+" スクロールする", shape:"stack"}),
    motion_align_scene: (bs,b)=>({text:"スクロール位置を "+fieldMenu(b,"ALIGNMENT","ja")+" にする", shape:"stack"}),
    motion_xscroll: ()=>({text:"(x方向のスクロール量)", shape:"reporter"}),
    motion_yscroll: ()=>({text:"(y方向のスクロール方向)", shape:"reporter"}),

    // Looks
    looks_sayforsecs: (bs,b)=>({text:inputStr(bs,b,"MESSAGE","ja")+" と "+inputNum(bs,b,"SECS","ja")+" 秒言う", shape:"stack"}),
    looks_say: (bs,b)=>({text:inputStr(bs,b,"MESSAGE","ja")+" と言う", shape:"stack"}),
    looks_thinkforsecs: (bs,b)=>({text:inputStr(bs,b,"MESSAGE","ja")+" と "+inputNum(bs,b,"SECS","ja")+" 秒考える", shape:"stack"}),
    looks_think: (bs,b)=>({text:inputStr(bs,b,"MESSAGE","ja")+" と考える", shape:"stack"}),
    looks_switchcostumeto: (bs,b)=>({text:"コスチュームを "+inputStr(bs,b,"COSTUME","ja")+" にする", shape:"stack"}),
    looks_nextcostume: ()=>({text:"次のコスチュームにする", shape:"stack"}),
    looks_switchbackdropto: (bs,b)=>({text:"背景を "+inputStr(bs,b,"BACKDROP","ja")+" にする", shape:"stack"}),
    looks_switchbackdroptoandwait: (bs,b)=>({text:"背景を "+inputStr(bs,b,"BACKDROP","ja")+" にして待つ", shape:"stack"}),
    looks_nextbackdrop: ()=>({text:"次の背景にする", shape:"stack"}),
    looks_changesizeby: (bs,b)=>({text:"大きさを "+inputNum(bs,b,"CHANGE","ja")+" ずつ変える", shape:"stack"}),
    looks_setsizeto: (bs,b)=>({text:"大きさを "+inputNum(bs,b,"SIZE","ja")+" %にする", shape:"stack"}),
    looks_changeeffectby: (bs,b)=>({text:fieldMenu(b,"EFFECT","ja")+" の効果を "+inputNum(bs,b,"CHANGE","ja")+" ずつ変える", shape:"stack"}),
    looks_seteffectto: (bs,b)=>({text:fieldMenu(b,"EFFECT","ja")+" の効果を "+inputNum(bs,b,"VALUE","ja")+" にする", shape:"stack"}),
    looks_cleargraphiceffects: ()=>({text:"画像効果をなくす", shape:"stack"}),
    looks_show: ()=>({text:"表示する", shape:"stack"}),
    looks_hide: ()=>({text:"隠す", shape:"stack"}),
    looks_gotofrontback: (bs,b)=>({text:fieldMenu(b,"FRONT_BACK","ja")+" へ移動する", shape:"stack"}),
    looks_goforwardbackwardlayers: (bs,b)=>({text:inputNum(bs,b,"NUM","ja")+" 層 "+fieldMenu(b,"FORWARD_BACKWARD","ja"), shape:"stack"}),
    looks_costumenumbername: (bs,b)=>({text:"(コスチュームの "+fieldMenu(b,"NUMBER_NAME","ja")+")", shape:"reporter"}),
    looks_backdropnumbername: (bs,b)=>({text:"(背景の "+fieldMenu(b,"NUMBER_NAME","ja")+")", shape:"reporter"}),
    looks_size: ()=>({text:"(大きさ)", shape:"reporter"}),
    looks_hideallsprites: ()=>({text:"すべてのスプライトを隠す", shape:"stack"}),
    looks_changestretchby: (bs,b)=>({text:"伸びを "+inputNum(bs,b,"CHANGE","ja")+" ずつ変える", shape:"stack"}),
    looks_setstretchto: (bs,b)=>({text:"伸びを "+inputNum(bs,b,"STRETCH","ja")+" %にする", shape:"stack"}),

    // Sound
    sound_playuntildone: (bs,b)=>({text:"終わるまで "+inputStr(bs,b,"SOUND_MENU","ja")+" の音を鳴らす", shape:"stack"}),
    sound_play: (bs,b)=>({text:inputStr(bs,b,"SOUND_MENU","ja")+" の音を鳴らす", shape:"stack"}),
    sound_stopallsounds: ()=>({text:"すべての音を止める", shape:"stack"}),
    sound_changeeffectby: (bs,b)=>({text:fieldMenu(b,"EFFECT","ja")+" の効果を "+inputNum(bs,b,"VALUE","ja")+" ずつ変える", shape:"stack"}),
    sound_seteffectto: (bs,b)=>({text:fieldMenu(b,"EFFECT","ja")+" の効果を "+inputNum(bs,b,"VALUE","ja")+" にする", shape:"stack"}),
    sound_cleareffects: ()=>({text:"音の効果をなくす", shape:"stack"}),
    sound_changevolumeby: (bs,b)=>({text:"音量を "+inputNum(bs,b,"VOLUME","ja")+" ずつ変える", shape:"stack"}),
    sound_setvolumeto: (bs,b)=>({text:"音量を "+inputNum(bs,b,"VOLUME","ja")+" %にする", shape:"stack"}),
    sound_volume: ()=>({text:"(音量)", shape:"reporter"}),

    // Events
    event_whenflagclicked: ()=>({text:"@greenFlag が押されたとき", shape:"hat"}),
    event_whenkeypressed: (bs,b)=>({text:fieldMenu(b,"KEY_OPTION","ja")+" キーが押されたとき", shape:"hat"}),
    event_whenthisspriteclicked: ()=>({text:"このスプライトが押されたとき", shape:"hat"}),
    event_whenstageclicked: ()=>({text:"ステージが押されたとき", shape:"hat"}),
    event_whenbackdropswitchesto: (bs,b)=>({text:"背景が "+fieldMenu(b,"BACKDROP","ja")+" になったとき", shape:"hat"}),
    event_whengreaterthan: (bs,b)=>({text:fieldMenu(b,"WHENGREATERTHANMENU","ja")+" > "+inputNum(bs,b,"VALUE","ja")+" のとき", shape:"hat"}),
    event_whenbroadcastreceived: (bs,b)=>({text:fieldMenu(b,"BROADCAST_OPTION","ja")+" を受け取ったとき", shape:"hat"}),
    event_broadcast: (bs,b)=>({text:inputStr(bs,b,"BROADCAST_INPUT","ja")+" を送る", shape:"stack"}),
    event_broadcastandwait: (bs,b)=>({text:inputStr(bs,b,"BROADCAST_INPUT","ja")+" を送って待つ", shape:"stack"}),
    event_whentouchingobject: (bs,b)=>{
      const lit = whentouchLiteral(bs,b);
      if (lit != null) return {text:"@greenFlag が押されたとき //__hidden__event_whentouchingobject:"+encodeURIComponent(lit), shape:"hat"};
      return {text:"このスプライトが "+inputStr(bs,b,"TOUCHINGOBJECTMENU","ja")+" に触れたとき", shape:"hat"};
    },

    // Control
    control_wait: (bs,b)=>({text:inputNum(bs,b,"DURATION","ja")+" 秒待つ", shape:"stack"}),
    control_repeat: (bs,b)=>({text:inputNum(bs,b,"TIMES","ja")+" 回繰り返す", shape:"c", sub:"SUBSTACK"}),
    control_forever: ()=>({text:"ずっと", shape:"c", sub:"SUBSTACK", cap:true}),
    control_if: (bs,b)=>({text:"もし "+inputBool(bs,b,"CONDITION","ja")+" なら", shape:"c", sub:"SUBSTACK"}),
    control_if_else: (bs,b)=>({text:"もし "+inputBool(bs,b,"CONDITION","ja")+" なら", shape:"c", sub:"SUBSTACK", sub2:"SUBSTACK2"}),
    control_wait_until: (bs,b)=>({text:inputBool(bs,b,"CONDITION","ja")+" まで待つ", shape:"stack"}),
    control_repeat_until: (bs,b)=>({text:inputBool(bs,b,"CONDITION","ja")+" まで繰り返す", shape:"c", sub:"SUBSTACK"}),
    control_stop: (bs,b)=>({text:fieldMenu(b,"STOP_OPTION","ja"), shape:"cap"}),
    control_start_as_clone: ()=>({text:"クローンされたとき", shape:"hat"}),
    control_create_clone_of: (bs,b)=>({text:inputStr(bs,b,"CLONE_OPTION","ja")+" のクローンを作る", shape:"stack"}),
    control_delete_this_clone: ()=>({text:"このクローンを削除する", shape:"cap"}),
    control_while: (bs,b)=>({text:inputBool(bs,b,"CONDITION","ja")+" まで繰り返す //__hidden__control_while:", shape:"c", sub:"SUBSTACK"}),
    control_for_each: (bs,b)=>({text:inputNum(bs,b,"VALUE","ja")+" 回繰り返す //__hidden__control_for_each:"+encodeURIComponent(getField(b,"VARIABLE")), shape:"c", sub:"SUBSTACK"}),
    control_get_counter: ()=>({text:"(カウンター)", shape:"reporter"}),
    control_incr_counter: ()=>({text:"カウンターに足す", shape:"stack"}),
    control_clear_counter: ()=>({text:"カウンターをクリアする", shape:"stack"}),
    control_all_at_once: ()=>({text:"もし <マウスが押された> なら //__hidden__control_all_at_once:", shape:"c", sub:"SUBSTACK"}),

    // Sensing
    sensing_touchingobject: (bs,b)=>({text:"<"+inputStr(bs,b,"TOUCHINGOBJECTMENU","ja")+" に触れた>", shape:"boolean"}),
    sensing_touchingcolor: (bs,b)=>({text:"<"+inputStr(bs,b,"COLOR","ja")+" 色に触れた>", shape:"boolean"}),
    sensing_coloristouchingcolor: (bs,b)=>({text:"<"+inputStr(bs,b,"COLOR","ja")+" 色が "+inputStr(bs,b,"COLOR2","ja")+" 色に触れた>", shape:"boolean"}),
    sensing_distanceto: (bs,b)=>({text:"("+inputStr(bs,b,"DISTANCETOMENU","ja")+" までの距離)", shape:"reporter"}),
    sensing_askandwait: (bs,b)=>({text:inputStr(bs,b,"QUESTION","ja")+" と聞いて待つ", shape:"stack"}),
    sensing_answer: ()=>({text:"(答え)", shape:"reporter"}),
    sensing_keypressed: (bs,b)=>({text:"<"+inputStr(bs,b,"KEY_OPTION","ja")+" キーが押された>", shape:"boolean"}),
    sensing_mousedown: ()=>({text:"<マウスが押された>", shape:"boolean"}),
    sensing_mousex: ()=>({text:"(マウスのx座標)", shape:"reporter"}),
    sensing_mousey: ()=>({text:"(マウスのy座標)", shape:"reporter"}),
    sensing_setdragmode: (bs,b)=>({text:"ドラッグ"+fieldMenu(b,"DRAG_MODE","ja")+" ようにする", shape:"stack"}),
    sensing_loudness: ()=>({text:"(音量)", shape:"reporter"}),
    sensing_timer: ()=>({text:"(タイマー)", shape:"reporter"}),
    sensing_resettimer: ()=>({text:"タイマーをリセット", shape:"stack"}),
    sensing_of: (bs,b)=>({text:"("+inputStr(bs,b,"OBJECT","ja")+" の "+fieldMenu(b,"PROPERTY","ja")+")", shape:"reporter"}),
    sensing_current: (bs,b)=>({text:"(現在の "+fieldMenu(b,"CURRENTMENU","ja")+")", shape:"reporter"}),
    sensing_dayssince2000: ()=>({text:"(2000年からの日数)", shape:"reporter"}),
    sensing_username: ()=>({text:"(ユーザー名)", shape:"reporter"}),
    sensing_loud: ()=>({text:"<うるさい>", shape:"boolean"}),
    sensing_userid: ()=>({text:"(ユーザーID)", shape:"reporter"}),

    // Operators (word order differs; symbols-only ones reuse English)
    operator_random: (bs,b)=>({text:"("+inputNum(bs,b,"FROM","ja")+" から "+inputNum(bs,b,"TO","ja")+" までの乱数)", shape:"reporter"}),
    operator_and: (bs,b)=>({text:"<"+inputBool(bs,b,"OPERAND1","ja")+" かつ "+inputBool(bs,b,"OPERAND2","ja")+">", shape:"boolean"}),
    operator_or: (bs,b)=>({text:"<"+inputBool(bs,b,"OPERAND1","ja")+" または "+inputBool(bs,b,"OPERAND2","ja")+">", shape:"boolean"}),
    operator_not: (bs,b)=>({text:"<"+inputBool(bs,b,"OPERAND","ja")+" ではない>", shape:"boolean"}),
    operator_join: (bs,b)=>({text:"("+inputStr(bs,b,"STRING1","ja")+" と "+inputStr(bs,b,"STRING2","ja")+")", shape:"reporter"}),
    operator_letter_of: (bs,b)=>({text:"("+inputStr(bs,b,"STRING","ja")+" の "+inputNum(bs,b,"LETTER","ja")+" 番目の文字)", shape:"reporter"}),
    operator_length: (bs,b)=>({text:"("+inputStr(bs,b,"STRING","ja")+" の長さ)", shape:"reporter"}),
    operator_contains: (bs,b)=>({text:"<"+inputStr(bs,b,"STRING1","ja")+" に "+inputStr(bs,b,"STRING2","ja")+" が含まれる>", shape:"boolean"}),
    operator_mod: (bs,b)=>({text:"("+inputNum(bs,b,"NUM1","ja")+" を "+inputNum(bs,b,"NUM2","ja")+" で割った余り)", shape:"reporter"}),
    operator_round: (bs,b)=>({text:"("+inputNum(bs,b,"NUM","ja")+" を四捨五入)", shape:"reporter"}),
    operator_mathop: (bs,b)=>({text:"("+inputNum(bs,b,"NUM","ja")+" の "+fieldMenu(b,"OPERATOR","ja")+")", shape:"reporter"}),

    // Variables
    data_setvariableto: (bs,b)=>({text:fieldMenu(b,"VARIABLE","ja")+" を "+inputStr(bs,b,"VALUE","ja")+" にする", shape:"stack"}),
    data_changevariableby: (bs,b)=>({text:fieldMenu(b,"VARIABLE","ja")+" を "+inputNum(bs,b,"VALUE","ja")+" ずつ変える", shape:"stack"}),
    data_showvariable: (bs,b)=>({text:"変数 "+fieldMenu(b,"VARIABLE","ja")+" を表示する", shape:"stack"}),
    data_hidevariable: (bs,b)=>({text:"変数 "+fieldMenu(b,"VARIABLE","ja")+" を隠す", shape:"stack"}),

    // Lists
    data_addtolist: (bs,b)=>({text:inputStr(bs,b,"ITEM","ja")+" を "+fieldMenu(b,"LIST","ja")+" に追加する", shape:"stack"}),
    data_deleteoflist: (bs,b)=>({text:fieldMenu(b,"LIST","ja")+" の "+inputStr(bs,b,"INDEX","ja")+" 番目を削除する", shape:"stack"}),
    data_deletealloflist: (bs,b)=>({text:fieldMenu(b,"LIST","ja")+"のすべてを削除する", shape:"stack"}),
    data_insertatlist: (bs,b)=>({text:fieldMenu(b,"LIST","ja")+" の "+inputStr(bs,b,"INDEX","ja")+" 番目に "+inputStr(bs,b,"ITEM","ja")+" を挿入する", shape:"stack"}),
    data_replaceitemoflist: (bs,b)=>({text:fieldMenu(b,"LIST","ja")+" の "+inputStr(bs,b,"INDEX","ja")+" 番目を "+inputStr(bs,b,"ITEM","ja")+" で置き換える", shape:"stack"}),
    data_itemoflist: (bs,b)=>({text:"("+fieldMenu(b,"LIST","ja")+" の "+inputStr(bs,b,"INDEX","ja")+" 番目)", shape:"reporter"}),
    data_itemnumoflist: (bs,b)=>({text:"("+fieldMenu(b,"LIST","ja")+"中の"+inputStr(bs,b,"ITEM","ja")+"の場所)", shape:"reporter"}),
    data_lengthoflist: (bs,b)=>({text:"("+fieldMenu(b,"LIST","ja")+" の長さ)", shape:"reporter"}),
    data_listcontainsitem: (bs,b)=>({text:"<"+fieldMenu(b,"LIST","ja")+" に "+inputStr(bs,b,"ITEM","ja")+" が含まれる>", shape:"boolean"}),
    data_showlist: (bs,b)=>({text:"リスト "+fieldMenu(b,"LIST","ja")+" を表示する", shape:"stack"}),
    data_hidelist: (bs,b)=>({text:"リスト "+fieldMenu(b,"LIST","ja")+" を隠す", shape:"stack"}),

    // My Blocks: 「定義」hat; proccode labels are user text, kept as authored
    procedures_definition: (bs,b)=>{
      const protoId = getInput(bs,b,"custom_block");
      if (protoId && isObject(bs[protoId])) {
        return {text:"定義 "+renderProcProto(bs, bs[protoId]), shape:"hat"};
      }
      return {text:"定義", shape:"hat"};
    },

    // Pen
    pen_clear: ()=>({text:"全部消す", shape:"stack"}),
    pen_stamp: ()=>({text:"スタンプ", shape:"stack"}),
    pen_penDown: ()=>({text:"ペンを下ろす", shape:"stack"}),
    pen_penUp: ()=>({text:"ペンを上げる", shape:"stack"}),
    pen_setPenColorToColor: (bs,b)=>({text:"ペンの色を"+inputStr(bs,b,"COLOR","ja")+"にする", shape:"stack"}),
    pen_changePenColorParamBy: (bs,b)=>({text:"ペンの"+inputStr(bs,b,"COLOR_PARAM","ja")+"を"+inputNum(bs,b,"VALUE","ja")+"ずつ変える", shape:"stack"}),
    pen_setPenColorParamTo: (bs,b)=>({text:"ペンの"+inputStr(bs,b,"COLOR_PARAM","ja")+"を"+inputNum(bs,b,"VALUE","ja")+"にする", shape:"stack"}),
    pen_changePenSizeBy: (bs,b)=>({text:"ペンの太さを"+inputNum(bs,b,"SIZE","ja")+"ずつ変える", shape:"stack"}),
    pen_setPenSizeTo: (bs,b)=>({text:"ペンの太さを"+inputNum(bs,b,"SIZE","ja")+"にする", shape:"stack"}),
    pen_setPenShadeToNumber: (bs,b)=>({text:"ペンの濃さを"+inputNum(bs,b,"SHADE","ja")+"にする", shape:"stack"}),
    pen_changePenShadeBy: (bs,b)=>({text:"ペンの濃さを"+inputNum(bs,b,"SHADE","ja")+"ずつ変える", shape:"stack"}),
    pen_setPenHueToNumber: (bs,b)=>({text:"ペンの色を"+inputNum(bs,b,"HUE","ja")+"にする", shape:"stack"}),
    pen_changePenHueBy: (bs,b)=>({text:"ペンの色を"+inputNum(bs,b,"HUE","ja")+"ずつ変える", shape:"stack"}),

    // Music
    music_playDrumForBeats: (bs,b)=>({text:inputStr(bs,b,"DRUM","ja")+"のドラムを"+inputNum(bs,b,"BEATS","ja")+"拍鳴らす", shape:"stack"}),
    music_restForBeats: (bs,b)=>({text:inputNum(bs,b,"BEATS","ja")+"拍休む", shape:"stack"}),
    music_playNoteForBeats: (bs,b)=>({text:inputStr(bs,b,"NOTE","ja")+"の音符を"+inputNum(bs,b,"BEATS","ja")+"拍鳴らす", shape:"stack"}),
    music_setInstrument: (bs,b)=>({text:"楽器を"+inputStr(bs,b,"INSTRUMENT","ja")+"にする", shape:"stack"}),
    music_setTempo: (bs,b)=>({text:"テンポを"+inputNum(bs,b,"TEMPO","ja")+"にする", shape:"stack"}),
    music_changeTempo: (bs,b)=>({text:"テンポを"+inputNum(bs,b,"TEMPO","ja")+"ずつ変える", shape:"stack"}),
    music_getTempo: ()=>({text:"(テンポ)", shape:"reporter"}),

    // Text to speech
    text2speech_speakAndWait: (bs,b)=>({text:inputStr(bs,b,"WORDS","ja")+"としゃべる", shape:"stack"}),
    text2speech_setVoice: (bs,b)=>({text:"声を"+inputStr(bs,b,"VOICE","ja")+"にする", shape:"stack"}),
    text2speech_setLanguage: (bs,b)=>({text:"言語を"+inputStr(bs,b,"LANGUAGE","ja")+"にする", shape:"stack"}),
  };

  function getSpec(opcode, lang) {
    return (lang === "ja" && OPCODES_JA[opcode]) ? OPCODES_JA[opcode] : OPCODES[opcode];
  }

  function renderProcProto(bs, proto) {
    const mutation = proto.mutation || {};
    const proccode = String(mutation.proccode || "");
    let argNames = [];
    let argIds = [];
    try { argNames = JSON.parse(mutation.argumentnames || "[]"); } catch (_) { argNames = []; }
    try { argIds = JSON.parse(mutation.argumentids || "[]"); } catch (_) { argIds = []; }
    // Build a map from id to name and type by looking at inputs
    const idToName = {};
    argIds.forEach((id, i) => { idToName[id] = argNames[i] == null ? "" : String(argNames[i]); });
    const parts = proccode.split(/(%[sbn])/g);
    let out = "";
    let argIndex = 0;
    for (const part of parts) {
      if (part === "%s" || part === "%n") {
        const id = argIds[argIndex++];
        const name = idToName[id] || "";
        out += "(" + escapeText(name) + ")";
      } else if (part === "%b") {
        const id = argIds[argIndex++];
        const name = idToName[id] || "";
        out += "<" + escapeText(name) + ">";
      } else {
        out += escapeText(part);
      }
    }
    return out.trim();
  }

  function renderBlock(blocks, block, context, lang) {
    if (!block || typeof block !== "object") return "[]";
    const opcode = block.opcode;

    // Literal shadow blocks
    if (opcode === "math_number" || opcode === "math_integer" ||
        opcode === "math_positive_number" || opcode === "math_whole_number" ||
        opcode === "math_angle") {
      return "(" + escapeText(getField(block, "NUM")) + ")";
    }
    if (opcode === "text") {
      return "[" + escapeText(getField(block, "TEXT")) + "]";
    }
    if (opcode === "colour_picker") {
      return "[" + String(getField(block, "COLOUR") || "#000000") + "]";
    }

    // Variable / list reporters can also appear as top-level shadows in some cases
    if (opcode === "data_variable") {
      const name = escapeText(getField(block, "VARIABLE"));
      return "(" + name + ")";
    }
    if (opcode === "data_listcontents") {
      const name = escapeText(getField(block, "LIST"));
      return "(" + name + ")";
    }

    // Shadow/menu blocks that somehow get rendered directly
    if (isMenuShadow(opcode) || /_menu$/.test(opcode)) {
      const fieldName = Object.keys(block.fields || {})[0];
      if (fieldName) return "[" + escapeDropdown(translateMenuValue(fieldName, getField(block, fieldName), lang)) + " v]";
      return "[]";
    }

    const spec = getSpec(opcode, lang);
    if (spec) {
      const info = spec(blocks, block, lang);
      if (info.shape === "boolean") {
        // Boolean blocks must be <...>-delimited when nested (e.g. in
        // `if <...> then`); unwrapped text is parsed as an unknown
        // (red "obsolete") block. Specs that already wrap stay as-is.
        const t = info.text || "";
        return (t.length >= 2 && t.charAt(0) === "<" && t.charAt(t.length - 1) === ">")
          ? t : "<" + t + ">";
      }
      if (info.shape === "reporter") {
        return info.text;
      }
      // stack/hat/cap/c - return as-is (caller handles)
      return info.text;
    }

    // Unknown / extension opcode fallback: render a readable generic block.
    return renderGenericBlock(blocks, block, context, lang);
  }

  function renderGenericBlock(blocks, block, context, lang) {
    const opcode = String(block.opcode || "unknown");
    // Try to make a nice label from opcode: "extension_blockname" -> "extension: blockname"
    const parts = opcode.split("_");
    let label = parts.length > 1 ? parts[0] + ": " + parts.slice(1).join(" ") : opcode;

    // Collect fields and inputs in order of appearance (best effort)
    const fieldNames = Object.keys(block.fields || {});
    const inputNames = Object.keys(block.inputs || {});
    let text = escapeText(label);

    // Append fields that aren't obviously internal
    for (const fn of fieldNames) {
      // skip mutation-like meta; fields are usually menus
      const val = getField(block, fn);
      if (val !== "") text += " " + fieldMenu(block, fn);
    }
    for (const inName of inputNames) {
      if (inName === "SUBSTACK" || inName === "SUBSTACK2") continue;
      const v = getInput(blocks, block, inName);
      if (v == null) continue;
      if (typeof v === "string" && isObject(blocks[v])) {
        text += " " + renderBlock(blocks, blocks[v], "str", lang);
      } else if (Array.isArray(v)) {
        text += " " + literalFromArray(v);
      } else {
        text += " [" + escapeText(v) + "]";
      }
    }

    // Determine shape heuristically
    // Default to stack; if it has no next and no parent in a reporter position, caller decides.
    // We'll guess: if opcode contains "boolean" or ends with "?" not reliable. Use stack as default.
    if (context === "bool") return "<" + text + ">";
    if (context === "num" || context === "str") return "(" + text + ")";
    return text;
  }

  function getBlockInfo(blocks, block, lang) {
    if (!block || typeof block !== "object") return { text: "", shape: "stack" };
    const opcode = block.opcode;
    if (opcode === "data_variable") return { text: "(" + escapeText(getField(block,"VARIABLE")) + ")", shape: "reporter" };
    if (opcode === "data_listcontents") return { text: "(" + escapeText(getField(block,"LIST")) + ")", shape: "reporter" };
    if ((isMenuShadow(opcode) || /_menu$/.test(opcode)) && !getSpec(opcode, lang)) {
      const fieldName = Object.keys(block.fields || {})[0];
      return { text: fieldName ? "[" + escapeDropdown(translateMenuValue(fieldName, getField(block, fieldName), lang)) + " v]" : "[]", shape: "reporter" };
    }
    const spec = getSpec(opcode, lang);
    if (spec) return spec(blocks, block, lang);
    // generic
    const text = renderGenericBlock(blocks, block, null, lang);
    return { text, shape: "stack" };
  }

  function indentLines(text, level) {
    if (!text) return "";
    const pad = "\t".repeat(level);
    return text.split("\n").map(line => pad + line).join("\n");
  }

  function renderStack(blocks, startId, lang) {
    const lines = [];
    let id = startId;
    const seen = new Set();
    while (id && typeof id === "string" && !seen.has(id)) {
      seen.add(id);
      const block = blocks[id];
      if (!isObject(block)) break;
      const info = getBlockInfo(blocks, block, lang);
      const opcode = block.opcode;

      if (info.shape === "c") {
        // C-block (if/repeat/forever etc.)
        lines.push(info.text);
        const sub = inputSubstack(blocks, block, info.sub || "SUBSTACK", lang);
        if (sub) {
          lines.push(indentLines(sub, 1));
        }
        if (info.sub2) {
          lines.push(lang === "ja" ? "でなければ" : "else");
          const sub2 = inputSubstack(blocks, block, info.sub2, lang);
          if (sub2) lines.push(indentLines(sub2, 1));
        }
        lines.push("end");
        if (info.cap) break; // forever has no next meaningful
      } else if (info.shape === "cap") {
        lines.push(info.text);
        break;
      } else if (info.shape === "reporter" || info.shape === "boolean") {
        // orphan reporter/boolean as a script
        lines.push(info.text);
      } else {
        lines.push(info.text);
      }

      id = block.next;
      if (!id) break;
    }
    return lines.join("\n");
  }

  function scriptToText(blocks, startId, lang) {
    const block = blocks[startId];
    if (!isObject(block)) return "";
    // If the top block is a reporter/boolean, just render it
    const info = getBlockInfo(blocks, block, lang);
    if (info.shape === "reporter" || info.shape === "boolean") {
      // but it might have no next; just return
      return info.text;
    }
    return renderStack(blocks, startId, lang);
  }

  // ------------------------------------------------------ rendering

  function normalizeOptions(options) {
    const o = options || {};
    return {
      // "svg" | "png" | "jpeg"
      format: (o.format === "png" || o.format === "jpeg") ? o.format : "svg",
      // "script" | "sprite"
      scope: o.scope === "sprite" ? "sprite" : "script",
      // "flat" | "deep" (only meaningful when scope === "script")
      layout: o.layout === "flat" ? "flat" : "deep",
      // scale for raster output / rendering
      scale: typeof o.scale === "number" && o.scale > 0 ? o.scale : 2,
      // for SVG: convert text to paths (bigger but font-independent)
      textToPaths: !!o.textToPaths,
      // woff2 font embedded into standalone SVG @font-face
      fontUrl: o.fontUrl || null,
      // TTF/OTF font used by opentype.js for text-to-path (woff2 unsupported)
      pathFontUrl: o.pathFontUrl || o.fontUrl || null,
      // Pass-through for svgToString(): normalizeOptions() is applied
      // twice on the export path and must not drop the embedded font.
      embeddedFontDataUrl: o.embeddedFontDataUrl || null,
      // "define ..." headers prepended at parse time so custom-block
      // calls are classified as custom instead of obsolete (see
      // collectDefineHeaders). They are removed again before rendering.
      hiddenOps: Array.isArray(o.hiddenOps) ? o.hiddenOps.slice() : null,
      defines: Array.isArray(o.defines)
        ? o.defines.map((d) => String(d).replace(/[\r\n]+/g, " ").trim()).filter(Boolean)
        : [],
      // language hint for scratchblocks parser (affects some labels)
      lang: o.lang || "en",
      // jpeg quality
      jpegQuality: typeof o.jpegQuality === "number" ? o.jpegQuality : 0.92,
    };
  }

  function getScratchblocks() {
    return (typeof scratchblocks !== "undefined" ? scratchblocks : (typeof self !== "undefined" ? self.scratchblocks : null));
  }

  function ensureSvgStyles(svgEl, view) {
    // scratchblocks uses CSS classes (sb3-motion, etc.) for block colors.
    // When exporting standalone SVG we must embed those styles.
    if (svgEl.querySelector("style")) return svgEl;

    // Best fallback: use exportSVGString() which includes full styles.
    if (view && typeof view.exportSVGString === "function") {
      try {
        const str = view.exportSVGString();
        const parser = new DOMParser();
        const parsed = parser.parseFromString(str, "image/svg+xml");
        const parsedSvg = parsed.documentElement;
        if (parsedSvg && parsedSvg.nodeName === "svg" && parsedSvg.querySelector("style")) {
          return document.importNode(parsedSvg, true);
        }
      } catch (_) {}
    }

    // Last resort: try to build a style element from scratchblocks internals.
    let styleEl = null;
    try {
      if (view && typeof view.makeStyle === "function") styleEl = view.makeStyle();
    } catch (_) {}
    if (!styleEl) {
      try {
        const sb = getScratchblocks();
        if (sb && typeof sb.makeStyle === "function") styleEl = sb.makeStyle();
      } catch (_) {}
    }
    if (styleEl) {
      let defs = svgEl.querySelector("defs");
      if (!defs) {
        defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        svgEl.insertBefore(defs, svgEl.firstChild);
      }
      defs.appendChild(document.importNode(styleEl, true));
    }
    return svgEl;
  }


  // Hidden legacy blocks (Scratch 2.0 compat, present in the Scratch
  // editor and executed by the VM, but with no scratchblocks spec):
  // they parse as category "obsolete" (red), and C-shaped ones are
  // flattened by the parser. fixHiddenBlocks() recolours them to their
  // editor category (matched by label signature, gated by the opcodes
  // actually present in the script) and, for C-blocks, restructures the
  // flattened siblings back into a nested substack like a known spec.
  const HIDDEN_BLOCK_SIGS = [
    {op:"control_for_each", cat:"control", cblock:true, sig:(j)=>j.indexOf("for each")>=0 || j.indexOf("の要素を")>=0},
    {op:"control_while", cat:"control", cblock:true, sig:(j)=>j==="while" || j.indexOf("の間繰り返す")>=0},
    {op:"control_get_counter", cat:"control", sig:(j)=>j==="counter" || j==="カウンター"},
    {op:"control_incr_counter", cat:"control", sig:(j)=>j.indexOf("increment counter")>=0 || j.indexOf("カウンターに足す")>=0},
    {op:"control_clear_counter", cat:"control", sig:(j)=>j.indexOf("clear counter")>=0 || j.indexOf("カウンターをクリアする")>=0},
    {op:"control_all_at_once", cat:"control", cblock:true, sig:(j)=>j==="all at once" || j==="一斉に"},
    {op:"event_whentouchingobject", cat:"events", hat:true, sig:(j)=>j.indexOf("when this sprite touches")===0 || j.indexOf("に触れたとき")>=0},
    {op:"looks_hideallsprites", cat:"looks", sig:(j)=>j==="hide all sprites" || j==="すべてのスプライトを隠す"},
    {op:"looks_changestretchby", cat:"looks", sig:(j)=>j.indexOf("change stretch by")===0 || (j.indexOf("伸びを")>=0 && j.indexOf("ずつ変える")>=0)},
    {op:"looks_setstretchto", cat:"looks", sig:(j)=>j.indexOf("set stretch to")===0 || (j.indexOf("伸びを")>=0 && j.indexOf("%にする")>=0)},
    {op:"motion_scroll_right", cat:"motion", sig:(j)=>j.indexOf("scroll right")===0 || j.indexOf("右に")===0},
    {op:"motion_scroll_up", cat:"motion", sig:(j)=>j.indexOf("scroll up")===0 || j.indexOf("上に")===0},
    {op:"motion_align_scene", cat:"motion", sig:(j)=>j.indexOf("align scene")===0 || j.indexOf("スクロール位置を")===0},
    {op:"motion_xscroll", cat:"motion", sig:(j)=>j==="x scroll" || j==="x方向のスクロール量"},
    {op:"motion_yscroll", cat:"motion", sig:(j)=>j==="y scroll" || j==="y方向のスクロール方向"},
    {op:"sensing_loud", cat:"sensing", sig:(j)=>j==="loud?" || j==="うるさい"},
    {op:"sensing_userid", cat:"sensing", sig:(j)=>j==="user id" || j==="ユーザーID"}
  ];
  const HIDDEN_OP_SET = new Set(HIDDEN_BLOCK_SIGS.map((h)=>h.op));

  function matchHiddenBlock(block, restrict) {
    if (!block || !block.info || !block.children) return null;
    const cat = block.info.category;
    // Unmatched blocks are "obsolete", unmatched reporters with no
    // inputs default to "variables" (e.g. "(counter)"), and a few
    // hidden blocks' wording coincides with another spec in some
    // language (e.g. JA whentouchingobject == faceSensing hat, green).
    // When the caller tells us which hidden opcodes are actually in
    // the script (restrict), a signature match is enough; without
    // that information, stay conservative.
    if (!restrict && cat !== "obsolete" && cat !== "variables") return null;
    const joined = block.children
      .filter((c)=>c && c.isLabel)
      .map((c)=>String(c.value))
      .join(" ").trim();
    if (!joined) return null;
    for (const h of HIDDEN_BLOCK_SIGS) {
      if (restrict && !restrict.has(h.op)) continue;
      if (h.sig(joined)) return h;
    }
    return null;
  }

  // Standalone texts used to mint fresh label/input child objects for
  // carrier conversion (see fixHiddenBlocks). Parsed per instance.
  const CARRIER_TEMPLATES = {
    control_for_each: {en:"for each [__var__ v] in (10)", ja:"(10) の要素を [__var__ v] に入れて繰り返す"},
    control_while: {en:"while <mouse down?>", ja:"<マウスが押された> の間繰り返す"},
    control_all_at_once: {en:"all at once", ja:"一斉に"},
    event_whentouchingobject: {en:"when this sprite touches [mouse-pointer v]", ja:"このスプライトが [マウスポインター v] に触れたとき"}
  };

  function fixHiddenBlocks(doc, sb, langs, hiddenOps) {
    const restrict = Array.isArray(hiddenOps) ? new Set(hiddenOps) : null;
    const lang = (langs && langs[0] === "ja") ? "ja" : "en";
    function applyRecolor(block, h) {
      block.info.category = h.cat;
      block.info.categoryIsDefault = false;
      if (h.hat) {
        block.info.shape = "hat";
        try { block.isHat = true; } catch (_) {}
      }
    }
    // Hidden C/hat blocks are generated as carrier blocks (known specs:
    // repeat / repeat-until / if / when-flag) tagged with a trailing
    // "//__hidden__<opcode>:<param>" comment, so the scratchblocks
    // parser builds correct nesting in every context (including
    // inside if-else branches). Here we swap the carrier's label/input
    // children for fresh ones parsed from the real hidden-block text,
    // preserving the carrier's genuine inputs (value/condition) and
    // its substack script child, then drop the comment.
    function convertCarrier(block) {
      const c = block.comment;
      if (!c || !c.label) return;
      const txt = String(c.label.value || "");
      if (txt.indexOf("__hidden__") !== 0) return;
      const rest = txt.slice("__hidden__".length);
      const colon = rest.indexOf(":");
      const op = colon >= 0 ? rest.slice(0, colon) : rest;
      let param = "";
      if (colon >= 0) { try { param = decodeURIComponent(rest.slice(colon + 1)); } catch (_) { param = rest.slice(colon + 1); } }
      const tmpl = CARRIER_TEMPLATES[op] && CARRIER_TEMPLATES[op][lang];
      if (!tmpl) return;
      const tdoc = sb.parse(tmpl, { languages: langs });
      const tblock = tdoc && tdoc.scripts && tdoc.scripts[0] && tdoc.scripts[0].blocks[0];
      if (!tblock || !Array.isArray(tblock.children)) return;
      const tchildren = tblock.children.slice();
      const carrierInputs = (block.children || []).filter((ch)=>ch && ch.isInput);
      const scriptChild = (block.children || []).find((ch)=>ch && ch.isScript) || null;
      const tInputs = tchildren.filter((ch)=>ch && ch.isInput);
      // Dropdown inputs carry their text in value/menu/label.value;
      // all three must be updated (the renderer draws label.value).
      function setDropdownValue(inp, text) {
        if (!inp) return;
        inp.value = text;
        if (typeof inp.menu === "string") inp.menu = text;
        if (inp.label && typeof inp.label === "object") inp.label.value = text;
      }
      if (op === "control_for_each") {
        const varIdx = lang === "ja" ? 1 : 0;
        const valIdx = lang === "ja" ? 0 : 1;
        if (carrierInputs[0] && tInputs[valIdx]) {
          tchildren[tchildren.indexOf(tInputs[valIdx])] = carrierInputs[0];
        }
        setDropdownValue(tInputs[varIdx], param);
      } else if (op === "control_while") {
        if (carrierInputs[0] && tInputs[0]) {
          tchildren[tchildren.indexOf(tInputs[0])] = carrierInputs[0];
        }
      } else if (op === "event_whentouchingobject") {
        setDropdownValue(tInputs[0], translateMenuValue("TOUCHINGOBJECTMENU", param, lang));
      }
      if (scriptChild) tchildren.push(scriptChild);
      block.children = tchildren;
      block.comment = null;
      try { block.hasScript = !!scriptChild; } catch (_) {}
    }
    function visitBlock(b) {
      convertCarrier(b);
      (b.children || []).forEach((ch)=>{
        if (!ch || typeof ch !== "object") return;
        if (ch.isScript) (ch.blocks || []).forEach(visitBlock);
        else if (ch.isBlock) visitBlock(ch);
        else if (ch.isGlow && ch.child) {
          if (ch.child.isBlock) visitBlock(ch.child);
          else if (ch.child.isScript) (ch.child.blocks || []).forEach(visitBlock);
        }
      });
      const h = matchHiddenBlock(b, restrict);
      if (h) applyRecolor(b, h);
    }
    ((doc && doc.scripts) || []).forEach((scr)=>{
      (scr.blocks || []).forEach(visitBlock);
    });
  }

  function collectReachableOpcodes(blocks, startId) {
    const ops = new Set();
    const seen = new Set();
    function visitInput(v) {
      if (typeof v === "string") visitId(v);
      else if (Array.isArray(v)) v.forEach(visitInput);
    }
    function visitId(id) {
      if (typeof id !== "string" || seen.has(id)) return;
      seen.add(id);
      const b = blocks[id];
      if (!isObject(b)) return;
      if (b.opcode) ops.add(b.opcode);
      visitId(b.next);
      if (isObject(b.inputs)) Object.values(b.inputs).forEach(visitInput);
    }
    visitId(startId);
    return Array.from(ops);
  }

  function parseAndRender(text, options) {
    const sb = getScratchblocks();
    if (!sb) throw new Error("scratchblocks is not loaded.");
    const opts = normalizeOptions(options);
    const lang = opts.lang || "en";
    const langs = lang === "ja" ? ["ja", "en"] : ["en"];
    // Prepend dummy define stacks so scratchblocks registers the
    // project's custom blocks and colours their calls as "custom".
    // The dummy stacks are dropped from doc.scripts below, before
    // rendering, so they never appear in the exported image.
    const defines = opts.defines || [];
    const parseText = defines.length
      ? defines.join("\n\n") + "\n\n" + String(text || "")
      : String(text || "");
    let doc;
    try {
      doc = sb.parse(parseText, { languages: langs });
    } catch (e) {
      // e.g. Japanese requested but the ja pack was not loaded:
      // fall back to English parsing instead of failing every script.
      if (langs.length > 1 && /Unknown language/.test(String(e && e.message || e))) {
        doc = sb.parse(parseText, { languages: ["en"] });
      } else {
        throw e;
      }
    }
    if (defines.length && doc && Array.isArray(doc.scripts) &&
        doc.scripts.length > defines.length) {
      doc.scripts = doc.scripts.slice(defines.length);
    }
    if (doc && Array.isArray(opts.hiddenOps) &&
        opts.hiddenOps.some((op)=>HIDDEN_OP_SET.has(op))) {
      try { fixHiddenBlocks(doc, sb, langs, opts.hiddenOps); } catch (e) { console.warn("Hidden-block fix-up failed:", e); }
    }
    const view = sb.newView(doc, {
      style: "scratch3",
      scale: opts.scale || 1,
    });
    view.render();

    // Prefer exportSVGString() — it produces a complete standalone SVG with styles/defs.
    let svg = null;
    if (typeof view.exportSVGString === "function") {
      try {
        const str = view.exportSVGString();
        const parser = new DOMParser();
        const parsed = parser.parseFromString(str, "image/svg+xml");
        if (parsed.documentElement && parsed.documentElement.nodeName === "svg") {
          svg = document.importNode(parsed.documentElement, true);
        }
      } catch (_) {}
    }
    // Fallback: exportSVG() / render() result
    if (!svg) {
      try {
        if (typeof view.exportSVG === "function") {
          const exported = view.exportSVG();
          if (exported && exported.nodeName === "svg") svg = exported;
        }
      } catch (_) {}
    }
    if (!svg) {
      svg = view.render();
    }
    svg = ensureSvgStyles(svg, view);
    return { doc, view, svg };
  }

  const _fontDataUrlCache = new Map();
  function loadFontDataUrl(fontUrl) {
    if (!fontUrl) return Promise.resolve(null);
    if (_fontDataUrlCache.has(fontUrl)) return _fontDataUrlCache.get(fontUrl);
    const promise = (async () => {
      try {
        const res = await fetch(fontUrl);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        const isTtf = /\.ttf($|\?)/i.test(fontUrl);
        const mime = isTtf ? "font/ttf" : "font/woff2";
        const format = isTtf ? "truetype" : "woff2";
        return { dataUrl: "data:" + mime + ";base64," + btoa(binary), format: format };
      } catch (_) { return null; }
    })();
    _fontDataUrlCache.set(fontUrl, promise);
    return promise;
  }

  function svgToString(svgEl, options) {
    const opts = normalizeOptions(options);
    // Clone so we don't mutate the rendered one
    const clone = svgEl.cloneNode(true);
    // Ensure xmlns
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");

    if (!opts.textToPaths) {
      const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
      const embedded = opts.embeddedFontDataUrl;
      const embeddedUrl = embedded && embedded.dataUrl ? embedded.dataUrl : embedded;
      const embeddedFormat = (embedded && embedded.format) || "woff2";
      const fontFace = embeddedUrl
        ? "@font-face{font-family:'Noto Sans';src:url('" + embeddedUrl + "') format('" + embeddedFormat + "');font-weight:400;font-style:normal;font-display:swap;}\n"
        : "";
      style.textContent = fontFace + "text, .sb-label { font-family: 'Helvetica Neue', Helvetica, Arial, 'Noto Sans', sans-serif !important; }";
      clone.insertBefore(style, clone.firstChild);
    }
    const serializer = new XMLSerializer();
    let str = serializer.serializeToString(clone);
    if (!/^<\?xml/.test(str)) {
      str = '<?xml version="1.0" encoding="UTF-8"?>\n' + str;
    }
    return str;
  }

  function svgStringToDataUrl(svgString) {
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error("Failed to render SVG to image."));
      // For SVG with external fonts, this may have issues; but we try.
      img.src = url;
    });
  }

  async function svgToRasterBlob(svgString, format, scale, jpegQuality) {
    // Use an Image + canvas
    // First determine size from the SVG
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, "image/svg+xml");
    const svgEl = doc.documentElement;
    let width = parseFloat(svgEl.getAttribute("width")) || 0;
    let height = parseFloat(svgEl.getAttribute("height")) || 0;
    if ((!width || !height) && svgEl.getAttribute("viewBox")) {
      const vb = svgEl.getAttribute("viewBox").trim().split(/\s+/).map(Number);
      if (vb.length === 4) { width = width || vb[2]; height = height || vb[3]; }
    }
    if (!width || !height) { width = 800; height = 600; }

    // Ensure the svg has explicit width/height for rasterization
    if (!svgEl.getAttribute("width")) svgEl.setAttribute("width", String(width));
    if (!svgEl.getAttribute("height")) svgEl.setAttribute("height", String(height));
    const serializer = new XMLSerializer();
    const normalizedSvg = serializer.serializeToString(svgEl);

    const url = svgStringToDataUrl(normalizedSvg);
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(height * scale));
    const ctx = canvas.getContext("2d");
    if (format === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.drawImage(img, 0, 0, width, height);
    const mime = format === "jpeg" ? "image/jpeg" : "image/png";
    const quality = format === "jpeg" ? jpegQuality : undefined;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    if (!blob) throw new Error("Failed to encode image.");
    return blob;
  }

  // ------------------------------------------------------ text-to-path (optional)

  const _fontCache = new Map();
  function loadPathFont(fontUrl) {
    if (!fontUrl) return Promise.reject(new Error("No font URL for path conversion."));
    if (/\.woff2($|\?)/i.test(fontUrl)) {
      return Promise.reject(new Error("opentype.js cannot parse WOFF2; provide a TTF/OTF pathFontUrl."));
    }
    if (_fontCache.has(fontUrl)) return _fontCache.get(fontUrl);
    const promise = (async () => {
      const OT = (typeof opentype !== "undefined" ? opentype : (typeof self !== "undefined" ? self.opentype : null));
      if (!OT) throw new Error("opentype.js is not loaded.");
      const res = await fetch(fontUrl);
      if (!res.ok) throw new Error("Failed to load font for path conversion.");
      const buf = await res.arrayBuffer();
      return OT.parse(buf);
    })();
    // Do not cache failures so a later retry can succeed.
    promise.catch(() => _fontCache.delete(fontUrl));
    _fontCache.set(fontUrl, promise);
    return promise;
  }

  function getAttr(el, name) { return el.getAttribute(name); }

  function collectTextNodes(svgEl) {
    const out = [];
    const texts = svgEl.querySelectorAll("text");
    for (const t of texts) out.push(t);
    return out;
  }

  function textNodeToPathData(font, textEl) {
    // Get text content (including tspans)
    const tspans = textEl.querySelectorAll("tspan");
    const items = [];
    if (tspans.length) {
      for (const ts of tspans) {
        items.push({
          text: ts.textContent || "",
          x: parseFloat(ts.getAttribute("x") || textEl.getAttribute("x") || "0"),
          y: parseFloat(ts.getAttribute("y") || textEl.getAttribute("y") || "0"),
        });
      }
    } else {
      items.push({
        text: textEl.textContent || "",
        x: parseFloat(textEl.getAttribute("x") || "0"),
        y: parseFloat(textEl.getAttribute("y") || "0"),
      });
    }

    // Determine font size. scratchblocks sb3 CSS is
    // `.sb3-label{font:500 12pt ...}` (12pt = 16px); prefer the computed
    // size when the SVG is attached to the document (convertTextToPaths
    // attaches it), then font-size attribute, then that 16px default.
    function sizeOf(el) {
      try {
        if (el.isConnected && typeof getComputedStyle === "function") {
          const cs = getComputedStyle(el);
          const n = parseFloat(cs.fontSize);
          if (n > 0) return n;
        }
      } catch (_) {}
      const fsAttr = el.getAttribute("font-size") || (el.style && el.style.fontSize);
      if (fsAttr) {
        const m = String(fsAttr).match(/([0-9.]+)/);
        if (m) return parseFloat(m[1]);
      }
      return 0;
    }
    let fontSize = sizeOf(textEl) || 16;
    const itemSizes = items.map(() => fontSize);
    if (tspans.length) {
      tspans.forEach((ts, idx) => { itemSizes[idx] = sizeOf(ts) || fontSize; });
    }

    const fontWeight = (textEl.getAttribute("font-weight") || (textEl.style && textEl.style.fontWeight) || "").toLowerCase();
    // We only have regular font; for bold we fake by not doing anything special (limitation).

    const paths = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.text) continue;
      // Check if font has glyphs for all chars; if not, signal fallback
      let allHave = true;
      for (const ch of item.text) {
        if (ch === " ") continue;
        const glyph = font.charToGlyph(ch);
        if (!glyph || glyph.index === 0) { allHave = false; break; }
      }
      if (!allHave) return null; // fallback: keep as text
      const p = font.getPath(item.text, item.x, item.y, itemSizes[i] || fontSize);
      const d = p.toPathData(2);
      if (d) paths.push(d);
    }
    return paths.length ? paths.join(" ") : null;
  }

  async function convertTextToPaths(svgEl, fontUrl) {
    const font = await loadPathFont(fontUrl);
    const texts = collectTextNodes(svgEl);
    // Attach (hidden) so getComputedStyle resolves the embedded sb3 CSS
    // (font-size / fill come from classes, not attributes). Detached
    // clones report defaults and would produce wrong sizes/colors.
    let attached = false;
    const originalStyle = svgEl.getAttribute("style");
    try {
      if (!svgEl.isConnected && document.body) {
        svgEl.setAttribute("aria-hidden", "true");
        svgEl.style.position = "absolute";
        svgEl.style.visibility = "hidden";
        svgEl.style.pointerEvents = "none";
        document.body.appendChild(svgEl);
        attached = true;
      }
      for (const t of texts) {
        try {
          const d = textNodeToPathData(font, t);
          if (!d) continue; // missing glyphs -> keep text
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", d);
          // Keep the original class(es): the embedded stylesheet paints
          // labels white, literal text dark, etc. Forcing fill="#000"
          // here previously turned white label text black.
          const cls = t.getAttribute("class");
          if (cls) path.setAttribute("class", cls);
          // Fill: explicit attribute wins, else computed CSS fill, else
          // inherit the class rule (no attribute needed).
          let fill = t.getAttribute("fill");
          if (!fill) {
            try {
              const cs = getComputedStyle(t);
              if (cs && cs.fill && cs.fill !== "none") fill = cs.fill;
            } catch (_) {}
          }
          if (!fill && t.style && t.style.fill) fill = t.style.fill;
          if (fill) path.setAttribute("fill", fill);
          const opacity = t.getAttribute("opacity");
          if (opacity) path.setAttribute("opacity", opacity);
          const transform = t.getAttribute("transform");
          if (transform) path.setAttribute("transform", transform);
          if (t.parentNode) t.parentNode.replaceChild(path, t);
        } catch (_) {
          // keep original text on failure
        }
      }
    } finally {
      if (attached && svgEl.parentNode) svgEl.parentNode.removeChild(svgEl);
      try { svgEl.removeAttribute("aria-hidden"); } catch (_) {}
      // Crucial: drop the temporary hiding styles, otherwise the
      // serialized standalone SVG is visibility:hidden (fully blank).
      try {
        if (originalStyle == null) svgEl.removeAttribute("style");
        else svgEl.setAttribute("style", originalStyle);
      } catch (_) {}
    }
    return svgEl;
  }

  // ------------------------------------------------------ naming / packaging

  function sanitizeName(name) {
    const s = String(name == null ? "" : name)
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "");
    return s || "sprite";
  }

  function uniqueName(name, used) {
    const base = sanitizeName(name);
    let out = base;
    let n = 2;
    while (used.has(out.toLowerCase())) {
      out = base + " (" + n + ")";
      n++;
    }
    used.add(out.toLowerCase());
    return out;
  }

  function extForFormat(format) {
    if (format === "png") return "png";
    if (format === "jpeg") return "jpg";
    return "svg";
  }

  function mimeForFormat(format) {
    if (format === "png") return "image/png";
    if (format === "jpeg") return "image/jpeg";
    return "image/svg+xml";
  }

  // Render a single script (one block stack) to an SVG element.
  function renderScriptToSvg(blocks, startId, options) {
    const text = scriptToText(blocks, startId, (options && options.lang) || "en");
    if (!text.trim()) return null;
    const hiddenOps = collectReachableOpcodes(blocks || {}, startId)
      .filter((op)=>HIDDEN_OP_SET.has(op));
    const merged = Object.assign({}, options, { hiddenOps: hiddenOps });
    const { svg } = parseAndRender(text, merged);
    return { svg, text };
  }

  // Combine multiple SVG elements vertically into one SVG.
  function combineSvgs(svgs, gap) {
    const g = typeof gap === "number" ? gap : 24;
    let totalW = 0;
    let totalH = 0;
    const items = [];
    for (const svg of svgs) {
      // Ensure rendered size
      let w = parseFloat(svg.getAttribute("width")) || 0;
      let h = parseFloat(svg.getAttribute("height")) || 0;
      if ((!w || !h) && svg.getAttribute("viewBox")) {
        const vb = svg.getAttribute("viewBox").trim().split(/\s+/).map(Number);
        if (vb.length === 4) { w = w || vb[2]; h = h || vb[3]; }
      }
      if (!w) w = 100;
      if (!h) h = 100;
      items.push({ svg, w, h });
      totalW = Math.max(totalW, w);
      totalH += h + g;
    }
    if (items.length > 0) totalH -= g;
    if (totalW <= 0) totalW = 100;
    if (totalH <= 0) totalH = 100;

    const ns = "http://www.w3.org/2000/svg";
    const root = document.createElementNS(ns, "svg");
    root.setAttribute("xmlns", ns);
    root.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    root.setAttribute("version", "1.1");
    root.setAttribute("width", String(totalW));
    root.setAttribute("height", String(totalH));
    root.setAttribute("viewBox", "0 0 " + totalW + " " + totalH);

    // Hoist <defs> (icons + the sb3 stylesheet, which lives inside defs
    // in scratchblocks exports) to the root once. Copying defs into every
    // group duplicates ids (sb3-greenFlag, ...) and bloats the file.
    let hoistedDefs = false;
    let hoistedStyle = false;
    let y = 0;
    for (const item of items) {
      const gEl = document.createElementNS(ns, "g");
      gEl.setAttribute("transform", "translate(0," + y + ")");
      const children = Array.from(item.svg.childNodes);
      for (const child of children) {
        const tag = child.nodeName && child.nodeName.toLowerCase();
        if (tag === "defs") {
          if (!hoistedDefs) { root.appendChild(child.cloneNode(true)); hoistedDefs = true; }
          continue; // duplicate defs from later scripts: skip (ids would clash)
        }
        if (tag === "style") {
          if (!hoistedStyle) { root.appendChild(child.cloneNode(true)); hoistedStyle = true; }
          continue;
        }
        gEl.appendChild(child.cloneNode(true));
      }
      root.appendChild(gEl);
      y += item.h + g;
    }
    return root;
  }

  async function renderSvgElementToOutput(svgEl, options, fontUrl, pathFontUrl) {
    const opts = normalizeOptions(options);
    const format = opts.format;
    const embedFontUrl = fontUrl || opts.fontUrl || null;
    const convertFontUrl = pathFontUrl || opts.pathFontUrl || embedFontUrl;

    // Work on a clone for export mutations
    let exportSvg = svgEl.cloneNode(true);

    // If text-to-path requested and a TTF/OTF font is available, convert.
    // (opentype.js cannot parse the woff2 used for @font-face embedding,
    // so the two URLs are distinct: fontUrl=woff2, pathFontUrl=ttf.)
    if (opts.textToPaths && convertFontUrl) {
      try {
        exportSvg = await convertTextToPaths(exportSvg, convertFontUrl);
      } catch (e) {
        console.warn("Text-to-path failed, keeping text:", e);
      }
    }

    // Embed the fixed font into standalone SVG (and into raster source,
    // where the data-URL @font-face is the only font reference). Without
    // this and without the scratchblocks stylesheet the exported SVG
    // fell back to default black fills.
    let embeddedFontDataUrl = null;
    if (!opts.textToPaths && embedFontUrl) {
      embeddedFontDataUrl = await loadFontDataUrl(embedFontUrl);
    }

    if (format === "svg") {
      const str = svgToString(exportSvg, { ...opts, embeddedFontDataUrl });
      return { blob: new Blob([str], { type: "image/svg+xml" }), ext: "svg" };
    }

    // Rasterize
    const str = svgToString(exportSvg, { ...opts, textToPaths: opts.textToPaths, embeddedFontDataUrl });
    const rasterStr = str.replace(/@import url\([^)]+\);?/g, "");
    const blob = await svgToRasterBlob(rasterStr, format, opts.scale || 2, opts.jpegQuality || 0.92);
    return { blob, ext: extForFormat(format) };
  }

  async function exportScripts(project, options, onProgress) {
    const opts = normalizeOptions(options);
    const targets = getTargets(project);
    const zip = new JSZip();
    const format = opts.format;
    const ext = extForFormat(format);
    const fontUrl = opts.fontUrl || null;
    const pathFontUrl = opts.pathFontUrl || fontUrl;
    // Custom-block definitions for the whole project: prepended (then
    // removed) at parse time so call blocks render pink, not red.
    // Caller-supplied opts.defines wins if given.
    if (!opts.defines || !opts.defines.length) {
      try { opts.defines = collectDefineHeaders(project, opts.lang); } catch (_) { opts.defines = []; }
    }

    // Collect work items
    const spriteItems = [];
    for (let tIndex = 0; tIndex < targets.length; tIndex++) {
      const target = targets[tIndex];
      const isStage = !!target.isStage;
      const name = String(target.name || "").trim() || (isStage ? "Stage" : "Sprite " + (tIndex + 1));
      const starts = getScriptStarts(target);
      spriteItems.push({ target, name, isStage, tIndex, starts });
    }

    // Determine total for progress
    let total = 0;
    if (opts.scope === "sprite") {
      total = spriteItems.filter(s => s.starts.length > 0).length;
    } else {
      for (const s of spriteItems) total += s.starts.length;
    }
    let done = 0;
    const report = (message) => { if (onProgress) onProgress({ done, total, message: message || "" }); };

    const usedTopNames = new Set();
    let exportedCount = 0;

    if (opts.scope === "sprite") {
      // One image per sprite (combine scripts). Hierarchy off.
      for (const sItem of spriteItems) {
        if (!sItem.starts.length) continue;
        report("Rendering " + sItem.name + "...");
        const svgs = [];
        for (const start of sItem.starts) {
          try {
            const rendered = renderScriptToSvg(sItem.target.blocks || {}, start.id, opts);
            if (rendered && rendered.svg) svgs.push(rendered.svg);
          } catch (e) {
            console.warn("Failed to render script", sItem.name, start.id, e);
          }
        }
        if (!svgs.length) { done++; report(); continue; }
        const combined = svgs.length === 1 ? svgs[0] : combineSvgs(svgs, 32);
        const out = await renderSvgElementToOutput(combined, opts, fontUrl, pathFontUrl);
        const fileName = uniqueName(sItem.name, usedTopNames) + "." + out.ext;
        zip.file(fileName, out.blob);
        exportedCount++;
        done++;
        report();
      }
    } else {
      // Per-script
      const deep = opts.layout === "deep";
      for (const sItem of spriteItems) {
        if (!sItem.starts.length) continue;
        const folderName = deep ? uniqueName(sItem.name, usedTopNames) : null;
        // when flat, we need global unique names; when deep, unique within folder
        const usedLocal = new Set();
        let scriptNum = 0;
        for (const start of sItem.starts) {
          scriptNum++;
          report("Rendering " + sItem.name + " script " + scriptNum + "...");
          try {
            const rendered = renderScriptToSvg(sItem.target.blocks || {}, start.id, opts);
            if (!rendered || !rendered.svg) { done++; report(); continue; }
            const out = await renderSvgElementToOutput(rendered.svg, opts, fontUrl, pathFontUrl);
            // Name: numbered. "script-01.svg" etc. Also include sprite name in flat mode.
            const numStr = String(scriptNum).padStart(2, "0");
            let baseName;
            if (deep) {
              baseName = "script-" + numStr;
            } else {
              // flat: include sprite name + number
              baseName = sanitizeName(sItem.name) + "-" + numStr;
            }
            let fileName;
            if (deep) {
              fileName = uniqueName(baseName, usedLocal) + "." + out.ext;
              zip.file(folderName + "/" + fileName, out.blob);
            } else {
              fileName = uniqueName(baseName, usedTopNames) + "." + out.ext;
              zip.file(fileName, out.blob);
            }
            exportedCount++;
          } catch (e) {
            console.warn("Failed to render script", sItem.name, start.id, e);
          }
          done++;
          report();
        }
      }
    }

    report("Building ZIP...");
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    return { blob, exportedCount, totalScripts: total };
  }

  // ------------------------------------------------------ public API

  async function loadProjectFromArrayBuffer(buffer) {
    const JSZipLib = (typeof JSZip !== "undefined" ? JSZip : null);
    if (!JSZipLib) throw new Error("JSZip is not loaded.");
    const zip = await JSZipLib.loadAsync(buffer);
    // find project.json
    let projectFile = zip.file("project.json");
    if (!projectFile) {
      // try case-insensitive search
      const names = Object.keys(zip.files);
      const match = names.find(n => n.toLowerCase().endsWith("project.json"));
      if (match) projectFile = zip.file(match);
    }
    if (!projectFile) throw new Error("project.json not found in the sb3 file.");
    const text = await projectFile.async("text");
    return JSON.parse(text);
  }

  return {
    VERSION,
    parseProjectId,
    getTargets,
    getScriptStarts,
    collectScripts,
    collectDefineHeaders,
    scriptToText,
    exportScripts,
    loadProjectFromArrayBuffer,
    loadPathFont,
    normalizeOptions,
    sanitizeName,
  };
});
