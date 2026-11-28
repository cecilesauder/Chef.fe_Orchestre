/**
 * engine.js
 * Moteur de lecture du lecteur de partition.
 *
 * Il rejoue les notes du ScoreModel (hauteurs réelles, transpositions
 * appliquées, vélocités issues des nuances) avec des banques de sons GM
 * (soundfonts gleitz, chargées via la bibliothèque Soundfont) et une petite
 * synthèse pour les percussions non accordées.
 *
 * Il n'utilise ni le curseur de la gravure ni un pas-à-pas : la position est
 * calculée en continu à partir de l'horloge audio (AudioContext.currentTime),
 * ce qui permet un défilement fluide et un saut direct vers n'importe quelle
 * mesure.
 */
(function (global) {
  "use strict";

  const GM_NAMES = [
    "acoustic_grand_piano", "bright_acoustic_piano", "electric_grand_piano", "honkytonk_piano",
    "electric_piano_1", "electric_piano_2", "harpsichord", "clavinet", "celesta", "glockenspiel",
    "music_box", "vibraphone", "marimba", "xylophone", "tubular_bells", "dulcimer", "drawbar_organ",
    "percussive_organ", "rock_organ", "church_organ", "reed_organ", "accordion", "harmonica",
    "tango_accordion", "acoustic_guitar_nylon", "acoustic_guitar_steel", "electric_guitar_jazz",
    "electric_guitar_clean", "electric_guitar_muted", "overdriven_guitar", "distortion_guitar",
    "guitar_harmonics", "acoustic_bass", "electric_bass_finger", "electric_bass_pick", "fretless_bass",
    "slap_bass_1", "slap_bass_2", "synth_bass_1", "synth_bass_2", "violin", "viola", "cello",
    "contrabass", "tremolo_strings", "pizzicato_strings", "orchestral_harp", "timpani",
    "string_ensemble_1", "string_ensemble_2", "synth_strings_1", "synth_strings_2", "choir_aahs",
    "voice_oohs", "synth_choir", "orchestra_hit", "trumpet", "trombone", "tuba", "muted_trumpet",
    "french_horn", "brass_section", "synth_brass_1", "synth_brass_2", "soprano_sax", "alto_sax",
    "tenor_sax", "baritone_sax", "oboe", "english_horn", "bassoon", "clarinet", "piccolo", "flute",
    "recorder", "pan_flute", "blown_bottle", "shakuhachi", "whistle", "ocarina"
  ];

  const SOUNDFONT = "FluidR3_GM";
  const LOOKAHEAD = 0.6;       // secondes planifiées à l'avance
  const TICK_MS = 90;          // période du planificateur
  const RELEASE = 0.18;        // fin de note (s)

  class ScoreEngine {
    constructor(model) {
      this.model = model;
      this.ctx = null;
      this.master = null;
      this.buses = [];
      this.instruments = new Map();   // programme -> { buffers: Map(midi -> AudioBuffer) }
      this.partState = model.parts.map(() => ({ mute: false, solo: false, volume: 1 }));
      this.baseBpm = model.tempo || 100;
      this.tempoScale = 1;
      this.playing = false;
      this.cursorBeat = 0;           // prochaine position à planifier
      this.anchors = [{ time: 0, beat: 0 }];
      this.pausedBeat = 0;
      this.loop = null;              // { start, end } en temps
      this.nextIndex = 0;
      this.timer = null;
      this.noiseBuffer = null;
      this.listeners = { state: [], end: [] };
      this.loaded = false;
    }

    on(name, callback) { (this.listeners[name] || (this.listeners[name] = [])).push(callback); }
    emit(name, ...args) { (this.listeners[name] || []).forEach(callback => callback(...args)); }

    get bpm() { return this.baseBpm * this.tempoScale; }
    get bps() { return this.bpm / 60; }

    ensureContext() {
      if (this.ctx) return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.25;
      this.master.connect(compressor);
      compressor.connect(this.ctx.destination);
      this.buses = this.model.parts.map((_, index) => this.createBus(index));
      const length = this.ctx.sampleRate * 1.5;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    }

    createBus(index) {
      const bus = this.ctx.createGain();
      bus.connect(this.master);
      bus.gain.value = this.busLevel(index);
      return bus;
    }

    busLevel(index) {
      const state = this.partState[index];
      const anySolo = this.partState.some(item => item.solo);
      const audible = anySolo ? state.solo : !state.mute;
      return audible ? state.volume : 0;
    }

    refreshBuses() {
      if (!this.ctx) return;
      this.buses.forEach((bus, index) => {
        bus.gain.setTargetAtTime(this.busLevel(index), this.ctx.currentTime, 0.02);
      });
    }

    setPartState(index, patch) {
      Object.assign(this.partState[index], patch);
      this.refreshBuses();
    }

    // ---------------------------------------------------------------------
    // Chargement des instruments
    // ---------------------------------------------------------------------
    async load(onProgress) {
      this.ensureContext();
      const programs = Array.from(new Set(
        this.model.parts.filter(part => !part.percussion).map(part => part.program)
      ));
      let done = 0;
      const total = programs.length;
      if (onProgress) onProgress(0, total);
      if (!global.Soundfont) throw new Error("Bibliothèque de sons indisponible.");
      const failures = [];
      await Promise.all(programs.map(async program => {
        const name = GM_NAMES[program] || GM_NAMES[0];
        try {
          const instrument = await global.Soundfont.instrument(this.ctx, name, {
            soundfont: SOUNDFONT, format: "mp3"
          });
          const buffers = new Map();
          Object.keys(instrument.buffers || {}).forEach(key => {
            const midi = Number(key);
            if (Number.isFinite(midi) && instrument.buffers[key]) buffers.set(midi, instrument.buffers[key]);
          });
          if (!buffers.size) throw new Error("banque vide");
          this.instruments.set(program, { name, buffers, keys: Array.from(buffers.keys()).sort((a, b) => a - b) });
        } catch (error) {
          failures.push(name);
          console.warn("Instrument indisponible :", name, error);
        } finally {
          done += 1;
          if (onProgress) onProgress(done, total);
        }
      }));
      this.loaded = true;
      return { total, failures };
    }

    // ---------------------------------------------------------------------
    // Position
    // ---------------------------------------------------------------------
    /** Position courante en temps (noires), calculée depuis l'horloge audio. */
    getBeat() {
      if (!this.playing || !this.ctx) return this.pausedBeat;
      const now = this.ctx.currentTime;
      let anchor = this.anchors[0];
      for (let i = 0; i < this.anchors.length; i += 1) {
        if (this.anchors[i].time <= now) anchor = this.anchors[i]; else break;
      }
      while (this.anchors.length > 1 && this.anchors[1].time <= now) this.anchors.shift();
      const beat = anchor.beat + (now - anchor.time) * this.bps;
      return Math.max(0, Math.min(this.model.totalBeats, beat));
    }

    setLoop(range) { this.loop = range; }

    seek(beat) {
      const target = Math.max(0, Math.min(this.model.totalBeats - 0.001, beat));
      const wasPlaying = this.playing;
      if (wasPlaying) this.silence();
      this.pausedBeat = target;
      if (wasPlaying) this.startScheduling(target);
      this.emit("state", this.playing ? "playing" : "paused", target);
    }

    setTempoScale(scale) {
      const beat = this.getBeat();
      this.tempoScale = scale;
      if (this.playing) {
        this.silence(true);
        this.startScheduling(beat);
      }
    }

    // ---------------------------------------------------------------------
    // Transport
    // ---------------------------------------------------------------------
    async play() {
      if (!this.loaded) return;
      this.ensureContext();
      await this.ctx.resume();
      if (this.playing) return;
      let from = this.pausedBeat;
      if (from >= this.model.totalBeats - 0.01) from = 0;
      this.startScheduling(from);
      this.emit("state", "playing", from);
    }

    pause() {
      if (!this.playing) return;
      const beat = this.getBeat();
      this.silence();
      this.pausedBeat = beat;
      this.emit("state", "paused", beat);
    }

    stop() {
      if (this.playing) this.silence();
      this.pausedBeat = 0;
      this.emit("state", "stopped", 0);
    }

    startScheduling(fromBeat) {
      const now = this.ctx.currentTime + 0.06;
      this.anchors = [{ time: now, beat: fromBeat }];
      this.cursorBeat = fromBeat;
      this.nextIndex = this.indexAt(fromBeat);
      this.playing = true;
      clearInterval(this.timer);
      this.timer = setInterval(() => this.schedule(), TICK_MS);
      this.schedule();
    }

    /** Coupe tout ce qui sonne ou est planifié. */
    silence(keepPlaying) {
      if (!keepPlaying) {
        this.playing = false;
        clearInterval(this.timer);
        this.timer = null;
      }
      const now = this.ctx.currentTime;
      const old = this.buses;
      this.buses = this.model.parts.map((_, index) => this.createBus(index));
      old.forEach(bus => {
        bus.gain.cancelScheduledValues(now);
        bus.gain.setTargetAtTime(0, now, 0.015);
        setTimeout(() => { try { bus.disconnect(); } catch (error) { /* déjà déconnecté */ } }, 400);
      });
    }

    indexAt(beat) {
      const notes = this.model.notes;
      let low = 0;
      let high = notes.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (notes[mid].t < beat - 1e-9) low = mid + 1; else high = mid;
      }
      return low;
    }

    schedule() {
      if (!this.playing) return;
      const ctx = this.ctx;
      const horizon = ctx.currentTime + LOOKAHEAD;
      let guard = 0;
      while (guard < 8) {
        guard += 1;
        const anchor = this.anchors[this.anchors.length - 1];
        const bps = this.bps;
        let segEnd = anchor.beat + (horizon - anchor.time) * bps;
        let wrap = false;
        if (this.loop && segEnd >= this.loop.end) { segEnd = this.loop.end; wrap = true; }
        if (segEnd > this.model.totalBeats) segEnd = this.model.totalBeats;
        this.scheduleRange(this.cursorBeat, segEnd, anchor, bps);
        this.cursorBeat = segEnd;
        if (wrap) {
          const wrapTime = anchor.time + (this.loop.end - anchor.beat) / bps;
          this.anchors.push({ time: wrapTime, beat: this.loop.start });
          this.cursorBeat = this.loop.start;
          this.nextIndex = this.indexAt(this.loop.start);
          continue;
        }
        break;
      }
      // Fin de la partition
      const last = this.anchors[this.anchors.length - 1];
      const endTime = last.time + (this.model.totalBeats - last.beat) / this.bps;
      if (!this.loop && this.cursorBeat >= this.model.totalBeats - 1e-6 && ctx.currentTime > endTime + 0.4) {
        this.silence();
        this.pausedBeat = 0;
        this.emit("state", "stopped", 0);
        this.emit("end");
      }
    }

    scheduleRange(from, to, anchor, bps) {
      const notes = this.model.notes;
      while (this.nextIndex < notes.length && notes[this.nextIndex].t < to - 1e-9) {
        const note = notes[this.nextIndex];
        this.nextIndex += 1;
        if (note.t < from - 1e-9) continue;
        const when = anchor.time + (note.t - anchor.beat) / bps;
        const duration = Math.max(0.06, note.d / bps);
        this.playNote(note, when, duration);
      }
    }

    // ---------------------------------------------------------------------
    // Sons
    // ---------------------------------------------------------------------
    playNote(note, when, duration) {
      const part = this.model.parts[note.p];
      const bus = this.buses[note.p];
      if (!part || !bus) return;
      if (this.busLevel(note.p) <= 0) return;
      const level = Math.pow(note.vel / 127, 1.5);
      if (part.percussion) {
        this.playDrum(part, note, when, level, bus);
        return;
      }
      const instrument = this.instruments.get(part.program);
      if (!instrument) return;
      const midi = Math.max(0, Math.min(127, note.midi));
      // Échantillon le plus proche
      let nearest = instrument.keys[0];
      let best = Infinity;
      for (const key of instrument.keys) {
        const gap = Math.abs(key - midi);
        if (gap < best) { best = gap; nearest = key; }
        if (key > midi) break;
      }
      const ctx = this.ctx;
      const source = ctx.createBufferSource();
      source.buffer = instrument.buffers.get(nearest);
      source.playbackRate.value = Math.pow(2, (midi - nearest) / 12);
      const gain = ctx.createGain();
      const peak = Math.min(1, level * 0.9 + 0.02);
      const attack = part.family === "Cordes" ? 0.045 : 0.018;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(peak, when + attack);
      const end = when + duration;
      gain.gain.setValueAtTime(peak, Math.max(when + attack, end - 0.01));
      gain.gain.setTargetAtTime(0.0001, end, RELEASE / 3);
      source.connect(gain);
      gain.connect(bus);
      source.start(when);
      source.stop(end + RELEASE * 2);
    }

    playDrum(part, note, when, level, bus) {
      const ctx = this.ctx;
      const key = part.drumKey !== null ? part.drumKey : 38;
      const out = ctx.createGain();
      out.connect(bus);
      const peak = Math.min(1, level * 1.1 + 0.05);
      if (key === 36 || key === 35) {            // grosse caisse
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(130, when);
        osc.frequency.exponentialRampToValueAtTime(42, when + 0.16);
        out.gain.setValueAtTime(peak, when);
        out.gain.exponentialRampToValueAtTime(0.001, when + 0.55);
        osc.connect(out);
        osc.start(when);
        osc.stop(when + 0.6);
      } else if (key === 38 || key === 40) {     // caisse claire
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = "highpass";
        filter.frequency.value = 1400;
        out.gain.setValueAtTime(peak * 0.8, when);
        out.gain.exponentialRampToValueAtTime(0.001, when + 0.22);
        noise.connect(filter);
        filter.connect(out);
        noise.start(when);
        noise.stop(when + 0.25);
        const tone = ctx.createOscillator();
        tone.type = "triangle";
        tone.frequency.value = 190;
        const toneGain = ctx.createGain();
        toneGain.gain.setValueAtTime(peak * 0.5, when);
        toneGain.gain.exponentialRampToValueAtTime(0.001, when + 0.1);
        tone.connect(toneGain);
        toneGain.connect(out);
        tone.start(when);
        tone.stop(when + 0.12);
      } else {                                   // cymbale / autres
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = "highpass";
        filter.frequency.value = 5200;
        out.gain.setValueAtTime(peak * 0.55, when);
        out.gain.exponentialRampToValueAtTime(0.001, when + 1.2);
        noise.connect(filter);
        filter.connect(out);
        noise.start(when);
        noise.stop(when + 1.3);
      }
    }
  }

  global.ScoreEngine = ScoreEngine;
})(window);
