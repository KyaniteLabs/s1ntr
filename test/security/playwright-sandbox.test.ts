import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium as playwrightChromium } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launchPlaywrightChromium, NO_USABLE_SANDBOX } from '../../src/security/SandboxConfig.js';

type Options = { headless?: boolean; chromiumSandbox?: boolean };
type Launcher = { launch(options: Options): Promise<unknown> };

const helpers = {
  src: (chromium: Launcher, options: Options) => launchPlaywrightChromium(chromium, options),
};

// Playwright's own wording when the host cannot sandbox Chromium.
const SANDBOX_FAILED = 'browserType.launch: Target page, context or browser has been closed\n'
  + 'Browser logs:\nChromium sandboxing failed!\n================================\n';

function fakeChromium(failSandboxed?: Error) {
  const calls: Options[] = [];
  return {
    calls,
    async launch(options: Options) {
      calls.push(options);
      if (options.chromiumSandbox && failSandboxed) throw failSandboxed;
      return { sandboxed: options.chromiumSandbox };
    },
  };
}

function onPlatform(platform: NodeJS.Platform) {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform });
  return () => Object.defineProperty(process, 'platform', { value: original });
}

const repoRoot = path.resolve(__dirname, '../..');
const helperFiles = [
  path.join('src', 'security', 'SandboxConfig.ts'),
  // The shared launcher added by the Puppeteer-to-Playwright consolidation: its own
  // chromium.launch call is the sanctioned path every other caller goes through.
  path.join('src', 'utils', 'playwrightBrowser.ts'),
];

const PLAYWRIGHT_SOURCE_EXTENSIONS = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

function isScannedSourceFile(filePath: string): boolean {
  return PLAYWRIGHT_SOURCE_EXTENSIONS.test(filePath);
}

function collectSourceFiles(baseDir: string, roots: string[]): string[] {
  return roots.flatMap((root) => {
    try {
      return readdirSync(path.join(baseDir, root), { recursive: true, encoding: 'utf8' })
        .filter(isScannedSourceFile)
        .map((f) => path.join(root, f));
    } catch { return []; }
  });
}

function sourceFiles() {
  const roots = ['src', ...readdirSync(path.join(repoRoot, 'packages')).map((name) => path.join('packages', name, 'src'))];
  return collectSourceFiles(repoRoot, roots);
}

// A `/` directly after one of these tokens can only open a regex literal; after
// anything else (identifier, number, `)`, `]`, a closing quote) it is division.
const REGEX_PRECEDERS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^',
]);
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'case', 'new', 'delete', 'void', 'do', 'else', 'yield', 'await', 'throw']);

/**
 * Walk JS/TS source while keeping exact offsets and line numbers:
 * - Replaces `//` and `/* ... *\/` comments with spaces (preserving `\n`).
 * - Properly tokenizes `'...'`, `"..."`, and `` `...${...}...` `` strings so
 *   comment markers inside strings are never treated as comments and code
 *   inside `${...}` template expressions remains visible to the scanner (#1718).
 * - Tokenizes `/.../flags` regex literals the same way, so quotes or comment
 *   markers inside a regex body cannot desync the tokenizer (#2048). A `/`
 *   opens a regex only after a token that cannot end an expression.
 * - When `blankStrings` is true, blanks string and regex literal interiors with spaces.
 */
