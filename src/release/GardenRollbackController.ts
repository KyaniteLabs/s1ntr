import { PolicyChangeManifest } from './PolicyChangeManifest.js';
export interface RollbackResult { changeId: string; rolledBack: boolean; rollbackTargetId: string | null; reason: string; }
export class GardenRollbackController {
  private readonly manifest: PolicyChangeManifest;
  private readonly rollbackHistory: RollbackResult[] = [];
  constructor(manifest: PolicyChangeManifest) { this.manifest = manifest; }
  rollback(changeId: string, reason: string): RollbackResult {
    const record = this.manifest.getRecord(changeId);
    if (!record) { return { changeId, rolledBack: false, rollbackTargetId: null, reason: 'Change not found' }; }
    if (record.status !== 'promoted') {
      return { changeId, rolledBack: false, rollbackTargetId: null, reason: `Change is ${record.status}, not promoted` };
    }
    const targetId = this.manifest.rollback(changeId);
    const result: RollbackResult = { changeId, rolledBack: true, rollbackTargetId: targetId, reason, };
    this.rollbackHistory.push(result);
    return result;
  }
  rollbackSince(timestamp: string, reason: string): RollbackResult[] {
    const promoted = this.manifest.getByStatus('promoted') .filter(r => r.promotedAt >= timestamp);
    return promoted.map(r => this.rollback(r.id, reason));
  }
  getHistory(): RollbackResult[] { return [...this.rollbackHistory]; }
  canRollback(changeId: string): boolean {
    const record = this.manifest.getRecord(changeId);
    return record?.status === 'promoted';
  }
}
