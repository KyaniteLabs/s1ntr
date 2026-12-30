import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('own-key membership', () => {
  it('uses Object.hasOwn for uppercase maps, because `in` accepts prototype names', () => {
    const hits: string[] = [];
    const member = /\bin\s+[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/;
    for (const file of walk(path.resolve('src'))) {
      const lines = readFileSync(file, 'utf8').split('\n');
      let block = false;
      lines.forEach((raw, i) => {
        let line = raw;
        if (block) {
          const end = line.indexOf('*/');
          if (end === -1) return;
          block = false;
          line = line.slice(end + 2);
        }
        const start = line.indexOf('/*');
        if (start !== -1) {
          const end = line.indexOf('*/', start + 2);
          if (end === -1) { block = true; line = line.slice(0, start); }
          else line = line.slice(0, start) + line.slice(end + 2);
        }
        const code = line.replace(/\/\/.*$/, '').replace(/'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`/g, '');
        if (member.test(code)) hits.push(`${path.relative(process.cwd(), file)}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