function scanJsSource(text: string, blankStrings: boolean): string {
  const out: string[] = [];
  const len = text.length;
  const templateBraceDepths: number[] = [];
  // Last significant token pushed as code: a word (identifier, keyword, number)
  // or one punctuation character. Empty at the start of the file.
  let prev = '';
  let i = 0;

  const pushBlank = (slice: string) => {
    out.push(slice.replace(/[^\n]/g, ' '));
  };

  const pushCode = (slice: string) => {
    out.push(slice);
    for (const ch of slice) {
      if (ch === ' ' || ch === '\n') continue;
      prev = /[$\w]/.test(ch) && /^\w|^\$/.test(prev) ? prev + ch : ch;
    }
  };

  // Inside a string or regex literal: blanked when strings are blanked, verbatim otherwise.
  const pushLiteral = (slice: string) => {
    if (blankStrings) pushBlank(slice);
    else out.push(slice);
  };

  // Index just past the body and flags of a regex literal whose opening `/` is at
  // `start - 1`; -1 when no closing `/` follows on the same line (a regex literal
  // cannot span lines), in which case the `/` is left as a division operator.
  const regexEnd = (start: number): number => {
    let inClass = false;
    for (let j = start; j < len; j += 1) {
      const c = text[j]!;
      if (c === '\\') { j += 1; continue; }
      if (c === '\n') return -1;
      if (inClass) { if (c === ']') inClass = false; continue; }
      if (c === '[') inClass = true;
      else if (c === '/') {
        j += 1;
        while (j < len && /[a-z]/i.test(text[j]!)) j += 1;
        return j;
      }
    }
    return -1;
  };

  const scanTemplateBody = () => {
    while (i < len) {
      const ch = text[i]!;
      if (ch === '\\' && i + 1 < len) {
        const pair = text.slice(i, i + 2);
        if (blankStrings) pushBlank(pair);
        else out.push(pair);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out.push('`');
        i += 1;
        return;
      }
      if (ch === '$' && text[i + 1] === '{') {
        out.push('${');
        i += 2;
        templateBraceDepths.push(0);
        return;
      }
      if (blankStrings && ch !== '\n') out.push(' ');
      else out.push(ch);
      i += 1;
    }
  };

  while (i < len) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i + 2);
      const stop = end === -1 ? len : end;
      pushBlank(text.slice(i, stop));
      i = stop;
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      pushBlank(text.slice(i, stop));
      i = stop;
      continue;
    }

    if (ch === '/' && (prev === '' || REGEX_PRECEDERS.has(prev) || REGEX_KEYWORDS.has(prev))) {
      const end = regexEnd(i + 1);
      if (end !== -1) {
        pushLiteral(text.slice(i, end));
        i = end;
        prev = '0';   // a regex literal is a value: a following `/` is division
        continue;
      }
    }

    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out.push(quote);
      i += 1;
      while (i < len) {
        const c = text[i]!;
        if (c === '\\' && i + 1 < len) {
          pushLiteral(text.slice(i, i + 2));
          i += 2;
          continue;
        }
        if (c === quote) {
          out.push(quote);
          i += 1;
          break;
        }
        if (c === '\n') {
          out.push('\n');
          i += 1;
          break;
        }
        if (blankStrings) out.push(' ');
        else out.push(c);
        i += 1;
      }
      prev = quote;
      continue;
    }

    if (ch === '`') {
      out.push('`');
      i += 1;
      scanTemplateBody();
      // `${` hands over to an expression (a `/` there opens a regex); a closing backtick ends a value.
      prev = text.startsWith('${', i - 2) ? '(' : '`';
      continue;
    }

    if (templateBraceDepths.length > 0) {
      if (ch === '{') {
        templateBraceDepths[templateBraceDepths.length - 1]! += 1;
        pushCode(ch);
        i += 1;
        continue;
      }
      if (ch === '}') {
        const depth = templateBraceDepths[templateBraceDepths.length - 1]!;
        if (depth === 0) {
          templateBraceDepths.pop();
          pushCode('}');
          i += 1;
          scanTemplateBody();
          prev = text.startsWith('${', i - 2) ? '(' : '`';
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
        pushCode(ch);
        i += 1;
        continue;
      }
    }

    pushCode(ch);
    i += 1;
  }

  return out.join('');
}

function stripComments(text: string): string {
  return scanJsSource(text, false);
}

// Blank out comments and string literals, keeping offsets and line numbers.
function stripCommentsAndStrings(text: string): string {
  return scanJsSource(text, true);
}

// Every package that re-exports `chromium`: `@playwright/test` and `playwright-core`
// are Playwright too, so a launch imported through them must not slip the gate (#2048).
const PLAYWRIGHT_SPECIFIER = String.raw`['"](?:playwright|playwright-core|@playwright/test)['"]`;

const PLAYWRIGHT_IMPORT = new RegExp(String.raw`(?:from\s*|import\s*\(\s*|require\s*\(\s*)${PLAYWRIGHT_SPECIFIER}`);

/**
 * Lines where a file that imports or re-exports Playwright — ESM, dynamic
 * import(), or require(), including `import x = require(...)` and re-export
 * laundering — reaches Chromium other than by importing `chromium` under its
 * own name and passing it to launchPlaywrightChromium, or by reading path
 * metadata (`chromium.executablePath()`) that cannot launch anything.
 */
