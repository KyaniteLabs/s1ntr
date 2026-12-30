import fs from 'fs';
export const DOMAIN_TEMPLATES = {
  p5: (t) => `a p5.js generative sketch of ${t}`,
  glsl: (t) => `a GLSL fragment shader of ${t}`,
  three: (t) => `a Three.js 3D scene of ${t}`,
  hydra: (t) => `a Hydra live-coding visual of ${t}`,
  svg: (t) => `an SVG vector illustration of ${t}`,
  strudel: (t) => `a Strudel live-coding music pattern of ${t}`,
  tone: (t) => `a Tone.js generative audio piece of ${t}`,
  ascii: (t) => `ASCII art of ${t}`,
  kinetic: (t) => `kinetic typography animation of ${t}`,
  textgen: (t) => `concrete poetry about ${t}`,
};
export const TARGET_DOMAINS = Object.keys(DOMAIN_TEMPLATES);
export const MAX_PER_DOMAIN = 20;
export function readPerDomainCounts(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    const archives = data && typeof data.archives === 'object' && data.archives ? data.archives : {};
    const counts = {};
    for (const [domain, entries] of Object.entries(archives)) {
      const n = Array.isArray(entries) ? entries.length : 0;
      if (n === 0 && !TARGET_DOMAINS.includes(domain)) continue;
      counts[domain] = n;
    }
    return counts;
  } catch { return {}; }
}
export function readDomainArchives(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    return data && typeof data.archives === 'object' && data.archives ? data.archives : {};
  } catch { return {}; }
}
function normalizeArchives(input) {
  if (input == null || typeof input !== 'object') return {};
  if (input.archives && typeof input.archives === 'object') return input.archives;
  return input;
}
function domainEntries(map, domain) {
  const arr = map[domain];
  return Array.isArray(arr) ? arr : [];
}
const round3 = (n) => Math.round(n * 1000) / 1000;
export function diffArchiveAdmissions(beforeArchives, afterArchives) {
  const before = normalizeArchives(beforeArchives);
  const after = normalizeArchives(afterArchives);
  const domains = new Set([...Object.keys(before), ...Object.keys(after)]);
  const beforeIds = new Set();
  const afterIds = new Set();
  const floors = {};
  const tops = {};
  for (const domain of domains) {
    const beforeEntries = domainEntries(before, domain);
    const afterEntries = domainEntries(after, domain);
    for (const e of beforeEntries) {
      if (e && e.id) beforeIds.add(e.id);
    }
    for (const e of afterEntries) {
      if (e && e.id) afterIds.add(e.id);
    }
    if (afterEntries.length > 0) {
      const scores = afterEntries .map((e) => (e && typeof e.qualityScore === 'number' ? e.qualityScore : NaN)) .filter((s) => !Number.isNaN(s));
      if (scores.length > 0) {
        floors[domain] = round3(Math.min(...scores));
        tops[domain] = round3(Math.max(...scores));
      }
    }
  }
  const admittedIds = [];
  for (const id of afterIds) {
    if (!beforeIds.has(id)) admittedIds.push(id);
  }
  admittedIds.sort();
  return { admitted: admittedIds.length, admittedIds, floors, tops };
}
export function pickUnderfilledDomains(counts, domains = TARGET_DOMAINS, cap = MAX_PER_DOMAIN, n = 3, seed = 0, quality = {}) {
  const countOf = (d) => counts[d] ?? 0;
  const underCap = domains.filter((d) => countOf(d) < cap);
  const QUALITY_BAR = 0.9;
  const belowBar = domains.filter((d) => countOf(d) >= cap && quality[d] !== undefined && quality[d] < QUALITY_BAR,);
  const ranked = [
    ...underCap.slice().sort((a, b) => countOf(a) - countOf(b) || domains.indexOf(a) - domains.indexOf(b)),
    ...belowBar.slice().sort((a, b) => quality[a] - quality[b] || domains.indexOf(a) - domains.indexOf(b)),
  ];
  const pool = ranked.length > 0 ? ranked : domains .slice() .sort((a, b) => countOf(a) - countOf(b) || domains.indexOf(a) - domains.indexOf(b));
  if (pool.length === 0) return [];
  const offset = ((Math.trunc(seed) % pool.length) + pool.length) % pool.length;
  const rotated = pool.slice(offset).concat(pool.slice(0, offset));
  const picks = [];
  for (let i = 0; i < n; i++) picks.push(rotated[i % rotated.length]);
  return picks;
}
export function readPerDomainTopQuality(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    const archives = data && typeof data.archives === 'object' && data.archives ? data.archives : {};
    const quality = {};
    for (const [domain, entries] of Object.entries(archives)) {
      if (!Array.isArray(entries)) continue;
      const scores = entries .filter((e) => !(e && e.metadata && e.metadata.quarantinedAt)) .map((e) => (e && typeof e.qualityScore === 'number' ? e.qualityScore : 0)) .sort((a, b) => b - a)
        .slice(0, 2);
      if (scores.length > 0) quality[domain] = scores.reduce((s, v) => s + v, 0) / scores.length;
    }
    return quality;
  } catch { return {}; }
}
export function buildDomainPrompt(domain, theme) {
  const template = DOMAIN_TEMPLATES[domain];
  return template ? template(theme) : theme;
}
export const DESCRIPTOR_AXES = ['order-chaos', 'sparse-dense', 'symmetry-asymmetry', 'smooth-bursty', 'static-evolving', 'harmonic-dissonant',];
const AXIS_POLES = { 'order-chaos': ['orderly', 'chaotic'], 'sparse-dense': ['sparse', 'dense'], 'symmetry-asymmetry': ['symmetric', 'asymmetric'], 'smooth-bursty': ['smooth', 'bursty'], 'static-evolving': ['still', 'ever-evolving'], 'harmonic-dissonant': ['harmonic', 'dissonant'], };
export function dreamThemeFromTask(task, axes = DESCRIPTOR_AXES) {
  const descriptors = (task?.sources ?? []) .map((s) => s?.descriptor) .filter((d) => Array.isArray(d) && d.length > 0);
  if (descriptors.length === 0) return null;
  const polesFor = (d) => {
    const dims = Math.min(axes.length, d.length);
    const words = [];
    for (let i = 0; i < dims; i++) {
      const poles = AXIS_POLES[axes[i]];
      if (!poles) continue;
      if (d[i] <= 0.35) words.push(poles[0]);
      else if (d[i] >= 0.65) words.push(poles[1]);
    }
    return words;
  };
  const voices = descriptors.map((d) => polesFor(d).join(', ')).filter((v) => v.length > 0);
  const distinct = [...new Set(voices)];
  if (distinct.length >= 2) {
    const [a, b] = distinct.map((v) => v.split(', ').slice(0, 3).join(', '));
    return `${a} crossed with ${b} — one work fusing both lineage parents`;
  }
  return `${distinct[0] ?? 'balanced'} forms recombined from its own archive lineage`;
}
export const FAILURE_CLASSES = [ 'rate_limited', 'timeout', 'svg_no_raw', 'empty_after_strip', 'glsl_undefined_fn', 'brightness_dark', 'candidate_pool_empty', 'ambiguity_reject', 'validation_other', 'teaching_snapshot_missing', 'other', ];
export function classifyFailure(text) {
  const s = String(text ?? '');
  if (/429|rate.?limit|usage limit/i.test(s)) return 'rate_limited';
  if (/TIMEOUT|exceeded .*s and was killed|SIGTERM/i.test(s)) return 'timeout';
  if (s.includes('TEACHING_SNAPSHOT_MISSING:')) return 'teaching_snapshot_missing';
  if (/no valid SVG|raw <svg>|must be a raw <svg>/i.test(s)) return 'svg_no_raw';
  if (/empty after stripping/i.test(s)) return 'empty_after_strip';
  if (/Undefined function|must be defined before use/i.test(s)) return 'glsl_undefined_fn';
  if (/too dark for headless|brightness\(\) is too dark|is too dark/i.test(s)) return 'brightness_dark';
  if (/All generation candidates failed|Registered 0 static generators/i.test(s)) return 'candidate_pool_empty';
  if (/\[missing_context\]|\[ambiguity|Pronoun .* used without/i.test(s)) return 'ambiguity_reject';
  if (/validation failed|too short|no usable content|LLM returned empty code/i.test(s)) return 'validation_other';
  return 'other';
}
export function parseScoreLine(stdout) {
  const text = String(stdout ?? '');
  const lines = text.split('\n');
  const isReasonProvenance = (l) =>
    /🎯\s*Reason:\s*evaluation evidence degraded/i.test(l)
    || /Reason:\s*evaluation evidence degraded\s*\(/i.test(l);
  const scoreIndex = lines.findIndex((l) => /⭐\s*Quality score:/.test(l));
  const scoreLine = scoreIndex >= 0 ? lines[scoreIndex] : '';
  const scoreMatch = scoreLine.match(/Quality score:\s*([\d.]+)/);
  const score = scoreMatch ? parseFloat(scoreMatch[1]) : null;
  const sameLineDegraded = /\[degraded[:\]]|degraded \(no real score\)|unscored \(judge could not score\)/i.test(scoreLine);
  const sameLineFc = scoreLine.match(/failureClass=([a-z_]+)/i);
  const sameLineConf = scoreLine.match(/confidence=([\d.]+)/i);
  let reasonLine = '';
  let reasonCombined = null;
  if (!sameLineDegraded) {
    const reasonSearchSpace = scoreIndex >= 0 ? lines.slice(0, scoreIndex).reverse() : lines;
    reasonLine = reasonSearchSpace.find(isReasonProvenance) ?? '';
    reasonCombined = reasonLine.match(/\(([a-z_]+),\s*confidence\s*=?\s*([\d.]+)\)/i);
  }
  const degraded = sameLineDegraded || reasonLine.length > 0;
  const failureClass = sameLineFc ? sameLineFc[1] : (reasonCombined ? reasonCombined[1] : null);
  const confidence = sameLineConf ? parseFloat(sameLineConf[1]) : (reasonCombined ? parseFloat(reasonCombined[2]) : null);
  return { score, degraded, evalFailureClass: degraded ? failureClass : null, evalConfidence: degraded && Number.isFinite(confidence) ? confidence : null, };
}
export function buildGovernedGenerateArgs(prompt, domain, outDir) {
  const args = ['bin/sinter', 'generate', '--domain', domain];
  if (!['strudel', 'tone', 'textgen'].includes(domain)) { args.push('--teach', domain === 'kinetic' ? 'motion' : 'visual'); }
  return [...args, '-o', outDir, prompt];
}
export function resolveDreamQueuePath(env = process.env, home = env.HOME || '/tmp') {
  return env.SINTER_DREAM_QUEUE_PATH || `${home}/.sinter/dreams/queue.json`;
}
export function governedGeneratorEnv(domain, minimax) {
  return domain === 'three' ? { LIMINAL_GENERATOR_PROVIDER: 'minimax', LIMINAL_GENERATOR_BASE_URL: minimax.baseUrl, LIMINAL_GENERATOR_MODEL: minimax.model, } : {};
}
