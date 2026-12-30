export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export type NoteName = (typeof NOTE_NAMES)[number];
export interface HSLColor { h: number; s: number; l: number; }
export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  blues: [0, 3, 5, 6, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
const HUE_PER_SEMITONE = 30;
export function frequencyToMidi(freq: number): number { return 69 + 12 * Math.log2(freq / 440); }
export function midiToPitchClass(midi: number): number { return ((Math.round(midi) % 12) + 12) % 12; }
export function pitchClassName(pitchClass: number): NoteName { return NOTE_NAMES[((pitchClass % 12) + 12) % 12]; }
export function pitchClassToHue(pitchClass: number): number { return ((pitchClass % 12) + 12) % 12 * HUE_PER_SEMITONE; }
export function quantizeToScale(frequency: number, scale: number[], root: number = 0): number {
  const midi = frequencyToMidi(frequency);
  const roundedMidi = Math.round(midi);
  const pitchClass = midiToPitchClass(roundedMidi);
  const relative = ((pitchClass - root) % 12 + 12) % 12;
  let bestDegree = scale[0];
  let bestDistance = Math.abs(relative - scale[0]);
  for (const degree of scale) {
    const dist = Math.min(Math.abs(relative - degree), 12 - Math.abs(relative - degree),);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestDegree = degree;
    }
  }
  const octave = Math.floor(roundedMidi / 12);
  return octave * 12 + ((bestDegree + root) % 12);
}
export function frequencyToColor(
  frequency: number, saturation: number = 0.8, lightness: number = 0.55,
): HSLColor {
  const midi = frequencyToMidi(frequency);
  const pitchClass = midiToPitchClass(midi);
  const hue = pitchClassToHue(pitchClass);
  return { h: hue, s: saturation, l: lightness };
}
export function frequencyToScaleColor(
  frequency: number, scale: string | number[] = 'pentatonic', root: number = 0, saturation: number = 0.8, lightness: number = 0.55,
): HSLColor {
  const intervals = typeof scale === 'string' ? (SCALES[scale] ?? SCALES.chromatic) : scale;
  const quantizedMidi = quantizeToScale(frequency, intervals, root);
  const pitchClass = midiToPitchClass(quantizedMidi);
  const hue = pitchClassToHue(pitchClass);
  return { h: hue, s: saturation, l: lightness };
}
export function scaleToPalette(
  scale: string | number[] = 'pentatonic', root: number = 0, saturation: number = 0.8, lightness: number = 0.55,
): HSLColor[] {
  const intervals = typeof scale === 'string' ? (SCALES[scale] ?? SCALES.chromatic) : scale;
  return intervals.map(interval => { const pitchClass = (interval + root) % 12; return { h: pitchClassToHue(pitchClass), s: saturation, l: lightness }; });
}
