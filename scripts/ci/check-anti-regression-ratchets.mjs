#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { isMainModule } from '../lib/isMainModule.mjs';

const PROTECTED_SHA256 = Object.freeze({
  'src/creative-intelligence/CreativeIntelligence.ts': '21006b975b63c328474614ed374350a8c4c45c38b52400935bc7089976a53891',
  'src/core/renderedEvidenceScoring.ts': '7f639881c05fcbaef40728da483317cb11fedf5fa923e6f1f515e876646c6ccf',
  'gui/public/favicon.svg': 'cf2e0f4f502db7a76350d6e4ce381cc99eb92b327f58346312c43173a45faeab',
});

const INTRICACY_FLOORS = Object.freeze({
  cinema: 0.62,
  three: 0.52,
  p5: 0.50,
  shader: 0.48,
  glsl: 0.48,
  freeform: 0.48,
  custom: 0.48,
  kinetic: 0.46,
  html: 0.46,
  hydra: 0.45,
  svg: 0.42,
});

const MAX_TEST_QUALITY_BASELINE_LINES = 0;

const SLOP_BAN_TARGETS = Object.freeze([
  'src/llm/ParametricExemplarSynthesizer.ts',
  'vendor/sinter-kits/1.0.0/sinter-cinema.js',
  'vendor/sinter-kits/1.0.0/sinter-look.js',
  'vendor/sinter-kits/1.0.0/sinter-flow.js',
  'vendor/sinter-kits/1.0.0/sinter-music.js',
  'site/assets/tokens.css',
  'gui/index.html',
  'gui/src/gui/themeState.ts',
]);

const BANNED_SLOP_TOKENS = Object.freeze([
  'TorusKnotGeometry',
  'primitive_torus_add',
  '#b29cff',
  '#dcb9eb',
  '#12111a',
]);

const REQUIRED_CINEMA_EXPORTS = Object.freeze([
  'editorialGrid',
  'vernierDial',
  'architecturalRelief',
]);

const GLM54_REQUIRED_FILES = Object.freeze([
  'src/tui-bridge/ModelPickerCatalog.ts',
  'src/llm/CapabilityRegistry.ts',
  'src/llm/ModelTier.ts',
  'src/identity/GLMCodingPlanSeat.ts',
]);

const COVERAGE_FLOOR_SPECS = Object.freeze({
  FAST_CI_COVERAGE_FLOORS: Object.freeze({ statements: 84.2, branches: 76.2, functions: 88.4, lines: 86.0 }),
  PUBLIC_CI_COVERAGE_FLOORS: Object.freeze({ statements: 85.0, branches: 77.1, functions: 88.3, lines: 87.0 }),
  GLOBAL_THRESHOLDS: Object.freeze({ statements: 85, branches: 76.3, functions: 88.7, lines: 86.7 }),
});

const CI_GATE_FILES = Object.freeze([
  '.githooks/pre-commit',
  'scripts/ci/preflight.sh',
  '.forgejo/workflows/ci.yml',
  '.github/workflows/public-ci.yml',
]);

function checkMetricBlock(text, label, blockRegex, mins, violations) {
  const m = text.match(blockRegex);
  if (!m) {
    violations.push({ rule: 'coverage-floor-lock', file: 'vitest.config.ts', message: `Missing ${label} block in vitest.config.ts.` });
    return;
  }
  const body = m[1];
  for (const [metric, floor] of Object.entries(mins)) {
    const mm = body.match(new RegExp(`\\b${metric}\\s*:\\s*([0-9.]+)`));
    const val = mm ? Number(mm[1]) : NaN;
    if (!Number.isFinite(val) || val < floor) {
      violations.push({
        rule: 'coverage-floor-lock',
        file: 'vitest.config.ts',
        message: `${label}.${metric} (${Number.isFinite(val) ? val : 'missing'}) dropped below locked floor ${floor}.`,
      });
    }
  }
}

