import os from 'node:os';
import path from 'node:path';
export function resolveDreamQueuePath(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const override = env.SINTER_DREAM_QUEUE_PATH?.trim();
  return override ? path.resolve(override) : path.join(env.HOME || home, '.sinter', 'dreams', 'queue.json');
}
export function resolveGardenPidPath(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string { return path.join(env.HOME || home, '.sinter', 'garden.pid'); }
