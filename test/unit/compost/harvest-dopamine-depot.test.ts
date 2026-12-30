import { describe, expect, it } from 'vitest';
import {
  MAX_VOLUME_CHARS,
  chunkMarkdownSections,
  classifyAsset,
  isSecretPath,
} from '../../../scripts/compost/harvest-dopamine-depot.mjs';

describe('harvest-dopamine-depot', () => {
  it('excludes secret env and key files without reading them', () => {
    expect(isSecretPath('.env')).toBe(true);
    expect(isSecretPath('.env.backup-sheet-live-20260516T013029Z')).toBe(true);
    expect(isSecretPath('stickers/website/.env.local')).toBe(true);
    expect(classifyAsset('.env.backup-sheet-live-20260516T013029Z')).toBe('excluded-secret-env');
    expect(isSecretPath('stickers/website/catalog.py')).toBe(false);
  });

  it('classifies prior sticker shop assets accurately', () => {
    expect(classifyAsset('AUDIT/ADVERSARIAL-AUDIT-2026-08-28.md')).toBe('adversarial-audit');
    expect(classifyAsset('stickers/website/verification/approval-candidate-full.rejection.json')).toBe('rejection-postmortem');
    expect(classifyAsset('stickers-pixcut-s1/QA-REPORT-2026-08-28.md')).toBe('pixcut-qa');
    expect(classifyAsset('stickers/website/catalog.py')).toBe('catalog-entry');
    expect(classifyAsset('print-ready/bug-feature.png')).toBe('print-ready-image');
  });

  it('chunks sections strictly under SemanticExtractor 10k truncation limit and redacts secrets', () => {
    const huge = `## Big Audit\n\n${'word '.repeat(2500)} sk-1234567890abcdefghij /Users/alice/foo`;
    const docs = chunkMarkdownSections('Test Wave', [huge, '## Second\n\nShort text.']);
    expect(docs.length).toBeGreaterThanOrEqual(2);
    for (const d of docs) {
      expect(d.length).toBeLessThanOrEqual(MAX_VOLUME_CHARS);
      expect(d).not.toContain('sk-1234567890abcdefghij');
      expect(d).not.toContain('/Users/alice');
    }
  });
});
