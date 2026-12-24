"use strict";
/* music-common/midi-to-abc.js — 纯 Node 标准 SMF (.mid) → ABC 乐谱转换器
 * 无外部依赖；供 ACE Music V1 Flash（acemusic.cpp）与 YuE2（yue2-local）共用，
 * 实现 MIDI 文件直连 ABC 端口时自动转换为标准 ABC 文本。
 */
const fs = require("fs");
const path = require("path");

const SHARP_NOTES = ["C", "^C", "D", "^D", "E", "F", "^F", "G", "^G", "A", "^A", "B"];
const FLAT_NOTES = ["C", "_D", "D", "_E", "E", "F", "_G", "G", "_A", "A", "_B", "B"];

const MAJOR_KEYS = {
  "-7": "Cb", "-6": "Gb", "-5": "Db", "-4": "Ab", "-3": "Eb", "-2": "Bb", "-1": "F",
  "0": "C",
  "1": "G", "2": "D", "3": "A", "4": "E", "5": "B", "6": "F#", "7": "C#",
};
const MINOR_KEYS = {
  "-7": "Abm", "-6": "Ebm", "-5": "Bbm", "-4": "Fm", "-3": "Cm", "-2": "Gm", "-1": "Dm",
  "0": "Am",
  "1": "Em", "2": "Bm", "3": "F#m", "4": "C#m", "5": "G#m", "6": "D#m", "7": "A#m",
};

const GM_FAMILIES = [
  "Piano", "ChromPerc", "Organ", "Guitar", "Bass", "Strings", "Ensemble", "Brass",
  "Reed", "Pipe", "SynthLead", "SynthPad", "SynthFX", "Ethnic", "Percussive", "SFX",
];

function readVlq(buf, p, end) {
  let val = 0;
  while (p < end) {
    const b = buf[p++];
    val = (val << 7) | (b & 0x7f);
    if (!(b & 0x80)) break;
  }
  return { val, p };
}

function keyNameFromSfMi(sf, mi) {
  const keyMap = mi === 1 ? MINOR_KEYS : MAJOR_KEYS;
  return keyMap[String(sf)] || "C";
}

