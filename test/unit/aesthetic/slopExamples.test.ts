import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadSlopSignals,
  selectSlopAvoidExamples,
  formatSlopAvoidExamples,
} from '../../../src/aesthetic/slopExamples.js';
import { PromptBuilder } from '../../../src/llm/PromptBuilder.js';

const tmpDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'slop-examples-'));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tmpDirs.length > 0) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function writeLiveDb(signals: unknown[]): string {
  const p = join(tempDir(), 'live.json');
  writeFileSync(p, JSON.stringify({ schema_version: 1, signals }), 'utf8');
  return p;
}

describe('slopExamples consumer', () => {
  it('loads the synced bundled snapshot when no live DB exists', () => {
    const signals = loadSlopSignals({ dbPath: join(tempDir(), 'missing.json') });
    expect(signals.length).toBeGreaterThan(0);
  });

  it('uses live DB signals, filters deprecated and incomplete rows, and maps avoid/instead examples', () => {
    const dbPath = writeLiveDb([
      { id: 's-low', category: 'ui', severity: 'low', tell: 'Old tell', replace_with: 'Fix low' },
      { id: 's-high', category: 'ui', severity: 'high', tell: 'Bad\n  gradient', replace_with: 'Use brand  palette', applies_to: ['code', 'ui'] },
      { id: 's-dep', category: 'ui', severity: 'critical', tell: 'Deprecated tell', replace_with: 'x', status: 'deprecated' },
      { id: 's-bad', category: 'ui', severity: 'high' },
      { id: 's-code', category: 'code', severity: 'critical', tell: 'Swallowed catch', replace_with: 'Throw typed error', applies_to: ['code'] },
    ]);
    const examples = selectSlopAvoidExamples({ dbPath, maxCount: 2 });
    expect(examples.map((e) => e.signalId)).toEqual(['s-code', 's-high']);
    expect(examples[1].avoid).toBe('Bad gradient');
    expect(examples[1].instead).toBe('Use brand palette');
    const block = formatSlopAvoidExamples(examples);
    expect(block).toContain('<slop_avoid_examples>');
    expect(block).toContain('AVOID: Bad gradient -> INSTEAD: Use brand palette [s-high]');
    expect(formatSlopAvoidExamples([])).toBe('');
  });

  it('filters by categories and appliesTo and falls back to bundled on malformed live JSON', () => {
    const dbPath = writeLiveDb([
      { id: 'a', category: 'ui', severity: 'high', tell: 't', replace_with: 'r', applies_to: ['ui'] },
      { id: 'b', category: 'code', severity: 'high', tell: 't', replace_with: 'r', applies_to: ['code'] },
    ]);
    expect(selectSlopAvoidExamples({ dbPath, categories: ['code'] }).map((e) => e.signalId)).toEqual(['b']);
    expect(selectSlopAvoidExamples({ dbPath, appliesTo: ['ui'] }).map((e) => e.signalId)).toEqual(['a']);
    const broken = join(tempDir(), 'broken.json');
    writeFileSync(broken, '{not json', 'utf8');
    expect(loadSlopSignals({ dbPath: broken }).length).toBeGreaterThan(0);
  });

  it('PromptBuilder injects live avoid examples into non-tiny prompts and keeps tiny compact', () => {
    const prev = process.env.SLOP_SIGNALS_DB;
    process.env.SLOP_SIGNALS_DB = writeLiveDb([
      { id: 'live-ui-test', category: 'ui', severity: 'critical', tell: 'Custom live avoid tell', replace_with: 'Custom live fix', applies_to: ['code', 'ui'] },
    ]);
    try {
      for (const [model, expected] of [['kimi-k3', true], ['gpt-4o-mini', true], ['qwen2.5', true], ['qwen2.5-1.5b', false]] as const) {
        const pb = new PromptBuilder({ baseUrl: 'http://localhost:11434/v1', model } as never);
        const prompt = pb.build({ userRequest: 'Create a shader', domain: 'shader' });
        expect(prompt.user.includes('<slop_avoid_examples>')).toBe(expected);
      }
    } finally {
      if (prev === undefined) delete process.env.SLOP_SIGNALS_DB;
      else process.env.SLOP_SIGNALS_DB = prev;
    }
  });
});
