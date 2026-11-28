/**
 * reader.js — Lecteur de conducteur (tablette portrait)
 *
 *  - lit un MusicXML (.musicxml, .xml, .mxl) : par défaut le conducteur réel
 *    de « The Hanging Tree » converti depuis le PDF (scores/hanging-tree.musicxml) ;
 *  - grave le conducteur en une seule ligne continue avec OpenSheetMusicDisplay ;
 *  - joue la partition (moteur engine.js) et génère le MIDI (midi-export.js) ;
 *  - met en avant la mesure en cours, la précédente et la suivante, les
 *    pupitres à lancer et les indications (nuances, paroles, points d'orgue).
 */
(function () {
  "use strict";

  const OSMD = window.opensheetmusicdisplay && window.opensheetmusicdisplay.OpenSheetMusicDisplay;
  const DEFAULT_SCORE = "scores/hanging-tree.mxl";
  const DEMO_SCORE = "scores/demo.musicxml";
  const UNIT = 10;               // pixels par unité OSMD à zoom 1
  const GUTTER = 74;             // largeur de la colonne des noms (px)
  const RULER = 26;              // hauteur de la règle des mesures (px)
  const SCALE_KEY = "chef-orchestre.reader-scale.v2";
  const FAMILY_COLORS = {
    "Bois": "#7fb6e8", "Cuivres": "#e8b55a", "Percussions": "#c58cf0",
    "Guitares & voix": "#7fdca3", "Cordes": "#f08a8a", "Autres": "#b0b7c3"
  };

  const $ = id => document.getElementById(id);
  const el = {
    title: $("readerTitle"), meta: $("readerMeta"), fileInput: $("scoreFileInput"),
    libraryBtn: $("libraryBtn"), librarySheet: $("librarySheet"), libraryList: $("libraryList"), libraryClose: $("libraryClose"),
    partsBtn: $("partsBtn"), cuePanel: $("cuePanel"),
    measureNow: $("measureNow"), measureTotal: $("measureTotal"), dynValue: $("dynValue"),
    lyricsText: $("lyricsText"), cueLaunch: $("cueLaunch"), cueNotes: $("cueNotes"),
    main: $("readerMain"), scroll: $("scoreScroll"), grid: $("scoreGrid"), ruler: $("ruler"),
    gutter: $("gutter"), sizer: $("sizer"), paper: $("paper"), osmd: $("osmdContainer"),
    overlay: $("overlay"), dimLeft: $("dimLeft"), dimRight: $("dimRight"),
    hlPrev: $("hlPrev"), hlCur: $("hlCur"), hlNext: $("hlNext"), hlRows: $("hlRows"), head: $("playhead"),
    status: $("readerStatus"), statusText: $("readerStatusText"), statusSub: $("readerStatusSub"),
    transport: $("transport"), range: $("measureRange"), playBtn: $("playBtn"), stopBtn: $("stopBtn"),
    prevBtn: $("prevMeasureBtn"), nextBtn: $("nextMeasureBtn"), loopBtn: $("loopBtn"),
    tempoDown: $("tempoDown"), tempoUp: $("tempoUp"), tempoLabel: $("tempoLabel"),
    zoomIn: $("zoomIn"), zoomOut: $("zoomOut"), midiBtn: $("midiBtn"), mxlBtn: $("mxlBtn"),
    sheet: $("partsSheet"), partsList: $("partsList"), presetBar: $("presetBar"),
    partsApply: $("partsApply"), partsClose: $("partsClose"), toast: $("readerToast")
  };

  const state = {
    xml: "", fileName: "", model: null, osmd: null, engine: null,
    geom: null, scale: 0.6, visible: [], pendingVisible: [],
    current: 0,              // index de la mesure en cours (0-based)
    playing: false, loopOn: false, audioReady: false, busy: false,
    userScrollUntil: 0, lastCueKey: "", renderToken: 0
  };

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------
  let toastTimer = null;
  function toast(message, kind) {
    el.toast.textContent = message;
    el.toast.className = `rd-toast is-visible${kind ? ` is-${kind}` : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.className = "rd-toast"; }, 4200);
  }

  function showStatus(text, sub, kind) {
    el.status.hidden = false;
    el.status.className = `rd-loading${kind ? ` is-${kind}` : ""}`;
    el.statusText.textContent = text || "";
    el.statusSub.textContent = sub || "";
  }
  function hideStatus() { el.status.hidden = true; }

  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

  // ---------------------------------------------------------------------------
  // Lecture des fichiers
  // ---------------------------------------------------------------------------
  async function readMxl(file) {
    if (!window.JSZip) throw new Error("Le décompresseur .mxl n’est pas disponible.");
    const zip = await window.JSZip.loadAsync(file);
    const container = zip.file("META-INF/container.xml");
    let path = null;
    if (container) {
      const match = (await container.async("text")).match(/full-path="([^"]+)"/i);
      if (match) path = match[1];
    }
    if (!path) {
      path = Object.keys(zip.files).find(name => /\.(musicxml|xml)$/i.test(name) && !name.startsWith("META-INF"));
    }
    if (!path || !zip.file(path)) throw new Error("Aucun fichier MusicXML dans l’archive .mxl.");
    return zip.file(path).async("text");
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/\.(musicxml|xml|mxl)$/i.test(file.name)) {
      toast("Format non reconnu : utilisez un fichier .musicxml, .xml ou .mxl.", "error");
      return;
    }
    try {
      showStatus("Lecture du fichier…");
      const xml = /\.mxl$/i.test(file.name) ? await readMxl(file) : await file.text();
      await loadXml(xml, file.name);
    } catch (error) { fail(error); }
  }

  async function loadUrl(url, name) {
    try {
      showStatus("Chargement du conducteur…");
      const response = await fetch(url, { cache: "no-cache" });
      if (!response.ok) throw new Error(`fichier introuvable (${response.status})`);
      const label = name || url.split("/").pop();
      const xml = /\.mxl(\?|$)/i.test(url) ? await readMxl(await response.blob()) : await response.text();
      await loadXml(xml, label);
    } catch (error) { fail(error); }
  }

  function renderLibrary() {
    if (!el.libraryList || !Array.isArray(window.READER_LIBRARY)) return;
    el.libraryList.innerHTML = "";
    window.READER_LIBRARY.forEach(piece => {
      const ready = piece.status === "ready" && piece.score;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `library-piece ${ready ? "is-ready" : "is-soon"}`;
      card.disabled = !ready;
      card.innerHTML = `
        <h3>${piece.title}</h3>
        <p>${piece.subtitle || ""}</p>
        <div class="library-families">${(piece.audioFamilies || []).slice(0, 5).map(family => `<span class="library-family">${family}</span>`).join("")}</div>
        <span class="piece-status">${ready ? "Disponible · ouvrir" : "Conducteur à venir"}</span>`;
      if (ready) card.addEventListener("click", () => {
        el.librarySheet.hidden = true;
        loadUrl(piece.score, piece.fileName || `${piece.id}.musicxml`);
      });
      el.libraryList.appendChild(card);
    });
  }

  function fail(error) {
    console.error(error);
    state.busy = false;
    showStatus("La partition n’a pas pu être chargée.", String(error.message || error), "error");
    toast("Chargement impossible.", "error");
  }

  // ---------------------------------------------------------------------------
  // Chargement et gravure
  // ---------------------------------------------------------------------------
  function disposeScore() {
    if (state.engine) {
      try { state.engine.stop(); } catch (error) { /* arrêt déjà fait */ }
      state.engine = null;
    }
    state.osmd = null; state.model = null; state.geom = null;
    state.audioReady = false; state.playing = false;
    el.osmd.innerHTML = "";
  }

  async function loadXml(xml, fileName) {
    if (!OSMD) throw new Error("Le moteur de gravure n’a pas pu être chargé (réseau ?).");
    if (state.busy) return;
    state.busy = true;
    disposeScore();
    el.scroll.hidden = true;
    el.cuePanel.hidden = true;
    el.transport.hidden = true;
    showStatus("Analyse de la partition…");
    await nextFrame();

    const model = window.ScoreModel.parse(xml);
    if (!model.measureCount || !model.parts.length) throw new Error("La partition ne contient aucune mesure.");
    state.model = model;
    state.xml = xml;
    state.fileName = fileName;
    state.visible = model.parts.map(() => true);
    state.pendingVisible = state.visible.slice();
    state.current = 0;
    state.loopOn = false;

    el.title.textContent = model.title || fileName.replace(/\.[^.]+$/, "");
    el.meta.textContent = `${model.measureCount} mesures · ${model.parts.length} pupitres · ♩ = ${model.tempo}`;
    el.measureTotal.textContent = String(model.measureCount);
    el.range.min = "1"; el.range.max = String(model.measureCount); el.range.value = "1";

    showStatus("Gravure du conducteur…", `${model.parts.length} portées × ${model.measureCount} mesures : une dizaine de secondes.`);
    await nextFrame();

    const osmd = new OSMD(el.osmd, {
      autoResize: false, backend: "svg", drawingParameters: "default",
      drawTitle: false, drawSubtitle: false, drawComposer: false, drawLyricist: false,
      drawPartNames: false, drawPartAbbreviations: false, drawMeasureNumbers: false,
      renderSingleHorizontalStaffline: true, followCursor: false
    });
    state.osmd = osmd;
    await osmd.load(xml);
    // Les noms des pupitres sont dessinés par la colonne fixe de gauche.
    osmd.zoom = 1;
    await nextFrame();
    osmd.render();
    computeGeometry();

    el.scroll.hidden = false;
    el.cuePanel.hidden = false;
    el.transport.hidden = false;
    const stored = Number(safeGet(`${SCALE_KEY}:${state.fileName}`));
    state.scale = Number.isFinite(stored) && stored > 0.2 ? stored : fitScale();
    layout();
    hideStatus();
    state.busy = false;
    updatePosition(true);
    updateTransport();

    state.engine = new window.ScoreEngine(model);
    state.engine.on("state", handleEngineState);
    state.engine.on("end", () => { state.playing = false; updateTransport(); });
    buildPartsSheet();
    loadSounds();
  }

  async function loadSounds() {
    const engine = state.engine;
    if (!engine) return;
    el.playBtn.disabled = true;
    el.meta.textContent = `${state.model.measureCount} mesures · ${state.model.parts.length} pupitres · chargement des sons…`;
    try {
      const result = await engine.load((done, total) => {
        el.meta.textContent = `${state.model.measureCount} mesures · sons ${done}/${total}…`;
      });
      if (engine !== state.engine) return;
      state.audioReady = true;
      const ok = result.total - result.failures.length;
      el.meta.textContent = `${state.model.measureCount} mesures · ${state.model.parts.length} pupitres · ♩ = ${state.model.tempo}`;
      if (result.failures.length) {
        toast(`Sons chargés : ${ok}/${result.total} instruments (${result.failures.length} indisponibles).`, "error");
      } else {
        toast("Sons prêts : appuyez sur lecture.", "success");
      }
    } catch (error) {
      console.error(error);
      el.meta.textContent = `${state.model.measureCount} mesures · lecture audio indisponible`;
      toast("Les sons n’ont pas pu être chargés (connexion ?). La partition reste consultable.", "error");
    }
    updateTransport();
  }

  // ---------------------------------------------------------------------------
  // Géométrie de la gravure
  // ---------------------------------------------------------------------------
  function computeGeometry() {
    const osmd = state.osmd;
    const gs = osmd.GraphicSheet;
    const instruments = osmd.Sheet.Instruments;
    const lists = gs.MeasureList;
    const count = lists.length;
    const measures = [];
    let maxX = 0;
    // OSMD garde les portées masquées dans MeasureList (positions périmées) : on les écarte.
    const isShown = gm => gm && gm.ParentStaff && gm.ParentStaff.ParentInstrument
      && gm.ParentStaff.ParentInstrument.Visible !== false;
    for (let i = 0; i < count; i += 1) {
      const column = lists[i].filter(isShown);
      if (!column.length) { measures.push(null); continue; }
      const first = column[0];
      const x = first.PositionAndShape.AbsolutePosition.x * UNIT;
      const w = first.PositionAndShape.Size.width * UNIT;
      const points = [];
      column.forEach(gm => {
        (gm.staffEntries || []).forEach(entry => {
          const ts = entry.relInMeasureTimestamp ? entry.relInMeasureTimestamp.RealValue * 4 : null;
          if (ts === null || !Number.isFinite(ts)) return;
          points.push([ts, entry.PositionAndShape.AbsolutePosition.x * UNIT]);
        });
      });
      points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const unique = [];
      points.forEach(point => {
        if (!unique.length || point[0] - unique[unique.length - 1][0] > 1e-6) unique.push(point);
      });
      measures.push({ x, w, points: unique });
      maxX = Math.max(maxX, x + w);
    }
    const staves = [];
    (lists[0] || []).forEach(gm => {
      if (!isShown(gm)) return;
      const instrument = gm.ParentStaff.ParentInstrument;
      const partIndex = instruments.indexOf(instrument);
      if (partIndex < 0) return;
      staves.push({ part: partIndex, y: gm.PositionAndShape.AbsolutePosition.y * UNIT });
    });
    const svg = el.osmd.querySelector("svg");
    const width = svg ? Number(svg.getAttribute("width")) || svg.getBoundingClientRect().width : maxX + 40;
    const height = svg ? Number(svg.getAttribute("height")) || svg.getBoundingClientRect().height : 600;
    state.geom = { measures, staves, width, height, staffHeight: 4 * UNIT };
  }

  function fitScale() {
    const geom = state.geom;
    const viewWidth = Math.max(320, el.main.clientWidth - GUTTER);
    const widths = geom.measures.filter(Boolean).map(m => m.w).sort((a, b) => a - b);
    const typical = widths[Math.floor(widths.length * 0.6)] || 200;
    return Math.max(0.25, Math.min(2.2, viewWidth / (typical * 3.4)));
  }

  function safeGet(key) { try { return localStorage.getItem(key); } catch (error) { return null; } }
  function safeSet(key, value) { try { localStorage.setItem(key, value); } catch (error) { /* stockage indisponible */ } }

  /** Applique l'échelle d'affichage (transformation CSS : la gravure reste nette). */
  function layout() {
    const { geom } = state;
    if (!geom) return;
    const s = state.scale;
    el.paper.style.width = `${geom.width}px`;
    el.paper.style.height = `${geom.height}px`;
    el.paper.style.transform = `scale(${s})`;
    el.sizer.style.width = `${geom.width * s}px`;
    el.sizer.style.height = `${geom.height * s}px`;
    el.grid.style.gridTemplateColumns = `${GUTTER}px ${geom.width * s}px`;
    el.grid.style.gridTemplateRows = `${RULER}px ${geom.height * s}px`;
    el.ruler.style.width = `${geom.width * s}px`;
    buildRuler();
    buildGutter();
    updateWindow(true);
  }

  function buildRuler() {
    const { geom } = state;
    const s = state.scale;
    el.ruler.innerHTML = "";
    geom.measures.forEach((m, i) => {
      if (!m) return;
      const tick = document.createElement("span");
      tick.className = "ruler-tick";
      tick.dataset.index = String(i);
      tick.style.left = `${m.x * s}px`;
      tick.style.width = `${m.w * s}px`;
      tick.textContent = String(i + 1);
      el.ruler.appendChild(tick);
    });
  }

  function buildGutter() {
    const { geom, model } = state;
    const s = state.scale;
    el.gutter.innerHTML = "";
    geom.staves.forEach(staff => {
      const part = model.parts[staff.part];
      const label = document.createElement("div");
      label.className = "gutter-label";
      label.dataset.part = String(staff.part);
      label.style.top = `${(staff.y + geom.staffHeight / 2) * s}px`;
      label.style.setProperty("--fam", FAMILY_COLORS[part.family] || FAMILY_COLORS.Autres);
      const size = Math.max(9, Math.min(13, 10 + (s - 0.5) * 6));
      label.style.fontSize = `${size}px`;
      label.textContent = part.abbr || part.name;
      label.title = window.ScoreModel.frenchName(part);
      el.gutter.appendChild(label);
    });
  }

  // ---------------------------------------------------------------------------
  // Position, mise en avant, indications
  // ---------------------------------------------------------------------------
  function xAtBeat(measureIndex, beatInMeasure) {
    const m = state.geom.measures[measureIndex];
    if (!m) return 0;
    const pts = m.points;
    const length = state.model.beatsPerMeasure;
    const list = pts.length ? pts.slice() : [[0, m.x]];
    if (list[list.length - 1][0] < length) list.push([length, m.x + m.w - 4]);
    if (list[0][0] > 0) list.unshift([0, m.x + 6]);
    for (let i = 0; i < list.length - 1; i += 1) {
      const [t0, x0] = list[i];
      const [t1, x1] = list[i + 1];
      if (beatInMeasure >= t0 && beatInMeasure <= t1) {
        const r = t1 === t0 ? 0 : (beatInMeasure - t0) / (t1 - t0);
        return x0 + (x1 - x0) * r;
      }
    }
    return list[list.length - 1][1];
  }

  function placeBand(band, index) {
    const m = state.geom.measures[index];
    if (!m || index < 0 || index >= state.model.measureCount) { band.style.display = "none"; return; }
    band.style.display = "block";
    band.style.left = `${m.x}px`;
    band.style.width = `${m.w}px`;
    band.style.top = "0px";
    band.style.height = `${state.geom.height}px`;
  }

  /** Met à jour la fenêtre précédente / en cours / suivante et les lignes à lancer. */
  function updateWindow(force) {
    const { geom, model } = state;
    if (!geom || !model) return;
    const i = state.current;
    const prev = Math.max(0, i - 1);
    const next = Math.min(model.measureCount - 1, i + 1);
    placeBand(el.hlPrev, i > 0 ? i - 1 : -1);
    placeBand(el.hlCur, i);
    placeBand(el.hlNext, i < model.measureCount - 1 ? i + 1 : -1);
    const left = geom.measures[prev];
    const right = geom.measures[next];
    if (left && right) {
      el.dimLeft.style.cssText = `left:0;top:0;width:${left.x}px;height:${geom.height}px`;
      el.dimRight.style.cssText = `left:${right.x + right.w}px;top:0;width:${Math.max(0, geom.width - right.x - right.w)}px;height:${geom.height}px`;
    }
    // Lignes des pupitres à lancer (mesure en cours et suivante)
    el.hlRows.innerHTML = "";
    document.querySelectorAll(".gutter-label").forEach(label => label.classList.remove("is-cue-now", "is-cue-next"));
    [[i, "now"], [i + 1, "next"]].forEach(([index, kind]) => {
      const measure = model.measures[index];
      const m = geom.measures[index];
      if (!measure || !m) return;
      geom.staves.forEach(staff => {
        if (!measure.entering[staff.part]) return;
        const row = document.createElement("div");
        row.className = `hl-row is-${kind}`;
        row.style.left = `${m.x}px`;
        row.style.width = `${m.w}px`;
        row.style.top = `${staff.y - 14}px`;
        row.style.height = `${geom.staffHeight + 28}px`;
        el.hlRows.appendChild(row);
        const label = el.gutter.querySelector(`.gutter-label[data-part="${staff.part}"]`);
        if (label && !label.classList.contains("is-cue-now")) label.classList.add(kind === "now" ? "is-cue-now" : "is-cue-next");
      });
    });
    el.ruler.querySelectorAll(".ruler-tick").forEach(tick => {
      const index = Number(tick.dataset.index);
      tick.classList.toggle("is-cur", index === i);
      tick.classList.toggle("is-near", index === i - 1 || index === i + 1);
    });
  }

  function updatePlayhead(beat) {
    const { geom, model } = state;
    if (!geom || !model) return;
    const index = Math.min(model.measureCount - 1, Math.floor(beat / model.beatsPerMeasure + 1e-9));
    const inside = beat - index * model.beatsPerMeasure;
    const x = xAtBeat(index, inside);
    el.head.style.transform = `translateX(${x}px)`;
    el.head.style.height = `${geom.height}px`;
  }

  function scrollToCurrent(smooth) {
    const { geom } = state;
    const m = geom && geom.measures[state.current];
    if (!m || Date.now() < state.userScrollUntil) return;
    const s = state.scale;
    const view = el.scroll.clientWidth - GUTTER;
    const target = (m.x + m.w / 2) * s - view / 2;
    const left = Math.max(0, target);
    if (Math.abs(el.scroll.scrollLeft - left) > 6) {
      el.scroll.scrollTo({ left, behavior: smooth ? "smooth" : "auto" });
    }
  }

  function scrollToPart(partIndex, smooth) {
    const staff = state.geom && state.geom.staves.find(item => item.part === partIndex);
    if (!staff) return;
    const s = state.scale;
    const viewH = el.scroll.clientHeight - RULER;
    const top = Math.max(0, (staff.y + state.geom.staffHeight / 2) * s - viewH * 0.4);
    el.scroll.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  }

  const BEAT_LABEL = ["", "", "", "", ""];
  function beatText(offset) {
    if (offset === null || offset === undefined || offset < 0.01) return "";
    const whole = Math.floor(offset + 1e-6);
    const frac = offset - whole;
    const base = `t.${whole + 1}`;
    if (frac < 0.01) return base;
    if (Math.abs(frac - 0.5) < 0.02) return `${base} et`;
    return `${base}+`;
  }

  function partName(part) { return window.ScoreModel.frenchName(part); }

  function dynLabel(name) {
    if (!name) return "";
    return name;
  }

  function renderCues() {
    const { model } = state;
    const i = state.current;
    const measure = model.measures[i];
    el.measureNow.textContent = String(i + 1);
    el.range.value = String(i + 1);

    let dyn = measure.mainDyn;
    if (!dyn) {
      for (let k = i - 1; k >= 0 && !dyn; k -= 1) dyn = model.measures[k].mainDyn;
    }
    el.dynValue.textContent = `${dynLabel(dyn) || "—"}${measure.cresc ? " ⟨" : measure.dim ? " ⟩" : ""}`;
    el.lyricsText.textContent = measure.lyrics || "—";

    // Pupitres à lancer : mesure en cours puis les suivantes
    el.cueLaunch.innerHTML = "";
    let shown = 0;
    for (let k = i; k < model.measureCount && k <= i + 8 && shown < 3; k += 1) {
      const m = model.measures[k];
      const entering = model.parts.filter((_, p) => m.entering[p]);
      if (!entering.length) continue;
      shown += 1;
      const distance = k - i;
      const row = document.createElement("div");
      row.className = `launch-row${distance === 0 ? " is-now" : distance === 1 ? " is-next" : ""}`;
      const head = document.createElement("div");
      head.className = "launch-head";
      head.innerHTML = `<b>Mes. ${k + 1}</b><span>${distance === 0 ? "maintenant" : distance === 1 ? "mesure suivante" : `dans ${distance} mesures`}</span>`;
      row.appendChild(head);
      const chips = document.createElement("div");
      chips.className = "launch-chips";
      // Famille par famille pour une lecture rapide
      const byFamily = new Map();
      entering.forEach(part => {
        if (!byFamily.has(part.family)) byFamily.set(part.family, []);
        byFamily.get(part.family).push(part);
      });
      model.families.forEach(family => {
        const parts = byFamily.get(family);
        if (!parts) return;
        const total = model.parts.filter(part => part.family === family).length;
        if (parts.length === total && total > 2) {
          chips.appendChild(makeChip(`Tous les ${family.toLowerCase()}`, family, parts[0].index, m.firstOffset[parts[0].index]));
        } else {
          parts.forEach(part => chips.appendChild(makeChip(partName(part), family, part.index, m.firstOffset[part.index])));
        }
      });
      row.appendChild(chips);
      el.cueLaunch.appendChild(row);
    }
    if (!shown) {
      el.cueLaunch.innerHTML = '<div class="launch-empty">Aucune entrée dans les 8 prochaines mesures.</div>';
    }

    // Indications
    el.cueNotes.innerHTML = "";
    const notes = [];
    [i, i + 1].forEach(k => {
      const m = model.measures[k];
      if (!m) return;
      const where = k === i ? "" : "Mes. suivante : ";
      if (m.fermata) notes.push({ kind: "fermata", text: `${where}𝄐 point d’orgue` });
      if (m.tempo && k > 0) notes.push({ kind: "tempo", text: `${where}tempo ♩ = ${Math.round(m.tempo)}` });
      const names = Array.from(new Set(m.dyn.map(item => item.name)));
      const dynamics = names.filter(name => name !== "cresc." && name !== "dim.");
      if (dynamics.length || m.cresc || m.dim) {
        const parts = [];
        if (dynamics.length) parts.push(dynamics.slice(0, 4).join(" / "));
        if (m.cresc) parts.push("crescendo");
        if (m.dim) parts.push("decrescendo");
        notes.push({ kind: "dyn", text: `${where}${parts.join(" · ")}` });
      }
      m.words.slice(0, 2).forEach(word => notes.push({ kind: "words", text: `${where}« ${word.text} » (${partName(model.parts[word.p])})` }));
    });
    if (!notes.length) notes.push({ kind: "none", text: "Pas d’indication particulière sur ces deux mesures." });
    notes.forEach(note => {
      const chip = document.createElement("span");
      chip.className = `note-chip is-${note.kind}`;
      chip.textContent = note.text;
      el.cueNotes.appendChild(chip);
    });
  }

  function makeChip(text, family, partIndex, offset) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "launch-chip";
    chip.style.setProperty("--fam", FAMILY_COLORS[family] || FAMILY_COLORS.Autres);
    const beat = beatText(offset);
    chip.innerHTML = `<i></i><span>${text}</span>${beat ? `<em>${beat}</em>` : ""}`;
    chip.addEventListener("click", () => scrollToPart(partIndex, true));
    return chip;
  }

  /** Synchronise l'interface avec la position (en temps). */
  function updatePosition(force, beatOverride) {
    const { model, engine } = state;
    if (!model) return;
    const beat = beatOverride !== undefined ? beatOverride : (engine ? engine.getBeat() : state.current * model.beatsPerMeasure);
    const index = Math.max(0, Math.min(model.measureCount - 1, Math.floor(beat / model.beatsPerMeasure + 1e-9)));
    if (index !== state.current || force) {
      state.current = index;
      updateWindow();
      renderCues();
      scrollToCurrent(!force);
      const cueKey = `${index}`;
      if (cueKey !== state.lastCueKey) {
        state.lastCueKey = cueKey;
        const next = model.parts.find((_, p) => model.measures[index].entering[p] || (model.measures[index + 1] && model.measures[index + 1].entering[p]));
        if (next && Date.now() >= state.userScrollUntil) scrollToPart(next.index, !force);
      }
      updateTransport();
    }
    updatePlayhead(beat);
  }

  function frame() {
    if (state.playing) updatePosition(false);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------------------
  // Transport
  // ---------------------------------------------------------------------------
  function handleEngineState(kind, beat) {
    state.playing = kind === "playing";
    document.body.classList.toggle("is-playing-score", state.playing);
    el.playBtn.innerHTML = state.playing
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    el.playBtn.setAttribute("aria-label", state.playing ? "Pause" : "Lecture");
    if (kind === "stopped") state.current = -1;
    updatePosition(true, beat);
    updateTransport();
  }

  function updateTransport() {
    const { model } = state;
    if (!model) return;
    el.tempoLabel.textContent = String(Math.round(model.tempo * (state.engine ? state.engine.tempoScale : 1)));
    el.prevBtn.disabled = state.current <= 0;
    el.nextBtn.disabled = state.current >= model.measureCount - 1;
    el.playBtn.disabled = !state.audioReady;
    el.loopBtn.classList.toggle("is-on", state.loopOn);
  }

  function seekMeasure(index) {
    const { model, engine } = state;
    if (!model) return;
    const target = Math.max(0, Math.min(model.measureCount - 1, index));
    const beat = target * model.beatsPerMeasure;
    if (engine && state.audioReady) {
      engine.seek(beat);
      if (state.loopOn) engine.setLoop({ start: beat, end: beat + model.beatsPerMeasure });
    }
    state.userScrollUntil = 0;
    state.current = -1;
    updatePosition(true, beat);
  }

  async function togglePlay() {
    const { engine } = state;
    if (!engine || !state.audioReady) return;
    try {
      if (state.playing) engine.pause(); else await engine.play();
    } catch (error) {
      console.error(error);
      toast("La lecture audio a été bloquée par le navigateur.", "error");
    }
  }

  el.playBtn.addEventListener("click", togglePlay);
  el.stopBtn.addEventListener("click", () => {
    if (state.engine && state.audioReady) state.engine.stop();
    state.loopOn = false;
    if (state.engine) state.engine.setLoop(null);
    state.userScrollUntil = 0;
    seekMeasure(0);
  });
  el.prevBtn.addEventListener("click", () => seekMeasure(state.current - 1));
  el.nextBtn.addEventListener("click", () => seekMeasure(state.current + 1));
  el.range.addEventListener("input", event => seekMeasure(Number(event.target.value) - 1));

  el.loopBtn.addEventListener("click", () => {
    const { model, engine } = state;
    if (!model || !engine) return;
    state.loopOn = !state.loopOn;
    const start = state.current * model.beatsPerMeasure;
    engine.setLoop(state.loopOn ? { start, end: start + model.beatsPerMeasure } : null);
    toast(state.loopOn ? `Boucle sur la mesure ${state.current + 1}.` : "Boucle désactivée.");
    updateTransport();
  });

  function changeTempo(delta) {
    const { engine } = state;
    if (!engine) return;
    const scale = Math.min(1.5, Math.max(0.4, Math.round((engine.tempoScale + delta) * 100) / 100));
    engine.setTempoScale(scale);
    updateTransport();
  }
  el.tempoDown.addEventListener("click", () => changeTempo(-0.05));
  el.tempoUp.addEventListener("click", () => changeTempo(0.05));

  function changeScale(factor) {
    if (!state.geom) return;
    const view = el.scroll;
    const m = state.geom.measures[state.current];
    state.scale = Math.min(2.4, Math.max(0.22, Math.round(state.scale * factor * 100) / 100));
    safeSet(`${SCALE_KEY}:${state.fileName}`, String(state.scale));
    layout();
    state.userScrollUntil = 0;
    scrollToCurrent(false);
    if (m) {
      const part = state.model.parts.find((_, p) => state.model.measures[state.current].entering[p]);
      if (part) scrollToPart(part.index, false);
    }
  }
  el.zoomIn.addEventListener("click", () => changeScale(1.15));
  el.zoomOut.addEventListener("click", () => changeScale(1 / 1.15));

  // Toucher une mesure sur la partition = s'y placer
  el.sizer.addEventListener("click", event => {
    if (!state.geom) return;
    const rect = el.sizer.getBoundingClientRect();
    const x = (event.clientX - rect.left) / state.scale;
    const index = state.geom.measures.findIndex(m => m && x >= m.x && x < m.x + m.w);
    if (index >= 0) seekMeasure(index);
  });
  el.ruler.addEventListener("click", event => {
    const tick = event.target.closest(".ruler-tick");
    if (tick) seekMeasure(Number(tick.dataset.index));
  });

  // Défilement manuel : on laisse le chef regarder ailleurs quelques secondes.
  ["pointerdown", "wheel", "touchstart"].forEach(name => {
    el.scroll.addEventListener(name, () => { state.userScrollUntil = Date.now() + 4500; }, { passive: true });
  });

  // ---------------------------------------------------------------------------
  // Panneau des pupitres
  // ---------------------------------------------------------------------------
  function buildPartsSheet() {
    const { model } = state;
    el.partsList.innerHTML = "";
    el.presetBar.innerHTML = "";
    const presets = [["Tout", () => model.parts.map(() => true)]];
    model.families.forEach(family => {
      presets.push([family, () => model.parts.map(part => part.family === family)]);
    });
    presets.forEach(([label, make]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rd-btn rd-btn-ghost";
      button.textContent = label;
      button.addEventListener("click", () => {
        state.pendingVisible = make();
        syncVisibleChecks();
      });
      el.presetBar.appendChild(button);
    });

    model.families.forEach(family => {
      const title = document.createElement("div");
      title.className = "sheet-family";
      title.style.setProperty("--fam", FAMILY_COLORS[family] || FAMILY_COLORS.Autres);
      title.textContent = family;
      el.partsList.appendChild(title);
      model.parts.filter(part => part.family === family).forEach(part => {
        const row = document.createElement("div");
        row.className = "sheet-part";
        row.innerHTML = `
          <span class="sheet-name">${partName(part)}</span>
          <label class="sheet-toggle"><input type="checkbox" data-kind="show" data-part="${part.index}" checked /><span>Afficher</span></label>
          <label class="sheet-toggle"><input type="checkbox" data-kind="mute" data-part="${part.index}" /><span>Muet</span></label>
          <label class="sheet-toggle"><input type="checkbox" data-kind="solo" data-part="${part.index}" /><span>Solo</span></label>`;
        el.partsList.appendChild(row);
      });
    });
  }

  function syncVisibleChecks() {
    el.partsList.querySelectorAll('input[data-kind="show"]').forEach(input => {
      input.checked = state.pendingVisible[Number(input.dataset.part)];
    });
  }

  el.partsList.addEventListener("change", event => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const part = Number(input.dataset.part);
    if (input.dataset.kind === "show") {
      state.pendingVisible[part] = input.checked;
    } else if (state.engine) {
      state.engine.setPartState(part, { [input.dataset.kind]: input.checked });
    }
  });

  async function applyVisibility() {
    if (!state.osmd || state.busy) return;
    if (!state.pendingVisible.some(Boolean)) {
      toast("Gardez au moins un pupitre affiché.", "error");
      return;
    }
    el.sheet.hidden = true;
    state.busy = true;
    state.visible = state.pendingVisible.slice();
    showStatus("Mise à jour du conducteur…", "Nouvelle gravure des pupitres affichés.");
    await nextFrame();
    try {
      state.osmd.Sheet.Instruments.forEach((instrument, index) => { instrument.Visible = state.visible[index]; });
      state.osmd.render();
      computeGeometry();
      layout();
      hideStatus();
      state.busy = false;
      state.current = -1;
      updatePosition(true, state.engine ? state.engine.getBeat() : 0);
    } catch (error) { fail(error); }
  }

  el.partsBtn.addEventListener("click", () => {
    if (!state.model) return;
    state.pendingVisible = state.visible.slice();
    syncVisibleChecks();
    el.sheet.hidden = false;
  });
  el.partsClose.addEventListener("click", () => { el.sheet.hidden = true; });
  el.sheet.addEventListener("click", event => { if (event.target === el.sheet) el.sheet.hidden = true; });
  el.partsApply.addEventListener("click", applyVisibility);
  renderLibrary();
  el.libraryBtn.addEventListener("click", () => { el.librarySheet.hidden = false; });
  el.libraryClose.addEventListener("click", () => { el.librarySheet.hidden = true; });
  el.librarySheet.addEventListener("click", event => { if (event.target === el.librarySheet) el.librarySheet.hidden = true; });

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------
  function baseName() {
    return (state.model && state.model.title || "partition").replace(/[^\w\-À-ÿ ]+/g, "").trim().replace(/\s+/g, "-") || "partition";
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  el.midiBtn.addEventListener("click", () => {
    if (!state.model) return;
    try {
      const scale = state.engine ? state.engine.tempoScale : 1;
      const result = window.ScoreMidi.build(state.model, { bpm: Math.round(state.model.tempo * scale), title: state.model.title });
      saveBlob(result.blob, `${baseName()}.mid`);
      toast(`MIDI généré : ${result.noteCount} notes sur ${result.trackCount} pistes.`, "success");
    } catch (error) {
      console.error(error);
      toast("Le MIDI n’a pas pu être généré.", "error");
    }
  });

  el.mxlBtn.addEventListener("click", async () => {
    if (!state.xml || !window.JSZip) return;
    try {
      const zip = new window.JSZip();
      const inner = `${baseName()}.musicxml`;
      zip.file("META-INF/container.xml",
        '<?xml version="1.0" encoding="UTF-8"?>\n<container><rootfiles><rootfile full-path="' + inner +
        '" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>');
      zip.file(inner, state.xml);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/vnd.recordare.musicxml" });
      saveBlob(blob, `${baseName()}.mxl`);
      toast("Fichier .mxl prêt (importable dans MuseScore).", "success");
    } catch (error) {
      console.error(error);
      toast("Le fichier .mxl n’a pas pu être créé.", "error");
    }
  });

  // ---------------------------------------------------------------------------
  // Divers
  // ---------------------------------------------------------------------------
  el.fileInput.addEventListener("change", event => {
    const file = event.target.files && event.target.files[0];
    if (file) loadFile(file);
    event.target.value = "";
  });

  ["dragover", "drop"].forEach(name => el.main.addEventListener(name, event => event.preventDefault()));
  el.main.addEventListener("drop", event => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) loadFile(file);
  });

  window.addEventListener("keydown", event => {
    if (event.target && /input|textarea|select/i.test(event.target.tagName)) return;
    if (event.code === "Space") { event.preventDefault(); togglePlay(); }
    else if (event.code === "ArrowRight") seekMeasure(state.current + 1);
    else if (event.code === "ArrowLeft") seekMeasure(state.current - 1);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.playing && state.engine) state.engine.pause();
  });

  window.addEventListener("resize", () => {
    clearTimeout(window.__readerResize);
    window.__readerResize = setTimeout(() => { if (state.geom) scrollToCurrent(false); }, 250);
  });

  // Démarrage
  if (!OSMD) {
    showStatus("Le moteur de gravure n’a pas pu être chargé.", "Vérifiez la connexion puis rechargez la page.", "error");
  } else {
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") === "1") loadUrl(DEMO_SCORE, "Démonstration.musicxml");
    else loadUrl(params.get("score") || DEFAULT_SCORE, "The-Hanging-Tree.musicxml");
  }

  // Point d'observation utile au diagnostic (aucune donnée sensible).
  window.__reader = state;
})();