function sanitizeVoiceName(s) {
  return String(s || "")
    .replace(/["\\\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
}

/**
 * 解析标准 SMF (.mid) Buffer（Format 0 / Format 1）。
 */
function parseMidiBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 14) {
    throw new Error("midi_invalid_buffer");
  }
  if (buf.subarray(0, 4).toString("ascii") !== "MThd") {
    throw new Error("midi_missing_header");
  }
  const hdrLen = buf.readUInt32BE(4);
  const format = buf.readUInt16BE(8);
  const numTracks = buf.readUInt16BE(10);
  const division = buf.readUInt16BE(12);
  if (division & 0x8000) {
    throw new Error("midi_smpte_time_unsupported");
  }
  const ppq = Math.max(1, division);

  let tempoUs = 500000; // 120 BPM default
  let hasTempo = false;
  let meterNum = 4;
  let meterDen = 4;
  let hasMeter = false;
  let keySf = 0;
  let keyMi = 0;
  let hasKey = false;
  let skippedDrums = 0;

  const voiceMap = new Map();
  const getVoice = (trackIdx, ch) => {
    const k = `${trackIdx}:${ch}`;
    if (!voiceMap.has(k)) {
      voiceMap.set(k, {
        trackIdx,
        channel: ch,
        name: "",
        program: -1,
        notes: [],
      });
    }
    return voiceMap.get(k);
  };

  let off = 8 + hdrLen;
  let trackIdx = 0;
  while (off + 8 <= buf.length && trackIdx < Math.max(numTracks, 1)) {
    const id = buf.subarray(off, off + 4).toString("ascii");
    const len = buf.readUInt32BE(off + 4);
    off += 8;
    const end = Math.min(buf.length, off + len);
    if (id === "MTrk") {
      let p = off;
      let tick = 0;
      let running = 0;
      let trackName = "";
      const active = new Map(); // `${ch}:${pitch}` -> [{ tick, vel }]

      while (p < end) {
        const dv = readVlq(buf, p, end);
        tick += dv.val;
        p = dv.p;
        if (p >= end) break;

        let st = buf[p];
        if (st & 0x80) {
          running = st;
          p++;
        } else {
          st = running;
        }

        if (st === 0xff) {
          if (p >= end) break;
          const metaType = buf[p++];
          const lv = readVlq(buf, p, end);
          const mLen = lv.val;
          p = lv.p;
          const mEnd = Math.min(end, p + mLen);
          const data = buf.subarray(p, mEnd);
          if (metaType === 0x51 && data.length === 3 && !hasTempo) {
            const us = (data[0] << 16) | (data[1] << 8) | data[2];
            if (us > 0) {
              tempoUs = us;
              hasTempo = true;
            }
          } else if (metaType === 0x58 && data.length >= 2 && !hasMeter) {
            meterNum = Math.max(1, data[0]);
            meterDen = Math.max(1, 1 << data[1]);
            hasMeter = true;
          } else if (metaType === 0x59 && data.length >= 2 && !hasKey) {
            keySf = data.readInt8(0);
            keyMi = data[1] ? 1 : 0;
            hasKey = true;
          } else if (metaType === 0x03 && data.length > 0 && !trackName) {
            trackName = data.toString("utf8").replace(/\0/g, "").trim();
          }
          p = mEnd;
        } else if (st === 0xf0 || st === 0xf7) {
          const lv = readVlq(buf, p, end);
          p = Math.min(end, lv.p + lv.val);
        } else {
          const type = st & 0xf0;
          const ch = st & 0x0f;
          if (type === 0x90) {
            if (p + 1 >= end) break;
            const pitch = buf[p++] & 0x7f;
            const vel = buf[p++] & 0x7f;
            if (ch === 9) {
              if (vel > 0) skippedDrums++;
              continue;
            }
            const ak = `${ch}:${pitch}`;
            if (vel > 0) {
              if (!active.has(ak)) active.set(ak, []);
              active.get(ak).push({ tick, vel });
            } else {
              const stack = active.get(ak);
              if (stack && stack.length) {
                const startEv = stack.shift();
                const voice = getVoice(trackIdx, ch);
                if (trackName && !voice.name) voice.name = trackName;
                voice.notes.push({
                  pitch,
                  startTick: startEv.tick,
                  endTick: Math.max(startEv.tick + 1, tick),
                  vel: startEv.vel,
                });
              }
            }
          } else if (type === 0x80) {
            if (p + 1 >= end) break;
            const pitch = buf[p++] & 0x7f;
            p++; // off velocity
            if (ch === 9) continue;
            const ak = `${ch}:${pitch}`;
            const stack = active.get(ak);
            if (stack && stack.length) {
              const startEv = stack.shift();
              const voice = getVoice(trackIdx, ch);
              if (trackName && !voice.name) voice.name = trackName;
              voice.notes.push({
                pitch,
                startTick: startEv.tick,
                endTick: Math.max(startEv.tick + 1, tick),
                vel: startEv.vel,
              });
            }
          } else if (type === 0xc0) {
            if (p >= end) break;
            const prog = buf[p++] & 0x7f;
            if (ch !== 9) {
              const voice = getVoice(trackIdx, ch);
              if (voice.program < 0) voice.program = prog;
              if (trackName && !voice.name) voice.name = trackName;
            }
          } else if (type === 0xd0) {
            p += 1;
          } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
            p += 2;
          } else {
            break;
          }
        }
      }

      // 闭合未配对的 NoteOn
      for (const [ak, stack] of active.entries()) {
        const [chStr, pitchStr] = ak.split(":");
        const ch = Number(chStr);
        const pitch = Number(pitchStr);
        const voice = getVoice(trackIdx, ch);
        if (trackName && !voice.name) voice.name = trackName;
        for (const startEv of stack) {
          voice.notes.push({
            pitch,
            startTick: startEv.tick,
            endTick: Math.max(startEv.tick + Math.round(ppq / 2), tick),
            vel: startEv.vel,
          });
        }
      }
      trackIdx++;
    }
    off = end;
  }

  const bpm = Math.max(30, Math.min(300, Math.round(60000000 / tempoUs)));
  const voices = Array.from(voiceMap.values()).filter((v) => v.notes.length > 0);
  return {
    format,
    ppq,
    bpm,
    meterNum,
    meterDen,
    keySf,
    keyMi,
    key: keyNameFromSfMi(keySf, keyMi),
    voices,
    skippedDrums,
  };
}

