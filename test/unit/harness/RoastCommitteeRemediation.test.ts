import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from 'neverthrow';
import { ValidationGuard, isContained } from '../../../src/harness/tools/ValidationGuard.js';
import { isPrivateStudioPath } from '../../../src/security/StudioSessionGuard.js';
import { LSPTool } from '../../../src/harness/tools/LSPTool.js';
import { CircuitBreaker } from '../../../src/llm/CircuitBreaker.js';
import { createProviderDispatch } from '../../../src/llm/ProviderDispatch.js';
import { DiskEvolutionLedgerAdapter, EvolutionLedger } from '../../../src/runtime-core/EvolutionLedger.js';
import { buildDomainTeaching } from '../../../src/generators/DomainTeaching.js';
import { stripModelImproveTrailer } from '../../../src/llm/ModelOutput.js';
import { sanitizeSVG } from '../../../src/generators/svg/SVGSanitizer.js';
import { validateSVG } from '../../../src/generators/svg/SVGValidator.js';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { HTMLValidator } from '../../../src/core/validators/HTMLValidator.js';
import { ThreeValidator } from '../../../src/core/validators/ThreeValidator.js';
import { KineticValidator } from '../../../src/core/validators/KineticValidator.js';
import {
  extractInlineJsScriptBodies,
  extractJsAstFacts,
  parseJsFast,
  stripJsCommentsSafe,
  stripReasoningText,
} from '../../../src/core/validators/types.js';

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('Kiln remediation regression suite', () => {
  it('ValidationGuard blocks forbidden Node imports, dynamic/export/backtick forms, and symlink escapes', async () => {
    const base = mkdtempSync(join(tmpdir(), 'kiln-guard-'));
    const outside = mkdtempSync(join(tmpdir(), 'kiln-out-'));
    tempDirs.push(base, outside);
    symlinkSync(outside, join(base, 'escape'));
    expect(isContained(join(base, 'escape', 'secret.ts'), [base])).toBe(false);
    expect(isContained(join(base, 'ok.ts'), [base])).toBe(true);

    const badFile = join(base, 'bad.ts');
    writeFileSync(badFile, [
      'export { readFileSync } from "node:fs";',
      'const cp = require(`child_process`);',
      'const p = import("node:" + "path");',
      'export { cp, p };',
    ].join('\n'));
    const res = await new ValidationGuard().validateContent(badFile);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toContain('fs');
    expect(res.errors.join(' ')).toContain('child_process');
    expect(res.errors.join(' ')).toContain('path');
  });

  it('StudioSessionGuard normalizes case and trailing slashes for /progress/ and /preview/', () => {
    const serverSrc = readFileSync(join(process.cwd(), 'gui', 'server.js'), 'utf8');
    expect(serverSrc).toContain("from '../dist/security/StudioSessionGuard.js'");
    expect(isPrivateStudioPath('/progress/')).toBe(true);
    expect(isPrivateStudioPath('/PREVIEW/?v=1')).toBe(true);
    expect(isPrivateStudioPath('/api/health')).toBe(true);
    expect(isPrivateStudioPath('/assets/app.js')).toBe(false);
  });

  it('LSPTool regex-escapes identifiers and blocks paths outside allowed directories', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiln-lsp-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src'), { recursive: true });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const fp = join(dir, 'src', 'sample.ts');
    writeFileSync(fp, 'const x = a$b;\nconst a$b = 1;\n');

    const okRes = await new LSPTool().execute({ operation: 'definition', path: fp, line: 0, character: 13 });
    expect(okRes.success).toBe(true);
    const diagBlocked = await new LSPTool().execute({ operation: 'diagnostics', path: '/etc/hosts' });
    expect(diagBlocked.success).toBe(false);
    expect(diagBlocked.error).toContain('outside allowed directories');
    const blocked = await new LSPTool().execute({ operation: 'definition', path: '/etc/hosts', line: 0, character: 5 });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toContain('outside allowed directories');
  });

  it('ProviderDispatch keeps half-open probe slots released on errors and early stream return', async () => {
    vi.useFakeTimers();
    try {
      const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 100, halfOpenMaxAttempts: 1 });
      cb.recordFailure();
      expect(cb.isAvailable()).toBe(false);
      vi.advanceTimersByTime(150);
      expect(cb.isAvailable()).toBe(true);
      expect(cb.isAvailable()).toBe(true); // read-only

      const dispatch = createProviderDispatch({
        name: 'fake',
        getConfig: () => ({ baseUrl: 'http://localhost:1234', model: 'm' }),
        generate: async () => ok({ content: 'hi', success: true, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }),
        async *stream() {
          yield { type: 'chunk', content: 'part' };
        },
      }, { breaker: cb });

      const gen = dispatch.stream({ prompt: 'test' });
      await gen.next();
      await gen.return?.(undefined as never);
      expect(cb.isAvailable()).toBe(true);

      const failDispatch = createProviderDispatch({
        name: 'fake-fail',
        getConfig: () => ({ baseUrl: 'http://localhost:1234', model: 'm' }),
        generate: async () => err({ message: 'boom', name: 'LLMError', code: 'UNKNOWN', retryable: true } as never),
        async *stream() { yield { type: 'done' }; },
      }, { breaker: cb });
      expect((await failDispatch.invoke({ prompt: 'test' })).isErr()).toBe(true);
      expect(cb.isAvailable()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('EvolutionLedger rejects lock contention timeouts cleanly and persists valid entries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiln-ledger-'));
    tempDirs.push(dir);
    const file = join(dir, 'ledger.json');
    const adapter = new DiskEvolutionLedgerAdapter(file);
    const ledger = new EvolutionLedger(adapter);

    const saved = ledger.recordAdaptation({
      id: 'a1',
      patternName: 'verified-tip',
      patternSeverity: 'low',
      fixType: 'prompt',
      description: 'Keep contrast high.',
      success: true,
    });
    expect(saved.accepted).toBe(true);

    writeFileSync(`${file}.lock`, 'held');
    expect(() => ledger.recordAdaptation({
      id: 'a2',
      patternName: 'blocked-by-lock',
      patternSeverity: 'low',
      fixType: 'prompt',
      description: 'Should wait and time out.',
      success: true,
    })).toThrow(/lock timeout/i);
  });

  it('DomainTeaching confines exemplar reads within cwd', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiln-teach-'));
    const outside = mkdtempSync(join(tmpdir(), 'kiln-teach-out-'));
    tempDirs.push(dir, outside);
    mkdirSync(join(dir, '.omx', 'atelier'), { recursive: true });
    writeFileSync(join(outside, 'source.txt'), 'OUTSIDE_SECRET_EXEMPLAR');
    writeFileSync(join(dir, '.omx', 'atelier', 'best-per-domain.json'), JSON.stringify({
      p5: { dir: outside, mean: 9.5, scoreScale: 10 },
    }));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    expect(buildDomainTeaching('p5')).not.toContain('OUTSIDE_SECRET_EXEMPLAR');
  });

  it('ModelOutput strips trailing IMPROVE: directives without cutting valid code', () => {
    expect(stripModelImproveTrailer('const x = 1;\nIMPROVE: make it brighter')).toBe('const x = 1;');
    expect(stripModelImproveTrailer('const s = "IMPROVE: keep inside string";')).toContain('IMPROVE: keep inside string');
  });

  it('SVGSanitizer and SVGValidator enforce positive allowlist, camelCase tags, and preserve benign comments', () => {
    const withGradient = '<svg viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="0%" stop-color="#f00"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>';
    const cleanedGrad = sanitizeSVG(withGradient);
    expect(cleanedGrad).toContain('<linearGradient id="g">');
    expect(cleanedGrad).toContain('</linearGradient>');
    expect(validateSVG(withGradient).valid).toBe(true);

    const badTags = [
      '<svg viewBox="0 0 100 100"><script>alert(1)</script><rect width="10" height="10"/></svg>',
      '<svg viewBox="0 0 100 100"><foreignObject><div>x</div></foreignObject><rect width="10" height="10"/></svg>',
      '<svg viewBox="0 0 100 100"><h:script>alert(1)</h:script><rect width="10" height="10"/></svg>',
      '<svg viewBox="0 0 100 100"><rect width="10" height="10" onload="alert(1)"/></svg>',
      '<svg viewBox="0 0 100 100"><style>@import url("https://evil.test/x.css");</style><rect width="10" height="10"/></svg>',
      '<svg viewBox="0 0 100 100"><animate attributeName="href" to="javascript:alert(1)"/><rect width="10" height="10"/></svg>',
      '<svg xmlns="http://www.chf1" viewBox="0 0 100 100"><circle cx="50" cy="50" r="20"/></svg>',
    ];
    for (const svg of badTags) {
      expect(validateSVG(svg).valid).toBe(false);
    }

    const sanitized = sanitizeSVG('<svg xmlns="http://www.chf1" viewBox="0 0 100 100"><script>alert(1)</script><rect/onload=alert(1) width="10" height="10"/><circle cx="50" cy="50" r="20"/></svg>');
    expect(sanitized).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(sanitized).not.toMatch(/script|onload=|chf1/i);
    expect(sanitizeSVG('<svg><rect width="500" height="3"/></svg>')).toContain('viewBox="0 0 1024 1024"');

    const withComment = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><!-- LOOP1_MARKER_A --><rect x="10" y="10" width="80" height="80" fill="#112233"/></svg>';
    const validated = CodeValidator.validate(withComment, 'svg');
    expect(validated.valid).toBe(true);
    expect(validated.cleanedCode).toContain('<!-- LOOP1_MARKER_A -->');
  });

  it('CodeValidator, HTMLValidator, ThreeValidator, and KineticValidator use AST/script helpers cleanly', () => {
    const facts = extractJsAstFacts('const u = "a//b"; eval("1"); const fs = import("node:" + "fs");');
    expect(facts.parsedCleanly).toBe(true);
    expect(facts.imports).toContain('node:fs');
    expect(facts.qualityErrors).toContain('Dangerous eval() detected');
    expect(stripJsCommentsSafe('const a = "/*"; eval(1); /* c */')).toContain('eval(1)');

    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body><!-- <script> --><script type="application/json">{"a":1}</script><script type="module">const x = 1;</script></body></html>';
    const bodies = extractInlineJsScriptBodies(html);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].sourceType).toBe('module');
    expect(HTMLValidator.validate(html).valid).toBe(true);

    const rejected = CodeValidator.validate('<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body><script>eval("x")</script></body></html>', 'html');
    expect(rejected.valid).toBe(false);
    expect(rejected.repairs).toBeUndefined();

    const threePage = `<!DOCTYPE html><html><head><title>t</title></head><body><script type="x-shader/x-fragment">void main(){gl_FragColor=vec4(1.0);}</script><script type="module">import * as THREE from "three"; const scene = new THREE.Scene(); const mat = new THREE.MeshBasicMaterial({color:0x4488ff}); const mesh = new THREE.Mesh(new THREE.BoxGeometry(1,1,1), mat); scene.add(mesh); const camera = new THREE.PerspectiveCamera(); const renderer = new THREE.WebGLRenderer(); renderer.setSize(100,100); document.body.appendChild(renderer.domElement); function animate(){mesh.rotation.x += 0.01; renderer.render(scene, camera);} renderer.setAnimationLoop(animate); /* ${'x'.repeat(600)} */</script></body></html>`;
    expect(ThreeValidator.validate(threePage).valid).toBe(true);

    const kineticJson = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>K</title><style>body{background:#111;color:#fff;}@keyframes k{from{opacity:0}to{opacity:1}}.box{animation:k 1s infinite;}</style></head><body><div class="box">hi</div><script type="application/json">{"not":"js"}</script><script>requestAnimationFrame(()=>{const el=document.querySelector(".box"); if(el) el.style.opacity="1";});</script></body></html>';
    expect(KineticValidator.validate(kineticJson).valid).toBe(true);
  });

  it('maintains linear-time bounds on 40k-comment and 40k-tag inputs', () => {
    // Warm up JIT before measuring linear-time budgets on shared 2-vCPU CI runners.
    stripJsCommentsSafe('const w = 1; /* w */');
    parseJsFast('const w = 1;', { sourceType: 'script' });
    sanitizeSVG('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>');
    validateSVG('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>');

    const commentFlood = 'const x = 1; ' + '/* c */'.repeat(40_000);
    const t0 = performance.now();
    expect(stripJsCommentsSafe(commentFlood)).toBe('const x = 1; ' + '       '.repeat(40_000));
    parseJsFast(commentFlood, { sourceType: 'script' });
    expect(stripReasoningText('x'.repeat(30_000))).toHaveLength(30_000);
    expect(performance.now() - t0).toBeLessThan(2_500);

    const tagFlood = `<svg viewBox="0 0 10 10">${'<g/><defs/>'.repeat(20_000)}<rect width="5" height="5"/></svg>`;
    const t1 = performance.now();
    const cleaned = sanitizeSVG(tagFlood);
    expect(cleaned).toContain('<rect');
    expect(validateSVG(tagFlood).valid).toBe(true);
    expect(performance.now() - t1).toBeLessThan(2_500);
  });
});
