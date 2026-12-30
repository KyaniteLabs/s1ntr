export type EuclideanPattern = number[];
export interface NoteSequenceOptions { pitch?: number; stepDuration?: number; noteDuration?: number; velocity?: number; }
export interface NoteEvent { time: number; pitch: number; duration: number; velocity: number; }
export interface NoteSequence { notes: NoteEvent[]; duration: number; }
export function generateEuclideanPattern(steps: number, pulses: number): EuclideanPattern {
  if (!Number.isInteger(steps) || steps < 1) {
    throw new RangeError(`steps must be a positive integer, got ${steps}`);
  }
  if (!Number.isInteger(pulses) || pulses < 0) {
    throw new RangeError(`pulses must be a non-negative integer, got ${pulses}`);
  }
  if (pulses > steps) {
    throw new RangeError(`pulses (${pulses}) must not exceed steps (${steps})`);
  }
  if (pulses === 0) { return new Array<number>(steps).fill(0); }
  if (pulses === steps) { return new Array<number>(steps).fill(1); }
  const groups: number[][] = [];
  for (let i = 0; i < pulses; i++) { groups.push([1]); }
  for (let i = 0; i < steps - pulses; i++) { groups.push([0]); }
  let remainderHeadCount = pulses;
  let remainderTailCount = steps - pulses;
  while (remainderTailCount > 1) {
    const mergeCount = Math.min(remainderHeadCount, remainderTailCount);
    for (let i = 0; i < mergeCount; i++) {
      const headIdx = remainderHeadCount - 1 - i;
      const tailIdx = remainderHeadCount + remainderTailCount - 1 - i;
      groups[headIdx] = [...groups[headIdx], ...groups[tailIdx]];
    }
    if (remainderHeadCount >= remainderTailCount) {
      remainderHeadCount = remainderTailCount;
      remainderTailCount = remainderHeadCount - remainderTailCount;
    } else { remainderTailCount = remainderTailCount - remainderHeadCount; }
  }
  const flat: number[] = groups.flat();
  return flat.slice(0, steps);
}
export function rotatePattern(pattern: EuclideanPattern, rotation: number): EuclideanPattern {
  if (pattern.length === 0) { return []; }
  const len = pattern.length;
  const offset = ((rotation % len) + len) % len;
  if (offset === 0) { return [...pattern]; }
  const tail = pattern.slice(len - offset);
  const head = pattern.slice(0, len - offset);
  return [...tail, ...head];
}
export function euclideanToNoteSequence(
  pattern: EuclideanPattern, options: NoteSequenceOptions = {},
): NoteSequence {
  const { pitch = 60, stepDuration = 0.25, noteDuration = stepDuration * 0.8, velocity = 100, } = options;
  const totalDuration = pattern.length * stepDuration;
  const notes: NoteEvent[] = [];
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === 1) { notes.push({ time: i * stepDuration, pitch, duration: noteDuration, velocity, }); }
  }
  return { notes, duration: totalDuration };
}