function collectBabelParserImporters(srcDir, root) {
  const hits = [];
  const pat = /(?:from\s+|require\s*\(\s*|import\s*\(\s*)['"]@babel\/parser['"]/;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') && pat.test(readFileSync(full, 'utf8'))) {
        hits.push(relative(root, full).replace(/\\/g, '/'));
      }
    }
  };
  walk(srcDir);
  return hits;
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function runAntiRegressionRatchets(rootDir = process.cwd(), env = process.env) {
  const root = resolve(rootDir);
  const violations = [];
  const allowProtectedEdit = env.SINTER_ALLOW_PROTECTED_EDIT === '1';

  // 1. Protected crown-jewel SHA-256 lock
  if (!allowProtectedEdit) {
    for (const [rel, expected] of Object.entries(PROTECTED_SHA256)) {
      const fp = join(root, rel);
      if (!existsSync(fp)) continue; // private-only paths (e.g. gui/public/favicon.svg) are absent in public snapshot
      const actual = sha256Hex(readFileSync(fp));
      if (actual !== expected) {
        violations.push({
          rule: 'protected-file-lock',
          file: rel,
          message: `SHA-256 mismatch for protected file ${rel} (${actual.slice(0, 12)} != ${expected.slice(0, 12)}). Restore it or set SINTER_ALLOW_PROTECTED_EDIT=1 with owner approval.`,
        });
      }
    }
  }

  // 2. Monotonic quality-floor lock
  const intricacyPath = join(root, 'src/core/IntricacyAnalysis.ts');
  if (existsSync(intricacyPath)) {
    const src = readFileSync(intricacyPath, 'utf8');
    const blockMatch = src.match(/const DOMAIN_THRESHOLDS[\s\S]*?Object\.freeze\(\{([\s\S]*?)\}\)/);
    if (!blockMatch) {
      violations.push({ rule: 'intricacy-floor-lock', file: 'src/core/IntricacyAnalysis.ts', message: 'Missing DOMAIN_THRESHOLDS table.' });
    } else {
      const body = blockMatch[1];
      for (const [domain, minFloor] of Object.entries(INTRICACY_FLOORS)) {
        const m = body.match(new RegExp(`\\b${domain}\\s*:\\s*([0-9.]+)`));
        const val = m ? Number(m[1]) : NaN;
        if (!Number.isFinite(val) || val < minFloor) {
          violations.push({
            rule: 'intricacy-floor-lock',
            file: 'src/core/IntricacyAnalysis.ts',
            message: `DOMAIN_THRESHOLDS.${domain} (${Number.isFinite(val) ? val : 'missing'}) dropped below ratchet floor ${minFloor}.`,
          });
        }
      }
    }
  } else {
    violations.push({ rule: 'intricacy-floor-lock', file: 'src/core/IntricacyAnalysis.ts', message: 'Required file missing.' });
  }

  const renderedIntricacyPath = join(root, 'src/render/RenderedIntricacy.ts');
  if (existsSync(renderedIntricacyPath)) {
    const src = readFileSync(renderedIntricacyPath, 'utf8');
    if (!/sharpnessRatio\s*<\s*0\.72/.test(src)) {
      violations.push({ rule: 'blur-guard-lock', file: 'src/render/RenderedIntricacy.ts', message: 'Blur detector (sharpnessRatio < 0.72) was removed or weakened.' });
    }
    if (!src.includes('uniformFlatBlocks')) {
      violations.push({ rule: 'flat-slab-guard-lock', file: 'src/render/RenderedIntricacy.ts', message: 'Flat-slab detector (uniformFlatBlocks) was removed.' });
    }
  } else {
    violations.push({ rule: 'blur-guard-lock', file: 'src/render/RenderedIntricacy.ts', message: 'Required file missing.' });
  }

  const baselinePath = join(root, 'scripts/testing/test-quality-baseline.txt');
  if (existsSync(baselinePath)) {
    const count = readFileSync(baselinePath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0 && !l.trim().startsWith('#')).length;
    if (count > MAX_TEST_QUALITY_BASELINE_LINES) {
      violations.push({
        rule: 'test-quality-baseline-ratchet',
        file: 'scripts/testing/test-quality-baseline.txt',
        message: `Baseline grew to ${count} entries (max ${MAX_TEST_QUALITY_BASELINE_LINES}). Fix weak assertions instead of adding baseline waivers.`,
      });
    }
  }

  // 3. Vendor kit integrity & anti-slop ban lock
  const manifestPath = join(root, 'vendor/manifest.json');
  if (existsSync(manifestPath)) {
    let manifest;
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
    catch (err) {
      violations.push({ rule: 'vendor-manifest-integrity', file: 'vendor/manifest.json', message: `Invalid JSON: ${err.message}` });
    }
    for (const asset of manifest?.assets ?? []) {
      if (asset.dir || !asset.file) continue;
      const fp = join(root, 'vendor', asset.file);
      if (!existsSync(fp)) {
        // Optional runtime-fetched third-party assets (not in-repo sinter-kits) may be absent until fetch.
        if (String(asset.url || '').startsWith('in-repo:')) {
          violations.push({ rule: 'vendor-manifest-integrity', file: `vendor/${asset.file}`, message: 'In-repo vendor kit file is missing.' });
        }
        continue;
      }
      const buf = readFileSync(fp);
      const actualSha = sha256Hex(buf);
      if (asset.sha256 && actualSha !== asset.sha256) {
        violations.push({ rule: 'vendor-manifest-integrity', file: `vendor/${asset.file}`, message: `SHA-256 mismatch (${actualSha.slice(0, 12)} != ${String(asset.sha256).slice(0, 12)}). Re-pin vendor/manifest.json.` });
      }
      if (typeof asset.bytes === 'number' && buf.length !== asset.bytes) {
        violations.push({ rule: 'vendor-manifest-integrity', file: `vendor/${asset.file}`, message: `Byte size mismatch (${buf.length} != ${asset.bytes}). Re-pin vendor/manifest.json.` });
      }
    }
  }

  for (const rel of SLOP_BAN_TARGETS) {
    const fp = join(root, rel);
    if (!existsSync(fp)) continue;
    const text = readFileSync(fp, 'utf8');
    for (const token of BANNED_SLOP_TOKENS) {
      // sinter-look.js preserves the canonical launch-reel PHOSPHOR table verbatim while derivePhosphor avoids lavender for untagged callers.
      if (rel === 'vendor/sinter-kits/1.0.0/sinter-look.js' && token === '#b29cff') continue;
      if (text.includes(token)) {
        violations.push({ rule: 'anti-slop-ban', file: rel, message: `Banned AI-slop token "${token}" detected in ${rel}.` });
      }
    }
    if (rel === 'src/llm/ParametricExemplarSynthesizer.ts') {
      if (/d\s*===\s*['"](?:revideo|hyperframes)['"]/.test(text)) {
        violations.push({ rule: 'dead-domain-branch', file: rel, message: 'Removed domain branch (revideo/hyperframes) reintroduced in ParametricExemplarSynthesizer.ts.' });
      }
    }
    if (rel === 'vendor/sinter-kits/1.0.0/sinter-cinema.js') {
      for (const op of REQUIRED_CINEMA_EXPORTS) {
        if (!new RegExp(`\\b${op}\\s*:\\s*function`).test(text)) {
          violations.push({ rule: 'cinema-operator-lock', file: rel, message: `Required artisan cinema operator "${op}" is missing from sinter-cinema.js.` });
        }
      }
    }
  }

  // 4. GLM-5.4 & small-model readiness lock
  for (const rel of GLM54_REQUIRED_FILES) {
    const fp = join(root, rel);
    if (!existsSync(fp)) {
      violations.push({ rule: 'glm54-readiness', file: rel, message: `Required GLM-5.4 config file missing: ${rel}.` });
      continue;
    }
    const text = readFileSync(fp, 'utf8');
    if (!text.includes('glm-5.4')) {
      violations.push({ rule: 'glm54-readiness', file: rel, message: `Model "glm-5.4" missing from ${rel}.` });
    }
  }

  const hostAdapterPath = join(root, 'src/llm/GLMCodingPlanHostAdapter.ts');
  if (existsSync(hostAdapterPath)) {
    const text = readFileSync(hostAdapterPath, 'utf8');
    if (!text.includes('isGLMCodingPlanModel')) {
      violations.push({ rule: 'glm54-readiness', file: 'src/llm/GLMCodingPlanHostAdapter.ts', message: 'Host adapter must validate plan models via isGLMCodingPlanModel (not hardcoded glm-5.3).' });
    }
  }

  const providerRuntimePath = join(root, 'src/config/ProviderRuntime.ts');
  if (existsSync(providerRuntimePath)) {
    const text = readFileSync(providerRuntimePath, 'utf8');
    if (!text.includes("lower.includes('glm-5.3-flash')")) {
      violations.push({ rule: 'glm54-readiness', file: 'src/config/ProviderRuntime.ts', message: 'inferProviderVisionSupport must retain glm-5.3-flash vision support.' });
    }
  }

  const modelTierPath = join(root, 'src/llm/ModelTier.ts');
  if (existsSync(modelTierPath)) {
    const text = readFileSync(modelTierPath, 'utf8');
    if (!text.includes('export function isFreeTierModel')) {
      violations.push({ rule: 'free-tier-ceiling-lock', file: 'src/llm/ModelTier.ts', message: 'ModelTier.ts must export isFreeTierModel to keep :free models off flagship prompts.' });
    }
  }

  // 5. Coverage-floor & autoUpdate guard lock (vitest.config.ts)
  const vitestCfgPath = join(root, 'vitest.config.ts');
  if (existsSync(vitestCfgPath)) {
    const text = readFileSync(vitestCfgPath, 'utf8');
    checkMetricBlock(text, 'FAST_CI_COVERAGE_FLOORS', /const FAST_CI_COVERAGE_FLOORS\s*=\s*\{([\s\S]*?)\}/, COVERAGE_FLOOR_SPECS.FAST_CI_COVERAGE_FLOORS, violations);
    checkMetricBlock(text, 'PUBLIC_CI_COVERAGE_FLOORS', /const PUBLIC_CI_COVERAGE_FLOORS\s*=\s*\{([\s\S]*?)\}/, COVERAGE_FLOOR_SPECS.PUBLIC_CI_COVERAGE_FLOORS, violations);
    checkMetricBlock(text, 'thresholds', /thresholds\s*:\s*\{([\s\S]*?)autoUpdate\s*:/, COVERAGE_FLOOR_SPECS.GLOBAL_THRESHOLDS, violations);
    if (!text.includes("SINTER_UPDATE_COVERAGE_RATCHET === '1'")) {
      violations.push({ rule: 'coverage-autoupdate-guard', file: 'vitest.config.ts', message: 'autoUpdate must stay gated behind SINTER_UPDATE_COVERAGE_RATCHET === \'1\'.' });
    }
  }

  // 6. Anti-Goodhart critics, live slop-signals feed, music/audio fidelity, and @babel/parser boundary
  if (existsSync(intricacyPath)) {
    const text = readFileSync(intricacyPath, 'utf8');
    if (!text.includes('stripJsCommentsSafe') || !text.includes('stripPythonComments')) {
      violations.push({ rule: 'craft-critic-lock', file: 'src/core/IntricacyAnalysis.ts', message: 'Comment stripping (stripJsCommentsSafe/stripPythonComments) must remain wired in IntricacyAnalysis.ts.' });
    }
  }
  const creativeEvalPath = join(root, 'src/core/CreativeEvaluator.ts');
  if (existsSync(creativeEvalPath) && !readFileSync(creativeEvalPath, 'utf8').includes('detectUiAndVisualSlop')) {
    violations.push({ rule: 'craft-critic-lock', file: 'src/core/CreativeEvaluator.ts', message: 'detectUiAndVisualSlop must stay enforced in CreativeEvaluator.ts.' });
  }
  const layoutCriticPath = join(root, 'src/aesthetic/critics/LayoutCritic.ts');
  if (existsSync(layoutCriticPath) && !readFileSync(layoutCriticPath, 'utf8').includes("'edge-clipping'")) {
    violations.push({ rule: 'craft-critic-lock', file: 'src/aesthetic/critics/LayoutCritic.ts', message: 'edge-clipping rule must remain in LayoutCritic.ts.' });
  }
  const typoCriticPath = join(root, 'src/aesthetic/critics/TypographyCritic.ts');
  if (existsSync(typoCriticPath)) {
    const text = readFileSync(typoCriticPath, 'utf8');
    if (!text.includes("'text-collision-crowding'") || !text.includes("'text-edge-clipped'")) {
      violations.push({ rule: 'craft-critic-lock', file: 'src/aesthetic/critics/TypographyCritic.ts', message: 'text-collision-crowding and text-edge-clipped rules must remain in TypographyCritic.ts.' });
    }
  }
  const promptBuilderPath = join(root, 'src/llm/PromptBuilder.ts');
  const slopExamplesPath = join(root, 'src/aesthetic/slopExamples.ts');
  if (existsSync(promptBuilderPath) && existsSync(slopExamplesPath)) {
    const text = readFileSync(promptBuilderPath, 'utf8');
    if (!text.includes('selectSlopAvoidExamples') || !text.includes('formatSlopAvoidExamples')) {
      violations.push({ rule: 'slop-signals-feed-lock', file: 'src/llm/PromptBuilder.ts', message: 'PromptBuilder.ts must stay wired to selectSlopAvoidExamples/formatSlopAvoidExamples.' });
    }
  }
  const theoryPath = join(root, 'src/music/TheoryEngine.ts');
  if (existsSync(theoryPath)) {
    const text = readFileSync(theoryPath, 'utf8');
    const baseMatch = text.match(/export const SCALE_INTERVALS[\s\S]*?=\s*\{([\s\S]*?)\}(?:\s*as const)?;/);
    const extMatch = text.match(/export const EXTENDED_SCALE_INTERVALS[\s\S]*?=\s*\{([\s\S]*?)\}(?:\s*as const)?;/);
    const baseCount = baseMatch ? (baseMatch[1].match(/\b[A-Za-z][A-Za-z0-9_]*\s*:\s*\[/g) ?? []).length : 0;
    const extBody = extMatch ? extMatch[1] : '';
    const extOwnCount = (extBody.match(/\b[A-Za-z][A-Za-z0-9_]*\s*:\s*\[/g) ?? []).length;
    const scaleCount = /\.\.\.SCALE_INTERVALS\b/.test(extBody) ? baseCount + extOwnCount : extOwnCount;
    if (scaleCount < 17) {
      violations.push({ rule: 'music-fidelity-lock', file: 'src/music/TheoryEngine.ts', message: `EXTENDED_SCALE_INTERVALS must retain >= 17 modal scales (found ${scaleCount}).` });
    }
  }
  const musicArtifactPath = join(root, 'src/music/MusicSoundArtifact.ts');
  if (existsSync(musicArtifactPath)) {
    const m = readFileSync(musicArtifactPath, 'utf8').match(/PARAMETRIC_SAMPLE_RATE\s*=\s*(\d+)/);
    const rate = m ? Number(m[1]) : NaN;
    if (!Number.isFinite(rate) || rate < 22050) {
      violations.push({ rule: 'audio-fidelity-lock', file: 'src/music/MusicSoundArtifact.ts', message: `PARAMETRIC_SAMPLE_RATE (${Number.isFinite(rate) ? rate : 'missing'}) dropped below 22050 Hz.` });
    }
  }
  const typesPath = join(root, 'src/core/validators/types.ts');
  if (existsSync(typesPath)) {
    const extras = collectBabelParserImporters(join(root, 'src'), root).filter((f) => f !== 'src/core/validators/types.ts');
    if (extras.length > 0) {
      violations.push({ rule: 'babel-parser-boundary-lock', file: extras[0], message: `@babel/parser may only be imported in src/core/validators/types.ts (found: ${extras.join(', ')}).` });
    }
  }

  // 7. CI/hook gate self-integrity lock (prevent commenting out or silencing ratchet calls)
  for (const rel of CI_GATE_FILES) {
    const fp = join(root, rel);
    if (!existsSync(fp)) continue;
    const text = readFileSync(fp, 'utf8');
    const lines = text.split(/\r?\n/);
    const activeRatchetLines = lines
      .map((line, i) => ({ line, idx: i }))
      .filter(({ line }) => {
        const trimmed = line.trim();
        return !trimmed.startsWith('#') && (trimmed.includes('check-anti-regression-ratchets.mjs') || trimmed.includes('check:ratchets'));
      });
    if (activeRatchetLines.length === 0) {
      violations.push({ rule: 'ci-gate-self-integrity-lock', file: rel, message: `Active ratchet invocation was removed or commented out in ${rel}.` });
      continue;
    }
    for (const { line, idx } of activeRatchetLines) {
      if (line.includes('|| true') || line.includes('continue-on-error')) {
        violations.push({ rule: 'ci-gate-self-integrity-lock', file: rel, message: `Ratchet check is silenced in ${rel}: ${line.trim()}` });
      }
      if (rel.endsWith('.yml')) {
        const stepWindow = lines.slice(Math.max(0, idx - 6), Math.min(lines.length, idx + 4)).join('\n');
        if (/continue-on-error\s*:\s*true/i.test(stepWindow) || /^\s*if\s*:\s*false\s*$/im.test(stepWindow)) {
          violations.push({ rule: 'ci-gate-self-integrity-lock', file: rel, message: `Ratchet workflow step is disabled/continued-on-error in ${rel}.` });
        }
      }
    }
  }

  return violations;
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const violations = runAntiRegressionRatchets(process.argv[2] ?? process.cwd(), process.env);
  if (violations.length > 0) {
    for (const v of violations) console.error(`[ratchet:${v.rule}] ${v.file}: ${v.message}`);
    process.exit(1);
  }
  console.log('anti-regression-ratchets OK (7 locks: protected-files, quality-floors, vendor-anti-slop, glm-5.4-readiness, coverage-floors, craft-critics-fidelity, ci-gate-integrity)');
}
