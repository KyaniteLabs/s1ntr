import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { relativeLuminance, DARK_LUMINANCE_THRESHOLD, BRIGHT_PIXEL_LUMINANCE } from './luminance.mjs';

const GLOOM_MAX_MEAN_LUMINANCE = 0.085;
const GLOOM_MIN_DARK_FRACTION = 0.85;
const GLOOM_MAX_BRIGHT_FRACTION = 0.005;
const SPARSE_DIM_MAX_MEAN_LUMINANCE = 0.035;
const SPARSE_DIM_MIN_DARK_FRACTION = 0.98;
const SPARSE_DIM_MAX_BRIGHT_FRACTION = 0.005;
const DARK_MEAN_LUMINANCE = 0.1;
const DARK_MIN_BRIGHT_FRACTION = 0.02;
const DARK_MAX_STD = 5;
const WASHOUT_MEAN_LUMINANCE = 0.8;
const WASHOUT_MAX_STD = 15;
const FOG_MIN_BRIGHT_FRACTION = 0.98;
const FOG_MAX_STD = 10;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeKey(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown';
}

function inferVerdict(entry) {
  if (typeof entry.verdict === 'string' && entry.verdict.trim()) {
    return entry.verdict.trim();
  }
  const { meanLuminance, darkFraction, brightFraction, brightnessStd } = entry;
  const std = isFiniteNumber(brightnessStd) ? brightnessStd : undefined;
  if (meanLuminance >= WASHOUT_MEAN_LUMINANCE && (std === undefined || std < WASHOUT_MAX_STD)) {
    return 'washout';
  }
  if (std !== undefined && brightFraction >= FOG_MIN_BRIGHT_FRACTION && std < FOG_MAX_STD) {
    return 'washout';
  }
  if (
    meanLuminance < SPARSE_DIM_MAX_MEAN_LUMINANCE
    && darkFraction > SPARSE_DIM_MIN_DARK_FRACTION
    && brightFraction < SPARSE_DIM_MAX_BRIGHT_FRACTION
  ) {
    return 'too-dark';
  }
  if (
    meanLuminance <= DARK_MEAN_LUMINANCE
    && brightFraction < DARK_MIN_BRIGHT_FRACTION
    && (std === undefined || std < DARK_MAX_STD)
  ) {
    return 'too-dark';
  }
  if (
    meanLuminance <= GLOOM_MAX_MEAN_LUMINANCE
    && darkFraction >= GLOOM_MIN_DARK_FRACTION
    && brightFraction < GLOOM_MAX_BRIGHT_FRACTION
  ) {
    return 'too-dark';
  }
  return 'ok';
}

function finalizeGroups(buckets) {
  const result = {};
  for (const key of Object.keys(buckets).sort()) {
    const b = buckets[key];
    result[key] = {
      count: b.count,
      tooDarkCount: b.tooDarkCount,
      tooDarkRate: b.count > 0 ? b.tooDarkCount / b.count : 0,
      avgMeanLuminance: b.count > 0 ? b.sumMeanLuminance / b.count : 0,
      avgDarkFraction: b.count > 0 ? b.sumDarkFraction / b.count : 0,
      avgBrightFraction: b.count > 0 ? b.sumBrightFraction / b.count : 0,
    };
  }
  return result;
}

function accumulate(buckets, key, entry, verdict) {
  let b = buckets[key];
  if (!b) {
    b = {
      count: 0,
      tooDarkCount: 0,
      sumMeanLuminance: 0,
      sumDarkFraction: 0,
      sumBrightFraction: 0,
    };
    buckets[key] = b;
  }
  b.count += 1;
  if (verdict === 'too-dark') b.tooDarkCount += 1;
  b.sumMeanLuminance += entry.meanLuminance;
  b.sumDarkFraction += entry.darkFraction;
  b.sumBrightFraction += entry.brightFraction;
}

export function summarizeDomainAndSeatLuminance(entries) {
  if (!Array.isArray(entries)) {
    return { total: 0, byDomain: {}, bySeat: {} };
  }
  const byDomain = {};
  const bySeat = {};
  let total = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    if (
      !isFiniteNumber(entry.meanLuminance)
      || !isFiniteNumber(entry.darkFraction)
      || !isFiniteNumber(entry.brightFraction)
    ) {
      continue;
    }
    const verdict = inferVerdict(entry);
    accumulate(byDomain, normalizeKey(entry.domain), entry, verdict);
    accumulate(bySeat, normalizeKey(entry.seat), entry, verdict);
    total += 1;
  }
  return {
    total,
    byDomain: finalizeGroups(byDomain),
    bySeat: finalizeGroups(bySeat),
  };
}

function collectPngFiles(dirPath) {
  const files = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectPngFiles(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) {
      files.push(full);
    }
  }
  return files.sort();
}

