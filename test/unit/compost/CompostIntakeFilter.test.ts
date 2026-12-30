import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CompostIntakeFilter } from '../../../src/compost/CompostIntakeFilter.js';
import { CompostRehydrator } from '../../../src/compost/CompostRehydrator.js';
import { CompostMill } from '../../../src/compost/CompostMill.js';
import type { CompostFragment } from '../../../src/compost/types.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('CompostIntakeFilter', () => {
  it('rejects ketchup-and-mustard red+yellow palettes while allowing volcanic Cupr-ex-6 and diagnostic state tokens', () => {
    const filter = new CompostIntakeFilter();

    const hated = filter.inspectText(
      ':root { --bg: #17171a; --accent: #cf2e3e; --highlight: #e8c252; }',
      'bad.css',
    );
    expect(hated.disposition).toBe('reject');
    expect(hated.reasons.map(r => r.ruleId)).toContain('hated-ketchup-mustard-palette');

    const volcanic = filter.inspectText(
      ':root { --bg: #1b1713; --accent: #d98a36; --secondary: #5ec4d4; --monolith: #cfd4d7; }',
      'volcanic.css',
    );
    expect(volcanic.disposition).toBe('allow');
    expect(volcanic.reasons).toEqual([]);

    const diagnosticOnly = filter.inspectText(
      ':root { --bg: #161c23; --accent: #3b76e8; --color-error: #cf2e3e; --color-warning: #e8c252; }',
      'tokens.css',
    );
    expect(diagnosticOnly.disposition).toBe('allow');
  });

  it('rejects stacked Thanksgiving brown/beige and pumpkin-terracotta palettes while allowing delicate low-chroma mineral sparks', () => {
    const filter = new CompostIntakeFilter();

    const beigeTerra = filter.inspectText(
      ':root { --bg: #f3ede2; --s2: #e3d8c4; --border: #cbbca4; --accent: #9e4318; }',
      'atelier.css',
    );
    expect(beigeTerra.disposition).toBe('reject');
    expect(beigeTerra.reasons.map(r => r.ruleId)).toContain('hated-thanksgiving-earth-orange-palette');

    const brownAmber = filter.inspectText(
      ':root { --bg: #171008; --s2: #2e2720; --s3: #534639; --accent: #d98a36; }',
      'bench.css',
    );
    expect(brownAmber.disposition).toBe('reject');
    expect(brownAmber.reasons.map(r => r.ruleId)).toContain('hated-thanksgiving-earth-orange-palette');

    const chalcedony = filter.inspectText(
      ':root { --bg: #12151a; --mono: #cfd6dc; --primary: #0f5f70; --trace: #5fd0e2; --brass: #a89474; }',
      'chalcedony.css',
    );
    expect(chalcedony.disposition).toBe('allow');

    const smokedSapphire = filter.inspectText(
      ':root { --bg: #0e1319; --s1: #151c24; --primary: #2b66db; --spark: #c9ab78; }',
      'sapphire.css',
    );
    expect(smokedSapphire.disposition).toBe('allow');
  });

  it('rejects indigo-to-violet CSS gradients while allowing flat matte amethyst and periwinkle tokens', () => {
    const filter = new CompostIntakeFilter();

    const slop = filter.inspectText(
      '.hero { background: linear-gradient(135deg, #6366f1, #a855f7); }',
      'hero.css',
    );
    expect(slop.disposition).toBe('reject');
    expect(slop.reasons.map(r => r.ruleId)).toContain('ai-slop-indigo-violet-gradient');

    const flat = filter.inspectText(
      ':root { --color-primary: #6d28b5; --color-accent: #1d4da1; } .card { background: #e9e6f2; }',
      'folio.css',
    );
    expect(flat.disposition).toBe('allow');
  });

  it('rejects pill text CTAs while allowing --radius-pill definitions and status chips', () => {
    const filter = new CompostIntakeFilter();

    const cssBtn = filter.inspectText('.btn-primary { border-radius: 9999px; }', 'cta.css');
    expect(cssBtn.disposition).toBe('reject');
    expect(cssBtn.reasons.map(r => r.ruleId)).toContain('ai-slop-pill-text-cta');

    const htmlBtn = filter.inspectText(
      '<button class="cta rounded-full">Launch Studio</button>',
      'cta.html',
    );
    expect(htmlBtn.disposition).toBe('reject');
    expect(htmlBtn.reasons.map(r => r.ruleId)).toContain('ai-slop-pill-text-cta');

    const allowed = filter.inspectText(
      ':root { --radius-pill: 9999px; } .status-chip { border-radius: 9999px; }',
      'chip.css',
    );
    expect(allowed.disposition).toBe('allow');
  });

  it('rejects banned safe UI fonts while allowing expressive display and mono faces', () => {
    const filter = new CompostIntakeFilter();

    const banned = filter.inspectText("body { font-family: 'Inter', sans-serif; }", 'app.css');
    expect(banned.disposition).toBe('reject');
    expect(banned.reasons.map(r => r.ruleId)).toContain('banned-default-ui-fonts');

    const allowed = filter.inspectText(
      ':root { --font-display: "Fraunces", Georgia, serif; --font-body: "Plus Jakarta Sans", sans-serif; --font-mono: "IBM Plex Mono", monospace; }',
      'app.css',
    );
    expect(allowed.disposition).toBe('allow');
  });

  it('rejects food and fabric metaphors outside explicit refusal lines', () => {
    const filter = new CompostIntakeFilter();

    const bad = filter.inspectText(
      'Surface palette uses warm chocolate glaze with honey velvet undertones.',
      'notes.md',
    );
    expect(bad.disposition).toBe('reject');
    expect(bad.reasons.map(r => r.ruleId)).toContain('banned-food-fabric-metaphors');

    const refusal = filter.inspectText(
      'Zero food or fabric metaphors: never use chocolate, honey, oatmeal, caramel, velvet, denim, or suede.',
      'rules.md',
    );
    expect(refusal.disposition).toBe('allow');
  });

  it('rejects OpenGlaze UI process leaks and meta-audit badges', () => {
    const filter = new CompostIntakeFilter();

    const leak = filter.inspectText(
      '<button><span class="swatch"></span>cobalt_chun</button><span>BITUM-05</span>',
      'studio.html',
    );
    expect(leak.disposition).toBe('reject');
    expect(leak.reasons.map(r => r.ruleId)).toContain('ui-process-leak-and-pottery-cosplay');

    const coneLeak = filter.inspectText('<span>Cone 6</span>', 'studio.html');
    expect(coneLeak.disposition).toBe('reject');
    expect(coneLeak.reasons.map(r => r.ruleId)).toContain('ui-process-leak-and-pottery-cosplay');

    const badge = filter.inspectText('<span>PASS gates 5/5</span>', 'audit.html');
    expect(badge.disposition).toBe('reject');
    expect(badge.reasons.map(r => r.ruleId)).toContain('meta-audit-chrome-and-taint');
  });

  it('quarantines explicit post-mortems and keeps them out of CompostRehydrator', () => {
    const filter = new CompostIntakeFilter();
    const doc = JSON.stringify({
      verdict: 'HOLD_AND_COMPOST',
      palette: ['#17171a', '#cf2e3e', '#e8c252'],
      note: 'Failure class: hated ketchup and mustard clash',
    });

    const verdict = filter.inspectText(doc, 'postmortem.json');
    expect(verdict.disposition).toBe('quarantine_antipattern');

    const dense = 'function draw() { if (x > 10) { render(10, 20); } for (let i = 0; i < 5; i++) { update(i); } }';
    const rawFrag: CompostFragment = {
      id: 'frag-pm',
      source: 'postmortem.json',
      domain: 'code',
      layer: 'semantic',
      content: `${dense}\n${doc}`,
      metadata: {
        fileType: 'json',
        timestamp: '2026-12-23T00:00:00Z',
        hash: 'a'.repeat(64),
        size: 150,
        extractedAt: '2026-12-23T00:00:00Z',
      },
      tags: ['json'],
    };

    const filtered = filter.filterFragments([rawFrag]);
    expect(filtered.allowedFragments).toHaveLength(0);
    expect(filtered.quarantinedFragments).toHaveLength(1);
    expect(filtered.quarantinedFragments[0].provenance?.taint).toBe('rejected');
    expect(filtered.quarantinedFragments[0].tags).toContain('anti-pattern');

    const rehydrator = new CompostRehydrator({ minMotifDensity: 0 });
    expect(rehydrator.findRehydratable(filtered.quarantinedFragments)).toEqual([]);
  });

  it('loads custom operator dislike rules from rulesFilePath JSON', async () => {
    const dir = await makeTempDir('compost-rules-');
    const rulesFile = path.join(dir, 'rules.json');
    await fs.writeFile(
      rulesFile,
      JSON.stringify({
        version: 1,
        blockedTerms: ['neon-zebra'],
        blockedPatterns: [
          { id: 'starfield-bg', pattern: 'starfield-backdrop', reason: 'No starfield backdrops' },
        ],
      }),
      'utf8',
    );

    const badFile = path.join(dir, 'bad.css');
    await fs.writeFile(badFile, '.hero { background: url(starfield-backdrop.png); }', 'utf8');
    const badTermFile = path.join(dir, 'term.md');
    await fs.writeFile(badTermFile, 'Apply a neon-zebra theme across panels.', 'utf8');
    const cleanFile = path.join(dir, 'clean.css');
    await fs.writeFile(cleanFile, '.hero { background: #161c23; color: #eef3f8; }', 'utf8');

    const filter = new CompostIntakeFilter({ rulesFilePath: rulesFile });
    expect((await filter.inspectFile(badFile)).reasons.map(r => r.ruleId)).toContain('custom-pattern:starfield-bg');
    expect((await filter.inspectFile(badTermFile)).reasons.map(r => r.ruleId)).toContain('custom-term:neon-zebra');
    expect((await filter.inspectFile(cleanFile)).disposition).toBe('allow');
  });

  it('blocks hated files at CompostMill.add() and directory intake while digesting clean files', async () => {
    const root = await makeTempDir('compost-mill-intake-');
    const inputDir = path.join(root, 'incoming');
    const heapDir = path.join(root, 'heap');
    const digestDir = path.join(root, 'digest');
    const seedDir = path.join(root, 'seeds');
    const rulesFile = path.join(root, 'rules.json');
    await fs.mkdir(inputDir, { recursive: true });
    await fs.writeFile(rulesFile, JSON.stringify({ version: 1 }), 'utf8');

    const hatedSingle = path.join(root, 'hated-single.html');
    await fs.writeFile(
      hatedSingle,
      '<!DOCTYPE html><html><head><style>:root{--a:#cf2e3e;--b:#e8c252;--bg:#17171a;}</style></head><body><button class="btn rounded-full">Click Here Now</button></body></html>',
      'utf8',
    );
    const hatedInDir = path.join(inputDir, 'hated-dir.css');
    await fs.writeFile(
      hatedInDir,
      "body { font-family: 'Inter', sans-serif; background: linear-gradient(135deg, #6366f1, #a855f7); }",
      'utf8',
    );
    const cleanFile = path.join(inputDir, 'clean-sketch.js');
    await fs.writeFile(
      cleanFile,
      'function setup() { createCanvas(400, 400); }\nfunction draw() { background(24, 28, 35); circle(200, 200, 90); }\n',
      'utf8',
    );

    const fakeLLM = {
      generate: async () => ({
        success: true,
        text: JSON.stringify({
          score: 8,
          novelty: 0.8,
          density: 0.7,
          crossDomain: 0.6,
          metadataRarity: 0.5,
          connectionStrength: 0.6,
        }),
      }),
    };

    const mill = new CompostMill(fakeLLM as any, {
      soupEnabled: false,
      heapDir,
      digestDir,
      seedDir,
      intakeFilter: { enabled: true, rulesFilePath: rulesFile },
    });

    await mill.add([hatedSingle, inputDir]);
    const heapFiles = await mill.getHeapFiles();
    expect(heapFiles).toEqual(['incoming/clean-sketch.js']);

    const reportAfterAdd = mill.getLastIntakeReport();
    expect(reportAfterAdd.rejectedFiles).toBe(2);
    expect(reportAfterAdd.allowedFiles).toBe(1);

    const result = await mill.digest();
    expect(result.stats.filesProcessed).toBe(1);
    expect(result.stats.intakeRejectedCount).toBe(0);
    expect(result.seeds.every(s => !s.content.includes('#cf2e3e'))).toBe(true);
  });
});
