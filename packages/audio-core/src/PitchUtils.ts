const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function frequencyToMidi(freq: number): number { return 69 + 12 * Math.log2(freq / 440); }
export function midiToFrequency(midi: number): number { return 440 * Math.pow(2, (midi - 69) / 12); }
export function frequencyToNoteName(freq: number): string {
  const midi = Math.round(frequencyToMidi(freq));
  const note = NOTE_NAMES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}
export function clampFrequency(freq: number): number { return Math.max(20, Math.min(8000, freq)); }
