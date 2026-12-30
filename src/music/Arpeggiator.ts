export type ArpMode = 'up' | 'down' | 'upDown' | 'downUp' | 'random';
export interface ArpParams { mode: ArpMode; octaveRange: number; notesPerBeat: number; baseNotes: number[]; }
export interface ArpNote { time: number; pitch: number; duration: number; velocity: number; }
function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
function validateParams(params: ArpParams): ArpParams {
  if (params.baseNotes.length === 0) { throw new Error('Arpeggiator requires at least one base note'); }
  return { mode: params.mode, octaveRange: clamp(params.octaveRange, 1, 4), notesPerBeat: clamp(params.notesPerBeat, 1, 16), baseNotes: params.baseNotes, };
}
function repeatToArray(arr: readonly number[], length: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < length; i++) { result.push(arr[i % arr.length]); }
  return result;
}
function buildCycle(notes: readonly number[], mode: ArpMode): number[] {
  switch (mode) {
    case 'up':
      return [...notes];
    case 'down':
      return [...notes].reverse();
    case 'upDown': {
      const ascending = [...notes];
      const descending = notes.slice(1, -1).reverse();
      return [...ascending, ...descending];
    }
    case 'downUp': {
      const descending = [...notes].reverse();
      const ascending = notes.slice(1, -1);
      return [...descending, ...ascending];
    }
    case 'random':
      return [];
    default:
      return [...notes];
  }
}
export function generateArpeggio(
  params: ArpParams, totalNotes: number, noteDuration: number,
): ArpNote[] {
  const { mode, baseNotes } = validateParams(params);
  if (totalNotes <= 0) { return []; }
  let pitches: number[];
  if (mode === 'random') {
    pitches = Array.from({ length: totalNotes }, () => { const index = Math.floor(Math.random() * baseNotes.length); return baseNotes[index]; });
  } else {
    const cycle = buildCycle(baseNotes, mode);
    pitches = repeatToArray(cycle, totalNotes);
  }
  const noteOutputDuration = noteDuration * 0.8;
  const velocity = 0.7;
  const notes: ArpNote[] = pitches.map((pitch, index) => ({ time: index * noteDuration, pitch, duration: noteOutputDuration, velocity, }));
  return notes;
}
