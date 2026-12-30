const HEADER_INTS = 2;
const HEADER_BYTES = HEADER_INTS * Int32Array.BYTES_PER_ELEMENT;
export function sampleRingByteLength(capacity: number): number { return HEADER_BYTES + capacity * Float32Array.BYTES_PER_ELEMENT; }
export function createSampleRingViews(
  buffer: ArrayBufferLike, capacity: number,
): { control: Int32Array; ring: Float32Array } { return { control: new Int32Array(buffer, 0, HEADER_INTS), ring: new Float32Array(buffer, HEADER_BYTES, capacity), }; }
export function writeSamplesToRing(control: Int32Array, ring: Float32Array, samples: Float32Array): void {
  const cap = ring.length;
  let pos = Atomics.load(control, 0);
  let total = Atomics.load(control, 1);
  for (let i = 0; i < samples.length; i++) {
    ring[pos] = samples[i];
    pos += 1;
    if (pos >= cap) pos = 0;
    if (total < cap) total += 1;
  }
  Atomics.store(control, 1, total);
  Atomics.store(control, 0, pos);
}
export function readWindowFromRing(
  control: Int32Array, ring: Float32Array, windowSize: number, out: Float32Array,
): void {
  const cap = ring.length;
  const pos = Atomics.load(control, 0);
  const total = Atomics.load(control, 1);
  for (let i = 0; i < windowSize; i++) {
    const age = windowSize - i;
    if (age > total) {
      out[i] = 0;
      continue;
    }
    let idx = (pos - age) % cap;
    if (idx < 0) idx += cap;
    out[i] = ring[idx];
  }
}
