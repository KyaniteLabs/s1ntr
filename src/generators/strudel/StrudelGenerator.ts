import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { StrudelValidator } from '../../core/validators/StrudelValidator.js';
import { answerCode, pickCodeBlock, splitThinking, withoutThinkTags } from '../../llm/ModelOutput.js';
import { STRUDEL_CRAFT_CONTRACT, STRUDEL_CRAFT_CONTRACT_COMPACT } from '../../prompts/CraftContract.js';
import { deriveParametricMusicPlan } from '../../music/TheoryEngine.js';
const STRUDEL_EXAMPLES = [
  'Mini-notation reference examples (ASCII only, no .out(); prioritize rests ~, dry transients, and phrase variation):',
  '  1. Syncopated Euclidean pocket: s("bd(3,8) ~ [~ hh]").gain(0.78).every(4, x => x.mask("1 0 1 1"))',
  '  2. Phrased modal harmony (dry core): note("<[d3,f3,a3,c4] ~ [g2,b2,d3,f3] [a2,c3,e3,g3]>").s("triangle").lpf(1100).room(0.22)',
  '  3. Call-and-response motif with silence: note("a4 ~ c5 d5 ~ ~ e5 ~").s("pluck").lpf(1400).delay(0.18).delaytime(0.1875)',
  '  4. Bar-4 turnaround contrast: s("bd ~ [~ sn] ~").every(4, x => x.fast(2).gain(0.65)).room(0.12)',
  '  5. Grounded bass with space: note("<d2 ~ d2 ~ c2 ~ a1 ~>").s("sawtooth").lpf(380).gain(0.74)',
  '  6. Sparse upper cadence: note("~ f5 ~ [a5 ~] ~ ~ d5 ~").s("sine").delay(0.24).room(0.24).gain(0.4)',
].join('\n');
export interface StrudelGeneratorOptions extends TierBasedGeneratorOptions { bpm?: number; }
export class StrudelGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('strudel', llmOrConfig); }
  async generate(prompt: string, options?: StrudelGeneratorOptions): Promise<string> {
    await this.resolveConfigIfNeeded();
    const direct = await this.retryStrudelDirect(prompt, options);
    if (direct) return direct;
    const code = await super.generate(prompt, options);
    return this.sanitizeCode(code);
  }
  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const validation = StrudelValidator.validate(code);
    if (!validation.valid) { return { valid: false, error: validation.errors.join('; ') }; }
    const minSize = StrudelValidator.getMinSize();
    if (code.trim().length < minSize) {
      return {
        valid: false,
        error: `Strudel code is too small (${code.trim().length}b) - minimum is ${minSize}b`,
      };
    }
    return { valid: true };
  }
  private sanitizeCode(code: string): string {
    if (!code || code.trim().length === 0) { return ''; }
    let clean = answerCode(code, ['strudel', 'javascript', 'js']);
    clean = clean.replace(/<!--[\s\S]*?-->/g, '');
    clean = clean
      .replace(/<script\b[^>]*\bsrc=["'][^"']*(?:strudel|@strudel)[^"']*["'][^>]*>\s*<\/script>/gi, '')
      .replace(/<script\b[^>]*>/gi, '')
      .replace(/<\/script>/gi, '');
    const codeDivMatch = clean.match(/<div[^>]*class=["'][^"']*code[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (codeDivMatch) { clean = codeDivMatch[1]; } else {
      const preMatch = clean.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
      if (preMatch) { clean = preMatch[1]; }
    }
    clean = clean
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    const lines = clean.split('\n');
    const codeLines: string[] = [];
    let foundCode = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === '' && !foundCode) continue;
      const isComment = trimmed.startsWith('//');
      const isProseSentence = trimmed.split(/\s+/).length >= 4
        && !/[()=[\]{}]/.test(trimmed)
        && !trimmed.startsWith('.')
        && !trimmed.startsWith('$:');
      const hasCodePattern = /[()=[\]{};]|^\s*\.|^\s*\$:/.test(trimmed);
      const hasStrudelSyntax = /\b(stack|s\(|sound|note|n\(|setcpm|setcps|bpm\(|$:|\.(gain|delay|delaytime|room|pan|lpf|hpf|cutoff|resonance|attack|decay|sustain|release|clip|shape|scale|s|slow|fast|every|sometimes)|every\(|fast\(|slow\(|cat\(|seq\(|struct\()/.test(trimmed);
      if (isComment || (!isProseSentence && (hasCodePattern || hasStrudelSyntax))) {
        codeLines.push(line);
        if (hasStrudelSyntax || hasCodePattern) { foundCode = true; }
      }
      // Skip pure explanation lines (natural language without code patterns)
    }
    clean = codeLines.join('\n');
    return clean.trim();
  }
  private resolveBpm(prompt: string, options?: StrudelGeneratorOptions): number {
    if (typeof options?.bpm === 'number' && Number.isFinite(options.bpm)) { return Math.min(220, Math.max(40, Math.round(options.bpm))); }
    return deriveParametricMusicPlan(prompt).bpm;
  }
  private async retryStrudelDirect(prompt: string, options?: StrudelGeneratorOptions): Promise<string | null> {
    const compactTier = this.tier === 'local' || this.tier === 'tiny';
    const contract = compactTier ? STRUDEL_CRAFT_CONTRACT_COMPACT : STRUDEL_CRAFT_CONTRACT;
    const bpm = this.resolveBpm(prompt, options);
    const cpm = Math.round((bpm / 4) * 100) / 100;
    const maxTokens = options?.maxTokens ?? (compactTier ? 1200 : 2500);
    const buildAttempt = (attempt: number, previousError?: string): string => {
      if (attempt === 0) {
        return [
          contract,
          '',
          STRUDEL_EXAMPLES,
          '',
          `Create a Strudel pattern for: ${prompt}`,
          `Set native Strudel tempo with setcpm(${cpm}) (${bpm} BPM = ${cpm} cycles/min) — never use bpm() or .bpm().`,
          'Match the brief instrumentation and mood (solo melodic, ambient pad, polyrhythmic percussion, bassline, or multi-voice stack — do not force generic drums if the brief does not call for them).',
          'Use a bare stack(...) or single pattern expression with NO .out() (it silences playback). Use ASCII characters only.',
          'No markdown fences, prose, HTML, or hidden reasoning in the final answer.',
        ].join('\n');
      }
      return [
        contract,
        '',
        ...(previousError ? [`Previous attempt failed validation: ${previousError}. Fix this exact issue.`] : []),
        'Return only a complete ASCII-only Strudel live-coding pattern.',
        `Prompt: ${prompt}`,
        `Tempo: setcpm(${cpm}) // ${bpm} BPM`,
        'Return a clean runnable expression (e.g. setcpm(...) followed by stack(...) or a layered pattern) with NO .out(), NO bpm()/.bpm(), and NO markdown, prose, or HTML.',
      ].join('\n');
    };
    let lastError: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await this.llm.complete({
        systemPrompt: 'You write Strudel live-coding music patterns. Output only runnable ASCII Strudel code.',
        prompt: buildAttempt(attempt, lastError),
        maxTokens,
        temperature: this.llm.getConfig().temperature,
        signal: options?.signal,
      });
      if (!result.success || !result.text) {
        lastError = result.error ?? 'provider returned empty Strudel text';
        continue;
      }
      const clean = this.sanitizeCode(this.recoverStrudelFromModelText(result.text) ?? result.text);
      const validation = this.validateOutput(clean);
      if (validation.valid) return clean;
      lastError = validation.error;
    }
    return null;
  }
  private recoverStrudelFromModelText(text: string): string | null {
    const fenced = pickCodeBlock(splitThinking(text).answer, ['strudel', 'javascript', 'js'])?.body;
    if (fenced && this.validateOutput(this.sanitizeCode(fenced)).valid) { return fenced; }
    const lines = withoutThinkTags(text) .split('\n')
      .map(line => line.trim().replace(/^\s*(?:Line\s*)?\d+\s*:\s*/i, ''))
      .filter(line => line.length > 0)
      .filter(line => !/^[-*]\s+[A-Za-z]/.test(line))
      .filter(line => /\$:\s*|\b(?:s|sound|note|stack|bpm|setcps|setcpm|hush)\s*\(|\.(?:fast|slow|gain|room|delay|pan|cutoff|decay|attack|sustain|release|out)\s*\(/.test(line));
    return lines.some(line => /\b(?:s|sound|note)\s*\(/.test(line))
      ? lines.join('\n')
      : null;
  }
  wrapForGallery(code: string): string {
    const escaped = code.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const editorUrl = `https://strudel.cc/?code=${encodeURIComponent(code)}`;
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Strudel</title>
<style>
body{background:#1a1a2e;color:#eee;font-family:monospace;min-height:100vh;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
pre{font-size:clamp(10px,2vw,18px);line-height:1.4;white-space:pre-wrap;max-width:90vw}
a{color:#67e8f9;margin-top:18px}
</style>
</head>
<body>
<pre id="code">${escaped}</pre>
<a href="${editorUrl}" target="_blank" rel="noopener noreferrer">Open in Strudel to hear this pattern</a>
<p style="color:#888;font-size:12px;margin-top:20px">Native audio proof is pending; this page preserves the generated pattern and provides a playback path.</p>
</body>
</html>`;
  }
}
