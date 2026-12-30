export interface DiffLine { type: 'added' | 'removed' | 'unchanged'; content: string; }
export interface DiffResult { lines: DiffLine[]; added: number; removed: number; identical: boolean; }
export class DiffRenderer {
  private static readonly MAX_LCS_LINES = 5000;
  diff(oldText: string, newText: string): DiffResult {
    const oldLines = oldText.split('\n');
    const newLines = newText.split('\n');
    const useLcs = oldLines.length <= DiffRenderer.MAX_LCS_LINES && newLines.length <= DiffRenderer.MAX_LCS_LINES;
    const { editScript } = useLcs ? this.lcs(oldLines, newLines) : this.sequentialDiff(oldLines, newLines);
    const lines: DiffLine[] = [];
    let added = 0;
    let removed = 0;
    for (const op of editScript) {
      lines.push(op);
      if (op.type === 'added') added++;
      if (op.type === 'removed') removed++;
    }
    return { lines, added, removed, identical: added === 0 && removed === 0, };
  }
  render(result: DiffResult): string {
    if (result.identical) return '(no differences)';
    const parts: string[] = [];
    for (const line of result.lines) {
      switch (line.type) {
        case 'added':
          parts.push(`+ ${line.content}`);
          break;
        case 'removed':
          parts.push(`- ${line.content}`);
          break;
        case 'unchanged':
          parts.push(`  ${line.content}`);
          break;
      }
    }
    return parts.join('\n');
  }
  private lcs(oldLines: string[], newLines: string[]): { editScript: DiffLine[] } {
    const m = oldLines.length;
    const n = newLines.length;
    const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (oldLines[i - 1] === newLines[j - 1]) { dp[i][j] = dp[i - 1][j - 1] + 1; } else { dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]); }
      }
    }
    const editScript: DiffLine[] = [];
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
        editScript.unshift({ type: 'unchanged', content: oldLines[i - 1] });
        i--;
        j--;
      } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
        editScript.unshift({ type: 'added', content: newLines[j - 1] });
        j--;
      } else if (i > 0) {
        editScript.unshift({ type: 'removed', content: oldLines[i - 1] });
        i--;
      }
    }
    return { editScript };
  }
  private sequentialDiff(oldLines: string[], newLines: string[]): { editScript: DiffLine[] } {
    const editScript: DiffLine[] = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i++) {
      const oldLine = oldLines[i];
      const newLine = newLines[i];
      if (oldLine !== undefined && newLine !== undefined) {
        if (oldLine === newLine) { editScript.push({ type: 'unchanged', content: oldLine }); } else {
          editScript.push({ type: 'removed', content: oldLine });
          editScript.push({ type: 'added', content: newLine });
        }
      } else if (oldLine !== undefined) { editScript.push({ type: 'removed', content: oldLine }); } else if (newLine !== undefined) { editScript.push({ type: 'added', content: newLine }); }
    }
    return { editScript };
  }
}
