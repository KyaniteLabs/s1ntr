import fs from 'node:fs';
import path from 'node:path';
export function staleDistPairs(repo) {
  const srcRoot = path.join(repo, 'src');
  const stale = [];
  if (!fs.existsSync(srcRoot)) return stale;
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      if (!ent.name.endsWith('.ts') || ent.name.endsWith('.d.ts')) continue;
      const rel = path.relative(srcRoot, full).replace(/\.ts$/, '.js');
      const dist = path.join(repo, 'dist', rel);
      if (!fs.existsSync(dist) || fs.statSync(full).mtimeMs > fs.statSync(dist).mtimeMs + 1000) stale.push(rel);
    }
  };
  walk(srcRoot);
  return stale;
}
