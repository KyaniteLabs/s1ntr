export class AnalysisRingBuffer {
  private readonly buffer: Float32Array;
  private readonly size: number;
  private writePos = 0;
  private sinceFrame = 0;
  constructor(size: number) {
    if (size <= 0 || !Number.isInteger(size)) {
      throw new Error(`AnalysisRingBuffer: size must be a positive integer (got ${size})`);
    }
    this.size = size;
    this.buffer = new Float32Array(size);
  }
  push(quantum: Float32Array): void {
    for (let i = 0; i < quantum.length; i++) {
      this.buffer[this.writePos] = quantum[i];
      this.writePos = (this.writePos + 1) % this.size;
      this.sinceFrame++;
    }
  }
  takeFrameIfReady(hop: number): Float32Array | null {
    if (hop <= 0) throw new Error(`AnalysisRingBuffer: hop must be positive (got ${hop})`);
    if (this.sinceFrame < hop) return null;
    this.sinceFrame -= hop;
    const frame = new Float32Array(this.size);
    for (let i = 0; i < this.size; i++) { frame[i] = this.buffer[(this.writePos + i) % this.size]; }
    return frame;
  }
}
