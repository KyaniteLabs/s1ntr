// Domain-targeting helpers for the self-improvement cycle.
//
// Why this exists: the cycle used to fire abstract creative themes whose domain
// detection (`detectPromptDomain`) returns null, so EVERY `--learn` output was
// archived under the single fallback domain ('p5'). The per-domain QualityArchive
// therefore never diversified — glsl/three/tone/etc. stayed empty and the archive
// plateaued. These helpers pick the least-populated domains and phrase each prompt
// so detection routes the generation to the intended domain, letting the archive
// accumulate across all domains instead of one.
//
// Pure module (no top-level side effects) so it is safe to import from tests.

import fs from 'fs';
import path from 'node:path';

// Prompt templates verified to route to the named domain via detectPromptDomain
// (see the routing check in the PR description). Keep the domain keyword explicit.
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
  html: (t) => `an interactive HTML page interpreting ${t}`,
  dataviz: (t) => `a D3 data visualization using labeled, explicitly synthetic observations of ${t}`,
  blender: (t) => `a Blender still life in bpy, lit and framed to evoke ${t}`,
  nbe: (t) => `a Neural Bloom Engine fluid light simulation of ${t}`,
  custom: (t) => `invent a medium with its own interactive rules for ${t}`,
  textgen: (t) => `concrete poetry about ${t}`,
};

export const TARGET_DOMAINS = Object.keys(DOMAIN_TEMPLATES);

// Mirror of QualityArchive.DEFAULT_MAX_EXAMPLES — a domain already at the cap
// cannot grow, so generating for it would not accumulate.
export const MAX_PER_DOMAIN = 20;

// Read each archive once per snapshot. The governed writer stores accepted
// work in the project SeedArchive. Legacy QualityArchive entries remain useful
// for targeting. Neither source grants admission to a training dataset.
export function readCycleArchive(legacyFile, seedDir) {
  const archives = Object.create(null);
  const seen = new Set();
  const add = (rawDomain, entry) => {
    const domain = ['shader', 'fragment', 'webgl'].includes(rawDomain) ? 'glsl' : rawDomain;
    if (!domain || !entry || !Number.isFinite(entry.qualityScore) || entry.qualityScore < 0 || entry.qualityScore > 1) {
      throw new Error('Invalid archive score or domain for ' + rawDomain);
    }
    if (entry.metadata?.quarantinedAt) return;
    if (entry.id && seen.has(entry.id)) return;
    if (entry.id) seen.add(entry.id);
    (archives[domain] ??= []).push(entry);
  };
  let legacy;
  try { legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot read quality archive ' + legacyFile, { cause: error });
  }
  if (legacy !== undefined) {
    if (!legacy?.archives || typeof legacy.archives !== 'object' || Array.isArray(legacy.archives)) {
      throw new Error('Invalid quality archive ' + legacyFile);
    }
    for (const [domain, entries] of Object.entries(legacy.archives)) {
      if (!Array.isArray(entries)) throw new Error('Invalid archive entries for ' + domain);
      for (const entry of entries) add(domain, entry);
    }
  }
  let names = [];
  try { names = fs.readdirSync(seedDir); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(seedDir, name);
    let seed;
    try { seed = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { throw new Error('Cannot read project seed ' + file, { cause: error }); }
    if (seed?.kind !== 'accepted-piece') continue;
    if (typeof seed.domain !== 'string') throw new Error('Invalid accepted piece ' + file);
    add(seed.domain, { id: 'seed/' + name, qualityScore: seed.score });
  }
  const counts = {}, quality = {};
  let total = 0;
  for (const [domain, entries] of Object.entries(archives)) {
    counts[domain] = entries.length;
    total += entries.length;
    let best = -1, second = -1;
    for (const { qualityScore: score } of entries) {
      if (score > best) { second = best; best = score; }
      else if (score > second) second = score;
    }
    quality[domain] = second < 0 ? best : (best + second) / 2;
  }
  return { archives, counts, total, quality };
}

/** Read per-domain entry counts from a QualityArchive JSON file. Missing/corrupt → {}. */
export function readPerDomainCounts(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    const archives = data && typeof data.archives === 'object' && data.archives ? data.archives : {};
    const counts = {};
    for (const [domain, entries] of Object.entries(archives)) {
      const n = Array.isArray(entries) ? entries.length : 0;
      // Quarantine phantom domains: a domain the loop neither targets nor has
      // ever populated (e.g. the historical `music` key — no generator, stuck at
      // 0 forever) is noise that clutters every ledger line. Tracked domains
      // (even at 0) and any non-empty domain are always kept.
      if (n === 0 && !TARGET_DOMAINS.includes(domain)) continue;
      counts[domain] = n;
    }
    return counts;
  } catch {
    return {};
  }
}

