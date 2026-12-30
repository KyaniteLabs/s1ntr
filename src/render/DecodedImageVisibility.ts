import { createHash } from 'node:crypto';
import { BRIGHT_LUMINANCE_THRESHOLD, CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD, DARK_LUMINANCE_THRESHOLD, luminanceFromRgb8, } from './LuminanceVerdict.js';
export interface DecodedImagePixels { width: number; height: number; data: Uint8Array; }
export interface PixelVisibilityAnalysis {
  hasVisibleContent: boolean;
  reason?: string;
  width: number;
  height: number;
  sampledPixels: number;
  opaquePixels: number;
  visibleRatio: number;
  uniqueColors: number;
  brightnessStd: number;
  meanLuminance: number;
  brightFraction: number;
  darkFraction: number;
  clippedHighlightFraction: number;
  clippedBoundsFill?: number;
}
type SharpPipeline = {
  ensureAlpha(): SharpPipeline;
  raw(): SharpPipeline;
  toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width?: number; height?: number; channels?: number; }; }>;
};
type SharpFactory = (input: Buffer | Uint8Array) => SharpPipeline;
let sharpFactoryPromise: Promise<SharpFactory | null> | null = null;
async function getSharpFactory(): Promise<SharpFactory | null> {
  if (!sharpFactoryPromise) {
    sharpFactoryPromise = import('sharp')
      .then((mod) => {
        const candidate = (mod as { default?: unknown }).default ?? mod;
        if (typeof candidate === 'function') return candidate as SharpFactory;
        sharpFactoryPromise = null;
        return null;
      })
      .catch(() => {
        sharpFactoryPromise = null;
        return null;
      });
  }
  return sharpFactoryPromise;
}
const MAX_DECODED_CACHE_ENTRIES = 12;
const MAX_DECODED_CACHE_BYTES = 24 * 1024 * 1024;
interface DecodedCacheEntry {
  decoded: Promise<DecodedImagePixels>;
  bytes: number;
  visibility?: PixelVisibilityAnalysis;
}
const decodedImageCache = new Map<string, DecodedCacheEntry>();
const cacheEntryByPromise = new WeakMap<Promise<DecodedImagePixels>, DecodedCacheEntry>();
let decodedImageCacheBytes = 0;
function touchDecodedCache(key: string, entry: DecodedCacheEntry): void {
  decodedImageCache.delete(key);
  decodedImageCache.set(key, entry);
}
function evictDecodedCache(): void {
  while (decodedImageCache.size > MAX_DECODED_CACHE_ENTRIES || decodedImageCacheBytes > MAX_DECODED_CACHE_BYTES) {
    const oldestKey = decodedImageCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = decodedImageCache.get(oldestKey);
    decodedImageCache.delete(oldestKey);
    if (oldest) decodedImageCacheBytes -= oldest.bytes;
  }
}
function cloneDecodedPixels(pixels: DecodedImagePixels): DecodedImagePixels {
  return Object.freeze({ width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) });
}
function publicDecodedPromise(entry: DecodedCacheEntry): Promise<DecodedImagePixels> {
  const promise = entry.decoded.then(cloneDecodedPixels);
  cacheEntryByPromise.set(promise, entry);
  return promise;
}
function getOrDecodeEntry(buffer: Buffer): DecodedCacheEntry {
  const snapshot = Buffer.from(buffer);
  const key = createHash('sha256').update(snapshot).digest('hex');
  const existing = decodedImageCache.get(key);
  if (existing) {
    touchDecodedCache(key, existing);
    return existing;
  }
  const entry: DecodedCacheEntry = { decoded: Promise.resolve({ width: 0, height: 0, data: new Uint8Array(0) }), bytes: 0 };
  const promise = (async (): Promise<DecodedImagePixels> => {
    const sharp = await getSharpFactory();
    if (!sharp) { throw new Error('sharp decoder unavailable'); }
    const decoded = await sharp(snapshot).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const width = decoded.info.width ?? 0;
    const height = decoded.info.height ?? 0;
    if (width <= 0 || height <= 0 || decoded.data.length === 0) { throw new Error('decoded image data unavailable'); }
    const result: DecodedImagePixels = Object.freeze({ width, height, data: decoded.data });
    if (decodedImageCache.get(key) === entry) {
      entry.bytes = decoded.data.length;
      decodedImageCacheBytes += entry.bytes;
      evictDecodedCache();
    }
    return result;
  })();
  entry.decoded = promise;
  cacheEntryByPromise.set(promise, entry);
  decodedImageCache.set(key, entry);
  evictDecodedCache();
  promise.catch(() => {
    if (decodedImageCache.get(key) === entry) {
      decodedImageCache.delete(key);
      decodedImageCacheBytes -= entry.bytes;
    }
  });
  return entry;
}
export function decodeImagePixels(buffer: Buffer): Promise<DecodedImagePixels> {
  return publicDecodedPromise(getOrDecodeEntry(buffer));
}
export async function analyzeScreenshotBuffer(buffer: Buffer): Promise<PixelVisibilityAnalysis> {
  try {
    const entry = getOrDecodeEntry(buffer);
    if (entry.visibility) return { ...entry.visibility };
    const decoded = await entry.decoded;
    const visibility = analyzeDecodedPixels(decoded);
    entry.visibility = visibility;
    return { ...visibility };
  } catch (error) {
    return emptyAnalysis(`decoded image data unavailable: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
export async function analyzeScreenshotBase64(dataBase64: string | undefined): Promise<PixelVisibilityAnalysis> {
  if (!dataBase64 || !dataBase64.trim()) { return emptyAnalysis('screenshot image data is missing'); }
  return analyzeScreenshotBuffer(Buffer.from(dataBase64, 'base64'));
}
export function decodeScreenshotFrame(dataBase64: string): Promise<DecodedImagePixels> { return publicDecodedPromise(getOrDecodeEntry(Buffer.from(dataBase64, 'base64'))); }
export async function analyzeDecodedScreenshot(
  decoded: Promise<DecodedImagePixels>, dataBase64: string | undefined,
): Promise<PixelVisibilityAnalysis> {
  void decoded.catch(() => undefined);
  if (!dataBase64 || !dataBase64.trim()) { return emptyAnalysis('screenshot image data is missing'); }
  try {
    const entry = cacheEntryByPromise.get(decoded);
    if (entry?.visibility) return { ...entry.visibility };
    const pixels = await (entry ? entry.decoded : decoded);
    const visibility = analyzeDecodedPixels(pixels);
    if (entry) entry.visibility = visibility;
    return { ...visibility };
  } catch (error) {
    return emptyAnalysis(`decoded image data unavailable: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
const COLOR_TABLE_SIZE = 32_768;
const COLOR_TABLE_MASK = COLOR_TABLE_SIZE - 1;
const EMPTY_COLOR = 0xffffffff;
const colorTable = new Uint32Array(COLOR_TABLE_SIZE).fill(EMPTY_COLOR);
const touchedColorSlots = new Uint16Array(COLOR_TABLE_SIZE);
export function analyzeDecodedPixels(decoded: DecodedImagePixels): PixelVisibilityAnalysis {
  const pixelCount = decoded.width * decoded.height;
  if (pixelCount <= 0 || decoded.data.length < pixelCount * 4) { return emptyAnalysis('decoded image data unavailable', decoded.width, decoded.height); }
  const maxSamples = 10_000;
  const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / maxSamples) * (decoded.width / decoded.height))));
  const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / maxSamples) * (decoded.height / decoded.width))));
  let uniqueColors = 0;
  let overflowColors: Set<number> | null = null;
  let sampledPixels = 0;
  let opaquePixels = 0;
  let brightnessSum = 0;
  let brightnessSumSq = 0;
  let luminanceSum = 0;
  let brightPixels = 0;
  let darkPixels = 0;
  let clippedHighlightPixels = 0;
  let clipMinX = Infinity;
  let clipMaxX = -1;
  let clipMinY = Infinity;
  let clipMaxY = -1;
  let hasDistinctHues = false;
  let refHue: number | null = null;
  for (let py = 0; py < decoded.height; py += strideY) {
    const rowOffset = py * decoded.width;
    for (let px = 0; px < decoded.width; px += strideX) {
      const idx = (rowOffset + px) * 4;
      sampledPixels++;
      const alpha = decoded.data[idx + 3] ?? 255;
      if (alpha <= 8) { continue; }
      opaquePixels++;
      const r = decoded.data[idx] ?? 0;
      const g = decoded.data[idx + 1] ?? 0;
      const b = decoded.data[idx + 2] ?? 0;
      const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
      const luminance = luminanceFromRgb8(r, g, b);
      brightnessSum += brightness;
      brightnessSumSq += brightness * brightness;
      luminanceSum += luminance;
      if (luminance > BRIGHT_LUMINANCE_THRESHOLD) brightPixels++;
      if (luminance < DARK_LUMINANCE_THRESHOLD) darkPixels++;
      if (luminance >= CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD) {
        clippedHighlightPixels++;
        if (px < clipMinX) clipMinX = px;
        if (px > clipMaxX) clipMaxX = px;
        if (py < clipMinY) clipMinY = py;
        if (py > clipMaxY) clipMaxY = py;
      }
      if (!hasDistinctHues) {
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const d = mx - mn;
        if (d > 24) {
          const hue = ((mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60);
          if (refHue === null) refHue = hue;
          else {
            const diff = Math.abs(hue - refHue);
            if (Math.min(diff, 360 - diff) >= 25) hasDistinctHues = true;
          }
        }
      }
      const packed = (r << 16) | (g << 8) | b;
      if (overflowColors) {
        overflowColors.add(packed);
      } else {
        let slot = ((packed * 2654435761) >>> 17) & COLOR_TABLE_MASK;
        for (;;) {
          const existing = colorTable[slot]!;
          if (existing === packed) break;
          if (existing === EMPTY_COLOR) {
            if (uniqueColors >= 24_000) {
              overflowColors = new Set<number>();
              for (let k = 0; k < uniqueColors; k += 1) overflowColors.add(colorTable[touchedColorSlots[k]!]!);
              overflowColors.add(packed);
              break;
            }
            colorTable[slot] = packed;
            touchedColorSlots[uniqueColors] = slot;
            uniqueColors += 1;
            break;
          }
          slot = (slot + 1) & COLOR_TABLE_MASK;
        }
      }
    }
  }
  const colorCount = overflowColors ? overflowColors.size : uniqueColors;
  for (let k = 0; k < uniqueColors; k += 1) colorTable[touchedColorSlots[k]!] = EMPTY_COLOR;
  const visibleRatio = sampledPixels > 0 ? opaquePixels / sampledPixels : 0;
  const brightnessMean = opaquePixels > 0 ? brightnessSum / opaquePixels : 0;
  const brightnessVariance = opaquePixels > 0 ? Math.max(0, brightnessSumSq / opaquePixels - brightnessMean * brightnessMean) : 0;
  const brightnessStd = Math.sqrt(brightnessVariance);
  const meanLuminance = opaquePixels > 0 ? luminanceSum / opaquePixels : 0;
  const brightFraction = opaquePixels > 0 ? brightPixels / opaquePixels : 0;
  const darkFraction = opaquePixels > 0 ? darkPixels / opaquePixels : 0;
  const clippedHighlightFraction = opaquePixels > 0 ? clippedHighlightPixels / opaquePixels : 0;
  const clipBoundsArea = clipMaxX >= 0 ? (clipMaxX - clipMinX + strideX) * (clipMaxY - clipMinY + strideY) : 0;
  const clippedBoundsFill = clipBoundsArea > 0 ? Math.min(1, (clippedHighlightPixels * strideX * strideY) / clipBoundsArea) : undefined;
  if (opaquePixels === 0 || visibleRatio < 0.01) {
    return {
      ...baseAnalysis(decoded.width, decoded.height, sampledPixels, opaquePixels, visibleRatio, colorCount, brightnessStd, meanLuminance, brightFraction, darkFraction, clippedHighlightFraction),
      clippedBoundsFill,
      hasVisibleContent: false,
      reason: 'decoded screenshot is transparent',
    };
  }
  if (colorCount <= 1 || (brightnessStd < 0.5 && !hasDistinctHues)) {
    return {
      ...baseAnalysis(decoded.width, decoded.height, sampledPixels, opaquePixels, visibleRatio, colorCount, brightnessStd, meanLuminance, brightFraction, darkFraction, clippedHighlightFraction),
      clippedBoundsFill,
      hasVisibleContent: false,
      reason: 'decoded screenshot is blank or solid',
    };
  }
  return {
    ...baseAnalysis(decoded.width, decoded.height, sampledPixels, opaquePixels, visibleRatio, colorCount, brightnessStd, meanLuminance, brightFraction, darkFraction, clippedHighlightFraction),
      clippedBoundsFill,
    hasVisibleContent: true,
  };
}
function emptyAnalysis(reason: string, width = 0, height = 0): PixelVisibilityAnalysis {
  return {
    hasVisibleContent: false,
    reason,
    width,
    height,
    sampledPixels: 0,
    opaquePixels: 0,
    visibleRatio: 0,
    uniqueColors: 0,
    brightnessStd: 0,
    meanLuminance: 0,
    brightFraction: 0,
    darkFraction: 0,
    clippedHighlightFraction: 0,
  };
}
function baseAnalysis(
  width: number,
  height: number,
  sampledPixels: number,
  opaquePixels: number,
  visibleRatio: number,
  uniqueColors: number,
  brightnessStd: number,
  meanLuminance: number,
  brightFraction: number,
  darkFraction: number,
  clippedHighlightFraction: number,
): Omit<PixelVisibilityAnalysis, 'hasVisibleContent' | 'reason'> {
  return { width, height, sampledPixels, opaquePixels, visibleRatio, uniqueColors, brightnessStd, meanLuminance, brightFraction, darkFraction, clippedHighlightFraction, };
}