function midiPitchToAbc(pitch, useFlats) {
  const table = useFlats ? FLAT_NOTES : SHARP_NOTES;
  const pc = ((pitch % 12) + 12) % 12;
  const octave = Math.floor(pitch / 12) - 1; // MIDI 60 = C4
  const sym = table[pc];
  let acc = "";
  let letter = sym;
  if (sym.startsWith("^") || sym.startsWith("_")) {
    acc = sym[0];
    letter = sym.slice(1);
  }
  if (octave <= 4) {
    const commas = Math.max(0, 4 - octave);
    return acc + letter + ",".repeat(commas);
  }
  const apost = Math.max(0, octave - 5);
  return acc + letter.toLowerCase() + "'".repeat(apost);
}

function durSuffix(units) {
  const u = Math.max(1, Math.round(units));
  return u === 1 ? "" : String(u);
}

function voiceLabel(v, idx) {
  const nm = sanitizeVoiceName(v.name);
  if (nm) return nm;
  if (v.program >= 0 && v.program < 128) {
    return GM_FAMILIES[Math.floor(v.program / 8)] || `Voice ${idx + 1}`;
  }
  return `Voice ${idx + 1}`;
}

function encodeVoiceBars(voice, opts) {
  const { ppq, barUnits, maxBars, useFlats, maxChordNotes, trimTicks } = opts;
  const ticksPerUnit = ppq / 4; // L:1/16 => 1 unit = 1/4 quarter note
  const shift = Math.max(0, Number(trimTicks) || 0);

  // 按量化后的起拍格聚合音符
  const buckets = new Map();
  for (const n of voice.notes) {
    const startU = Math.max(0, Math.round((n.startTick - shift) / ticksPerUnit));
    const barIdx = Math.floor(startU / barUnits);
    if (barIdx >= maxBars) continue;
    const rawDurU = Math.max(1, Math.round((n.endTick - n.startTick) / ticksPerUnit));
    const durU = Math.min(rawDurU, barUnits * 2);
    if (!buckets.has(startU)) buckets.set(startU, []);
    buckets.get(startU).push({ pitch: n.pitch, durU });
  }

  const starts = Array.from(buckets.keys()).sort((a, b) => a - b);
  if (!starts.length) return { barsText: [], barsUsed: 0, noteCount: 0 };

  const lastStart = starts[starts.length - 1];
  const totalBars = Math.min(maxBars, Math.floor(lastStart / barUnits) + 1);

  const tokensByBar = Array.from({ length: totalBars }, () => []);
  let cursor = 0;
  let noteCount = 0;

  const pushSpan = (tok, fromU, lenU) => {
    let cur = fromU;
    let rem = lenU;
    while (rem > 0 && cur < totalBars * barUnits) {
      const b = Math.floor(cur / barUnits);
      const barEnd = (b + 1) * barUnits;
      const take = Math.min(rem, barEnd - cur);
      tokensByBar[b].push(`${tok}${durSuffix(take)}`);
      cur += take;
      rem -= take;
    }
  };

  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    if (s >= totalBars * barUnits) break;
    if (s > cursor) {
      pushSpan("z", cursor, s - cursor);
      cursor = s;
    }
    const rawGroup = buckets.get(s) || [];
    // 去重并按音高升序排列，限制单和弦最多 maxChordNotes 音
    const byPitch = new Map();
    for (const item of rawGroup) {
      const prev = byPitch.get(item.pitch);
      if (!prev || item.durU > prev) byPitch.set(item.pitch, item.durU);
    }
    const pitches = Array.from(byPitch.keys()).sort((a, b) => a - b);
    const picked = pitches.length > maxChordNotes
      ? [pitches[0], ...pitches.slice(pitches.length - (maxChordNotes - 1))]
      : pitches;
    if (!picked.length) continue;

    const nextStart = i + 1 < starts.length ? starts[i + 1] : totalBars * barUnits;
    const maxAllowed = Math.max(1, nextStart - s);
    const maxDur = Math.max(...picked.map((p) => byPitch.get(p) || 1));
    const evDur = Math.max(1, Math.min(maxDur, maxAllowed));

    const tok = picked.length === 1
      ? midiPitchToAbc(picked[0], useFlats)
      : "[" + picked.map((p) => midiPitchToAbc(p, useFlats)).join("") + "]";
    pushSpan(tok, s, evDur);
    noteCount += picked.length;
    cursor = s + evDur;
  }

  if (cursor < totalBars * barUnits) {
    pushSpan("z", cursor, totalBars * barUnits - cursor);
  }

  const barsText = tokensByBar.map((arr) => (arr.length ? arr.join(" ") : `z${barUnits}`));
  return { barsText, barsUsed: totalBars, noteCount };
}

