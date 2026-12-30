import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

const mockSpawn = vi.hoisted(() => vi.fn());
vi.mock('child_process', () => ({ spawn: mockSpawn }));

import { captureMicAudio } from '../../../packages/audio-core/src/MicCapture.js';

describe('W1-26 MicCapture abnormal termination', () => {
  it('rejects when ffmpeg terminates with null exit code (SIGKILL) without user stop', async () => {
    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    const fakeChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    });
    mockSpawn.mockReturnValue(fakeChild);
    try {
      const promise = captureMicAudio();
      fakeChild.emit('close', null, 'SIGKILL');
      await expect(promise).rejects.toThrow(/signal SIGKILL/);
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });
});
