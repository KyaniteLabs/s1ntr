export const NOTES: readonly string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const SCALE_INTERVALS: Record<string, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
} as const;
export const EXTENDED_SCALE_INTERVALS: Record<string, readonly number[]> = {
  ...SCALE_INTERVALS,
  lydianDominant: [0, 2, 4, 6, 7, 9, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  hirajoshi: [0, 2, 3, 7, 8],
} as const;
const STRUDEL_SCALE_NAMES: Readonly<Record<string, string>> = {
  harmonicMinor: 'harmonic:minor',
  melodicMinor: 'melodic:minor',
  pentatonicMajor: 'major:pentatonic',
  pentatonicMinor: 'minor:pentatonic',
  lydianDominant: 'lydian:dominant',
  wholeTone: 'whole:tone',
};
export function toStrudelScaleName(scale: string): string {
  const trimmed = String(scale ?? '').trim();
  return STRUDEL_SCALE_NAMES[trimmed] ?? trimmed.toLowerCase().replace(/\s+/g, ':');
}
export const CHORD_INTERVALS: Record<string, readonly number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  diminished: [0, 3, 6],
  augmented: [0, 4, 8],
  major7: [0, 4, 7, 11],
  minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10],
} as const;
export const EXTENDED_CHORD_INTERVALS: Record<string, readonly number[]> = {
  ...CHORD_INTERVALS,
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  add9: [0, 4, 7, 14],
  min9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  halfDiminished7: [0, 3, 6, 10],
} as const;
const DEGREE_QUALITIES: readonly string[] = ['major', 'minor', 'minor', 'major', 'major', 'minor', 'diminished'] as const;
const PROGRESSION_DEGREES: Record<string, readonly number[]> = {
  'I-IV-V-I': [0, 3, 4, 0],
  'I-V-vi-IV': [0, 4, 5, 3],
  'ii-V-I': [1, 4, 0],
  'I-vi-IV-V': [0, 5, 3, 4],
  'I-IV-I-V': [0, 3, 0, 4],
} as const;
export interface RomanChordSpec {
  readonly semitone: number;
  readonly type: string;
}
const ROMAN_BASE_SEMITONES: Readonly<Record<string, number>> = {
  i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11,
};
export function parseRomanNumeralToken(token: string): RomanChordSpec {
  const m = token.trim().match(/^([b#]?)(VII|III|VI|IV|II|V|I|vii|iii|vi|iv|ii|v|i)(°|dim|aug|\+|sus2|sus4|maj7|m7|7|add9|maj9|min9)?$/);
  if (!m) throw new Error(`Unknown roman numeral token: "${token}"`);
  const accidental = m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0;
  const numeral = m[2]!;
  const suffix = m[3] ?? '';
  const base = ROMAN_BASE_SEMITONES[numeral.toLowerCase()];
  if (base === undefined) throw new Error(`Unknown roman numeral: "${numeral}"`);
  const semitone = ((base + accidental) % 12 + 12) % 12;
  const isUpper = numeral === numeral.toUpperCase();
  let type = isUpper ? 'major' : 'minor';
  if (suffix === '°' || suffix === 'dim') type = 'diminished';
  else if (suffix === 'aug' || suffix === '+') type = 'augmented';
  else if (suffix === 'maj7') type = 'major7';
  else if (suffix === 'm7') type = 'minor7';
  else if (suffix === '7') type = isUpper ? 'dominant7' : 'minor7';
  else if (suffix === 'sus2' || suffix === 'sus4' || suffix === 'add9' || suffix === 'maj9' || suffix === 'min9') type = suffix;
  return { semitone, type };
}
export const EXTENDED_PROGRESSIONS: Record<string, readonly string[]> = {
  'I-IV-V-I': ['I', 'IV', 'V', 'I'],
  'I-V-vi-IV': ['I', 'V', 'vi', 'IV'],
  'ii-V-I': ['ii', 'V', 'I'],
  'I-vi-IV-V': ['I', 'vi', 'IV', 'V'],
  'I-IV-I-V': ['I', 'IV', 'I', 'V'],
  'i-bVII-bVI-V': ['i', 'bVII', 'bVI', 'V'],
  'i-iv-VII-III': ['i', 'iv', 'bVII', 'bIII'],
  'I-bVII-IV-I': ['I', 'bVII', 'IV', 'I'],
  'ii-V-I-vi': ['ii', 'V', 'I', 'vi'],
  'i-VI-III-VII': ['i', 'bVI', 'bIII', 'bVII'],
  'I-iii-vi-IV': ['I', 'iii', 'vi', 'IV'],
  'i-iv-V7-i': ['i', 'iv', 'V7', 'i'],
  'I-II-IV-I': ['I', 'II', 'IV', 'I'],
  'i-bII-i-V': ['i', 'bII', 'i', 'V'],
  'I-bIII-IV-I': ['I', 'bIII', 'IV', 'I'],
  'i-sus4-bVII-iv': ['i', 'ivsus4', 'bVII', 'iv'],
} as const;
export const CHORD_PROGRESSIONS: readonly string[] = Object.keys(PROGRESSION_DEGREES);
export function noteToIndex(note: string): number {
  const flatToSharp: Record<string, string> = { Db: 'C#', Eb: 'D#', Fb: 'E', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B' };
  const normalised = Object.hasOwn(flatToSharp, note) ? flatToSharp[note]! : note;
  const idx = NOTES.indexOf(normalised);
  if (idx === -1) throw new Error(`Unknown note name: "${note}"`);
  return idx;
}
export function noteToMidi(note: string, octave: number): number { return noteToIndex(note) + (octave + 1) * 12; }
export function midiToNote(midi: number): { note: string; octave: number } {
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return { note: NOTES[noteIndex], octave };
}
export function getScaleNotes(root: string, scale: string, startOctave: number, endOctave: number): number[] {
  const intervals = Object.hasOwn(EXTENDED_SCALE_INTERVALS, scale) ? EXTENDED_SCALE_INTERVALS[scale] : undefined;
  if (!intervals) throw new Error(`Unknown scale type: "${scale}"`);
  const rootIndex = noteToIndex(root);
  const notes: number[] = [];
  for (let octave = startOctave; octave <= endOctave; octave++) {
    const base = rootIndex + (octave + 1) * 12;
    for (const interval of intervals) {
      const midi = base + interval;
      if (midi >= 0 && midi <= 127) notes.push(midi);
    }
  }
  return notes.sort((a, b) => a - b);
}
export function quantizeToScale(midi: number, root: string, scale: string, scaleNotes?: number[]): number {
  if (scale === 'chromatic') return midi;
  const notes = scaleNotes ?? expandScaleFullRange(root, scale);
  if (notes.includes(midi)) return midi;
  let best = notes[0];
  let bestDist = Math.abs(midi - best);
  for (let i = 1; i < notes.length; i++) {
    const dist = Math.abs(midi - notes[i]);
    if (dist < bestDist) { bestDist = dist; best = notes[i]; }
  }
  return best;
}
function expandScaleFullRange(root: string, scale: string): number[] {
  const intervals = Object.hasOwn(EXTENDED_SCALE_INTERVALS, scale) ? EXTENDED_SCALE_INTERVALS[scale] : undefined;
  if (!intervals) throw new Error(`Unknown scale type: "${scale}"`);
  const rootIndex = noteToIndex(root);
  const notes: number[] = [];
  for (let midi = 0; midi <= 127; midi++) {
    const semitonesFromRoot = ((midi - rootIndex) % 12 + 12) % 12;
    if ((intervals as readonly number[]).includes(semitonesFromRoot)) notes.push(midi);
  }
  return notes;
}
export function getChordNotes(root: string, type: string, octave: number = 4): number[] {
  const intervals = Object.hasOwn(CHORD_INTERVALS, type) ? CHORD_INTERVALS[type] : undefined;
  if (!intervals) throw new Error(`Unknown chord type: "${type}"`);
  const rootMidi = noteToMidi(root, octave);
  return intervals.map((interval: number) => rootMidi + interval);
}
export function getExtendedChordNotes(root: string, type: string, octave: number = 4): number[] {
  const intervals = Object.hasOwn(EXTENDED_CHORD_INTERVALS, type) ? EXTENDED_CHORD_INTERVALS[type] : undefined;
  if (!intervals) throw new Error(`Unknown chord type: "${type}"`);
  const rootMidi = noteToMidi(root, octave);
  return intervals.map((interval: number) => rootMidi + interval);
}
function degreeToChord(key: string, degree: number): { root: string; type: string } {
  const keyIndex = noteToIndex(key);
  const semitones = SCALE_INTERVALS.major[degree]!;
  return { root: NOTES[(keyIndex + semitones) % 12]!, type: DEGREE_QUALITIES[degree]! };
}
function romanToChord(key: string, token: string): { root: string; type: string } {
  const keyIndex = noteToIndex(key);
  const cleaned = token === 'ivsus4' ? 'IVsus4' : token;
  const spec = parseRomanNumeralToken(cleaned);
  return { root: NOTES[(keyIndex + spec.semitone) % 12]!, type: spec.type };
}
export function generateProgression(
  key: string, name: string, beatsPerChord: number = 4,
): Array<{ root: string; type: string; duration: number }> {
  const degrees = Object.hasOwn(PROGRESSION_DEGREES, name) ? PROGRESSION_DEGREES[name] : undefined;
  if (!degrees) {
    throw new Error(`Unknown progression: "${name}". Available: ${CHORD_PROGRESSIONS.join(', ')}`);
  }
  return degrees.map((degree: number) => ({ ...degreeToChord(key, degree), duration: beatsPerChord }));
}
export function generateExtendedProgression(
  key: string, name: string, beatsPerChord: number = 4,
): Array<{ root: string; type: string; duration: number }> {
  const tokens = Object.hasOwn(EXTENDED_PROGRESSIONS, name) ? EXTENDED_PROGRESSIONS[name] : undefined;
  if (!tokens) {
    throw new Error(`Unknown extended progression: "${name}". Available: ${Object.keys(EXTENDED_PROGRESSIONS).join(', ')}`);
  }
  return tokens.map((token: string) => ({ ...romanToChord(key, token), duration: beatsPerChord }));
}
export interface ParametricMusicPlan {
  readonly bpm: number;
  readonly cpm: number;
  readonly key: string;
  readonly scale: string;
  readonly progression: string;
  readonly chords: Array<{ root: string; type: string; duration: number }>;
  readonly euclidean: { readonly steps: number; readonly pulses: number; readonly rotation: number };
  readonly density: number;
  readonly textureHint: string;
  readonly harmonics: readonly number[];
}
function hashMusicBrief(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function deriveParametricMusicPlan(prompt: string, bpmOverride?: number): ParametricMusicPlan {
  const text = String(prompt ?? '');
  const lower = text.toLowerCase();
  const h = hashMusicBrief(lower || 'music');
  const explicitBpm = text.match(/\b(\d{2,3})\s*bpm\b/i);
  const bpm = bpmOverride && Number.isFinite(bpmOverride)
    ? Math.max(48, Math.min(200, Math.round(bpmOverride)))
    : explicitBpm
      ? Math.max(48, Math.min(200, Number(explicitBpm[1])))
      : /(ambient|drone|lullaby|meditat|slow|nocturne|glacial)/.test(lower)
        ? 62 + (h % 24)
        : /(rave|techno|dnb|drum and bass|fast|urgent|punk|sprint)/.test(lower)
          ? 132 + (h % 36)
          : /(jazz|swing|bossa|lo-?fi|downtempo|dub)/.test(lower)
            ? 84 + (h % 26)
            : 96 + (h % 28);
  const scale = /(phrygian|desert|flamenco|tension)/.test(lower) ? 'phrygian'
    : /(lydian\s+dominant|overtone|bartok)/.test(lower) ? 'lydianDominant'
      : /(whole\s*-?tone|impression)/.test(lower) ? 'wholeTone'
        : /(hirajoshi|koto|shamisen)/.test(lower) ? 'hirajoshi'
          : /(lydian|dream|wonder|float|cosmos|space)/.test(lower) ? 'lydian'
            : /(dorian|jazz|funk|cool|noir|rain)/.test(lower) ? 'dorian'
              : /(blues|gritty|vintage)/.test(lower) ? 'blues'
                : /(dark|minor|melanchol|storm|gloom|sorrow)/.test(lower) ? 'minor'
                  : /(bright|joy|major|sun|meadow|playful)/.test(lower) ? 'major'
                    : Object.keys(SCALE_INTERVALS).slice(0, 10)[(h >>> 3) % 10]!;
  const key = NOTES[(h >>> 7) % NOTES.length]!;
  const extKeys = Object.keys(EXTENDED_PROGRESSIONS);
  const progression = extKeys[(h >>> 11) % extKeys.length]!;
  const steps = /(polyrhythm|triple|waltz|12\/8)/.test(lower) ? 12 : /(house|techno|funk|syncopat|16)/.test(lower) ? 16 : 8;
  const pulses = steps === 16 ? 5 + ((h >>> 15) % 4) : steps === 12 ? 5 + ((h >>> 15) % 3) : 3 + ((h >>> 15) % 3);
  const rotation = (h >>> 18) % steps;
  const density = /(sparse|minimal|quiet|whisper|roomy)/.test(lower) ? 0.3
    : /(dense|busy|chaotic|maximal|wall of sound)/.test(lower) ? 0.85
      : Number((0.45 + ((h >>> 20) % 30) / 100).toFixed(2));
  const textureHint = /(bell|glass|crystal|ice|chime)/.test(lower)
    ? 'crystalline FM bells with dry initial transient and short decay'
    : /(pad|wash|ambient|drone|nebula)/.test(lower)
      ? 'evolving warm pad phrases with silence rests between cadences'
      : /(glitch|percuss|drum|beat|industrial)/.test(lower)
        ? 'tight Euclidean percussion with dynamic micro-accents and open rests'
        : /(lo-?fi|tape|vinyl|warm|retro)/.test(lower)
          ? 'tape-warmed detuned keys with gentle swing and dry kick pocket'
          : `${scale} interplay at ${bpm} BPM with ${progression} movement`;
  const harmonics = /(bright|bell|brass|acid|saw)/.test(lower)
    ? [1, 0.72, 0.48, 0.32, 0.2]
    : /(warm|pad|soft|flute|sub)/.test(lower)
      ? [1, 0.28, 0.1, 0.04]
      : [1, 0.45, 0.22, 0.12];
  return {
    bpm,
    cpm: Number((bpm / 4).toFixed(2)),
    key,
    scale,
    progression,
    chords: EXTENDED_PROGRESSIONS[progression]!.map((token: string) => ({ ...romanToChord(key, token), duration: 4 })),
    euclidean: { steps, pulses, rotation },
    density,
    textureHint,
    harmonics,
  };
}