async function measurePngFile(filePath, sharpFn, rootDir, defaultSeat) {
  const decoded = await sharpFn(filePath).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width = 0, height = 0 } = decoded.info;
  const pixelCount = width * height;
  if (pixelCount <= 0 || decoded.data.length < pixelCount * 4) return null;
  let opaquePixels = 0;
  let lumSum = 0;
  let brightSum = 0;
  let brightSqSum = 0;
  let darkPixels = 0;
  let brightPixels = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    if ((decoded.data[idx + 3] ?? 255) <= 8) continue;
    const r = decoded.data[idx] ?? 0;
    const g = decoded.data[idx + 1] ?? 0;
    const b = decoded.data[idx + 2] ?? 0;
    const lum = relativeLuminance(r, g, b);
    const brightness = lum * 255;
    opaquePixels += 1;
    lumSum += lum;
    brightSum += brightness;
    brightSqSum += brightness * brightness;
    if (lum < DARK_LUMINANCE_THRESHOLD) darkPixels += 1;
    if (lum > BRIGHT_PIXEL_LUMINANCE) brightPixels += 1;
  }
  if (opaquePixels === 0) return null;
  const meanLuminance = lumSum / opaquePixels;
  const meanBright = brightSum / opaquePixels;
  const brightnessStd = Math.sqrt(Math.max(0, brightSqSum / opaquePixels - meanBright * meanBright));
  const darkFraction = darkPixels / opaquePixels;
  const brightFraction = brightPixels / opaquePixels;
  const rel = path.relative(rootDir, filePath);
  const parts = rel.split(path.sep);
  const domain = parts.length > 1 ? parts[0] : path.basename(filePath, path.extname(filePath)).split(/[_-]/)[0];
  const entry = {
    file: rel,
    domain: normalizeKey(domain),
    seat: normalizeKey(defaultSeat),
    meanLuminance,
    darkFraction,
    brightFraction,
    brightnessStd,
  };
  entry.verdict = inferVerdict(entry);
  return entry;
}

function loadEntriesFromFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  if (filePath.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.entries)) return parsed.entries;
    return [];
  }
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function printTable(title, groups) {
  console.log(`\n${title}:`);
  const keys = Object.keys(groups);
  if (keys.length === 0) {
    console.log('  (none)');
    return;
  }
  console.log(`  ${'key'.padEnd(20)} ${'n'.padStart(4)} ${'meanLum'.padStart(9)} ${'darkF'.padStart(7)} ${'brightF'.padStart(8)} ${'tooDark'.padStart(9)}`);
  for (const key of keys) {
    const g = groups[key];
    console.log(
      `  ${key.padEnd(20)} ${String(g.count).padStart(4)} ${g.avgMeanLuminance.toFixed(4).padStart(9)} ${g.avgDarkFraction.toFixed(3).padStart(7)} ${g.avgBrightFraction.toFixed(4).padStart(8)} ${(g.tooDarkRate * 100).toFixed(1).padStart(8)}%`,
    );
  }
}

async function runCli(argv) {
  const asJson = argv.includes('--json');
  const seatIdx = argv.indexOf('--seat');
  const defaultSeat = seatIdx >= 0 && argv[seatIdx + 1] && !argv[seatIdx + 1].startsWith('--') ? argv[seatIdx + 1] : 'unknown';
  const inputIdx = argv.indexOf('--input');
  const dirIdx = argv.indexOf('--dir');
  let target = inputIdx >= 0 ? argv[inputIdx + 1] : dirIdx >= 0 ? argv[dirIdx + 1] : undefined;
  if (!target) {
    const valueIndices = new Set([seatIdx, inputIdx, dirIdx].filter((i) => i >= 0).map((i) => i + 1));
    target = argv.find((arg, idx) => !arg.startsWith('--') && !valueIndices.has(idx));
  }
  if (!target || !fs.existsSync(target)) {
    console.error('Usage: node scripts/quality/measure-domain-luminance.mjs <file.jsonl|file.json|png-dir> [--seat <name>] [--json]');
    process.exit(1);
  }
  const stat = fs.statSync(target);
  let entries = [];
  if (stat.isDirectory()) {
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default ?? sharpMod;
    const files = collectPngFiles(target);
    for (const file of files) {
      const measured = await measurePngFile(file, sharpFn, target, defaultSeat);
      if (measured) entries.push(measured);
    }
  } else {
    entries = loadEntriesFromFile(target);
  }
  const summary = summarizeDomainAndSeatLuminance(entries);
  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`Luminance summary (${summary.total} entries)`);
  printTable('By domain', summary.byDomain);
  printTable('By seat', summary.bySeat);
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath);
  }
})();
if (isEntrypoint) {
  await runCli(process.argv.slice(2));
}
