/**
 * midi-export.js
 * Génère un fichier MIDI standard (SMF format 1) à partir de la partition
 * chargée dans OpenSheetMusicDisplay.
 *
 * Principe : chaque note de chaque pupitre possède unTimestamp (position en
 * rondes) et une Length (durée en rondes). On les convertit en ticks MIDI,
 * puis on écrit les événements note-on / note-off et les changements de
 * programme dans des pistes séparées.
 */
(function (global) {
  "use strict";

  const TICKS_PER_QUARTER = 480;
  const TICKS_PER_WHOLE = TICKS_PER_QUARTER * 4;

  function variableLength(value) {
    let buffer = value & 0x7f;
    const bytes = [];
    while ((value >>= 7)) {
      buffer <<= 8;
      buffer |= (value & 0x7f) | 0x80;
    }
    while (true) {
      bytes.push(buffer & 0xff);
      if (buffer & 0x80) buffer >>= 8;
      else break;
    }
    return bytes;
  }

  function textBytes(text) {
    return Array.from(new TextEncoder().encode(text));
  }

  function uint32(value) {
    return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  }

  function uint16(value) {
    return [(value >>> 8) & 0xff, value & 0xff];
  }

  /** events : tableau d’événements, chaque événement étant un tableau d’octets. */
  function trackChunk(events) {
    const data = events.flat();
    return [...textBytes("MTrk"), ...uint32(data.length), ...data];
  }

  function readInstrumentName(instrument) {
    const name = instrument.Name ?? instrument.name;
    if (!name) return "Pupitre";
    if (typeof name === "string") return name;
    return name.text || name.Text || "Pupitre";
  }

  /** Construit la liste des notes d’un pupitre (API OSMD 1.x et 2.x). */
  function collectNotes(instrument) {
    const collected = [];
    const voices = instrument.Voices || instrument.voices || [];
    voices.forEach(voice => {
      const entries = voice.VoiceEntries || voice.voiceEntries || [];
      entries.forEach(entry => {
        const notes = entry.Notes || entry.notes || [];
        notes.forEach(note => {
          if (!note) return;
          const isRest = typeof note.isRest === "function"
            ? note.isRest()
            : Boolean(note.IsRest || note.isRestFlag);
          if (isRest) return;

          const pitch = typeof note.halfTone === "number"
            ? note.halfTone
            : (typeof note.PitchHalfTone === "number" ? note.PitchHalfTone : null);
          if (pitch === null || pitch < 0 || pitch > 127) return;

          const timestamp = entry.timestamp || entry.Timestamp || note.timestamp || note.Timestamp;
          const length = note.length || note.Length;
          const start = Math.round((timestamp && timestamp.RealValue ? timestamp.RealValue : 0) * TICKS_PER_WHOLE);
          const duration = Math.round((length && length.RealValue ? length.RealValue : 0) * TICKS_PER_WHOLE);
          if (duration <= 0) return;
          collected.push({ pitch, start, end: start + duration });
        });
      });
    });
    return collected;
  }

  function buildTrack(instrument, channel, program) {
    const notes = collectNotes(instrument);
    const events = [];
    const push = (tick, bytes) => events.push({
      tick,
      // Les note-off passent avant les note-on à tick égal.
      order: (bytes[0] & 0xf0) === 0x80 ? 0 : 1,
      bytes
    });

    const instrumentName = readInstrumentName(instrument);
    const nameBytes = textBytes(instrumentName);
    push(0, [0xff, 0x03, ...variableLength(nameBytes.length), ...nameBytes]);
    push(0, [0xc0 | channel, program & 0x7f]);

    notes.forEach(note => {
      push(note.start, [0x90 | channel, note.pitch, 80]);
      push(note.end, [0x80 | channel, note.pitch, 0]);
    });

    events.sort((a, b) => a.tick - b.tick || a.order - b.order);

    let lastTick = 0;
    const track = [];
    events.forEach(event => {
      track.push(...variableLength(Math.max(0, event.tick - lastTick)), ...event.bytes);
      lastTick = event.tick;
    });
    track.push(...variableLength(0), 0xff, 0x2f, 0x00);
    return { track, noteCount: notes.length };
  }

  function buildTempoTrack(bpm, title) {
    const usPerQuarter = Math.round(60000000 / Math.max(20, bpm));
    const titleBytes = textBytes(title);
    return [
      [0x00, 0xff, 0x03, ...variableLength(titleBytes.length), ...titleBytes],
      [0x00, 0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff],
      [0x00, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08], // 4/4
      [0x00, 0xff, 0x2f, 0x00]
    ];
  }

  /**
   * @param {object} sheet  osmd.Sheet
   * @param {{bpm?:number, title?:string}} options
   * @returns {{blob: Blob, noteCount: number, trackCount: number, bpm: number}}
   */
  function build(sheet, options = {}) {
    const bpm = Math.round(options.bpm || sheet.DefaultStartTempoInBpm || 100);
    const title = options.title || "Partition";
    const instruments = sheet.Instruments || [];
    const chunks = [trackChunk(buildTempoTrack(bpm, title))];
    let noteCount = 0;
    let usedChannels = 0;

    instruments.forEach((instrument, index) => {
      // Le canal 9 est réservé aux percussions : on décale les suivants.
      let channel = index < 9 ? index : index + 1;
      if (channel > 15) channel = 15;
      const program = typeof instrument.MidiInstrumentId === "number" ? instrument.MidiInstrumentId : 0;
      const { track, noteCount: count } = buildTrack(instrument, channel, program);
      if (count > 0) {
        chunks.push(trackChunk(track));
        noteCount += count;
        usedChannels += 1;
      }
    });

    const header = [
      ...textBytes("MThd"),
      ...uint32(6),
      ...uint16(1),
      ...uint16(chunks.length),
      ...uint16(TICKS_PER_QUARTER)
    ];
    const blob = new Blob([new Uint8Array([...header, ...chunks.flat()])], { type: "audio/midi" });
    return { blob, noteCount, trackCount: usedChannels, bpm };
  }

  global.ScoreMidi = { build };
})(window);
