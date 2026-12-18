export function wav(samples: Float32Array, rate: number): Buffer {
  if (samples.length === 0) throw new Error("empty audio");
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) {
    throw new RangeError("sampleRate must be an integer from 8000 to 192000");
  }
  let peak = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new RangeError("nonfinite sample");
    const amplitude = Math.abs(sample);
    if (amplitude > peak) peak = amplitude;
  }
  if (peak < 1 / 32768) throw new Error("silent or inaudible audio");
  const dataSize = samples.length * 2;
  const out = Buffer.alloc(44 + dataSize);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + dataSize, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(dataSize, 40);
  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    const pcm = Math.round(clamped * (clamped < 0 ? 32768 : 32767));
    out.writeInt16LE(pcm, offset);
    offset += 2;
  }
  return out;
}