function chromiumMisuses(source: string): number[] {
  const noComments = stripComments(source);
  if (!PLAYWRIGHT_IMPORT.test(noComments)) return [];
  const text = stripCommentsAndStrings(source);
  const line = (index: number) => text.slice(0, index).split('\n').length;
  const isCodeAt = (index: number) => text[index] === noComments[index];
  const bad = new Set<number>();

  // Re-export laundering (#2008): `export * from 'playwright'`, `export * as pw from ...`,
  // `export { chromium } from ...`, `export { chromium as pw } from 'playwright-core'`,
  // `export { default } from ...`. Only type-only re-exports are allowed.
  for (const m of noComments.matchAll(new RegExp(String.raw`\bexport\s+(?!type\b)\*(?:\s+as\s+[$\w]+)?\s+from\s*${PLAYWRIGHT_SPECIFIER}`, 'g'))) {
    if (isCodeAt(m.index)) bad.add(line(m.index));
  }
  for (const m of noComments.matchAll(new RegExp(String.raw`\bexport\s+(?!type\b)\{([^}]*)\}\s*from\s*${PLAYWRIGHT_SPECIFIER}`, 'g'))) {
    if (!isCodeAt(m.index)) continue;
    const specifiers = m[1]!.split(',').map((s) => s.trim()).filter(Boolean);
    if (specifiers.some((spec) => !/^type\s+\S/.test(spec))) {
      bad.add(line(m.index));
    }
  }

  // Namespace, default, or `import x = require(...)` imports (#1718).
  for (const m of noComments.matchAll(new RegExp(String.raw`\bimport\s+(?!type\b)(?:\*\s+as\s+[$\w]+|[$\w]+(?:\s*,\s*(?:\*\s+as\s+[$\w]+|\{[^}]*\}))?)\s+from\s*${PLAYWRIGHT_SPECIFIER}`, 'g'))) {
    if (isCodeAt(m.index)) bad.add(line(m.index));
  }
  for (const m of noComments.matchAll(new RegExp(String.raw`\bimport\s+(?!type\b)[$\w]+\s*=\s*require\s*\(\s*${PLAYWRIGHT_SPECIFIER}\s*\)`, 'g'))) {
    if (isCodeAt(m.index)) bad.add(line(m.index));
  }

  // Aliased or rest-destructured imports of `chromium` / `default` (#1718).
  for (const m of noComments.matchAll(new RegExp(String.raw`\{([^}]*)\}\s*(?:from\s*|=\s*\(?\s*(?:await\s+)?(?:import|require)\s*\(\s*)${PLAYWRIGHT_SPECIFIER}`, 'g'))) {
    if (!isCodeAt(m.index)) continue;
    const beforeBrace = noComments.slice(0, m.index);
    if (/\b(?:import|export)\s+type\s*$/.test(beforeBrace)) continue;
    if (/(?:\bchromium|['"]chromium['"]|\bdefault|['"]default['"])\s*(?:as\b|:)|\.\.\./.test(m[1]!)) {
      bad.add(line(m.index));
    }
  }

  // Non-destructured `require('playwright')` / `import('playwright')` laundering (#2008, #1718).
  for (const m of noComments.matchAll(new RegExp(String.raw`\b(?:import|require)\s*\(\s*${PLAYWRIGHT_SPECIFIER}\s*\)`, 'g'))) {
    if (!isCodeAt(m.index)) continue;
    const before = noComments.slice(0, m.index);
    const after = noComments.slice(m.index + m[0].length);
    const isTypeImport = m[0].startsWith('import') && (
      /\btypeof\s+$/.test(before)
      || /^\s*\.\s*[A-Z][$\w]*/.test(after)
    );
    const destructured = /\}\s*=\s*\(?\s*(?:await\s+)?$/.test(before);
    const directExecPath = /^\s*\.\s*chromium\s*\.\s*executablePath\s*\(/.test(after);
    const discardedProbe = /(?:^|[;{}])\s*(?:await\s+)?$/.test(before) && /^\s*(?:;|\r?\n|\}|$)/.test(after);
    if (!isTypeImport && !destructured && !directExecPath && !discardedProbe) {
      bad.add(line(m.index));
    }
  }

  for (const m of text.matchAll(/\bchromium\b/g)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    const passed = /\b(?:launchPlaywrightChromium|acquirePlaywrightChromium)\s*\(\s*$/.test(before) && /^\s*,/.test(after);
    const esmImported = /\bimport\s+\{[^}]*$/.test(before) && /^[^}]*\}\s*from\s*/.test(after);
    const destructuredImport = /\{[^}]*$/.test(before)
      && !/\bexport\s+(?:const|let|var)\s+\{[^}]*$/.test(before)
      && /^[^}]*\}\s*=\s*\(?\s*(?:await\s+)?(?:import|require)\s*\(\s*/.test(after);
    const typed = /\btypeof\s+$/.test(before);
    // Path metadata cannot launch a browser; only a direct `.executablePath()`
    // call is allowed (aliasing the method out still flags).
    const pathOnly = /^\s*\.\s*executablePath\s*\(/.test(after);
    if (!passed && !esmImported && !destructuredImport && !typed && !pathOnly) bad.add(line(m.index));
  }
  return [...bad].sort((x, y) => x - y);
}

// Playwright adds --no-sandbox to every Chromium launch unless chromiumSandbox
// is true, whatever the args say (#1685).
describe('Playwright Chromium sandbox', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  for (const [name, launch] of Object.entries(helpers)) {
    describe(name, () => {
      it('launches sandboxed unless LIMINAL_DISABLE_SANDBOX=true', async () => {
        for (const value of ['', 'false']) {
          vi.stubEnv('LIMINAL_DISABLE_SANDBOX', value);
          const chromium = fakeChromium();
          expect(await launch(chromium, { headless: true })).toEqual({ sandboxed: true });
          expect(chromium.calls).toEqual([{ headless: true, chromiumSandbox: true }]);
        }
        vi.stubEnv('LIMINAL_DISABLE_SANDBOX', 'true');
        const chromium = fakeChromium();
        expect(await launch(chromium, { headless: true })).toEqual({ sandboxed: false });
        expect(chromium.calls).toHaveLength(1);
      });

      it('runs unsandboxed only on a Linux host that cannot sandbox Chromium', async () => {
        vi.stubEnv('LIMINAL_DISABLE_SANDBOX', '');
        const restore = onPlatform('linux');
        try {
          const noSandbox = fakeChromium(new Error(SANDBOX_FAILED));
          expect(await launch(noSandbox, {})).toEqual({ sandboxed: false });
          expect(noSandbox.calls.map((c) => c.chromiumSandbox)).toEqual([true, false]);

          const otherFailure = fakeChromium(new Error('Executable doesn\'t exist at /nowhere/chrome'));
          await expect(launch(otherFailure, {})).rejects.toThrow('Executable doesn\'t exist');
          expect(otherFailure.calls).toHaveLength(1);
        } finally { restore(); }

        const restoreMac = onPlatform('darwin');
        try {
          const macFailure = fakeChromium(new Error(SANDBOX_FAILED));
          await expect(launch(macFailure, {})).rejects.toThrow('Chromium sandboxing failed');
          expect(macFailure.calls).toHaveLength(1);
        } finally { restoreMac(); }
      });
    });
  }

  it('the src helper names the same sandbox-failure pattern it matches', () => {
    const text = readFileSync(path.join(repoRoot, helperFiles[0]!), 'utf8');
    expect(text).toContain('NO_USABLE_SANDBOX');
    expect(NO_USABLE_SANDBOX.test('No usable sandbox!')).toBe(true);
    expect(NO_USABLE_SANDBOX.test('Executable doesn\'t exist at /nowhere/chrome')).toBe(false);
  });

  // The real Playwright error path, with a fake browser that fails the way
  // Chrome does on a host without a usable sandbox. No browser starts.
  it.runIf(process.platform === 'linux')('falls back on the error Playwright really throws', async () => {
    vi.stubEnv('LIMINAL_DISABLE_SANDBOX', '');
    const dir = mkdtempSync(path.join(tmpdir(), 'fake-chrome-'));
    try {
      const executablePath = path.join(dir, 'chrome');
      writeFileSync(executablePath, [
        '#!/bin/sh',
        'for a in "$@"; do [ "$a" = "--no-sandbox" ] && { echo unsandboxed >> "$(dirname "$0")/calls"; echo "fake: unsandboxed" >&2; exit 1; }; done',
        'echo sandboxed >> "$(dirname "$0")/calls"',
        'echo "[1:1:FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox! If you are running on Ubuntu 23.10+ ..." >&2',
        'exit 1',
      ].join('\n'));
      chmodSync(executablePath, 0o755);
      await expect(launchPlaywrightChromium(playwrightChromium, { executablePath, timeout: 15000 }))
        .rejects.toThrow('fake: unsandboxed');
      expect(readFileSync(path.join(dir, 'calls'), 'utf8').split('\n').filter(Boolean))
        .toEqual(['sandboxed', 'unsandboxed']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30000);

  // The scanner below must catch every way around the helpers, including the
  // bypasses review found in its first version (#1718, #2008).
  it('the launch scanner flags every way around the helpers', () => {
    const imp = "import { chromium } from 'playwright';\n";
    const ok = [
      `${imp}await launchPlaywrightChromium(chromium, {});`,
      "const { chromium } = await import('playwright');\nb = await launchPlaywrightChromium(chromium, { headless: true });",
      `${imp}let b: Awaited<ReturnType<typeof chromium.launch>>;\nb = await launchPlaywrightChromium(chromium, {});`,
      "import type { Browser } from 'playwright';\nconst { chromium } = await import('playwright');\nawait launchPlaywrightChromium(chromium, {});",
      `${imp}// chromium.launch() is wrapped\nconst name = 'chromium';\nawait launchPlaywrightChromium(chromium, {});`,
      "const { chromium } = require('playwright');\nawait launchPlaywrightChromium(chromium, {});",
      "const { chromium } = require('playwright');\nconst p = chromium.executablePath();\nawait launchPlaywrightChromium(chromium, {});",
      "const preferredPath = require('playwright').chromium.executablePath();",
      "export type { Browser } from 'playwright';",
      "export type * from 'playwright';",
      "export { type Browser, type Page } from 'playwright';",
      "type Browser = import('playwright').Browser;",
      "import foo from './other.js'\nimport { chromium } from 'playwright';\nawait launchPlaywrightChromium(chromium, {});",
      "// import * as pw from 'playwright';\nimport { chromium } from 'playwright';\n/* chromium.launch({}) */\nconst doc = \"export * from 'playwright'\";\nawait launchPlaywrightChromium(chromium, {});",
      // `@playwright/test` and `playwright-core` re-export chromium too; through the helper that is fine.
      "import { test, chromium } from '@playwright/test';\nawait launchPlaywrightChromium(chromium, {});",
      "import { chromium } from 'playwright-core';\nawait launchPlaywrightChromium(chromium, {});",
      `${imp}const re = /chromium\\.launch\\(\\)/; await launchPlaywrightChromium(chromium, {});`,
      `${imp}const re = /["']/g.test(s); await launchPlaywrightChromium(chromium, {});`,
    ];
    for (const text of ok) expect(chromiumMisuses(text), text).toEqual([]);
    const bypasses = [
      `${imp}await chromium.launch({});`,
      `${imp}await chromium\n  .launch({});`,
      `${imp}await chromium['launch']({});`,
      `${imp}await chromium[\`launch\`]({});`,
      `${imp}await chromium.launchPersistentContext('/tmp', {});`,
      "import { chromium as pw } from 'playwright';\nawait pw.launch({});",
      "import /* c */ { chromium /* c */ as pw } from 'playwright';\nawait pw.launch({});",
      "import { chromium as pw } from 'playwright-core';\nawait launchPlaywrightChromium(pw, {});",
      "const { chromium: pw } = await import('playwright');\nawait pw.launch({});",
      "const { chromium /* c */ : pw } = require('playwright');\nawait pw.launch({});",
      `${imp}const { launch } = chromium;\nawait launch({});`,
      "const { chromium: { launch } } = await import('playwright');\nawait launch({});",
      `${imp}const bt = chromium;\nawait bt.launch({});`,
      "import * as pw from 'playwright';\nawait pw.chromium.launch({});",
      "import /* c */ * as pw from 'playwright';\nawait pw.chromium.launch({});",
      "import pw from 'playwright';\nawait pw.chromium.launch({});",
      "const { chromium } = require('playwright');\nawait chromium.launch({});",
      "const { chromium: pw } = require('playwright');\nawait pw.launch({});",
      "const { ...pw } = require('playwright');\nawait pw.chromium.launch({});",
      "const pw = require('playwright-core');\nawait pw.chromium.launch({});",
      "const pw = await import('playwright');\nawait pw['chrom' + 'ium'].launch({});",
      "import pw = require('playwright');\nawait pw.chromium.launch({});",
      "const { chromium } = require('playwright');\nconst ep = chromium.executablePath;\nawait ep();",
      // Re-export laundering (#2008)
      "export { chromium } from 'playwright';",
      "export { chromium } from 'playwright-core';",
      "export * from 'playwright';",
      "export * from 'playwright-core';",
      "export * as pw from 'playwright';",
      "export /* c */ * from 'playwright';",
      "export { chromium as pw } from 'playwright-core';",
      "export { default as pw } from 'playwright';",
      "export { type Browser, chromium } from 'playwright';",
      `${imp}export { chromium };`,
      "export const { chromium } = await import('playwright');",
      "export const { chromium } = require('playwright');",
      "module.exports = require('playwright');",
      "export default require('playwright');",
      // Block comments / strings / template expressions (#1718)
      "const banner = '/* not a comment';\nimport { chromium } from 'playwright';\nawait chromium.launch({});\nconst tail = 'still not a comment */';",
      `${imp}const out = ` + '`${await chromium.launch({})}`;',
      // Specifier-bound gate (#2048 residual): `@playwright/test` and `playwright-core` re-export chromium.
      "import { chromium } from '@playwright/test';\nawait chromium.launch({});",
      "import { chromium as pw } from '@playwright/test';\nawait pw.launch({});",
      "import { chromium } from 'playwright-core';\nawait chromium.launch({});",
      "import pw from '@playwright/test';\nawait pw.chromium.launch({});",
      "const { chromium } = require('@playwright/test');\nawait chromium.launch({});",
      "export { chromium } from '@playwright/test';",
      // Regex literals (#2048 residual): quotes or comment markers in the body must not desync the tokenizer.
      `${imp}const re = /["']/g; chromium.launch({});`,
      `${imp}const re = /"/.test(s); chromium.launch({});`,
      `${imp}const re = /\\* looks like a comment *\\//; chromium.launch({});`,
      `${imp}const re = [/"/, /'/]; chromium.launch({});`,
      `${imp}return /"/; chromium.launch({});`,
      `${imp}x = cond\n? /"/\n: z; chromium.launch({});`,
      // Division is not a regex: visible only if `/ h; const s = '` is not taken for a regex body.
      `${imp}const ratio = w / h; const s = '/'; chromium.launch({});`,
    ];
    for (const text of bypasses) expect(chromiumMisuses(text), text).not.toEqual([]);
  });

  it('scans .cjs source files and strips block comments without corrupting strings (#1718)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pw-scanner-cjs-'));
    try {
      const cjsPath = path.join(dir, 'src', 'bypass.cjs');
      mkdirSync(path.dirname(cjsPath), { recursive: true });
      writeFileSync(cjsPath, [
        'const note = "/* not a comment";',
        "const { chromium } = require('playwright');",
        '/* safe comment: chromium.launch({}) */',
        'chromium',
        '  .launch({});',
        'const tail = "end */";',
      ].join('\n'));
      const discovered = collectSourceFiles(dir, ['src']);
      expect(discovered).toEqual([path.join('src', 'bypass.cjs')]);
      const content = readFileSync(path.join(dir, discovered[0]!), 'utf8');
      expect(chromiumMisuses(content)).toEqual([4]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // Only the src helper calls chromium.launch. Everything else goes through it.
  it('every Chromium launch in src and packages goes through launchPlaywrightChromium', () => {
    const misuses: string[] = [];
    let launches = 0;
    for (const file of sourceFiles()) {
      if (helperFiles.includes(file)) continue;
      const text = readFileSync(path.join(repoRoot, file), 'utf8');
      misuses.push(...chromiumMisuses(text).map((line) => `${file}:${line}`));
      launches += [...stripCommentsAndStrings(text).matchAll(/(?:launchPlaywrightChromium|acquirePlaywrightChromium)\(\s*chromium\s*,/g)].length;
    }
    expect(misuses).toEqual([]);
    expect(launches).toBeGreaterThanOrEqual(5);
  });
});
