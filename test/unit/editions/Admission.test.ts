import { expect, it } from 'vitest';
import { reportAdmission } from '../../../src/cli/EditionCli.js';

it('keeps a saved rejection visible to scripts and the operator', () => {
  const rows: string[] = [];
  const exit = reportAdmission({
    score: 0.29, admissionEligible: false, rejectionReasons: ['below-quality-floor'],
  }, { artifact: 'revision' }, line => rows.push(line));
  expect(exit).toBe(3);
  expect(JSON.parse(rows[0])).toEqual({
    artifact: 'revision', score: 0.29, admissionEligible: false, rejectionReasons: ['below-quality-floor'],
  });
});

it('does not report a placeholder score as a real verdict', () => {
  const lines: string[] = [];
  const emit = (s: string) => lines.push(s);
  expect(reportAdmission({
    score: 0, scoreState: 'unscored', admissionEligible: false, rejectionReasons: ['evaluation-degraded'],
  }, {}, emit)).toBe(3);
  expect(JSON.parse(lines[0]).score).toBeNull();
  expect(reportAdmission({ score: 0.7, admissionEligible: true, rejectionReasons: [] }, {}, emit)).toBe(0);
  expect(JSON.parse(lines[1]).admissionEligible).toBe(true);
});