/** Read the per-domain archives map from a QualityArchive JSON file.
 *  Missing/corrupt → {}. Returns the raw `archives` object. */
export function readDomainArchives(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    return data && typeof data.archives === 'object' && data.archives ? data.archives : {};
  } catch {
    return {};
  }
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

/**
 * Diff two per-domain archive maps (or full QualityArchive file objects) to
 * compute how many entries were admitted by the cycle, their ids, and the
 * post-cycle per-domain score floors/ceilings. Pure function: safe to call from
 * tests without touching the real archive file.
 */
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
      const scores = afterEntries
        .map((e) => (e && typeof e.qualityScore === 'number' ? e.qualityScore : NaN))
        .filter((s) => !Number.isNaN(s));
      if (scores.length > 0) {
        floors[domain] = round3(scores.reduce((a, b) => Math.min(a, b)));
        tops[domain] = round3(scores.reduce((a, b) => Math.max(a, b)));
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

/**
 * Pick `n` domains to generate for this cycle from those below the cap (a full domain
 * can't accumulate), ordered emptiest-first with a domains-list tiebreak.
 *
 * `seed` rotates the start of the under-cap pool. Without rotation the picker would
 * deterministically target the same strictly-emptiest domains every cycle — and if some
 * of those never accumulate (e.g. a domain whose generator doesn't archive), the loop
 * fixates on them forever and nets Δ0, never touching archivable domains that still have
 * room. A per-cycle seed spreads coverage across ALL under-cap domains so the fillable
 * ones make progress. seed=0 preserves the deterministic emptiest-first order.
 */
export function pickUnderfilledDomains(counts, domains = TARGET_DOMAINS, cap = MAX_PER_DOMAIN, n = 3, seed = 0, quality = {}) {
  const countOf = (d) => counts[d] ?? 0;
  const underCap = domains.filter((d) => countOf(d) < cap);
  // Quality-aware targeting (all-domains-at-A): a capped domain whose archive
  // top is still below the A-bar stays targetable so the displacement ratchet
  // can keep lifting it — count-only targeting starves capped-but-mediocre
  // domains of all generation pressure. quality[d] = top-quality signal
  // (e.g. mean of the domain's top-2 archive scores); omit to keep the old
  // count-only behavior.
  const QUALITY_BAR = 0.9;
  const belowBar = domains.filter(
    (d) => countOf(d) >= cap && quality[d] !== undefined && quality[d] < QUALITY_BAR,
  );
  const ranked = [
    ...underCap.slice().sort((a, b) => countOf(a) - countOf(b) || domains.indexOf(a) - domains.indexOf(b)),
    ...belowBar.slice().sort((a, b) => quality[a] - quality[b] || domains.indexOf(a) - domains.indexOf(b)),
  ];
  const pool = ranked.length > 0
    ? ranked
    : domains
      .slice()
      .sort((a, b) => countOf(a) - countOf(b) || domains.indexOf(a) - domains.indexOf(b));
  if (pool.length === 0) return [];
  const offset = ((Math.trunc(seed) % pool.length) + pool.length) % pool.length;
  const rotated = pool.slice(offset).concat(pool.slice(0, offset));
  const picks = [];
  for (let i = 0; i < n; i++) picks.push(rotated[i % rotated.length]);
  return picks;
}

/** Read per-domain top-quality signal (mean of the top-2 non-quarantined
 *  scores) from a QualityArchive JSON file. Missing/corrupt → {}. Feeds the
 *  quality-aware arm of pickUnderfilledDomains. */
export function readPerDomainTopQuality(archivePath) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
    const archives = data && typeof data.archives === 'object' && data.archives ? data.archives : {};
    const quality = {};
    for (const [domain, entries] of Object.entries(archives)) {
      if (!Array.isArray(entries)) continue;
      const scores = entries
        .filter((e) => !(e && e.metadata && e.metadata.quarantinedAt))
        .map((e) => (e && typeof e.qualityScore === 'number' ? e.qualityScore : 0))
        .sort((a, b) => b - a)
        .slice(0, 2);
      if (scores.length > 0) quality[domain] = scores.reduce((s, v) => s + v, 0) / scores.length;
    }
    return quality;
  } catch {
    return {};
  }
}