/**
 * 将本地 .mid 文件转换为标准 ABC 文本。
 */
function midiFileToAbc(midiPath, opts) {
  const o = opts || {};
  const maxVoices = Math.max(1, Math.min(8, Number(o.maxVoices) || 4));
  const maxBars = Math.max(1, Math.min(256, Number(o.maxBars) || 64));
  const maxChars = Math.max(500, Number(o.maxChars) || 8000);
  const maxChordNotes = Math.max(1, Math.min(6, Number(o.maxChordNotes) || 4));

  const abs = path.resolve(String(midiPath || ""));
  if (!abs || !fs.existsSync(abs)) {
    throw new Error("midi_file_missing: " + abs);
  }
  const buf = fs.readFileSync(abs);
  const parsed = parseMidiBuffer(buf);
  const useFlats = parsed.keySf < 0;
  const barUnits = Math.max(4, Math.round((parsed.meterNum * 16) / parsed.meterDen));

  const ticksPerUnit = parsed.ppq / 4;
  const ticksPerBar = barUnits * ticksPerUnit;
  const withFirst = parsed.voices.map((v) => {
    const firstTick = v.notes.reduce((m, n) => Math.min(m, n.startTick), Infinity);
    const firstBar = Number.isFinite(firstTick) ? Math.floor(firstTick / ticksPerBar) : 0;
    return { voice: v, firstBar };
  });
  const globalMinBar = withFirst.length ? Math.min(...withFirst.map((x) => x.firstBar)) : 0;
  const trimTicks = globalMinBar > 0 ? globalMinBar * ticksPerBar : 0;

  // 主声部（音符数 >= 8）优先于零星点缀轨；组内按最早进入小节升序，再按音符数降序
  const sortedVoices = withFirst
    .slice()
    .sort((a, b) => {
      const aMaj = a.voice.notes.length >= 8 ? 0 : 1;
      const bMaj = b.voice.notes.length >= 8 ? 0 : 1;
      if (aMaj !== bMaj) return aMaj - bMaj;
      if (a.firstBar !== b.firstBar) return a.firstBar - b.firstBar;
      return b.voice.notes.length - a.voice.notes.length;
    })
    .slice(0, maxVoices)
    .map((x) => x.voice);

  const title = sanitizeVoiceName(path.basename(abs, path.extname(abs))) || "MIDI Import";
  const lines = [
    "X:1",
    `T:${title}`,
    `M:${parsed.meterNum}/${parsed.meterDen}`,
    "L:1/16",
    `Q:1/4=${parsed.bpm}`,
    `K:${parsed.key}`,
  ];

  let totalNotes = 0;
  let totalBars = 0;
  const encodedVoices = [];

  for (let i = 0; i < sortedVoices.length; i++) {
    const v = sortedVoices[i];
    const enc = encodeVoiceBars(v, {
      ppq: parsed.ppq,
      barUnits,
      maxBars,
      useFlats,
      maxChordNotes,
      trimTicks,
    });
    if (!enc.barsText.length) continue;
    totalNotes += enc.noteCount;
    totalBars = Math.max(totalBars, enc.barsUsed);
    encodedVoices.push({
      id: i + 1,
      name: voiceLabel(v, i),
      barsText: enc.barsText,
    });
  }

  for (const ev of encodedVoices) {
    lines.push(`V:${ev.id} name="${ev.name}"`);
  }

  // 均衡分配 maxChars 预算：短声部优先完整保留，长声部平分剩余字符预算，避免 V:1 挤空后续声部
  const header = lines.join("\n") + "\n";
  const budgetForSections = Math.max(200, maxChars - header.length);
  const fullChunks = encodedVoices.map((ev) => {
    const chunks = [];
    for (let b = 0; b < ev.barsText.length; b += 4) {
      chunks.push(ev.barsText.slice(b, b + 4).join(" | ") + " |");
    }
    const prefix = `V:${ev.id}\n`;
    const fullLen = prefix.length + chunks.reduce((s, c) => s + c.length + 1, 0);
    return { ev, prefix, chunks, fullLen, cap: fullLen };
  });

  const byLen = fullChunks.slice().sort((a, b) => a.fullLen - b.fullLen);
  let remaining = budgetForSections;
  for (let i = 0; i < byLen.length; i++) {
    const item = byLen[i];
    const leftCount = byLen.length - i;
    const fairShare = Math.floor(remaining / leftCount);
    const take = Math.min(item.fullLen, Math.max(item.prefix.length + 8, fairShare));
    item.cap = take;
    remaining -= take;
  }

  let abc = header;
  for (const item of fullChunks) {
    let section = item.prefix;
    for (const chunk of item.chunks) {
      if (section.length + chunk.length + 1 > item.cap) break;
      if (abc.length + section.length + chunk.length + 1 > maxChars) break;
      section += chunk + "\n";
    }
    if (section !== item.prefix) abc += section;
  }

  return {
    ok: true,
    abc: abc.trim(),
    bpm: parsed.bpm,
    meter: `${parsed.meterNum}/${parsed.meterDen}`,
    key: parsed.key,
    voices: encodedVoices.length,
    notes: totalNotes,
    bars: totalBars,
    skippedDrums: parsed.skippedDrums,
  };
}

function fileUrlOrPathToLocal(s) {
  const raw = String(s || "").trim();
  if (!raw) return "";
  if (/^file:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      let p = decodeURIComponent(u.pathname || "");
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
      return p;
    } catch {
      return raw.replace(/^file:\/\/+/i, "");
    }
  }
  return raw;
}

/**
 * 若输入是本地 .mid/.midi 路径（或 file:///...mid），自动转换为 ABC 文本；
 * 否则原样透传 ABC 文本。
 */
function resolveAbcInput(abcOrPath, opts) {
  const raw = String(abcOrPath || "").trim();
  if (!raw) return { abc: "", fromMidi: false };
  const candidate = fileUrlOrPathToLocal(raw);
  if (/\.(mid|midi)$/i.test(candidate) && fs.existsSync(candidate)) {
    const meta = midiFileToAbc(candidate, opts);
    return { abc: meta.abc, fromMidi: true, meta };
  }
  return { abc: raw, fromMidi: false };
}

module.exports = {
  parseMidiBuffer,
  midiFileToAbc,
  resolveAbcInput,
};
