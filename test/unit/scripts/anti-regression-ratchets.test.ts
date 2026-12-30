import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAntiRegressionRatchets } from '../../../scripts/ci/check-anti-regression-ratchets.mjs';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeSyntheticRepo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 's1ntr-ratchet-'));
  tmpDirs.push(root);
  const put = (rel: string, content: string) => {
    const fp = path.join(root, rel);
    mkdirSync(path.dirname(fp), { recursive: true });
    writeFileSync(fp, content);
  };
  const cinemaJs = 'const draw = { editorialGrid: function () {}, vernierDial: function () {}, architecturalRelief: function () {} };';
  const sha = createHash('sha256').update(cinemaJs).digest('hex');
  put('src/core/IntricacyAnalysis.ts', 'const DOMAIN_THRESHOLDS = Object.freeze({ cinema: 0.62, three: 0.52, p5: 0.50, shader: 0.48, glsl: 0.48, freeform: 0.48, custom: 0.48, kinetic: 0.46, html: 0.46, hydra: 0.45, svg: 0.42 });');
  put('src/render/RenderedIntricacy.ts', 'const b = sharpnessRatio < 0.72; const f = uniformFlatBlocks >= 12;');
  put('scripts/testing/test-quality-baseline.txt', '# empty baseline\n');
  put('vendor/sinter-kits/1.0.0/sinter-cinema.js', cinemaJs);
  put('vendor/manifest.json', JSON.stringify({
    assets: [{ id: 'sinter-cinema', file: 'sinter-kits/1.0.0/sinter-cinema.js', url: 'in-repo:vendor/sinter-kits/1.0.0/sinter-cinema.js', sha256: sha, bytes: Buffer.byteLength(cinemaJs) }],
  }));
  put('src/llm/ParametricExemplarSynthesizer.ts', 'export const ok = true;');
  put('src/tui-bridge/ModelPickerCatalog.ts', "'glm-5.4'");
  put('src/llm/CapabilityRegistry.ts', "'glm-5.4*'");
  put('src/llm/ModelTier.ts', "'glm-5.4': 'flagship'\nexport function isFreeTierModel() { return false; }");
  put('src/identity/GLMCodingPlanSeat.ts', "'glm-5.4'");
  put('src/llm/GLMCodingPlanHostAdapter.ts', 'isGLMCodingPlanModel(m)');
  put('src/config/ProviderRuntime.ts', "lower.includes('glm-5.3-flash')");
  put('vitest.config.ts', [
    'const FAST_CI_COVERAGE_FLOORS = { statements: 84.2, branches: 76.2, functions: 88.4, lines: 86.0 };',
    'const PUBLIC_CI_COVERAGE_FLOORS = { statements: 85.0, branches: 77.1, functions: 88.3, lines: 87.0 };',
    'export default { test: { coverage: { thresholds: { statements: 85, branches: 76.3, functions: 88.7, lines: 86.7, autoUpdate: process.env.SINTER_UPDATE_COVERAGE_RATCHET === \'1\' ? fn : undefined } } } };',
  ].join('\n'));
  put('src/core/IntricacyAnalysis.ts', [
    'const DOMAIN_THRESHOLDS = Object.freeze({ cinema: 0.62, three: 0.52, p5: 0.50, shader: 0.48, glsl: 0.48, freeform: 0.48, custom: 0.48, kinetic: 0.46, html: 0.46, hydra: 0.45, svg: 0.42 });',
    'stripJsCommentsSafe(""); stripPythonComments("");',
  ].join('\n'));
  put('src/core/CreativeEvaluator.ts', 'detectUiAndVisualSlop("");');
  put('src/aesthetic/critics/LayoutCritic.ts', "const r = 'edge-clipping';");
  put('src/aesthetic/critics/TypographyCritic.ts', "const r = ['text-collision-crowding', 'text-edge-clipped'];");
  put('src/aesthetic/slopExamples.ts', 'export const ok = true;');
  put('src/llm/PromptBuilder.ts', 'selectSlopAvoidExamples(); formatSlopAvoidExamples();');
  put('src/music/TheoryEngine.ts', `export const EXTENDED_SCALE_INTERVALS = { ${Array.from({ length: 17 }, (_, i) => `s${i}: [0, 2]`).join(', ')} };`);
  put('src/music/MusicSoundArtifact.ts', 'const PARAMETRIC_SAMPLE_RATE = 22050;');
  put('src/core/validators/types.ts', "import { parse } from '@babel/parser'; export { parse };");
  put('.githooks/pre-commit', 'node scripts/ci/check-anti-regression-ratchets.mjs || exit 1');
  put('scripts/ci/preflight.sh', 'run_bg "anti-regression ratchets" pnpm check:ratchets');
  put('.forgejo/workflows/ci.yml', 'ratchets: pnpm check:ratchets');
  put('.github/workflows/public-ci.yml', 'run: pnpm check:ratchets');
  return root;
}

