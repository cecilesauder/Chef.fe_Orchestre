/**
 * score-model.js
 * Lit un MusicXML (partwise) et en tire tout ce dont le lecteur a besoin,
 * indépendamment du moteur de gravure :
 *   - la liste des pupitres (nom, famille, instrument MIDI, transposition) ;
 *   - toutes les notes sonores (début et durée en temps, hauteur MIDI réelle,
 *     vélocité déduite des nuances et des soufflets) ;
 *   - par mesure : quels pupitres jouent, qui entre, nuances, paroles,
 *     points d'orgue, textes.
 *
 * Unités : le « temps » est la noire (1 = une noire). Une mesure 4/4 dure 4.
 */
(function (global) {
  "use strict";

  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  // Nuance -> vélocité MIDI.
  const DYN_VEL = {
    pppp: 16, ppp: 26, pp: 38, p: 52, mp: 66, mf: 80, f: 96, ff: 110, fff: 124, ffff: 127,
    sf: 104, sfz: 104, sffz: 112, rfz: 104, fz: 104, fp: 96, sfp: 96
  };
  const DEFAULT_VEL = 80;

  const FAMILY_ORDER = ["Bois", "Cuivres", "Percussions", "Guitares & voix", "Cordes"];

  function childText(node, tag) {
    const child = node && node.getElementsByTagName(tag)[0];
    return child ? child.textContent.trim() : "";
  }

  function directChildren(node, tag) {
    return Array.from(node.children).filter(child => child.tagName === tag);
  }

  function firstChild(node, tag) {
    return Array.from(node.children).find(child => child.tagName === tag) || null;
  }

  function guessFamily(name, groupName) {
    const label = `${name} ${groupName || ""}`.toLowerCase();
    if (/timp|drum|perc|cymbal|snare|caisse|tambour|triangle|xylo|glock/.test(label)) return "Percussions";
    if (/guitar|guitare|bass guitar|voice|voix|vocal|choir|chœur|choeur|soprano voice/.test(label) && !/saxo/.test(label)) return "Guitares & voix";
    if (/trumpet|trompette|trombone|tuba|horn|cor |cor$|brass|cuivre|cornet|euphon|bugle/.test(label)) return "Cuivres";
    if (/violin|viola|alto \(|cello|violoncel|contrab|double bass|string|corde|harp/.test(label)) return "Cordes";
    if (/flute|flûte|piccolo|oboe|hautbois|clarin|bassoon|basson|sax|wood|bois|recorder/.test(label)) return "Bois";
    return "Autres";
  }

  function transposeSemitones(partNode) {
    const transpose = partNode.getElementsByTagName("transpose")[0];
    if (!transpose) return 0;
    const chromatic = Number(childText(transpose, "chromatic")) || 0;
    const octave = Number(childText(transpose, "octave-change")) || 0;
    return chromatic + 12 * octave;
  }

  function readPartList(root) {
    const list = root.getElementsByTagName("part-list")[0];
    const parts = [];
    const stack = new Map();
    if (!list) return parts;
    Array.from(list.children).forEach(node => {
      if (node.tagName === "part-group") {
        const number = node.getAttribute("number") || "1";
        if (node.getAttribute("type") === "start") {
          stack.set(number, childText(node, "group-name") || childText(node, "group-abbreviation"));
        } else {
          stack.delete(number);
        }
      } else if (node.tagName === "score-part") {
        const group = Array.from(stack.values()).filter(Boolean).pop() || "";
        const midi = node.getElementsByTagName("midi-instrument")[0];
        const program = midi ? Number(childText(midi, "midi-program")) : 0;
        const channel = midi ? Number(childText(midi, "midi-channel")) : 0;
        const unpitched = midi ? Number(childText(midi, "midi-unpitched")) : 0;
        parts.push({
          id: node.getAttribute("id"),
          name: childText(node, "part-name") || node.getAttribute("id"),
          abbr: childText(node, "part-abbreviation") || childText(node, "part-name"),
          group,
          program: Number.isFinite(program) && program > 0 ? program - 1 : 0,
          channel,
          drumKey: unpitched > 0 ? unpitched - 1 : null,
          percussion: unpitched > 0 || channel === 10
        });
      }
    });
    return parts;
  }

  function midiOf(pitchNode) {
    const step = childText(pitchNode, "step");
    const alter = Math.round(Number(childText(pitchNode, "alter")) || 0);
    const octave = Number(childText(pitchNode, "octave"));
    return STEP[step] + alter + 12 * (octave + 1);
  }

  /** Lit un pupitre : notes, nuances, soufflets, paroles… */
  function readPart(partNode, info, ctx) {
    const transpose = transposeSemitones(partNode);
    let divisions = 1;
    let beatsPerMeasure = ctx.beatsPerMeasure;
    let measureStart = 0;
    const notes = [];
    const marks = [];
    const wedges = [];
    const measures = [];
    const open = new Map();
    let openWedge = null;

    directChildren(partNode, "measure").forEach((measureNode, measureIndex) => {
      const number = Number(measureNode.getAttribute("number")) || measureIndex + 1;
      let pos = 0;
      let last = 0;
      let measureLen = null;
      const record = {
        number, start: measureStart, dyn: [], words: [], lyrics: [], fermata: false,
        tempo: null, firstOffset: null, notesStart: 0, sounding: false, accent: false
      };

      directChildren(measureNode, "attributes").forEach(attributes => {
        const div = Number(childText(attributes, "divisions"));
        if (div > 0) divisions = div;
        const time = attributes.getElementsByTagName("time")[0];
        if (time) {
          const beats = Number(childText(time, "beats"));
          const beatType = Number(childText(time, "beat-type"));
          if (beats > 0 && beatType > 0) beatsPerMeasure = (beats * 4) / beatType;
        }
      });

      Array.from(measureNode.children).forEach(node => {
        const tag = node.tagName;
        if (tag === "backup") {
          pos -= Number(childText(node, "duration")) / divisions;
        } else if (tag === "forward") {
          pos += Number(childText(node, "duration")) / divisions;
        } else if (tag === "direction") {
          const offset = Number(childText(node, "offset")) || 0;
          const at = measureStart + pos + offset / divisions;
          const sound = firstChild(node, "sound");
          if (sound && sound.getAttribute("tempo")) {
            const bpm = Number(sound.getAttribute("tempo"));
            if (bpm > 0) { record.tempo = bpm; ctx.tempoChanges.push({ t: at, bpm }); }
          }
          Array.from(node.getElementsByTagName("direction-type")).forEach(type => {
            const dynamics = type.getElementsByTagName("dynamics")[0];
            if (dynamics) {
              const first = dynamics.firstElementChild;
              if (first && DYN_VEL[first.tagName] !== undefined) {
                marks.push({ t: at, name: first.tagName, v: DYN_VEL[first.tagName] });
                record.dyn.push(first.tagName);
              }
            }
            const wedge = type.getElementsByTagName("wedge")[0];
            if (wedge) {
              const kind = wedge.getAttribute("type");
              if (kind === "crescendo" || kind === "diminuendo") {
                openWedge = { t0: at, kind, t1: null };
                wedges.push(openWedge);
                record.dyn.push(kind === "crescendo" ? "cresc." : "dim.");
              } else if (kind === "stop" && openWedge) {
                openWedge.t1 = at;
                openWedge = null;
              }
            }
            const words = type.getElementsByTagName("words")[0];
            if (words && words.textContent.trim()) record.words.push(words.textContent.trim());
          });
        } else if (tag === "note") {
          const isChord = Boolean(firstChild(node, "chord"));
          const isGrace = Boolean(firstChild(node, "grace"));
          const isRest = Boolean(firstChild(node, "rest"));
          const durationRaw = Number(childText(node, "duration")) || 0;
          const duration = isGrace ? 0 : durationRaw / divisions;
          const start = isChord ? last : pos;
          if (!isChord) { last = pos; pos += duration; }
          if (isChord) last = start;
          else last = start;

          // Paroles
          directChildren(node, "lyric").forEach(lyric => {
            const text = childText(lyric, "text");
            if (!text) return;
            const syllabic = childText(lyric, "syllabic");
            record.lyrics.push({ text, syllabic });
          });
          const notations = firstChild(node, "notations");
          if (notations) {
            if (notations.getElementsByTagName("fermata").length) record.fermata = true;
          }

          if (isRest || isGrace || duration <= 0) return;

          const pitchNode = firstChild(node, "pitch");
          const unpitchedNode = firstChild(node, "unpitched");
          if (!pitchNode && !unpitchedNode) return;
          const t = measureStart + start;
          record.sounding = true;
          if (record.firstOffset === null || start < record.firstOffset) record.firstOffset = start;

          let accent = 0;
          if (notations) {
            if (notations.getElementsByTagName("accent").length) accent = 14;
            if (notations.getElementsByTagName("strong-accent").length) accent = 22;
          }
          if (accent) record.accent = true;

          const ties = directChildren(node, "tie").map(tie => tie.getAttribute("type"));
          const midi = pitchNode ? midiOf(pitchNode) + transpose : -1;
          const key = pitchNode ? String(midi) : "perc";

          if (ties.includes("stop") && open.has(key)) {
            const previous = open.get(key);
            previous.d = t + duration - previous.t;
            if (!ties.includes("start")) open.delete(key);
            return;
          }
          const note = { p: info.index, t, d: duration, midi, accent, vel: 0 };
          notes.push(note);
          if (ties.includes("start")) open.set(key, note);
        }
      });

      measureLen = pos > 0 ? Math.max(pos, 0) : beatsPerMeasure;
      // La longueur théorique d'une mesure sert de référence.
      record.length = beatsPerMeasure;
      measureStart += beatsPerMeasure;
      measures.push(record);
    });

    return { notes, marks, wedges, measures, transpose };
  }

  /** Construit une fonction t -> vélocité pour un pupitre. */
  function velocityCurve(marks, wedges) {
    const sorted = marks.slice().sort((a, b) => a.t - b.t);
    // Les fins de soufflet sans nuance explicite deviennent des repères implicites.
    const points = sorted.map(mark => ({ t: mark.t, v: mark.v }));
    wedges.forEach(wedge => {
      if (wedge.t1 === null) return;
      const hasMark = sorted.some(mark => Math.abs(mark.t - wedge.t1) < 0.26);
      if (hasMark) return;
      const before = valueBefore(points, wedge.t0 + 1e-6);
      const v = Math.max(10, Math.min(127, before + (wedge.kind === "crescendo" ? 22 : -22)));
      points.push({ t: wedge.t1, v });
    });
    points.sort((a, b) => a.t - b.t);

    function valueBefore(list, t) {
      let value = DEFAULT_VEL;
      for (const point of list) {
        if (point.t <= t + 1e-9) value = point.v; else break;
      }
      return value;
    }

    return function velocityAt(t) {
      const wedge = wedges.find(w => w.t1 !== null && t >= w.t0 - 1e-9 && t < w.t1);
      if (!wedge) return valueBefore(points, t);
      const from = valueBefore(points, wedge.t0 + 1e-6);
      const target = points.find(point => point.t >= wedge.t1 - 0.26 && point.t <= wedge.t1 + 0.26);
      const to = target ? target.v : from + (wedge.kind === "crescendo" ? 22 : -22);
      const ratio = (t - wedge.t0) / (wedge.t1 - wedge.t0);
      return from + (to - from) * ratio;
    };
  }

  function parse(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) {
      throw new Error("MusicXML illisible (XML invalide).");
    }
    const root = doc.documentElement;
    if (!root || !/score-partwise/i.test(root.tagName)) {
      throw new Error("Seul le format MusicXML « partwise » est géré.");
    }

    const title = childText(root, "work-title") || childText(root, "movement-title") || "";
    const creators = Array.from(root.getElementsByTagName("creator"));
    const composer = (creators.find(c => c.getAttribute("type") === "composer") || {}).textContent || "";
    const arranger = (creators.find(c => c.getAttribute("type") === "arranger") || {}).textContent || "";

    const partInfos = readPartList(root);
    const partNodes = directChildren(root, "part");
    const ctx = { beatsPerMeasure: 4, tempoChanges: [] };

    const firstTime = root.getElementsByTagName("time")[0];
    if (firstTime) {
      const beats = Number(childText(firstTime, "beats"));
      const beatType = Number(childText(firstTime, "beat-type"));
      if (beats > 0 && beatType > 0) ctx.beatsPerMeasure = (beats * 4) / beatType;
    }

    const parts = [];
    const reads = [];
    partNodes.forEach((partNode, index) => {
      const info = partInfos.find(candidate => candidate.id === partNode.getAttribute("id")) || {
        id: partNode.getAttribute("id"), name: `Pupitre ${index + 1}`, abbr: `P${index + 1}`,
        group: "", program: 0, channel: 0, drumKey: null, percussion: false
      };
      info.index = index;
      info.family = guessFamily(info.name, info.group);
      const read = readPart(partNode, info, ctx);
      info.transpose = read.transpose;
      parts.push(info);
      reads.push(read);
    });

    // Vélocités et notes
    const notes = [];
    reads.forEach((read, index) => {
      const curve = velocityCurve(read.marks, read.wedges);
      read.notes.forEach(note => {
        const base = curve(note.t);
        note.vel = Math.max(8, Math.min(127, Math.round(base + note.accent)));
        if (parts[index].percussion && note.midi < 0) note.midi = parts[index].drumKey !== null ? parts[index].drumKey : 38;
        notes.push(note);
      });
    });
    notes.sort((a, b) => a.t - b.t || a.p - b.p);

    const measureCount = reads.reduce((max, read) => Math.max(max, read.measures.length), 0);
    const measures = [];
    for (let m = 0; m < measureCount; m += 1) {
      const entry = {
        number: m + 1,
        index: m,
        start: m * ctx.beatsPerMeasure,
        length: ctx.beatsPerMeasure,
        playing: [],
        entering: [],
        firstOffset: [],
        dyn: [],
        words: [],
        lyrics: "",
        fermata: false,
        tempo: null
      };
      const lyricWords = [];
      reads.forEach((read, p) => {
        const rec = read.measures[m];
        const prev = read.measures[m - 1];
        const sounding = Boolean(rec && rec.sounding) || notesSustainInto(read.notes, entry.start);
        entry.playing[p] = sounding;
        entry.firstOffset[p] = rec ? rec.firstOffset : null;
        const prevSounding = Boolean(prev && prev.sounding) || (m > 0 && notesSustainInto(read.notes, prevStart(entry)));
        entry.entering[p] = sounding && Boolean(rec && rec.sounding) && !prevSounding;
        if (rec) {
          if (rec.fermata) entry.fermata = true;
          if (rec.tempo) entry.tempo = rec.tempo;
          rec.dyn.forEach(name => entry.dyn.push({ p, name }));
          rec.words.forEach(word => entry.words.push({ p, text: word }));
          if (parts[p].name && /voice|voix|vocal|choir|chœur/i.test(parts[p].name)) {
            rec.lyrics.forEach(lyric => lyricWords.push(lyric));
          }
        }
      });
      entry.lyrics = joinLyrics(lyricWords);
      measures.push(entry);
    }

    // Dynamique « générale » d'une mesure : la plus fréquente parmi les pupitres actifs.
    measures.forEach(measure => {
      const counts = new Map();
      measure.dyn.forEach(({ name }) => {
        if (name === "cresc." || name === "dim.") return;
        counts.set(name, (counts.get(name) || 0) + 1);
      });
      let best = null;
      counts.forEach((count, name) => { if (!best || count > best.count) best = { name, count }; });
      measure.mainDyn = best ? best.name : null;
      measure.cresc = measure.dyn.some(item => item.name === "cresc.");
      measure.dim = measure.dyn.some(item => item.name === "dim.");
    });

    const tempo = ctx.tempoChanges.length ? ctx.tempoChanges[0].bpm : 100;
    const families = FAMILY_ORDER.filter(name => parts.some(part => part.family === name));
    parts.forEach(part => { if (!families.includes(part.family)) families.push(part.family); });

    return {
      title, composer, arranger, parts, notes, measures, tempo, families,
      measureCount, beatsPerMeasure: ctx.beatsPerMeasure,
      totalBeats: measureCount * ctx.beatsPerMeasure,
      tempoChanges: ctx.tempoChanges
    };

    function prevStart(entryRef) { return entryRef.start - ctx.beatsPerMeasure; }
  }

  /** Une note commencée avant `time` et encore tenue à cet instant. */
  function notesSustainInto(list, time) {
    if (time <= 0) return false;
    for (let i = 0; i < list.length; i += 1) {
      const note = list[i];
      if (note.t < time - 1e-6 && note.t + note.d > time + 1e-6) return true;
    }
    return false;
  }

  function joinLyrics(items) {
    let out = "";
    items.forEach((item, index) => {
      const previous = items[index - 1];
      const glue = previous && (previous.syllabic === "begin" || previous.syllabic === "middle");
      out += (index === 0 || glue ? "" : " ") + item.text;
    });
    return out.trim();
  }

  /** Nom court et lisible d'un pupitre (français). */
  const FR_NAMES = [
    [/^piccolo/i, "Piccolo"], [/^flute/i, "Flûte"], [/^oboe/i, "Hautbois"],
    [/^clarinet/i, "Clarinette"], [/^soprano sax/i, "Sax soprano"], [/^alto sax/i, "Sax alto"],
    [/^tenor sax/i, "Sax ténor"], [/^baritone sax/i, "Sax baryton"], [/^bassoon/i, "Basson"],
    [/^horn/i, "Cor"], [/^trumpet/i, "Trompette"], [/^trombone/i, "Trombone"], [/^tuba/i, "Tuba"],
    [/^timpani/i, "Timbales"], [/^bass drum/i, "Grosse caisse"], [/^snare/i, "Caisse claire"],
    [/^percussion/i, "Percussion"], [/^acoustic guitar/i, "Guitare acoustique"],
    [/^bass guitar/i, "Guitare basse"], [/^voice/i, "Voix"], [/^violins?/i, "Violons"],
    [/^violas?/i, "Altos"], [/^violoncell/i, "Violoncelles"], [/^contrabass/i, "Contrebasses"]
  ];

  function frenchName(part) {
    const name = part.name;
    const found = FR_NAMES.find(([pattern]) => pattern.test(name));
    if (!found) return name;
    const number = (name.match(/(\d+)\s*$/) || [])[1];
    const base = found[1];
    return number ? `${base} ${number}` : base;
  }

  global.ScoreModel = { parse, frenchName, FAMILY_ORDER };
})(window);