/** Build a domain-routed prompt for a theme. Unknown domain → the raw theme. */
export function buildDomainPrompt(domain, theme) {
  const template = DOMAIN_TEMPLATES[domain];
  return template ? template(theme) : theme;
}

// Mirror of the descriptor axes used by the garden commands (bin/sinter) and
// EmergenceHooks — keep in sync if the axis list ever changes.
export const DESCRIPTOR_AXES = [
  'order-chaos',
  'sparse-dense',
  'symmetry-asymmetry',
  'smooth-bursty',
  'static-evolving',
  'harmonic-dissonant',
];

const AXIS_POLES = {
  'order-chaos': ['orderly', 'chaotic'],
  'sparse-dense': ['sparse', 'dense'],
  'symmetry-asymmetry': ['symmetric', 'asymmetric'],
  'smooth-bursty': ['smooth', 'bursty'],
  'static-evolving': ['still', 'ever-evolving'],
  'harmonic-dissonant': ['harmonic', 'dissonant'],
};

/**
 * Turn a persisted dream task (sources carry descriptor vectors on the garden
 * axes) into a generation theme: name each parent's OWN decisive poles
 * (≤0.35 → first pole, ≥0.65 → second pole) and cross distinct parents.
 * Averaging the parents annihilated the tension recombination exists for —
 * opposite poles cancel toward 0.5, and 41/50 queued dreams rendered the
 * identical "chaotic, sparse, asymmetric…" theme (FAB-022). This is how the
 * gardener's dream recombinations become real generation prompts in the
 * self-improve cycle. Returns null when the task has no usable descriptors.
 */
