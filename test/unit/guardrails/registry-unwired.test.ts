import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// DW-01: `initializeGuardrailSystem` fills a registry that nothing reads, so initialising it at the
// composition root would change no run. It stays unwired until the owner decides which of these
// guards may block prompts or outputs that pass today.
const ROOT = process.cwd();

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.tsx?$/.test(full) ? [full] : [];
  });
}

const outsideGuardrails = [
  ...sourceFiles(join(ROOT, 'src')).filter((file) => {
    const rel = relative(ROOT, file).split(sep).join('/');
    return !rel.startsWith('src/guardrails/') && rel !== 'src/index.ts';
  }),
  join(ROOT, 'bin', 'sinter'),
];
const outsideSource = outsideGuardrails.map((file) => readFileSync(file, 'utf8')).join('\n');

const guardsIndex = readFileSync(join(ROOT, 'src/guardrails/index.ts'), 'utf8');
const catastrophic = readFileSync(join(ROOT, 'src/guardrails/rules/CatastrophicGuardrails.ts'), 'utf8');
const registered = new Set([
  ...[...guardsIndex.matchAll(/compliance\.(\w+Guardrail)\b/g)].map((match) => match[1]),
  ...[...catastrophic.matchAll(/new (\w+Guardrail)\(\)/g)].map((match) => match[1]),
]);

const REGISTRY_ONLY = [
  'MaxIterationGuardrail', 'ResourceExhaustionGuardrail', 'ToolPermissionGuardrail', 'OutputSchemaGuardrail',
  'PrivacyGuardrail', 'InjectionGuardrail', 'SupplyChainGuardrail', 'AuditGuardrail',
  'FairnessGuardrail', 'ExplainabilityGuardrail',
];

describe('the guardrail registry is library-only (DW-01)', () => {
  it('would register exactly the guards listed here', () => {
    expect([...registered].sort()).toEqual([...REGISTRY_ONLY].sort());
  });

  it.each(REGISTRY_ONLY)('%s is not applied directly on any live path', (guard) => {
    expect(outsideSource).not.toMatch(new RegExp(`\\b${guard}\\b`));
  });

  it('nothing outside the guardrails package reads or initialises the registry', () => {
    expect(outsideSource).not.toMatch(/\b(getGuardrailRegistry|initializeGuardrailSystem|initializeGuardrails)\(/);
  });
});