describe('anti-regression ratchets', () => {
  it('passes cleanly on the real repository checkout', () => {
    const violations = runAntiRegressionRatchets(process.cwd(), { ...process.env, SINTER_ALLOW_PROTECTED_EDIT: '' });
    expect(violations).toEqual([]);
  });

  it('catches lowered floors, inflated baselines, slop tokens, missing critics/fidelity, parser leaks, and silenced CI gates', () => {
    const root = makeSyntheticRepo();
    expect(runAntiRegressionRatchets(root, {})).toEqual([]);

    mkdirSync(path.join(root, 'src/creative-intelligence'), { recursive: true });
    writeFileSync(path.join(root, 'src/creative-intelligence/CreativeIntelligence.ts'), 'tampered');
    writeFileSync(path.join(root, 'src/core/IntricacyAnalysis.ts'), 'const DOMAIN_THRESHOLDS = Object.freeze({ cinema: 0.2, three: 0.52, p5: 0.50, shader: 0.48, glsl: 0.48, freeform: 0.48, custom: 0.48, kinetic: 0.46, html: 0.46, hydra: 0.45, svg: 0.42 });');
    writeFileSync(path.join(root, 'scripts/testing/test-quality-baseline.txt'), 'weak\tfoo.test.ts:1\tmsg\n');
    writeFileSync(path.join(root, 'src/llm/ParametricExemplarSynthesizer.ts'), "if (d === 'revideo') return 'TorusKnotGeometry';");
    writeFileSync(path.join(root, 'vendor/sinter-kits/1.0.0/sinter-cinema.js'), 'const draw = {};');
    writeFileSync(path.join(root, 'src/llm/ModelTier.ts'), "'glm-5.3': 'flagship'");
    writeFileSync(path.join(root, 'vitest.config.ts'), [
      'const FAST_CI_COVERAGE_FLOORS = { statements: 70, branches: 76.2, functions: 88.4, lines: 86.0 };',
      'const PUBLIC_CI_COVERAGE_FLOORS = { statements: 85.0, branches: 77.1, functions: 88.3, lines: 87.0 };',
      'export default { test: { coverage: { thresholds: { statements: 85, branches: 76.3, functions: 88.7, lines: 86.7, autoUpdate: fn } } } };',
    ].join('\n'));
    writeFileSync(path.join(root, 'src/core/CreativeEvaluator.ts'), 'export const bare = 1;');
    writeFileSync(path.join(root, 'src/aesthetic/critics/LayoutCritic.ts'), 'export const bare = 1;');
    writeFileSync(path.join(root, 'src/aesthetic/critics/TypographyCritic.ts'), 'export const bare = 1;');
    writeFileSync(path.join(root, 'src/llm/PromptBuilder.ts'), 'export const bare = 1;');
    writeFileSync(path.join(root, 'src/music/TheoryEngine.ts'), 'export const EXTENDED_SCALE_INTERVALS = { major: [0, 2] };');
    writeFileSync(path.join(root, 'src/music/MusicSoundArtifact.ts'), 'const PARAMETRIC_SAMPLE_RATE = 8000;');
    writeFileSync(path.join(root, 'src/core/badParser.ts'), "import { parse } from '@babel/parser'; export { parse };");
    writeFileSync(path.join(root, '.github/workflows/public-ci.yml'), 'run: pnpm check:ratchets || true');

    const rules = new Set(runAntiRegressionRatchets(root, {}).map(v => v.rule));
    expect(rules.has('protected-file-lock')).toBe(true);
    expect(rules.has('intricacy-floor-lock')).toBe(true);
    expect(rules.has('test-quality-baseline-ratchet')).toBe(true);
    expect(rules.has('anti-slop-ban')).toBe(true);
    expect(rules.has('dead-domain-branch')).toBe(true);
    expect(rules.has('vendor-manifest-integrity')).toBe(true);
    expect(rules.has('cinema-operator-lock')).toBe(true);
    expect(rules.has('glm54-readiness')).toBe(true);
    expect(rules.has('free-tier-ceiling-lock')).toBe(true);
    expect(rules.has('coverage-floor-lock')).toBe(true);
    expect(rules.has('coverage-autoupdate-guard')).toBe(true);
    expect(rules.has('craft-critic-lock')).toBe(true);
    expect(rules.has('slop-signals-feed-lock')).toBe(true);
    expect(rules.has('music-fidelity-lock')).toBe(true);
    expect(rules.has('audio-fidelity-lock')).toBe(true);
    expect(rules.has('babel-parser-boundary-lock')).toBe(true);
    expect(rules.has('ci-gate-self-integrity-lock')).toBe(true);

    // Verify dynamic/require @babel/parser, commented-out ratchets, and multi-line continue-on-error are also caught
    const root2 = makeSyntheticRepo();
    writeFileSync(path.join(root2, 'src/core/dynParser.ts'), "const p = require('@babel/parser'); export { p };");
    writeFileSync(path.join(root2, 'scripts/ci/preflight.sh'), '# pnpm check:ratchets\n');
    writeFileSync(path.join(root2, '.github/workflows/public-ci.yml'), '      - name: Ratchets\n        continue-on-error: true\n        run: pnpm check:ratchets\n');
    const v2 = runAntiRegressionRatchets(root2, {});
    expect(v2.filter((v) => v.rule === 'babel-parser-boundary-lock').map((v) => v.file)).toEqual(['src/core/dynParser.ts']);
    expect(v2.filter((v) => v.rule === 'ci-gate-self-integrity-lock').map((v) => v.file).sort()).toEqual([
      '.github/workflows/public-ci.yml',
      'scripts/ci/preflight.sh',
    ]);

    // Explicit owner override unlocks only the protected-file check
    const overrideRules = new Set(runAntiRegressionRatchets(root, { SINTER_ALLOW_PROTECTED_EDIT: '1' }).map(v => v.rule));
    expect(overrideRules.has('protected-file-lock')).toBe(false);
    expect(overrideRules.has('intricacy-floor-lock')).toBe(true);
  });
});