export function dreamThemeFromTask(task, axes = DESCRIPTOR_AXES) {
  const descriptors = (task?.sources ?? [])
    .map((s) => s?.descriptor)
    .filter((d) => Array.isArray(d) && d.length > 0);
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

// Map a generation-failure message (stderr/stdout tail or the cycle's `reason`
// string) to a stable failure CLASS so the loop can count *why* gens fail, not
// just how many. Order matters: most-specific signatures first. Used by the
// self-improve cycle (ledger `failureClasses`) and the reliability probe so both
// speak one vocabulary. Add a class here when a new recurring signature appears.
export const FAILURE_CLASSES = [
  'rate_limited',
  'timeout',
  'svg_no_raw',
  'empty_after_strip',
  'glsl_undefined_fn',
  'brightness_dark',
  'candidate_pool_empty',
  'ambiguity_reject',
  'validation_other',
  'teaching_snapshot_missing',
  'other',
];

export function classifyFailure(text) {
  const s = String(text ?? '');
  if (/\b429\b|rate.?limit|usage limit/i.test(s)) return 'rate_limited';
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

/**
 * Parse the `⭐ Quality score: …` line bin/sinter prints into a structured record
 * so the ledger records WHETHER a score is a degraded evaluator-offline fallback
 * (and WHY), instead of storing every parsed number as if it were real fitness.
 *
 * ## Canonical machine contract (post-#240)
 *
 * Emitters MUST put provenance on the score line itself:
 *   `⭐ Quality score: degraded (no real score) (failureClass=infra, confidence=0.00)`
 * Legacy same-line suffix still accepted:
 *   `⭐ Quality score: 0.50 [degraded: …] (failureClass=infra, confidence=0.00)`
 *
 * Human `🎯 Reason:` prose is display-only. When the score line carries a
 * machine degraded marker (`[degraded` / `degraded (no real score)`), Reason
 * text is IGNORED for provenance so rewording the gate reason cannot change
 * ledger fields. Reason is only used as a legacy fallback when the score line
 * is bare/missing (partial emit / pre-#240 dual-path).
 *
 * Returns { score, degraded, evalFailureClass, evalConfidence }.
 */
export function parseScoreLine(stdout) {
  const text = String(stdout ?? '');
  const lines = text.split('\n');

  // Legacy Reason-line predicate — only for fallback when score-line lacks
  // machine provenance. New emitters must not rely on this phrase.
  const isReasonProvenance = (l) =>
    /🎯\s*Reason:\s*evaluation evidence degraded/i.test(l)
    || /Reason:\s*evaluation evidence degraded\s*\(/i.test(l);

  // Score line (always present when the run completed; absent on crash).
  // Anchored on the ⭐ glyph so a non-emoji "Quality score:" log/context line
  // cannot shadow the real score line bin/sinter emits.
  const scoreIndex = lines.findIndex((l) => /⭐\s*Quality score:/.test(l));
  const scoreLine = scoreIndex >= 0 ? lines[scoreIndex] : '';
  const scoreMatch = scoreLine.match(/Quality score:\s*(0(?:\.\d+)?|1(?:\.0+)?)(?=\s|$)/);
  const score = scoreMatch ? parseFloat(scoreMatch[1]) : null;

  // SOURCE A — canonical machine contract on the score line.
  const sameLineDegraded = /\[degraded[:\]]|degraded \(no real score\)|unscored \(judge could not score\)/i.test(scoreLine);
  const sameLineFc = scoreLine.match(/failureClass=([a-z_]+)/i);
  const sameLineConf = scoreLine.match(/confidence=([\d.]+)/i);

  // SOURCE B — legacy Reason-line fallback ONLY when the score line does not
  // already carry a machine degraded marker. Changing Reason wording while a
  // machine score-line is present must not alter ledger provenance.
  let reasonLine = '';
  let reasonCombined = null;
  if (!sameLineDegraded) {
    const reasonSearchSpace = scoreIndex >= 0
      ? lines.slice(0, scoreIndex).reverse()
      : lines;
    reasonLine = reasonSearchSpace.find(isReasonProvenance) ?? '';
    reasonCombined = reasonLine.match(/\(([a-z_]+),\s*confidence\s*=?\s*([\d.]+)\)/i);
  }

  const degraded = sameLineDegraded || reasonLine.length > 0;
  const failureClass = sameLineFc
    ? sameLineFc[1]
    : (reasonCombined ? reasonCombined[1] : null);
  const confidence = sameLineConf
    ? parseFloat(sameLineConf[1])
    : (reasonCombined ? parseFloat(reasonCombined[2]) : null);

  return {
    score,
    degraded,
    evalFailureClass: degraded ? failureClass : null,
    evalConfidence: degraded && Number.isFinite(confidence) ? confidence : null,
  };
}

/**
 * Governed Create takes no --learn/--intuition/--aesthetic/--provider/--model (they fail with GOVERNED_GENERATE_FLAGS_UNSUPPORTED),
 * so the cycle must call the governed surface with only supported arguments (F14).
 */
export function buildGovernedGenerateArgs(prompt, domain, outDir) {
  // Governed teaching has visual and motion scopes. Audio and text have no matching scope.
  const args = ['bin/sinter', 'generate', '--domain', domain];
  if (!['strudel', 'tone', 'textgen'].includes(domain)) {
    args.push('--teach', domain === 'kinetic' ? 'motion' : 'visual');
  }
  return [...args, '-o', outDir, prompt];
}

/** The dream queue root is shared with `sinter garden tend`: SINTER_DREAM_QUEUE_PATH wins, then the default (F14). */
export function resolveDreamQueuePath(env = process.env, home = env.HOME || '/tmp') {
  return env.SINTER_DREAM_QUEUE_PATH || `${home}/.sinter/dreams/queue.json`;
}

/** The generator-only override used by the former --provider/--model flags. */
export function governedGeneratorEnv(domain, minimax) {
  return domain === 'three' ? {
    LIMINAL_GENERATOR_PROVIDER: 'minimax',
    LIMINAL_GENERATOR_BASE_URL: minimax.baseUrl,
    LIMINAL_GENERATOR_MODEL: minimax.model,
  } : {};
}
