import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  TARGET_DOMAINS,
  MAX_PER_DOMAIN,
  readPerDomainCounts,
  readDomainArchives,
  diffArchiveAdmissions,
  pickUnderfilledDomains,
  buildDomainPrompt,
  dreamThemeFromTask,
  readPerDomainTopQuality,
  classifyFailure,
  parseScoreLine,
  buildGovernedGenerateArgs,
  governedGeneratorEnv,
} from './self-improve-domains.mjs';
import { appendLedgerRecord, resolveLedgerWritePath } from './self-improve-ledger.mjs';
import { DreamQueue } from '../../dist/dreaming/DreamQueue.js';
import { PROVIDER_DEFAULTS } from '../../dist/config/ProviderRuntime.js';
import { resolveDreamQueuePath } from '../../dist/dreaming/dreamQueuePath.js';
const COUNT = Math.max(1, parseInt(process.argv[2] || '6', 10));
const GEN_TIMEOUT_MS = Math.max(60_000, parseInt(process.env.SINTER_GEN_TIMEOUT_MS || '480000', 10));
const ARCHIVE = path.join(os.homedir(), '.sinter', 'archive', 'quality_archive.json');
const DREAM_QUEUE_PATH = resolveDreamQueuePath();
const LEDGER = resolveLedgerWritePath();
const OUTROOT = '.quality/rsi';
fs.mkdirSync(OUTROOT, { recursive: true });
const IDEAS = [
  'a tide pool of bioluminescent anemones breathing with the cursor',
  'brass clockwork constellations that wind and unwind on a slate sky',
  'a meadow of paper wildflowers bending under procedural wind',
  'molten glass ribbons folding into impossible knots, warm on cool',
  'a migration of origami birds across a high-key dawn gradient',
  'crystalline frost spreading across a dark pane, then thawing',
  'a market of floating lanterns drifting over an indigo canal',
  'sand mandala grains self-assembling and scattering on touch',
  'neon koi circling a still pond under falling cherry petals',
  'a topographic map breathing like a slow tide, earthy contours',
];
const readArchive = () => {
  try {
    const d = JSON.parse(fs.readFileSync(ARCHIVE, 'utf-8'));
    if (d.archives && typeof d.archives === 'object') { return Object.values(d.archives).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0); }
    return (d.outputs || d.entries || []).length;
  } catch { return 0; }
};
const gardenHealth = () => {
  try {
    const out = execFileSync(process.execPath, ['bin/sinter', 'garden', 'status'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], });
    const m = out.match(/Health:\s*([\d.]+)%/); return m ? parseFloat(m[1]) : null;
  } catch { return null; }
};
const codeSha = () => {
  try { return execSync('git rev-parse HEAD', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
};
const distBuiltAt = () => { try { return fs.statSync('dist/index.js').mtime.toISOString(); } catch { return null; } };
const gitPorcelain = () => {
  try { return execSync('git status --porcelain', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
};
const gitBranch = () => {
  try { return execSync('git branch --show-current', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
};
const stamp = new Date().toISOString();
const beforeDomains = readPerDomainCounts(ARCHIVE);
const beforeArchives = readDomainArchives(ARCHIVE);
const before = { archive: readArchive(), health: gardenHealth() };
const dirty = gitPorcelain().length > 0;
const branch = gitBranch();
const cycleSeed = Math.floor(Math.random() * 1e6);
const topQuality = readPerDomainTopQuality(ARCHIVE);
const targetDomains = pickUnderfilledDomains(beforeDomains, TARGET_DOMAINS, MAX_PER_DOMAIN, COUNT, cycleSeed, topQuality);
console.log(`=== self-improve cycle (${COUNT} gens) @ ${stamp} ===`);
console.log(`before: archive=${before.archive} health=${before.health}% targets=[${targetDomains.join(', ')}]`);
const dreamQueue = new DreamQueue({ persistPath: DREAM_QUEUE_PATH });
const scores = [];
const evals = [];
const failures = [];
const STDERR_LOG = `${OUTROOT}/stderr_${Date.now()}.log`;
for (let i = 0; i < COUNT; i++) {
  const dreamTask = i === 0 ? dreamQueue.dequeue() ?? null : null;
  const dreamTheme = dreamTask ? dreamThemeFromTask(dreamTask) : null;
  const idea = dreamTheme ?? IDEAS[(before.archive + i) % IDEAS.length];
  const domain = targetDomains[i];
  const prompt = `${buildDomainPrompt(domain, idea)} — cycle ${stamp} #${i + 1}`;
  const tag = `${OUTROOT}/g_${Date.now()}_${i + 1}`;
  try {
    const out = execFileSync(
      'node',
      buildGovernedGenerateArgs(prompt, domain, tag),
      {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: GEN_TIMEOUT_MS,
        env: { ...process.env, ...governedGeneratorEnv(domain, PROVIDER_DEFAULTS.minimax), SINTER_TEACH_STRICT: '1', LIMINAL_LOG_LEVEL: process.env.LIMINAL_LOG_LEVEL || 'info', },
      },
    );
    const parsed = parseScoreLine(out);
    const s = parsed.score;
    if (s != null) {
      scores.push(s);
      evals.push({ domain, score: s, degraded: parsed.degraded, evalFailureClass: parsed.evalFailureClass, evalConfidence: parsed.evalConfidence });
    }
    if (dreamTask) {
      if (s != null) dreamQueue.complete(dreamTask.id, { candidateDescriptor: [], parentIds: dreamTask.sources.map((src) => src.id) });
      else dreamQueue.fail(dreamTask.id);
    }
    const degTag = parsed.degraded ? ` [degraded:${parsed.evalFailureClass ?? '?'}]` : '';
    console.log(`  [${i + 1}/${COUNT}] domain=${domain} score=${s ?? 'n/a'}${degTag}${dreamTask ? ` dream=${dreamTask.id}` : ''}  "${idea.slice(0, 32)}…"`);
  } catch (e) {
    if (dreamTask) dreamQueue.fail(dreamTask.id);
    const timedOut = e.signal === 'SIGTERM' && e.status == null;
    const fullErr = String(e.stderr || '');
    const fullOut = String(e.stdout || '');
    try {
      fs.appendFileSync(STDERR_LOG, `\n=== [${i + 1}/${COUNT}] domain=${domain} ===\n--- stderr ---\n${fullErr}\n--- stdout ---\n${fullOut}\n`);
    } catch { /* sidecar logging is best-effort */ }
    const errTail = fullErr.trim().slice(-200);
    const outTail = fullOut.trim().slice(-200);
    const errLine = fullErr.split('\n').reverse()
      .find((l) => /error|failed|❌|exception/i.test(l))?.trim();
    const rateLimited = /429|rate.?limit|usage limit/i.test(`${fullErr} ${fullOut}`);
    const lastStage = (fullOut.match(/\[stage-timing\][^\n]*/g) || []).pop();
    const reason = rateLimited
      ? 'RATE-LIMITED — stopping cycle early'
      : timedOut
        ? `TIMEOUT — domain=${domain} exceeded ${GEN_TIMEOUT_MS / 1000}s and was killed${lastStage ? ` (last completed stage: ${lastStage.slice(0, 80)})` : ''}`
        : (errLine || errTail || outTail || String(e.message || '')).slice(0, 120);
    const failureClass = classifyFailure(`${reason} ${fullErr} ${fullOut}`);
    failures.push({ domain, failureClass });
    console.log(`  [${i + 1}/${COUNT}] FAILED${dreamTask ? ` (dream=${dreamTask.id})` : ''} [${failureClass}]: ${reason}`);
    if (rateLimited) break;
  }
}
const afterDomains = readPerDomainCounts(ARCHIVE);
const afterArchives = readDomainArchives(ARCHIVE);
const after = { archive: readArchive(), health: gardenHealth() };
const { admitted, floors, tops } = diffArchiveAdmissions(beforeArchives, afterArchives);
const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
let trend = null;
if (scores.length >= 4) {
  const h = Math.floor(scores.length / 2);
  const a = scores.slice(0, h), b = scores.slice(h);
  trend = (b.reduce((x, y) => x + y, 0) / b.length) - (a.reduce((x, y) => x + y, 0) / a.length);
}
const degradedCount = evals.filter((e) => e.degraded).length;
const realScores = evals.filter((e) => !e.degraded).map((e) => e.score);
const meanRealScore = realScores.length ? realScores.reduce((a, b) => a + b, 0) / realScores.length : null;
const failRate = COUNT > 0 ? failures.length / COUNT : 0;
const failureClasses = failures.reduce((acc, f) => { acc[f.failureClass] = (acc[f.failureClass] ?? 0) + 1; return acc; }, {});
const record = {
  ts: stamp, requested: COUNT, completed: scores.length,
  codeSha: codeSha(), distBuiltAt: distBuiltAt(),
  branch, dirty,
  before, after,
  archiveDelta: after.archive - before.archive,
  admitted, floors, tops,
  targetedDomains: targetDomains,
  beforeDomains, afterDomains,
  scores, meanScore: mean, intraCycleTrend: trend,
  realScores, meanRealScore, degradedCount, evals,
  failureClasses, failures, failRate,
};
appendLedgerRecord(record);
console.log(`after:  archive=${after.archive} (Δ+${record.archiveDelta}) admitted=${admitted} health=${after.health}%`);
console.log(`scores: [${scores.map(s => s.toFixed(2)).join(', ')}]  mean=${mean?.toFixed(3) ?? 'n/a'}  intra-trend=${trend?.toFixed(3) ?? 'n/a'}`);
console.log(`real:   ${realScores.length}/${scores.length} non-degraded  meanReal=${meanRealScore?.toFixed(3) ?? 'n/a'}  degraded=${degradedCount}  failRate=${(failRate * 100).toFixed(0)}%`);
if (failures.length) {
  const fc = Object.entries(failureClasses).map(([k, v]) => `${k}×${v}`).join(', ');
  console.log(`failures: ${failures.length} [${fc}]`);
}
console.log(`ledger: appended to ${LEDGER} (${fs.readFileSync(LEDGER, 'utf-8').trim().split('\n').length} cycles total)`);
if (failures.length > 0 || scores.length === 0) process.exitCode = 1;
