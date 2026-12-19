import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { prepareEvaluatorDataset } from '../../../src/learning/SinterEvaluatorDatasetPreparer.js';
import { createHash } from 'node:crypto';
import { createCreativeLabelAdmission } from
  '../../../src/learning/CreativeLabelAdmission.js';

const tempDirs: string[] = [];

function admitted(id: string) {
  const artifactDigest = createHash('sha256').update(id).digest('hex');
  return { artifactDigest, creativeLabel: createCreativeLabelAdmission({
    trustKind: 'universal-criterion', allowedUses: ['evaluator-training'],
    artifactDigest, evidenceDigest: 'b'.repeat(64), decisionDigest: 'c'.repeat(64),
    rendered: true, identityValid: true, digestMatched: true, degraded: false,
  }) };
}

function makeTempDir(): string {
  const dir = join(tmpdir(), `sinter-evaluator-prep-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function writeJsonl(file: string, rows: unknown[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('SinterEvaluatorDatasetPreparer', () => {
  it('quarantines unsafe positive render labels and writes train/val/test splits', async () => {
    const root = makeTempDir();
    const input = join(root, 'role-export', 'bundles', 'evaluator_system_quality_v0.jsonl');
    const out = join(root, 'prepared');
    const badSvg = admitted('bad_svg_positive');
    const infra = admitted('infra_positive');
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => {
        const evidence = admitted(`good_${i}`);
        return { artifact_id: `good_${i}`, source: 'quality_archive',
          input: { domain: 'p5', artifact_sha256: evidence.artifactDigest,
            render_measure: { verdict: 'ok', meanLuminance: 0.4,
              brightFraction: 0.2, brightnessStd: 22 } },
          label: { kind: 'quality_score', score: 0.86, bucket: 'excellent',
            failure_class: 'none', provenance: 'quality_archive',
            creative_label: evidence.creativeLabel } };
      }),
      {
        artifact_id: 'bad_svg_positive',
        source: 'quality_archive',
        input: { domain: 'svg', artifact_sha256: badSvg.artifactDigest,
          render_measure: { verdict: 'ok', meanLuminance: 0.03,
            brightFraction: 0, brightnessStd: 0 } },
        label: { kind: 'quality_score', score: 0.88, bucket: 'excellent',
          failure_class: 'none', provenance: 'quality_archive',
          creative_label: badSvg.creativeLabel },
      },
      {
        artifact_id: 'infra_positive',
        source: 'quality_archive',
        input: { domain: 'hydra', artifact_sha256: infra.artifactDigest },
        label: { kind: 'quality_score', score: 0.75, bucket: 'good',
          failure_class: 'infra', provenance: 'quality_archive',
          creative_label: infra.creativeLabel },
      },
    ];
    writeJsonl(input, rows);

    const summary = await prepareEvaluatorDataset({ inputJsonl: input, outputDir: out, seed: 'fixed', now: '2026-07-06T00:00:00Z' });

    expect(summary.counts.total).toBe(10);
    expect(summary.counts.quarantined).toBe(2);
    expect(summary.counts.included).toBe(8);
    expect(summary.counts.primaryIncluded).toBe(8);
    expect(summary.counts.proxyIncluded).toBe(0);
    expect(summary.counts.train).toBeGreaterThan(0);
    expect(summary.counts.val).toBeGreaterThan(0);
    expect(summary.counts.test).toBeGreaterThan(0);
    expect(summary.quarantineReasons.positive_label_too_dark_render_stats).toBe(1);
    expect(summary.quarantineReasons['positive_label_with_degraded_failure_class:infra']).toBe(1);

    const card = readFileSync(join(out, 'dataset-card.md'), 'utf8');
    expect(card).toContain('SINTER evaluator dataset card');
    expect(card).toContain('This is not a Simon preference model');
    expect(card).toContain('Primary clean rows');
    expect(card).toContain('Routing labels are proxy rows');
    const primaryTrain = readFileSync(join(out, 'primary-train.jsonl'), 'utf8');
    expect(primaryTrain).toContain('labelWeight');
    const quarantine = readFileSync(join(out, 'quarantine.jsonl'), 'utf8');
    expect(quarantine).toContain('bad_svg_positive');
    expect(quarantine).toContain('infra_positive');
  });

  it('keeps tiny groups in train instead of fabricating empty validation semantics', async () => {
    const root = makeTempDir();
    const input = join(root, 'evaluator.jsonl');
    const out = join(root, 'prepared');
    const rescore = admitted('two');
    writeJsonl(input, [
      { event_id: 'one', source: 'routing', input: { domain: 'p5' }, label: { kind: 'routing_quality_score', score: 0.6, bucket: 'marginal', provenance: 'routing' } },
      { event_id: 'two', source: 'rescore', input: { domain: 'p5',
        artifact_sha256: rescore.artifactDigest }, label: { kind: 'rescore_quality_score',
        score: 0.9, bucket: 'excellent', provenance: 'rescore',
        creative_label: rescore.creativeLabel } },
    ]);

    const summary = await prepareEvaluatorDataset({ inputJsonl: input, outputDir: out });

    expect(summary.counts.train).toBe(2);
    expect(summary.counts.val).toBe(0);
    expect(summary.counts.test).toBe(0);
  });

  it('separates proxy routing rows and canonicalizes duplicate artifact labels to rescore', async () => {
    const root = makeTempDir();
    const input = join(root, 'evaluator.jsonl');
    const out = join(root, 'prepared');
    const same = admitted('same_artifact');
    const archiveOnly = admitted('archive_only');
    writeJsonl(input, [
      { artifact_id: 'same_artifact', source: 'quality_archive', input: { domain: 'p5',
        artifact_sha256: same.artifactDigest }, label: { kind: 'quality_score',
        score: 0.7, bucket: 'good', provenance: 'quality_archive',
        creative_label: same.creativeLabel } },
      { artifact_id: 'same_artifact', source: 'rescore', input: { domain: 'p5',
        artifact_sha256: same.artifactDigest }, label: { kind: 'rescore_quality_score',
        score: 0.55, bucket: 'marginal', provenance: 'rescore',
        creative_label: same.creativeLabel } },
      { event_id: 'route_1', source: 'routing', input: { domain: 'p5', model: 'local' }, label: { kind: 'routing_quality_score', score: 0.8, bucket: 'good', provenance: 'routing' } },
      { event_id: 'route_2', source: 'routing', input: { domain: 'svg', model: 'local' }, label: { kind: 'routing_quality_score', score: 0.4, bucket: 'poor', provenance: 'routing' } },
      { artifact_id: 'archive_only', source: 'quality_archive', input: { domain: 'svg',
        artifact_sha256: archiveOnly.artifactDigest }, label: { kind: 'quality_score',
        score: 0.9, bucket: 'excellent', provenance: 'quality_archive',
        creative_label: archiveOnly.creativeLabel } },
    ]);

    const summary = await prepareEvaluatorDataset({ inputJsonl: input, outputDir: out, seed: 'fixed' });

    expect(summary.counts.total).toBe(5);
    expect(summary.counts.quarantined).toBe(1);
    expect(summary.quarantineReasons.duplicate_superseded_by_higher_trust_label).toBe(1);
    expect(summary.counts.primaryIncluded).toBe(2);
    expect(summary.counts.proxyIncluded).toBe(2);
    expect(summary.byTrainingUse.primary).toBe(2);
    expect(summary.byTrainingUse.proxy).toBe(2);
    expect(summary.byTrainingUse.quarantine).toBe(1);

    const primaryRows = readFileSync(join(out, 'primary-train.jsonl'), 'utf8') + readFileSync(join(out, 'primary-val.jsonl'), 'utf8') + readFileSync(join(out, 'primary-test.jsonl'), 'utf8');
    expect(primaryRows).toContain('rescore_quality_score');
    expect(primaryRows).not.toContain('routing_quality_score');
    const proxyRows = readFileSync(join(out, 'proxy-train.jsonl'), 'utf8') + readFileSync(join(out, 'proxy-val.jsonl'), 'utf8') + readFileSync(join(out, 'proxy-test.jsonl'), 'utf8');
    expect(proxyRows).toContain('routing_quality_score');
    expect(proxyRows).toContain('"labelWeight":0.35');
  });

  it('quarantines static archive scores without exact rendered label admission', async () => {
    const root = makeTempDir();
    const input = join(root, 'evaluator.jsonl');
    const out = join(root, 'prepared');
    writeJsonl(input, [{ artifact_id: 'legacy-static', source: 'quality_archive',
      input: { domain: 'p5', artifact_sha256: 'a'.repeat(64) },
      label: { kind: 'quality_score', score: 0.99, bucket: 'excellent',
        provenance: 'legacy-static-internal' } }]);
    const summary = await prepareEvaluatorDataset({ inputJsonl: input, outputDir: out });
    expect(summary.counts.quarantined).toBe(1);
    expect(summary.quarantineReasons.creative_label_admission_missing_or_invalid).toBe(1);
    expect(readFileSync(join(out, 'primary-train.jsonl'), 'utf8')).toBe('');
  });
});

it('rejects inconsistent sources, bucket drift, changed artifact text and changed signed scores', async () => {
  const outputDir = makeTempDir();
  const inputJsonl = join(outputDir, 'data.jsonl');
  const evidence = admitted('source');
  const signed = createCreativeLabelAdmission({
    trustKind: 'judge-scoring', allowedUses: ['evaluator-training'],
    artifactDigest: evidence.artifactDigest, evidenceDigest: 'b'.repeat(64), decisionDigest: 'c'.repeat(64),
    rendered: true, identityValid: true, digestMatched: true, degraded: false,
    trainingEvidence: { operationDigest: 'd'.repeat(64), quality: 0.4 },
  });
  const input = { artifact_sha256: evidence.artifactDigest };
  const label = { kind: 'quality_score', score: 0.9, creative_label: evidence.creativeLabel };
  writeJsonl(inputJsonl, [
    { source: 'unknown', label: { kind: 'quality_score', score: 0.8 } },
    { source: 'routing', label: { kind: 'rescore_quality_score', score: 0.8 } },
    { source: 'quality_archive', input, label: { ...label, bucket: 'poor' } },
    { source: 'quality_archive', input: { ...input, artifact_text: 'other' }, label },
    { source: 'quality_archive', input, label: { ...label, creative_label: signed } },
  ]);
  const result = await prepareEvaluatorDataset({ inputJsonl, outputDir });
  expect(result.counts.quarantined).toBe(5);
  expect(result.quarantineReasons).toMatchObject({
    inconsistent_label_source: 2, score_bucket_mismatch: 1, artifact_text_digest_mismatch: 1,
    signed_training_score_mismatch: 1,
  });
});

it('keeps one admitted record per artifact even if ids and content hashes overlap transitively', async () => {
  const outputDir = makeTempDir();
  const inputJsonl = join(outputDir, 'data.jsonl');
  const rows = [['a', 'x'], ['b', 'x'], ['b', 'y'], ['c', 'y']].map(([id, content]) => {
    const e = admitted(content);
    return { artifact_id: id, source: 'quality_archive', input: { artifact_sha256: e.artifactDigest },
      label: { kind: 'quality_score', score: 0.9, creative_label: e.creativeLabel } };
  });
  for (const order of [rows, rows.slice().reverse()]) {
    writeJsonl(inputJsonl, order);
    const summary = await prepareEvaluatorDataset({ outputDir, inputJsonl });
    expect(summary.counts.primaryIncluded).toBe(1);
    expect(JSON.parse(readFileSync(join(outputDir, 'train.jsonl'), 'utf8')).id).toBe('a');
  }
});

it('honors zero-weight splits and rejects invalid ratios', async () => {
  const outputDir = makeTempDir();
  const inputJsonl = join(outputDir, 'data.jsonl');
  writeJsonl(inputJsonl, Array.from({ length: 5 }, (_, i) => ({
    source: 'routing', event_id: String(i), label: { kind: 'routing_quality_score', score: 0.9 },
  })));
  const options = { inputJsonl, outputDir };
  const result = await prepareEvaluatorDataset({ ...options, splitRatios: { train: 1, val: 1, test: 0 } });
  expect(result.counts.test).toBe(0);
  const evalOnly = await prepareEvaluatorDataset({ ...options, splitRatios: { train: 0, val: 0, test: 1 } });
  expect(evalOnly.counts.test).toBe(5);
  for (const train of [-1, Number.NaN, Number.POSITIVE_INFINITY, 0]) {
    await expect(prepareEvaluatorDataset({ ...options, splitRatios: { train, val: 0, test: 0 } })).rejects.toThrow(/split ratios/i);
  }
});

it('validates a production admission in a fresh process with its own canonical host key', async () => {
  const root = makeTempDir();
  const key = join(root, '.sinter/authority/liminal-command-receipt.key');
  mkdirSync(dirname(key), { recursive: true });
  writeFileSync(key, 'e'.repeat(64));
  const home = vi.spyOn(os, 'homedir').mockReturnValue(root);
  try {
    const { bootstrapProductionCreativeAdmissionSigner } = await import('../../../src/runtime-core/CreativeAdmissionAuthority.js');
    const signer = await bootstrapProductionCreativeAdmissionSigner(key);
    const artifactDigest = 'a'.repeat(64);
    const signed = createCreativeLabelAdmission({
      trustKind: 'judge-scoring', allowedUses: ['evaluator-training'],
      artifactDigest, evidenceDigest: 'b'.repeat(64), decisionDigest: 'c'.repeat(64),
      rendered: true, identityValid: true, digestMatched: true, degraded: false,
      trainingEvidence: { operationDigest: 'd'.repeat(64), quality: 0.4 },
    }, signer);
    const inputJsonl = join(root, 'data.jsonl');
    writeJsonl(inputJsonl, [{
      artifact_id: 'a', source: 'quality_archive', input: { artifact_sha256: artifactDigest },
      label: { kind: 'quality_score', score: 0.4, creative_label: signed },
    }]);
    vi.resetModules();
    const fresh = await import('../../../src/learning/SinterEvaluatorDatasetPreparer.js');
    expect((await fresh.prepareEvaluatorDataset({ inputJsonl, outputDir: root })).counts.primaryIncluded).toBe(1);
  } finally {
    home.mockRestore();
  }
});
