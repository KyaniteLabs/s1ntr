/**
 * S1NTR DREAM-first opening through the real Studio server (gui/server.js):
 * GET /api/dream/opening → render → seen → take → edit → preview → save → reopen.
 *
 * Real modules together: createApp routes + SinterFS ArchiveEntriesFSAdapter (the
 * archive writer AND reader) + Gallery project store + HTMLWrapper + the DreamQueue
 * file format. The archive entries and queue tasks are FIXTURES written in the real
 * on-disk formats: they exercise the plumbing and failure paths, not a creative
 * round trip with a genuine DREAM.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import http from 'http';

const realFetch = globalThis.__liminalNativeFetch || globalThis.fetch.bind(globalThis);
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

describe('Studio DREAM-first opening (real server, fixture archive)', () => {
  let dir: string;
  let configPath: string;
  let queuePath: string;
  let seenPath: string;
  let galleryPath: string;
  let server: http.Server | undefined;
  let port = 0;
  let createApp: (cfg: string, port?: number) => http.RequestListener;
  const savedEnv: Record<string, string | undefined> = {};

  const digests: Record<string, string> = {};

  async function startServer() {
    server = http.createServer(createApp(configPath));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    port = (server!.address() as { port: number }).port;
  }
  async function stopServer() {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;
  }
  const url = (p: string) => `http://127.0.0.1:${port}${p}`;
  const post = async (p: string, body: unknown) => realFetch(url(p), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dream-opening-studio-'));
    for (const k of ['HOME', 'SINTER_CONFIG_PATH', 'SINTER_PROJECT_ROOT', 'SINTER_DREAM_QUEUE_PATH', 'SINTER_DREAM_SEEN_PATH', 'SINTER_GUI_TOKEN', 'LIMINAL_GUI_TOKEN']) savedEnv[k] = process.env[k];
    process.env.HOME = dir;
    galleryPath = path.join(dir, 'gallery');
    configPath = path.join(dir, 'config.json');
    await fs.writeFile(configPath, JSON.stringify({ galleryPath }), 'utf-8');
    process.env.SINTER_CONFIG_PATH = configPath;
    process.env.SINTER_PROJECT_ROOT = path.join(dir, 'project');
    queuePath = path.join(dir, 'dreams', 'queue.json');
    seenPath = path.join(dir, 'dreams', 'seen.json');
    process.env.SINTER_DREAM_QUEUE_PATH = queuePath;
    process.env.SINTER_DREAM_SEEN_PATH = seenPath;
    delete process.env.SINTER_GUI_TOKEN;
    delete process.env.LIMINAL_GUI_TOKEN;

    // Real archive writer: a DREAM output per run. Newest run scores lower (0.80)
    // than the older one (0.95) and must still open first.
    const { SinterFS } = await import('../../dist/fs/index.js');
    const { ArchiveEntriesFSAdapter } = await import('../../dist/fs/adapters/ArchiveEntries.js');
    const sinterFs = SinterFS.open(process.env.SINTER_PROJECT_ROOT!);
    const adapter = new ArchiveEntriesFSAdapter(sinterFs);
    const outputs = [
      { run: 'run-old', at: '2026-11-20T10:00:00.000Z', score: 0.95, code: 'function setup(){createCanvas(64,64);background(20);}\n' },
      { run: 'run-new-a', at: '2026-11-21T10:00:00.000Z', score: 0.80, code: 'function setup(){createCanvas(64,64);background(200,40,40);}\n' },
      { run: 'run-new-b', at: '2026-11-21T10:00:00.000Z', score: 0.40, code: 'function setup(){createCanvas(64,64);background(40,200,40);}\n' },
    ];
    const tasks = [];
    for (const o of outputs) {
      const digest = sha(o.code);
      digests[o.run] = digest;
      adapter.writeArchiveEntry({
        id: `artifact-${digest.slice(0, 8)}`,
        artifactRef: { uri: `sinter://${digest}` } as never,
        descriptor: { values: [{ axis: 'complexity', value: 0.5 }, { axis: 'entropy', value: 0.5 }] } as never,
        lineage: { artifactId: `a-${digest.slice(0, 8)}`, parentIds: [], provenance: 'dream', createdAt: o.at, runId: o.run } as never,
        qualityScore: o.score,
        signals: {} as never,
        archivedAt: '2026-01-01T00:00:00.000Z',
        dreamAdmission: {
          admissionEligible: true,
          artifactDigest: digest,
          evidenceDigest: sha(`evidence-${digest}`),
          artifact: { domain: 'p5' as never, prompt: 'fixture prompt', code: o.code },
        },
      } as never);
      tasks.push({
        id: o.run, kind: 'composition', strategy: 'elite-x-elite', sources: [], priority: 1, status: 'completed',
        result: { candidateDescriptor: [], parentIds: [], composition: { artifactDigest: digest } },
        enqueuedAt: o.at, startedAt: o.at, completedAt: o.at,
      });
    }
    sinterFs.close();
    await fs.mkdir(path.dirname(queuePath), { recursive: true });
    await fs.writeFile(queuePath, JSON.stringify({ tasks }, null, 2), 'utf-8');

    ({ createApp } = await import('../../gui/server.js'));
    await startServer();
  }, 120000);

  afterAll(async () => {
    await stopServer();
    for (const k of Object.keys(savedEnv)) {
      if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
    }
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('fresh opening: newest run wins over a higher-scoring older run; no network generation needed', async () => {
    const res = await realFetch(url('/api/dream/opening'));
    expect(res.status).toBe(200);
    const s = await res.json() as { state: string; candidate: { outputId: string; score: number; runId: string; code: string }; eligible: number; unseenRemaining: number };
    expect(s.state).toBe('selected');
    expect(s.candidate.runId).toBe('run-new-a');
    expect(s.candidate.score).toBe(0.80);
    expect(s.candidate.outputId).toBe(`dream:${digests['run-new-a']}`);
    expect(sha(s.candidate.code)).toBe(digests['run-new-a']);
    expect(s.eligible).toBe(3);
    expect(s.unseenRemaining).toBe(3);
    expect(await fs.readFile(seenPath, 'utf-8').catch(() => null)).toBeNull();
  });

  it('render returns the exact output wrapped for the stage with the sandbox CSP', async () => {
    const outputId = `dream:${digests['run-new-a']}`;
    const res = await realFetch(url(`/api/dream/opening/render?outputId=${encodeURIComponent(outputId)}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('background(200,40,40)');
    const csp = res.headers.get('Content-Security-Policy') || '';
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain("frame-ancestors 'self'");
    const bad = await realFetch(url('/api/dream/opening/render?outputId=dream:0000'));
    expect(bad.status).toBe(400);
    const missing = await realFetch(url(`/api/dream/opening/render?outputId=dream:${'0'.repeat(64)}`));
    expect(missing.status).toBe(404);
  });

  it('selection alone consumes nothing; seen is only written on an explicit successful presentation', async () => {
    await realFetch(url('/api/dream/opening'));
    const again = await (await realFetch(url('/api/dream/opening'))).json() as { candidate: { outputId: string } };
    expect(again.candidate.outputId).toBe(`dream:${digests['run-new-a']}`);
    const bad = await post('/api/dream/opening/seen', { outputId: 'dream:zzz' });
    expect(bad.status).toBe(400);
    expect(await fs.readFile(seenPath, 'utf-8').catch(() => null)).toBeNull();
    const ok = await post('/api/dream/opening/seen', { outputId: `dream:${digests['run-new-a']}` });
    expect(ok.status).toBe(200);
    const store = JSON.parse(await fs.readFile(seenPath, 'utf-8')) as { version: number; seen: Record<string, string> };
    expect(store.version).toBe(1);
    expect(Object.keys(store.seen)).toEqual([digests['run-new-a']]);
    const next = await (await realFetch(url('/api/dream/opening'))).json() as { candidate: { outputId: string; runId: string; score: number }; unseenRemaining: number };
    expect(next.candidate.runId).toBe('run-new-b');
    expect(next.candidate.score).toBe(0.40);
    expect(next.unseenRemaining).toBe(2);
  });

  it('"Show another" never writes the DREAM archive or queue', async () => {
    const before = sha(await fs.readFile(queuePath, 'utf-8'));
    await realFetch(url('/api/dream/opening'));
    await realFetch(url(`/api/dream/opening/render?outputId=${encodeURIComponent(`dream:${digests['run-new-b']}`)}`));
    expect(sha(await fs.readFile(queuePath, 'utf-8'))).toBe(before);
    expect(await fs.readdir(galleryPath).catch(() => [])).toEqual([]);
  });

  let takeProject = '';
  it('"Work from this" creates an editable take whose v1 is the exact DREAM source', async () => {
    const res = await post('/api/dream/opening/take', { outputId: `dream:${digests['run-new-b']}` });
    expect(res.status).toBe(200);
    const body = await res.json() as { project: string; artifactDigest: string; runId: string; domain: string };
    takeProject = body.project;
    expect(takeProject).toBe(`dream-take-${digests['run-new-b'].slice(0, 12)}`);
    expect(body.runId).toBe('run-new-b');
    const again = await (await post('/api/dream/opening/take', { outputId: `dream:${digests['run-new-b']}` })).json() as { project: string };
    expect(again.project).toBe(takeProject);
    const dirs = await fs.readdir(galleryPath);
    expect(dirs).toHaveLength(1);
    const v1 = await fs.readFile(path.join(galleryPath, dirs[0], 'v1.js'), 'utf-8');
    expect(sha(v1)).toBe(digests['run-new-b']);
    const opened = await (await realFetch(url(`/api/take/${takeProject}`))).json() as { version: number; code: string; contentType: string; domain: string; iterations: unknown[]; provenance: { kind: string; artifactDigestPrefix: string; artifactDigest: string; outputId: string; runId: string; archiveEntryId: string } };
    expect(opened.version).toBe(1);
    expect(sha(opened.code)).toBe(digests['run-new-b']);
    expect(opened.contentType).toBe('code');
    expect(opened.domain).toBe('p5');
    expect(opened.iterations).toHaveLength(1);
    expect(opened.provenance.kind).toBe('dream-take');
    expect(opened.provenance.artifactDigestPrefix).toBe(digests['run-new-b'].slice(0, 12));
    // Durable provenance sidecar: output id → run → archive entry, on disk.
    expect(opened.provenance.artifactDigest).toBe(digests['run-new-b']);
    expect(opened.provenance.outputId).toBe(`dream:${digests['run-new-b']}`);
    expect(opened.provenance.runId).toBe('run-new-b');
    const sidecar = JSON.parse(await fs.readFile(path.join(galleryPath, dirs[0], 'take.json'), 'utf-8')) as { kind: string; artifactDigest: string };
    expect(sidecar.kind).toBe('dream-take');
    expect(sidecar.artifactDigest).toBe(digests['run-new-b']);
  });

  it('edit → preview the revision (sandboxed) → save the version I want', async () => {
    const take = await (await realFetch(url(`/api/take/${takeProject}`))).json() as { code: string };
    const revised = take.code.replace('background(40,200,40)', 'background(40,40,220)');
    expect(revised).not.toBe(take.code);
    const preview = await post(`/api/take/${takeProject}/preview`, { code: revised });
    expect(preview.status).toBe(200);
    const html = await preview.text();
    expect(html).toContain('background(40,40,220)');
    expect(preview.headers.get('Content-Security-Policy') || '').toContain('sandbox allow-scripts');
    const empty = await post(`/api/take/${takeProject}/version`, { code: '   ' });
    expect(empty.status).toBe(400);
    expect((await empty.json() as { ok?: boolean }).ok).toBeUndefined();
    const saved = await post(`/api/take/${takeProject}/version`, { code: revised });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ ok: true, version: 2 });
  });

  it('quit + relaunch: the same take reopens at the saved version with the change present', async () => {
    await stopServer();
    await startServer();
    const opened = await (await realFetch(url(`/api/take/${takeProject}`))).json() as { version: number; code: string; iterations: Array<{ version: number }> };
    expect(opened.version).toBe(2);
    expect(opened.code).toContain('background(40,40,220)');
    expect(opened.iterations.map(i => i.version)).toEqual([1, 2]);
    // The exact v1 source is still there: the origin was preserved.
    const dirs = await fs.readdir(galleryPath);
    expect(sha(await fs.readFile(path.join(galleryPath, dirs[0], 'v1.js'), 'utf-8'))).toBe(digests['run-new-b']);
    // Seen state survived the restart too: only run-new-a was presented. run-new-b
    // was rendered but never marked seen (rendering alone consumes nothing).
    const s = await (await realFetch(url('/api/dream/opening'))).json() as { candidate: { runId: string } };
    expect(s.candidate.runId).toBe('run-new-b');
    await post('/api/dream/opening/seen', { outputId: `dream:${digests['run-new-b']}` });
    const s2 = await (await realFetch(url('/api/dream/opening'))).json() as { candidate: { runId: string } };
    expect(s2.candidate.runId).toBe('run-old');
  });

  it('a DREAM take of a shader output is stored as an editable standalone HTML composition', async () => {
    // Add a shader-domain output in a newer run (fixture, real archive writer).
    const { SinterFS } = await import('../../dist/fs/index.js');
    const { ArchiveEntriesFSAdapter } = await import('../../dist/fs/adapters/ArchiveEntries.js');
    const code = 'precision highp float; uniform float iTime; void main(){ gl_FragColor = vec4(1.0, 0.5, 0.0, 1.0); }';
    const digest = sha(code);
    const sinterFs = SinterFS.open(process.env.SINTER_PROJECT_ROOT!);
    new ArchiveEntriesFSAdapter(sinterFs).writeArchiveEntry({
      id: `artifact-${digest.slice(0, 8)}`, artifactRef: { uri: `sinter://${digest}` } as never, descriptor: { values: [{ axis: 'complexity', value: 0.5 }, { axis: 'entropy', value: 0.5 }] } as never,
      lineage: { artifactId: `a-${digest.slice(0, 8)}`, parentIds: [], provenance: 'dream', createdAt: '2026-11-22T10:00:00.000Z', runId: 'run-shader' } as never,
      qualityScore: 0.6, signals: {} as never, archivedAt: '2026-01-01T00:00:00.000Z',
      dreamAdmission: { admissionEligible: true, artifactDigest: digest, evidenceDigest: sha('e'), artifact: { domain: 'shader' as never, prompt: 'fixture', code } },
    } as never);
    sinterFs.close();
    const q = JSON.parse(await fs.readFile(queuePath, 'utf-8')) as { tasks: unknown[] };
    q.tasks.push({ id: 'run-shader', kind: 'composition', strategy: 'elite-x-elite', sources: [], priority: 1, status: 'completed',
      result: { candidateDescriptor: [], parentIds: [], composition: { artifactDigest: digest } }, enqueuedAt: '2026-11-22T10:00:00.000Z', completedAt: '2026-11-22T10:00:00.000Z' });
    await fs.writeFile(queuePath, JSON.stringify(q, null, 2), 'utf-8');
    const s = await (await realFetch(url('/api/dream/opening'))).json() as { candidate: { outputId: string; domain: string } };
    expect(s.candidate.domain).toBe('shader');
    const rendered = await realFetch(url(`/api/dream/opening/render?outputId=${encodeURIComponent(s.candidate.outputId)}`));
    expect(await rendered.text()).toContain('gl_FragColor');
    const take = await (await post('/api/dream/opening/take', { outputId: s.candidate.outputId })).json() as { project: string };
    const opened = await (await realFetch(url(`/api/take/${take.project}`))).json() as { contentType: string; domain: string; code: string; provenance: { artifactDigest: string; runId: string } };
    expect(opened.contentType).toBe('html');
    expect(opened.domain).toBe('shader');
    expect(opened.code).toContain('gl_FragColor');
    expect(opened.provenance.artifactDigest).toBe(digest);
    expect(opened.provenance.runId).toBe('run-shader');
  });
});

describe('Studio opening with an empty profile (the real fallback)', () => {
  let dir: string;
  let server: http.Server | undefined;
  let port = 0;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dream-opening-empty-'));
    for (const k of ['HOME', 'SINTER_CONFIG_PATH', 'SINTER_PROJECT_ROOT', 'SINTER_DREAM_QUEUE_PATH', 'SINTER_DREAM_SEEN_PATH']) savedEnv[k] = process.env[k];
    process.env.HOME = dir;
    const configPath = path.join(dir, 'config.json');
    await fs.writeFile(configPath, JSON.stringify({ galleryPath: path.join(dir, 'gallery') }), 'utf-8');
    process.env.SINTER_CONFIG_PATH = configPath;
    process.env.SINTER_PROJECT_ROOT = path.join(dir, 'project');
    process.env.SINTER_DREAM_QUEUE_PATH = path.join(dir, 'no-queue.json');
    process.env.SINTER_DREAM_SEEN_PATH = path.join(dir, 'seen.json');
    const { createApp } = await import('../../gui/server.js');
    server = http.createServer(createApp(configPath));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    port = (server!.address() as { port: number }).port;
  }, 120000);

  afterAll(async () => {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    for (const k of Object.keys(savedEnv)) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('empty archive + no queue → no-candidates with no gaps, no files written, gallery still works', async () => {
    const res = await realFetch(`http://127.0.0.1:${port}/api/dream/opening`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: 'no-candidates', candidate: null, eligible: 0, unseenRemaining: 0, gaps: [], queueCorrupt: false });
    expect(await fs.readdir(path.join(dir, 'no-queue.json')).catch(() => null)).toBeNull();
    expect(await fs.readdir(path.join(dir, 'seen.json')).catch(() => null)).toBeNull();
    const gallery = await realFetch(`http://127.0.0.1:${port}/api/gallery`);
    expect(gallery.status).toBe(200);
    expect(await gallery.json()).toEqual({ projects: [] });
  });

  it('corrupt queue is reported, left in place, and the blank path stays usable', async () => {
    const q = path.join(dir, 'corrupt.json');
    await fs.writeFile(q, '{broken');
    process.env.SINTER_DREAM_QUEUE_PATH = q;
    const s = await (await realFetch(`http://127.0.0.1:${port}/api/dream/opening`)).json() as { state: string; queueCorrupt: boolean; gaps: unknown[] };
    expect(s.state).toBe('no-candidates');
    expect(s.queueCorrupt).toBe(true);
    expect(s.gaps).toEqual([{ reason: 'corrupt-queue', count: 1 }]);
    expect(await fs.readFile(q, 'utf-8')).toBe('{broken');
    expect((await fs.readdir(dir)).filter(f => f.startsWith('corrupt.json'))).toEqual(['corrupt.json']);
  });
});
