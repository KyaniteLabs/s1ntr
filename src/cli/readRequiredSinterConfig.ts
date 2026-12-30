import fs from 'node:fs';
export function readRequiredSinterConfig(configPath: string, command: string): Record<string, unknown> {
  let text: string;
  try {
    text = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error(`${command} needs the judge seats from ${configPath}, which does not exist. Run "sinter provider help" to set up a provider, then retry.`);
    }
    throw err;
  }
  return JSON.parse(text) as Record<string, unknown>;
}
