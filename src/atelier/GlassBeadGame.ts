import { readFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { embed, LV_VERSION } from './LatentField.js';
export interface Bead {
  id: string;
  domain: string;
  mean: number;
  dir: string;
  fp: number[];
  indexedAt: string;
  parent_bead_ids?: string[];
  model?: string;
  personaId?: string;
  lv?: number[];
  lvVersion?: number;
  alpha?: number;
}
export interface Thread { a: string; b: string; domainA: string; domainB: string; similarity: number; }
export interface MoveRecord { at: string; kind: 'pairing' | 'duet'; thread: Thread; output: string; }
const AUDIO_DOMAINS = new Set(['strudel', 'tone', 'audio']);
const STATE_DIR = (cwd: string) => join(cwd, '.omx', 'atelier', 'game');
const BEADS = (cwd: string) => join(STATE_DIR(cwd), 'beads.json');
const THREADS = (cwd: string) => join(STATE_DIR(cwd), 'threads.json');
const MOVES = (cwd: string) => join(STATE_DIR(cwd), 'moves.json');
const MOVES_DIR = (cwd: string) => join(STATE_DIR(cwd), 'moves');
export function withGameLock<T>(cwd: string, fn: () => T): T {
  mkdirSync(STATE_DIR(cwd), { recursive: true });
  return withFileLockSync(join(STATE_DIR(cwd), '.game.lock'), fn);
}
function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}
function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
export function parseGameBeads(raw: unknown): Bead[] {
  if (!Array.isArray(raw)) throw new SyntaxError('expected beads JSON array');
  for (const b of raw) {
    if (!isPlainObj(b)
      || typeof b.id !== 'string'
      || typeof b.domain !== 'string'
      || typeof b.dir !== 'string'
      || (b.mean !== undefined && !isFiniteNum(b.mean))
      || (b.fp !== undefined && (!Array.isArray(b.fp) || !b.fp.every(isFiniteNum)))
      || (b.lv !== undefined && (!Array.isArray(b.lv) || !b.lv.every(isFiniteNum)))) {
      throw new SyntaxError('invalid bead entry');
    }
  }
  return raw as Bead[];
}
export function parseGameThreads(raw: unknown): Thread[] {
  if (!Array.isArray(raw)) throw new SyntaxError('expected threads JSON array');
  for (const t of raw) {
    if (!isPlainObj(t)
      || typeof t.a !== 'string'
      || typeof t.b !== 'string'
      || typeof t.domainA !== 'string'
      || typeof t.domainB !== 'string'
      || !isFiniteNum(t.similarity)) {
      throw new SyntaxError('invalid thread entry');
    }
  }
  return raw as Thread[];
}
export function parseGameMoves(raw: unknown): MoveRecord[] {
  if (!Array.isArray(raw)) throw new SyntaxError('expected moves JSON array');
  for (const m of raw) {
    if (!isPlainObj(m)
      || typeof m.at !== 'string'
      || typeof m.kind !== 'string'
      || (m.output !== undefined && typeof m.output !== 'string')
      || !isPlainObj(m.thread)
      || typeof m.thread.a !== 'string'
      || typeof m.thread.b !== 'string'
      || typeof m.thread.domainA !== 'string'
      || typeof m.thread.domainB !== 'string'
      || !isFiniteNum(m.thread.similarity)) {
      throw new SyntaxError('invalid move entry');
    }
  }
  return raw as MoveRecord[];
}
function parseJsonArray<T>(parsed: unknown): T[] {
  if (!Array.isArray(parsed) || !parsed.every(isPlainObj)) throw new SyntaxError('expected JSON array of objects');
  return parsed as T[];
}
export function loadGameJsonArray<T>(filePath: string, tag = 'GlassBeadGame', parser: (raw: unknown) => T[] = parseJsonArray): T[] {
  return readValidatedJsonSync<T[]>(
    filePath,
    parser,
    () => [],
    { tag, holdsLock: true },
  );
}
export function saveGameJsonArray(filePath: string, items: unknown[], parser: (raw: unknown) => unknown[] = parseJsonArray): void {
  writeValidatedJsonSync(filePath, items, parser, { holdsLock: true, indent: 1 });
}
function loadJsonArray<T>(filePath: string, parser: (raw: unknown) => T[] = parseJsonArray): T[] {
  return loadGameJsonArray<T>(filePath, 'GlassBeadGame', parser);
}
export function fingerprint(source: string): number[] {
  const len = source.length;
  if (len === 0) return new Array(8).fill(0);
  const timeConstructs = (source.match(/\b(sin|cos|tan|time|tick|rate|freq|bpm|cpm|tempo|now)\b/gi) ?? []).length;
  const calls = (source.match(/\w+\s*\(/g) ?? []).length;
  const literals = (source.match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? []).length;
  const nums = (source.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const numMean = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
  const numVar = nums.length ? nums.reduce((a, b) => a + (b - numMean) ** 2, 0) / nums.length : 0;
  const lums: number[] = [];
  for (const m of source.matchAll(/#?([0-9a-f]{6})\b/gi)) {
    const v = Number.parseInt(m[1], 16);
    lums.push((0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255);
  }
  const comments = (source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) ?? []).join('').length;
  const lumMean = lums.length ? lums.reduce((a, b) => a + b, 0) / lums.length : 0.5;
  const lumVar = lums.length ? lums.reduce((a, b) => a + (b - lumMean) ** 2, 0) / lums.length : 0;
  const norm = (v: number, scale: number) => Math.min(1, v / scale);
  return [
    norm(len, 20000),
    norm(timeConstructs / (len / 1000), 20),
    norm(calls / (len / 1000), 80),
    norm(literals / (len / 1000), 40),
    norm(Math.sqrt(numVar), 500),
    lumMean,
    norm(Math.sqrt(lumVar), 0.5),
    norm(comments / len, 0.3),
  ];
}
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : Math.max(-1, Math.min(1, dot / (Math.sqrt(na) * Math.sqrt(nb))));
}
export function indexBeads(cwd: string): { added: number; total: number; backfilled?: number } {
  return withGameLock(cwd, () => {
    const trendPath = join(cwd, '.omx', 'atelier', 'lessons', 'trend.jsonl');
    const beads = loadJsonArray<Bead>(BEADS(cwd), parseGameBeads);
  const known = new Set(beads.map(b => b.id));
  let added = 0;
  if (existsSync(trendPath)) {
    for (const line of readFileSync(trendPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as { domain?: string; axes?: string; artifact?: string; event_type?: string; score?: number };
        if (!row.artifact || !row.domain) continue;
        const m = /D=([\d.]+) A=([\d.]+) R=([\d.]+) N=([\d.]+)/.exec(row.axes ?? '');
        const governed = !m && row.event_type === 'governed_scored' && typeof row.score === 'number';
        if (!m && !governed) continue;
        const mean = m ? m.slice(1).map(Number).reduce((a, b) => a + b, 0) / 4 : (row.score as number) * 5;
        const id = basename(row.artifact);
        if (known.has(id)) continue;
        const sourcePath = join(row.artifact, 'source.txt');
        if (!existsSync(sourcePath)) continue;
        const source = readFileSync(sourcePath, 'utf8');
        const prompt = existsSync(join(row.artifact, 'prompt.txt')) ? readFileSync(join(row.artifact, 'prompt.txt'), 'utf8').slice(0, 200) : '';
        const fp = fingerprint(source);
        const m2 = /D=([\d.]+) A=([\d.]+) R=([\d.]+) N=([\d.]+)/.exec(row.axes ?? '');
        const axes = m2 ? { D: Number(m2[1]), A: Number(m2[2]), R: Number(m2[3]), N: Number(m2[4]) } : { D: 3, A: 3, R: 3, N: 3 };
        const personaPath = join(cwd, '.omx', 'atelier', 'personas', 'active-persona.json');
        let personaId: string | undefined;
        try { personaId = (JSON.parse(readFileSync(personaPath, 'utf8')) as { id?: string }).id; } catch { /* no persona assigned */ }
        let model: string | undefined;
        try {
          const traceDir = join(process.env.HOME || '.', '.sinter', 'reasoning');
          const traces = readdirSync(traceDir).filter((f: string) => f.endsWith('.json')).slice(-30);
          for (const tf of traces) {
            try {
              const t = JSON.parse(readFileSync(join(traceDir, tf), 'utf8')) as { prompt?: string; model?: string; rawOutput?: string };
              if (t.rawOutput && t.rawOutput.includes(row.artifact.slice(-20))) { model = t.model; break; }
            } catch { /* unreadable or non-JSON trace: skip it, model attribution is best-effort */ }
          }
        } catch { /* no reasoning-trace dir: model stays unattributed */ }
        beads.push({
          id,
          domain: row.domain,
          mean,
          dir: row.artifact,
          fp,
          lv: embed({ source, prompt, fp, axes }),
          lvVersion: LV_VERSION,
          model: model ?? (row as { model?: string }).model,
          personaId: personaId ?? (row as { persona?: string }).persona,
          indexedAt: new Date().toISOString(),
        });
        known.add(id);
        added += 1;
      } catch { /* skip malformed rows */ }
    }
  }
  let backfilled = 0;
  for (const bead of beads) {
    if (!bead.lv) {
      const srcPath = join(bead.dir, 'source.txt');
      if (existsSync(srcPath)) {
        const src = readFileSync(srcPath, 'utf8');
        const promptPath = join(bead.dir, 'prompt.txt');
        const prompt = existsSync(promptPath) ? readFileSync(promptPath, 'utf8').slice(0, 200) : '';
        const fp = Array.isArray(bead.fp) ? bead.fp : fingerprint(src);
        const mVal = typeof bead.mean === 'number' ? bead.mean : 3;
        bead.lv = embed({ source: src, prompt, fp, axes: { D: mVal, A: mVal, R: mVal, N: mVal } });
        bead.lvVersion = LV_VERSION;
        backfilled += 1;
      }
    }
  }
  beads.sort((a, b) => (a.mean ?? 0) - (b.mean ?? 0));
  mkdirSync(STATE_DIR(cwd), { recursive: true });
  saveGameJsonArray(BEADS(cwd), beads, parseGameBeads);
  return { added, total: beads.length, backfilled };
  });
}
export function findThreads(cwd: string, options: { threshold?: number; max?: number } = {}): Thread[] {
  return withGameLock(cwd, () => {
  const beads = loadJsonArray<Bead>(BEADS(cwd), parseGameBeads);
  loadJsonArray<Thread>(THREADS(cwd), parseGameThreads);
  const threads: Thread[] = [];
  for (let i = 0; i < beads.length; i++) {
    for (let j = i + 1; j < beads.length; j++) {
      const a = beads[i], b = beads[j];
      if (a.domain === b.domain) continue;
      if (!Array.isArray(a.fp) || !Array.isArray(b.fp)) continue;
      const similarity = cosineSimilarity(a.fp, b.fp);
      if (similarity >= (options.threshold ?? 0.995)) { threads.push({ a: a.id, b: b.id, domainA: a.domain, domainB: b.domain, similarity }); }
    }
  }
  const PER_PAIR_CAP = 40;
  const byPair = new Map<string, Thread[]>();
  for (const t of threads) {
    const key = [t.domainA, t.domainB].sort().join('|');
    const bucket = byPair.get(key);
    if (bucket) bucket.push(t);
    else byPair.set(key, [t]);
  }
  const capped: Thread[] = [];
  for (const bucket of byPair.values()) {
    bucket.sort((x, y) => y.similarity - x.similarity);
    capped.push(...bucket.slice(0, PER_PAIR_CAP));
  }
  capped.sort((x, y) => y.similarity - x.similarity);
  const kept = capped.slice(0, options.max ?? 200);
  saveGameJsonArray(THREADS(cwd), kept, parseGameThreads);
  return kept;
  });
}
function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function duetPlayable(dirA: string, dirB: string, title: string): string {
  const safeTitle = escapeHtmlAttr(title);
  const segA = `${encodeURIComponent(basename(dirname(dirA)))}/${encodeURIComponent(basename(dirA))}`;
  const segB = `${encodeURIComponent(basename(dirname(dirB)))}/${encodeURIComponent(basename(dirB))}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>${safeTitle}</title>
<style>body{margin:0;background:#0b0b12;color:#eee;font-family:ui-monospace,monospace;padding:16px}
h3{color:#f59e0b;margin:0 0 6px}.duet{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:900px){.duet{grid-template-columns:1fr}}
iframe{width:100%;height:70vh;border:0;border-radius:10px;background:#000}
#both{padding:14px 22px;font:800 16px system-ui;background:linear-gradient(90deg,#f59e0b,#ec4899);color:#111;border:0;border-radius:10px;cursor:pointer;margin-bottom:12px}
.note{color:#94a3b8;font-size:12px;margin:0 0 12px}</style></head>
<body><h3>${safeTitle} — a Glass Bead Game duet</h3>
<button id="both" onclick="document.querySelectorAll('iframe').forEach(f=>{try{const b=f.contentDocument.getElementById('sinter-strudel-play')||f.contentDocument.getElementById('sinter-tone-start');if(b)b.click();}catch(e){console.warn('duet trigger failed',e)}})">&#9654; Play both</button>
<p class="note">Two sound-domain artworks found structurally isomorphic. The move is the pairing; play them together.</p>
<div class="duet">
<iframe src="../../${segA}/playable.html"></iframe>
<iframe src="../../${segB}/playable.html"></iframe>
</div></body></html>`;
}
export function playMove(cwd: string): MoveRecord | null {
  return withGameLock(cwd, () => {
  const beads = loadJsonArray<Bead>(BEADS(cwd), parseGameBeads);
  const byId = new Map(beads.map(b => [b.id, b]));
  const threads = loadJsonArray<Thread>(THREADS(cwd), parseGameThreads);
  const moves = loadJsonArray<MoveRecord>(MOVES(cwd), parseGameMoves);
  const played = new Set(moves.map(m => `${m.thread.a}|${m.thread.b}`));
  const thread = threads.find(t => !played.has(`${t.a}|${t.b}`) && !played.has(`${t.b}|${t.a}`));
  if (!thread) return null;
  const a = byId.get(thread.a);
  const b = byId.get(thread.b);
  if (!a || !b) return null;
  mkdirSync(MOVES_DIR(cwd), { recursive: true });
  const isAudioPair = AUDIO_DOMAINS.has(a.domain) && AUDIO_DOMAINS.has(b.domain);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let output: string;
  if (isAudioPair) {
    output = join(MOVES_DIR(cwd), `${stamp}-${a.id.slice(0, 8)}-x-${b.id.slice(0, 8)}.duet.html`);
    writeAtomicSync(output, duetPlayable(a.dir, b.dir, `${a.domain} x ${b.domain}`));
  } else {
    output = join(MOVES_DIR(cwd), `${stamp}-${a.id.slice(0, 8)}-x-${b.id.slice(0, 8)}.md`);
    const dims = ['code size', 'time-construct density', 'call density', 'literal density', 'numeric spread', 'palette luminance', 'palette contrast', 'comment density'];
    const resonance = a.fp .map((v, i) => ({ dim: dims[i], delta: Math.abs(v - b.fp[i]) })) .sort((x, y) => x.delta - y.delta) .slice(0, 3)
      .map(r => `${r.dim} (|Δ|=${r.delta.toFixed(3)})`)
      .join(', ');
    writeAtomicSync(output, [
      `# Move: ${a.domain} × ${b.domain}`,
      '',
      `**${a.dir}** (mean ${a.mean.toFixed(2)}) × **${b.dir}** (mean ${b.mean.toFixed(2)})`,
      '',
      `Thread strength: cosine ${thread.similarity.toFixed(4)} across domains.`,
      `Strongest resonances: ${resonance}.`,
      '',
      'The move is the pairing: two works from different domains sharing one structure.',
    ].join('\n'));
  }
  const record: MoveRecord = { at: new Date().toISOString(), kind: isAudioPair ? 'duet' : 'pairing', thread, output };
  moves.push(record);
  saveGameJsonArray(MOVES(cwd), moves, parseGameMoves);
  return record;
  });
}
