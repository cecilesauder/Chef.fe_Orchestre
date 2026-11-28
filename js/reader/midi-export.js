/**
 * midi-export.js
 * Génère un fichier MIDI standard (SMF format 1) à partir du ScoreModel :
 *  - une piste par pupitre, programme GM du pupitre ;
 *  - hauteurs réelles (transpositions appliquées) ;
 *  - vélocités issues des nuances et des soufflets ;
 *  - percussions sur le canal 10 ;
 *  - tempo et mesure 4/4.
 */
(function (global) {
  "use strict";

  const TPQ = 480; // ticks par noire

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

  const textBytes = text => Array.from(new TextEncoder().encode(text));
  const uint32 = v => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  const uint16 = v => [(v >>> 8) & 0xff, v & 0xff];

  function chunk(type, data) {
    return [...textBytes(type), ...uint32(data.length), ...data];
  }

  function encodeEvents(events) {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const out = [];
    let last = 0;
    events.forEach(event => {
      out.push(...variableLength(Math.max(0, event.tick - last)), ...event.bytes);
      last = event.tick;
    });
    out.push(...variableLength(0), 0xff, 0x2f, 0x00);
    return out;
  }

  function metaText(type, text) {
    const bytes = textBytes(text);
    return [0xff, type, ...variableLength(bytes.length), ...bytes];
  }

  /**
   * @param {object} model  résultat de ScoreModel.parse
   * @param {{bpm?:number, title?:string, partIndexes?:number[]}} options
   */
  function build(model, options = {}) {
    const bpm = Math.max(20, Math.round(options.bpm || model.tempo || 100));
    const title = options.title || model.title || "Partition";
    const selected = options.partIndexes ? new Set(options.partIndexes) : null;

    const tempoEvents = [
      { tick: 0, order: 0, bytes: metaText(0x03, title) },
      { tick: 0, order: 0, bytes: [0xff, 0x58, 0x04, Math.round(model.beatsPerMeasure), 0x02, 0x18, 0x08] }
    ];
    const baseTempo = model.tempo || 100;
    const pushTempo = (tick, value) => {
      const us = Math.round(60000000 / Math.max(20, value));
      tempoEvents.push({ tick, order: 0, bytes: [0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff] });
    };
    const ratio = bpm / baseTempo;
    pushTempo(0, (model.tempoChanges[0] ? model.tempoChanges[0].bpm : baseTempo) * ratio);
    model.tempoChanges.slice(1).forEach(change => pushTempo(Math.round(change.t * TPQ), change.bpm * ratio));

    const chunks = [chunk("MTrk", encodeEvents(tempoEvents))];
    let noteCount = 0;
    let trackCount = 0;
    let melodicChannel = 0;

    model.parts.forEach((part, index) => {
      if (selected && !selected.has(index)) return;
      const notes = model.notes.filter(note => note.p === index);
      if (!notes.length) return;
      let channel;
      if (part.percussion) {
        channel = 9;
      } else {
        if (melodicChannel === 9) melodicChannel += 1;
        channel = Math.min(15, melodicChannel);
        melodicChannel += 1;
      }
      const events = [{ tick: 0, order: 0, bytes: metaText(0x03, part.name) }];
      if (!part.percussion) events.push({ tick: 0, order: 0, bytes: [0xc0 | channel, part.program & 0x7f] });
      notes.forEach(note => {
        const key = part.percussion ? (part.drumKey !== null ? part.drumKey : 38) : note.midi;
        if (key < 0 || key > 127) return;
        const start = Math.round(note.t * TPQ);
        const end = Math.max(start + 1, Math.round((note.t + note.d) * TPQ) - (part.percussion ? 0 : 4));
        events.push({ tick: start, order: 1, bytes: [0x90 | channel, key, Math.max(1, Math.min(127, note.vel))] });
        events.push({ tick: end, order: 0, bytes: [0x80 | channel, key, 0] });
        noteCount += 1;
      });
      chunks.push(chunk("MTrk", encodeEvents(events)));
      trackCount += 1;
    });

    const header = chunk("MThd", [...uint16(1), ...uint16(chunks.length), ...uint16(TPQ)]);
    const bytes = new Uint8Array([...header, ...chunks.flat()]);
    return { blob: new Blob([bytes], { type: "audio/midi" }), noteCount, trackCount, bpm };
  }

  global.ScoreMidi = { build };
})(window);
