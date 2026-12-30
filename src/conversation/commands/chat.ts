import { runChatReflect } from './chatReflect.js';
export interface ChatOptions { verbose?: boolean; limit?: number; }
export async function chatCommand(options: ChatOptions = {}): Promise<void> {
  const code = await runChatReflect({ limit: options.limit });
  if (code !== 0) process.exitCode = code;
}
