import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import { ApplyEditTool } from '../../../../src/harness/tools/ApplyEditTool.js';
import { ReadFileTool } from '../../../../src/harness/tools/ReadFileTool.js';
import { WriteFileTool } from '../../../../src/harness/tools/WriteFileTool.js';
import * as backup from '../../../../src/harness/tools/backup.js';

const args = { path: 'test/example.txt', content: 'updated', oldString: 'old', newString: 'updated' };
afterEach(() => vi.restoreAllMocks());

describe('harness file operation failures', () => {
  it.each([new ApplyEditTool(), new WriteFileTool()])('$name refuses the write when a requested backup fails', async tool => {
    vi.spyOn(fs, 'stat').mockResolvedValue({ isFile: () => true } as never);
    vi.spyOn(fs, 'readFile').mockResolvedValue('old');
    vi.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
    const write = vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined);
    vi.spyOn(backup, 'createBackup').mockResolvedValue({ success: false, error: 'disk full' });
    expect(await tool.execute(args)).toMatchObject({ success: false, error: expect.stringContaining('disk full') });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([new ApplyEditTool(), new ReadFileTool(), new WriteFileTool()])('$name reports read errors without assuming absence', async tool => {
    const error = Object.assign(new Error('drive failed'), { code: 'EIO' });
    vi.spyOn(fs, 'stat').mockRejectedValue(error);
    vi.spyOn(fs, 'readFile').mockRejectedValue(error);
    vi.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
    const write = vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined);
    expect(await tool.execute(args)).toMatchObject({ success: false, error: expect.stringContaining('drive failed') });
    expect(write).not.toHaveBeenCalled();
  });

  it('does not silently overwrite on an unrecognized write mode', async () => {
    vi.spyOn(fs, 'stat').mockRejectedValue(Object.assign(new Error('absent'), { code: 'ENOENT' }));
    vi.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
    const write = vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined);
    expect(await new WriteFileTool().execute({ ...args, mode: 'apend' })).toMatchObject({ success: false });
    expect(write).not.toHaveBeenCalled();
  });
});
