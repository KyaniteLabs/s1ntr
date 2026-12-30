export interface AudioMeasurements {
  readonly silentShare: number;
  readonly loudnessDb: number;
  readonly noisiness: number | null;
  readonly midBandShare?: number | null;
  readonly spectralChange?: number | null;
  readonly envelopeCv?: number | null;
  readonly highShrillShare?: number | null;
  readonly longestSilentGapShare?: number;
  readonly durationSeconds?: number;
}
const WINDOW = 2048;
const HOP = 512;
const SILENT_DB = -50;
const MIN_SPECTRAL_HZ = 20;
const MID_BAND_LO_HZ = 200;
const MID_BAND_HI_HZ = 4000;
const SHRILL_HI_HZ = 4500;
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
export function measureAudio(samples: Float32Array, sampleRate = 44_100): AudioMeasurements | null {
  if (samples.length < WINDOW) return null;
  const sr = sampleRate > 0 ? sampleRate : 44_100;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (Number.isFinite(a) && a > peak) peak = a;
  }
  const normScale = peak > 1e-4 ? 1 / peak : 1;
  const hann = new Float64Array(WINDOW);
  for (let i = 0; i < WINDOW; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1));
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  const bins = WINDOW / 2 + 1;
  const binHz = sr / WINDOW;
  const minBin = Math.max(1, Math.floor(MIN_SPECTRAL_HZ / binHz));
  const midLoBin = Math.max(minBin, Math.floor(MID_BAND_LO_HZ / binHz));
  const midHiBin = Math.min(bins - 1, Math.ceil(MID_BAND_HI_HZ / binHz));
  const shrillBin = Math.min(bins - 1, Math.ceil(SHRILL_HI_HZ / binHz));
  const loudDb: number[] = [];
  const flatness: number[] = [];
  const midMagShares: number[] = [];
  const shrillPowShares: number[] = [];
  const activeRms: number[] = [];
  const specLoBin = midLoBin;
  const specHiBin = Math.min(bins - 1, Math.max(specLoBin + 16, midHiBin));
  const SPEC_BINS = specHiBin - specLoBin + 1;
  const blockTargetFrames = Math.max(1, Math.round((1.0 * sr) / HOP));
  const blocks: Float64Array[] = [];
  let curBlock = new Float64Array(SPEC_BINS);
  let curBlockCount = 0;
  let frames = 0;
  let seenFirstActive = false;
  let curInternalSilentRun = 0;
  let maxInternalSilentRun = 0;
  for (let start = 0; start + WINDOW <= samples.length; start += HOP) {
    frames++;
    let rawSumSquares = 0;
    for (let i = 0; i < WINDOW; i++) {
      const s = Number.isFinite(samples[start + i]) ? samples[start + i] : 0;
      const wv = s * hann[i];
      rawSumSquares += wv * wv;
      re[i] = wv * normScale;
      im[i] = 0;
    }
    const rms = Math.sqrt(rawSumSquares / WINDOW);
    const db = 20 * Math.log10(rms + 1e-9);
    if (db < SILENT_DB) {
      if (seenFirstActive) curInternalSilentRun++;
      continue;
    }
    if (seenFirstActive && curInternalSilentRun > maxInternalSilentRun) { maxInternalSilentRun = curInternalSilentRun; }
    seenFirstActive = true;
    curInternalSilentRun = 0;
    loudDb.push(db);
    activeRms.push(rms * normScale);
    fft(re, im);
    let logSum = 0;
    let magSum = 0;
    let totalBandMag = 0;
    let midBandMag = 0;
    let totalPow = 0;
    let shrillPow = 0;
    for (let k = 0; k < bins; k++) {
      const magnitude = Math.hypot(re[k], im[k]) + 1e-9;
      logSum += Math.log(magnitude);
      magSum += magnitude;
      if (k >= minBin) {
        totalBandMag += magnitude;
        if (k >= midLoBin && k <= midHiBin) midBandMag += magnitude;
        const pow = magnitude * magnitude;
        totalPow += pow;
        if (k >= shrillBin) shrillPow += pow;
      }
      if (k >= specLoBin && k <= specHiBin) { curBlock[k - specLoBin] += magnitude; }
    }
    flatness.push(Math.exp(logSum / bins) / (magSum / bins));
    if (totalBandMag > 1e-12) midMagShares.push(midBandMag / totalBandMag);
    if (totalPow > 1e-12) shrillPowShares.push(shrillPow / totalPow);
    curBlockCount++;
    if (curBlockCount >= blockTargetFrames) {
      let bSum = 0;
      for (let b = 0; b < SPEC_BINS; b++) bSum += curBlock[b];
      if (bSum > 1e-9) {
        for (let b = 0; b < SPEC_BINS; b++) curBlock[b] /= bSum;
        blocks.push(curBlock);
      }
      curBlock = new Float64Array(SPEC_BINS);
      curBlockCount = 0;
    }
  }
  if (curBlockCount >= Math.max(1, Math.floor(blockTargetFrames / 2))) {
    let bSum = 0;
    for (let b = 0; b < SPEC_BINS; b++) bSum += curBlock[b];
    if (bSum > 1e-9) {
      for (let b = 0; b < SPEC_BINS; b++) curBlock[b] /= bSum;
      blocks.push(curBlock);
    }
  }
  let spectralChange: number | null = null;
  if (blocks.length >= 2) {
    const meanSpec = new Float64Array(SPEC_BINS);
    for (const blk of blocks) {
      for (let b = 0; b < SPEC_BINS; b++) meanSpec[b] += blk[b] / blocks.length;
    }
    let sumDiv = 0;
    for (const blk of blocks) {
      let l1 = 0;
      for (let b = 0; b < SPEC_BINS; b++) l1 += Math.abs(blk[b] - meanSpec[b]);
      sumDiv += 0.5 * l1;
    }
    spectralChange = Math.round((sumDiv / blocks.length) * 1000) / 1000;
  }
  let envelopeCv: number | null = null;
  if (activeRms.length >= 4) {
    let mean = 0;
    for (const r of activeRms) mean += r;
    mean /= activeRms.length;
    if (mean > 1e-9) {
      let varSum = 0;
      for (const r of activeRms) varSum += (r - mean) * (r - mean);
      envelopeCv = Math.round((Math.sqrt(varSum / activeRms.length) / mean) * 1000) / 1000;
    }
  }
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    silentShare: round2(1 - loudDb.length / frames),
    loudnessDb: loudDb.length ? Math.round(median(loudDb) * 10) / 10 : -99,
    noisiness: flatness.length ? round2(median(flatness)) : null,
    midBandShare: midMagShares.length ? round2(median(midMagShares)) : null,
    spectralChange,
    envelopeCv,
    highShrillShare: shrillPowShares.length ? round2(median(shrillPowShares)) : null,
    longestSilentGapShare: round2(maxInternalSilentRun / Math.max(1, frames)),
    durationSeconds: round2(samples.length / sr),
  };
}
export function audioFloorFailure(measured: AudioMeasurements | null | undefined): string | null {
  if (!measured) return null;
  if (measured.silentShare > 0.8) return `silent ${Math.round(measured.silentShare * 100)}% of the time`;
  if (measured.noisiness !== null && measured.noisiness > 0.6) return `noise-like (noisiness ${measured.noisiness})`;
  if (
    measured.highShrillShare !== null && measured.highShrillShare !== undefined && measured.highShrillShare > 0.72 &&
    (measured.noisiness === null || measured.noisiness < 0.55)
  ) {
    return `piercing high-frequency whine (${Math.round(measured.highShrillShare * 100)}% above 4.5 kHz)`;
  }
  if (measured.midBandShare !== null && measured.midBandShare !== undefined && measured.midBandShare < 0.04) {
    return `sub-only or inaudible on phone speakers (mid-band ${Math.round(measured.midBandShare * 100)}%)`;
  }
  if ((measured.durationSeconds ?? 0) >= 4) {
    if (measured.longestSilentGapShare !== undefined && measured.longestSilentGapShare > 0.55) {
      return `long silence gap (${Math.round(measured.longestSilentGapShare * 100)}% of clip)`;
    }
    const isSpectrallyStatic = measured.spectralChange !== null && measured.spectralChange !== undefined && measured.spectralChange < 0.035;
    const isEnvelopeFlat = measured.envelopeCv === null || measured.envelopeCv === undefined || measured.envelopeCv < 0.08;
    if (isSpectrallyStatic && isEnvelopeFlat) {
      return `static drone (spectral change ${measured.spectralChange})`;
    }
  }
  return null;
}
