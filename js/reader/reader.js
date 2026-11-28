/**
 * reader.js — Lecteur de partition
 *
 * - Charge un fichier MusicXML (.musicxml, .xml) ou compressé (.mxl)
 * - Grave la partition avec OpenSheetMusicDisplay
 * - Génère et joue un MIDI construit depuis les notes de la partition
 * - Synchronise un curseur, le numéro de mesure et le défilement
 */
(function () {
  "use strict";

  const OSMD = window.opensheetmusicdisplay && window.opensheetmusicdisplay.OpenSheetMusicDisplay;
  const AudioEngine = (window.OsmdAudioPlayer && (window.OsmdAudioPlayer.default || window.OsmdAudioPlayer));

  const el = {
    main: document.getElementById("readerMain"),
    empty: document.getElementById("readerEmpty"),
    score: document.getElementById("readerScore"),
    paper: document.getElementById("scorePaper"),
    osmdContainer: document.getElementById("osmdContainer"),
    status: document.getElementById("readerStatus"),
    meta: document.getElementById("readerMeta"),
    fileInput: document.getElementById("scoreFileInput"),
    transport: document.getElementById("transport"),
    measureRange: document.getElementById("measureRange"),
    measureNow: document.getElementById("measureNow"),
    measureTotal: document.getElementById("measureTotal"),
    playBtn: document.getElementById("playBtn"),
    stopBtn: document.getElementById("stopBtn"),
    prevBtn: document.getElementById("prevMeasureBtn"),
    nextBtn: document.getElementById("nextMeasureBtn"),
    loopBtn: document.getElementById("loopBtn"),
    tempoDown: document.getElementById("tempoDown"),
    tempoUp: document.getElementById("tempoUp"),
    tempoLabel: document.getElementById("tempoLabel"),
    midiBtn: document.getElementById("midiBtn"),
    zoomIn: document.getElementById("zoomIn"),
    zoomOut: document.getElementById("zoomOut"),
    demoBtn: document.getElementById("demoBtn"),
    demoBtnEmpty: document.getElementById("demoBtnEmpty"),
    toast: document.getElementById("readerToast")
  };

  const state = {
    osmd: null,
    player: null,
    ready: false,
    audioReady: false,
    playing: false,
    loading: false,
    measureCount: 0,
    currentMeasure: 1,
    baseBpm: 100,
    tempoScale: 1,
    loopMeasure: null,
    stepMap: [],
    measureToStep: new Map(),
    playStepBase: 0,
    playStepCount: 0,
    shownStep: -1,
    zoom: 1,
    title: "",
    fileName: ""
  };

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------
  let toastTimer = null;
  function toast(message, kind) {
    if (!el.toast) return;
    el.toast.textContent = message;
    el.toast.className = `reader-toast is-visible${kind ? ` is-${kind}` : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.className = "reader-toast";
    }, 3800);
  }

  function setStatus(message, kind) {
    if (!el.status) return;
    el.status.hidden = !message;
    el.status.textContent = message || "";
    el.status.className = `reader-status${kind ? ` is-${kind}` : ""}`;
  }

  function setLoading(active, message) {
    state.loading = active;
    document.body.classList.toggle("is-loading-score", active);
    if (message) setStatus(message);
  }

  // ---------------------------------------------------------------------------
  // Lecture des fichiers
  // ---------------------------------------------------------------------------
  async function readMxl(file) {
    if (!window.JSZip) throw new Error("Le décompresseur .mxl n’est pas disponible.");
    const zip = await window.JSZip.loadAsync(file);
    const containerFile = zip.file("META-INF/container.xml");
    let path = null;
    if (containerFile) {
      const container = await containerFile.async("text");
      const match = container.match(/full-path="([^"]+)"/i);
      if (match) path = match[1];
    }
    if (!path) {
      path = Object.keys(zip.files).find(name => /\.(musicxml|xml)$/i.test(name) && !name.startsWith("META-INF"));
    }
    if (!path) throw new Error("Aucun fichier MusicXML trouvé dans l’archive .mxl.");
    const entry = zip.file(path);
    if (!entry) throw new Error("Le fichier MusicXML de l’archive est illisible.");
    return entry.async("text");
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/\.(musicxml|xml|mxl)$/i.test(file.name)) {
      toast("Format non reconnu : utilisez un fichier MusicXML (.musicxml, .xml, .mxl).", "error");
      return;
    }
    try {
      setLoading(true, "Lecture du fichier…");
      const xml = /\.mxl$/i.test(file.name) ? await readMxl(file) : await file.text();
      await loadXml(xml, file.name);
    } catch (error) {
      console.error(error);
      setLoading(false);
      setStatus(`Impossible de charger la partition : ${error.message}`, "error");
      toast("La partition n’a pas pu être chargée.", "error");
    }
  }

  async function loadDemo() {
    try {
      setLoading(true, "Chargement de la démonstration…");
      const response = await fetch("scores/demo.musicxml", { cache: "no-store" });
      if (!response.ok) throw new Error(`fichier de démonstration introuvable (${response.status})`);
      await loadXml(await response.text(), "Démonstration.musicxml");
    } catch (error) {
      console.error(error);
      setLoading(false);
      setStatus(`Démonstration indisponible : ${error.message}`, "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Chargement et gravure
  // ---------------------------------------------------------------------------
  function disposeScore() {
    if (state.player) {
      try { state.player.stop(); } catch (error) { /* moteur déjà arrêté */ }
      state.player = null;
    }
    state.osmd = null;
    state.ready = false;
    state.audioReady = false;
    state.playing = false;
    state.stepMap = [];
    state.measureToStep.clear();
    el.osmdContainer.innerHTML = "";
  }

  function measureNumberAt(index) {
    const source = state.osmd && state.osmd.Sheet && state.osmd.Sheet.SourceMeasures[index];
    const value = source && (source.MeasureNumber ?? source.MeasureNumberXML);
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : index + 1;
  }

  async function loadXml(xml, fileName) {
    if (!OSMD) throw new Error("Le moteur de gravure n’a pas pu être chargé.");
    if (!xml || !/<score-partwise|<score-timewise/i.test(xml)) {
      throw new Error("ce fichier ne contient pas de partition MusicXML valide.");
    }

    disposeScore();
    el.empty.hidden = true;
    el.score.hidden = false;
    el.transport.hidden = false;

    const osmd = new OSMD(el.osmdContainer, {
      autoResize: true,
      backend: "svg",
      drawingParameters: "default",
      pageFormat: "A4_P",
      drawTitle: true,
      drawComposer: true,
      drawPartNames: true,
      followCursor: true
    });
    state.osmd = osmd;

    setStatus("Gravure de la partition…");
    await osmd.load(xml);
    osmd.zoom = 1;
    osmd.render();

    const sheet = osmd.Sheet;
    state.measureCount = sheet.SourceMeasures.length;
    state.baseBpm = Math.round(sheet.DefaultStartTempoInBpm || 100);
    state.tempoScale = 1;
    state.currentMeasure = 1;
    state.loopMeasure = null;
    const rawTitle = sheet.Title;
    const titleText = typeof rawTitle === "string"
      ? rawTitle
      : (rawTitle && (rawTitle.text || rawTitle.Text)) || "";
    state.title = String(titleText).trim() || fileName.replace(/\.[^.]+$/, "");
    state.fileName = fileName;

    buildStepMap();
    state.ready = true;

    el.measureRange.min = "1";
    el.measureRange.max = String(state.measureCount);
    el.measureRange.value = "1";
    el.measureTotal.textContent = String(state.measureCount);
    el.meta.textContent = `${state.title} · ${state.measureCount} mesures · ${state.baseBpm} BPM`;

    updateTransport();
    setLoading(false, "");
    setStatus("Partition gravée. Préparation des instruments…");

    if (!AudioEngine) {
      setStatus("Partition gravée. Le moteur audio n’a pas pu être chargé : la lecture est indisponible.", "error");
      updateTransport();
      return;
    }

    try {
      const player = new AudioEngine();
      state.player = player;
      player.on("state-change", handleStateChange);
      player.on("iteration", handleIteration);

      await Promise.race([
        player.loadScore(osmd),
        new Promise((resolve, reject) => setTimeout(() => reject(new Error("délai de chargement dépassé")), 25000))
      ]);

      // Le moteur audio gère son propre curseur, distinct de celui affiché.
      // On lui substitue un curseur neutre et on pilote nous-mêmes le curseur
      // visible à partir du compteur d’étapes (voir handleIteration).
      player.cursor = createCursorStub();
      resetCursorSync();

      player.setBpm(state.baseBpm);
      state.audioReady = true;
      setStatus("");
      toast("Partition prête : appuyez sur lecture.", "success");
    } catch (error) {
      console.error(error);
      state.player = null;
      state.audioReady = false;
      setStatus("La partition est affichée, mais les instruments n’ont pas pu être chargés. Vérifiez la connexion puis rechargez la page pour activer la lecture.", "error");
    }
    updateTransport();
  }

  function buildStepMap() {
    const cursor = state.osmd.cursor;
    if (!cursor) return;
    const map = [];
    cursor.reset();
    let guard = 0;
    while (!cursor.Iterator.EndReached && guard < 60000) {
      map.push(cursor.Iterator.CurrentMeasureIndex);
      cursor.next();
      guard += 1;
    }
    cursor.reset();
    state.stepMap = map;
    state.measureToStep.clear();
    map.forEach((measureIndex, step) => {
      const measure = measureNumberAt(measureIndex);
      if (!state.measureToStep.has(measure)) state.measureToStep.set(measure, step);
    });
  }

  /** Curseur neutre : empêche le moteur audio de déplacer le curseur affiché. */
  function createCursorStub() {
    return {
      next() {},
      reset() {},
      show() {},
      hide() {},
      update() {},
      cursorElement: null,
      Iterator: { EndReached: false, CurrentMeasureIndex: 0 }
    };
  }

  function resetCursorSync() {
    state.shownStep = -1;
    state.playStepBase = 0;
    state.playStepCount = 0;
    if (state.osmd && state.osmd.cursor) {
      state.osmd.cursor.reset();
      state.osmd.cursor.hide();
    }
  }

  /** Place le curseur visible sur une étape précise de la partition. */
  function syncCursorToStep(step) {
    const cursor = state.osmd && state.osmd.cursor;
    if (!cursor) return;
    const target = Math.max(0, Math.min(step, state.stepMap.length - 1));
    if (target === state.shownStep) return;
    try {
      if (target === state.shownStep + 1) {
        cursor.next();
      } else {
        cursor.reset();
        for (let index = 0; index < target; index += 1) cursor.next();
      }
      cursor.show();
      state.shownStep = target;
    } catch (error) {
      console.warn("Curseur de partition indisponible.", error);
    }
  }

  // ---------------------------------------------------------------------------
  // Lecture
  // ---------------------------------------------------------------------------
  function handleStateChange(playerState) {
    state.playing = playerState === "PLAYING";
    el.playBtn.classList.toggle("is-playing", state.playing);
    el.playBtn.setAttribute("aria-label", state.playing ? "Pause" : "Lecture");
    el.playBtn.innerHTML = state.playing
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    document.body.classList.toggle("is-playing-score", state.playing);
  }

  function handleIteration() {
    if (!state.osmd || !state.stepMap.length) return;

    // Le moteur émet une itération par étape de lecture, dans l’ordre.
    const step = state.playStepBase + state.playStepCount;
    state.playStepCount += 1;
    const measure = measureNumberAt(state.stepMap[Math.min(step, state.stepMap.length - 1)]);
    syncCursorToStep(step);

    if (state.loopMeasure !== null && measure !== state.loopMeasure) {
      seekToMeasure(state.loopMeasure, true);
      return;
    }
    if (measure !== state.currentMeasure) {
      state.currentMeasure = measure;
      updateTransport();
      scrollCursorIntoView();
    }
  }

  async function togglePlay() {
    if (!state.ready || !state.audioReady || !state.player) return;
    try {
      if (state.playing) state.player.pause();
      else await state.player.play();
    } catch (error) {
      console.error(error);
      toast("La lecture audio a été bloquée par le navigateur.", "error");
    }
  }

  function stopPlayback() {
    if (!state.player) return;
    state.player.stop();
    resetCursorSync();
    state.currentMeasure = 1;
    state.loopMeasure = null;
    el.loopBtn.classList.remove("is-on");
    updateTransport();
  }

  function seekToMeasure(measure, resume) {
    if (!state.ready || !state.player) return;
    const target = Math.max(1, Math.min(state.measureCount, Number(measure) || 1));
    const step = state.measureToStep.get(target);
    if (step === undefined) {
      toast(`La mesure ${target} est introuvable dans la partition.`, "error");
      return;
    }
    const wasPlaying = state.playing || Boolean(resume);

    // On positionne directement le planificateur sur l’étape de la mesure
    // visée, puis on synchronise notre propre compteur d’itérations.
    state.player.pause();
    state.player.currentIterationStep = step;
    if (state.player.scheduler) state.player.scheduler.setIterationStep(step);
    state.playStepBase = step;
    state.playStepCount = 0;
    syncCursorToStep(step);

    state.currentMeasure = target;
    updateTransport();
    scrollCursorIntoView();
    if (wasPlaying) state.player.play();
  }

  function scrollCursorIntoView() {
    const cursorElement = state.osmd && state.osmd.cursor && state.osmd.cursor.cursorElement;
    if (!cursorElement) return;
    const rect = cursorElement.getBoundingClientRect();
    const containerRect = el.main.getBoundingClientRect();
    const topLimit = containerRect.top + 90;
    const bottomLimit = containerRect.bottom - 150;
    if (rect.top < topLimit || rect.bottom > bottomLimit) {
      el.main.scrollBy({ top: rect.top - containerRect.top - containerRect.height * 0.28, behavior: "smooth" });
    }
  }

  function updateTransport() {
    el.measureNow.textContent = String(state.currentMeasure);
    el.measureRange.value = String(state.currentMeasure);
    el.tempoLabel.textContent = String(Math.round(state.baseBpm * state.tempoScale));
    el.prevBtn.disabled = !state.ready || state.currentMeasure <= 1;
    el.nextBtn.disabled = !state.ready || state.currentMeasure >= state.measureCount;
    el.playBtn.disabled = !state.audioReady;
    el.stopBtn.disabled = !state.audioReady;
    el.loopBtn.classList.toggle("is-on", state.loopMeasure !== null);
    el.midiBtn.disabled = !state.ready;
  }

  // ---------------------------------------------------------------------------
  // Export MIDI
  // ---------------------------------------------------------------------------
  function downloadMidi() {
    if (!state.osmd || !window.ScoreMidi) return;
    try {
      const result = window.ScoreMidi.build(state.osmd.Sheet, {
        bpm: Math.round(state.baseBpm * state.tempoScale),
        title: state.title || "Partition"
      });
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(state.title || "partition").replace(/[^\w\-À-ÿ ]+/g, "").trim() || "partition"}.mid`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`MIDI généré : ${result.noteCount} notes, ${result.trackCount} pupitres.`, "success");
    } catch (error) {
      console.error(error);
      toast("Le MIDI n’a pas pu être généré.", "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Écouteurs
  // ---------------------------------------------------------------------------
  el.fileInput.addEventListener("change", event => {
    const file = event.target.files && event.target.files[0];
    if (file) loadFile(file);
    event.target.value = "";
  });

  [el.demoBtn, el.demoBtnEmpty].forEach(button => {
    if (button) button.addEventListener("click", loadDemo);
  });

  el.playBtn.addEventListener("click", togglePlay);
  el.stopBtn.addEventListener("click", stopPlayback);
  el.prevBtn.addEventListener("click", () => seekToMeasure(state.currentMeasure - 1));
  el.nextBtn.addEventListener("click", () => seekToMeasure(state.currentMeasure + 1));

  el.measureRange.addEventListener("input", event => {
    const target = Number(event.target.value);
    el.measureNow.textContent = String(target);
    seekToMeasure(target);
  });

  el.loopBtn.addEventListener("click", () => {
    state.loopMeasure = state.loopMeasure === null ? state.currentMeasure : null;
    el.loopBtn.classList.toggle("is-on", state.loopMeasure !== null);
    toast(state.loopMeasure !== null ? `Boucle sur la mesure ${state.loopMeasure}.` : "Boucle désactivée.");
  });

  function changeTempo(delta) {
    state.tempoScale = Math.min(1.5, Math.max(0.4, Math.round((state.tempoScale + delta) * 100) / 100));
    if (state.player) state.player.setBpm(Math.round(state.baseBpm * state.tempoScale));
    updateTransport();
  }
  el.tempoDown.addEventListener("click", () => changeTempo(-0.05));
  el.tempoUp.addEventListener("click", () => changeTempo(0.05));

  const ZOOM_KEY = "chef-orchestre.reader-zoom.v1";
  function applyZoom(value) {
    state.zoom = Math.min(2, Math.max(0.7, Math.round(value * 10) / 10));
    el.osmdContainer.style.zoom = String(state.zoom);
    try { localStorage.setItem(ZOOM_KEY, String(state.zoom)); } catch (error) { /* stockage indisponible */ }
  }
  el.zoomIn.addEventListener("click", () => applyZoom(state.zoom + 0.1));
  el.zoomOut.addEventListener("click", () => applyZoom(state.zoom - 0.1));
  try {
    const savedZoom = Number(localStorage.getItem(ZOOM_KEY));
    if (Number.isFinite(savedZoom) && savedZoom > 0) applyZoom(savedZoom);
  } catch (error) { /* stockage indisponible */ }

  el.midiBtn.addEventListener("click", downloadMidi);

  // Glisser-déposer
  ["dragenter", "dragover"].forEach(name => {
    el.main.addEventListener(name, event => {
      event.preventDefault();
      el.main.classList.add("is-dragover");
    });
  });
  ["dragleave", "drop"].forEach(name => {
    el.main.addEventListener(name, event => {
      event.preventDefault();
      if (name === "dragleave" && event.target !== el.main) return;
      el.main.classList.remove("is-dragover");
    });
  });
  el.main.addEventListener("drop", event => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) loadFile(file);
  });

  // Clavier
  window.addEventListener("keydown", event => {
    if (event.target && /input|textarea|select/i.test(event.target.tagName)) return;
    if (event.code === "Space") {
      event.preventDefault();
      togglePlay();
    } else if (event.code === "ArrowRight") {
      seekToMeasure(state.currentMeasure + 1);
    } else if (event.code === "ArrowLeft") {
      seekToMeasure(state.currentMeasure - 1);
    }
  });

  // Redimensionnement : OSMD gère la largeur, on replace le curseur.
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.ready) scrollCursorIntoView();
    }, 250);
  });

  // État initial
  updateTransport();
  if (!OSMD) {
    setStatus("Le moteur de gravure n’a pas pu être chargé. Vérifiez la connexion puis rechargez la page.", "error");
  }
  if (new URLSearchParams(window.location.search).get("demo") === "1") {
    loadDemo();
  }

  // Point d’observation utile au diagnostic (aucune donnée sensible).
  window.__reader = state;
})();
