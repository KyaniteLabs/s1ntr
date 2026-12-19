import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { compare } from '../../../src/editions/Compare.js';
import { judge } from '../../../src/editions/Judge.js';
import { materialize, sha } from '../../../src/editions/Preservation.js';

const { render, generate } = vi.hoisted(() => ({ render: vi.fn(), generate: vi.fn() }));
vi.mock('../../../src/render/HeadlessRenderer.js', () => ({
  HeadlessRenderer: class {
    initialize = vi.fn();
    render = render;
    close = vi.fn();
  },
}));
vi.mock('../../../src/cli/LiminalProductionProviderEffect.js', () => ({
  runProductionCliProviderEffect: async ({effect}: {effect: () => Promise<unknown>}) => effect(),
}));
vi.mock('../../../src/llm/LLMClient.js', () => ({
  LLMClient: class {
    static loadRoles = vi.fn();
    getConfig = () => ({ model: 'offline-stub' });
    generate = generate;
  },
}));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

function fixtures(domain: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sinter-compare-'));
  dirs.push(root);
  const source = 'tone level 1';
  const digest = sha(source);
  const revision = materialize({ source, domain, family: digest, libraries: [],
    plan: { sourceDigest: digest, request: 'increase volume', axis: 'volume', direction: 'increase',
      slot: { kind: 'number', find: '1', exact: '2' } } }, '{"replacement":"2"}');
  function put(name: string, text: string, edition?: typeof revision.edition) {
    const dir = path.join(root, 'runs', name);
    fs.mkdirSync(dir, { recursive: true });
    const provenance = JSON.stringify({ domain, edition });
    const manifest = { sourceDigest: sha(text), provenanceDigest: sha(provenance), playableDigest: sha('untouched') };
    for (const [file, contents] of Object.entries({ 'source.txt': text, 'provenance.txt': provenance,
      'playable.html': 'untouched', 'artifact-manifest.json': JSON.stringify(manifest) })) {
      fs.writeFileSync(path.join(dir, file), contents);
    }
    return { dir, result: { domain, artifacts: manifest, evidence: { status: 'rendered', runtimeErrors: [] },
      evaluation: { score: 0.5 } } };
  }
  const a = put('a', source);
  const b = put('b', revision.source, revision.edition);
  fs.writeFileSync(path.join(root, 'product-projections.json'), JSON.stringify({ a, b }));
  return { output: path.join(root, 'comparison'), input: [a.dir, b.dir] };
}

it('requires strict containment and rejects audio with no containment receipt', async () => {
  const f = fixtures('tone');
  render.mockImplementation(async (source: string) => ({ success: true, audio: { success: true,
    samples: Float32Array.of(source.endsWith('1') ? 0.2 : 0.4), sampleRate: 8000 } }));
  await expect(compare(f.output, f.input)).rejects.toThrow(/containment/i);
  expect(render).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ networkPolicy: 'isolated' }));
  expect(fs.existsSync(f.output)).toBe(false);
});

it('round-trips a real comparison into an offline judge and normalizes its flipped answer', async () => {
  const f = fixtures('textgen');
  await compare(f.output, f.input);
  generate.mockImplementation(async (_system: string, prompt: string) => ({
    success: true, code: JSON.stringify({ choice: JSON.parse(prompt).A[0] === 'tone level 2' ? 'A' : 'B',
      reason: 'prefers the revision' }), provenance: { model: 'offline-stub' },
  }));
  const output = path.join(f.output, 'answers.json');
  await judge(f.output, output);
  const key = JSON.parse(fs.readFileSync(path.join(f.output, 'key.json'), 'utf8'))[0];
  const answer = JSON.parse(fs.readFileSync(output, 'utf8'));
  expect(generate).toHaveBeenCalledTimes(2);
  expect(answer.answers).toMatchObject([{ id: key.id, choice: key.original === 'A' ? 'B' : 'A' }]);
  expect(answer.excluded).toEqual([]);
});
