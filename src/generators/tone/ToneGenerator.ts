import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { directAttemptTimeoutMs } from '../directAttemptTimeout.js';
import type { LLMClient } from '../../llm/LLMClient.js';
import { HTMLValidator } from '../../core/validators/HTMLValidator.js';
import { ToneValidator } from '../../core/validators/ToneValidator.js';
import { GenerationError } from '../../errors/GenerationError.js';
import { VENDOR_ASSETS } from '../../utils/vendorAssets.js';
import { answerCode, htmlBlock } from '../../llm/ModelOutput.js';
import { TONE_CRAFT_CONTRACT, TONE_CRAFT_CONTRACT_COMPACT } from '../../prompts/CraftContract.js';
const TONE_CDN_SCRIPT = `<script src="${VENDOR_ASSETS.tone}"></script>`;
import { normalizeToneModuleSyntax } from '../../core/wrappers/toneModuleSyntax.js';
import { TONE_DOM_PROXY_SCRIPT } from '../../core/wrappers/GenericWrapper.js';
import { deriveParametricMusicPlan } from '../../music/TheoryEngine.js';
import { scanImportSpecifiers } from '../../core/validators/ImportSpecifiers.js';
import { isAlreadyWrapped, stripLeadingHtmlComments, stripTrailingHtmlComments, walkMarkup } from '../../core/validators/types.js';
import { HTMLWrapper } from '../../utils/htmlWrapper.js';
export { normalizeToneModuleSyntax };
export type ToneSynthType = 'synth' | 'amsynth' | 'fmsynth' | 'polysynth' | 'membranesynth' | 'metalsynth';
export type ToneEffect = 'reverb' | 'delay' | 'distortion' | 'chorus' | 'phaser' | 'tremolo';
export interface ToneOptions extends TierBasedGeneratorOptions { synth?: ToneSynthType; bpm?: number; effects?: ToneEffect[]; interactive?: boolean; }
export class ToneGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('tone', llmOrConfig); }
  private resolveBpm(prompt: string, options?: ToneOptions): number {
    if (typeof options?.bpm === 'number' && Number.isFinite(options.bpm)) { return Math.min(220, Math.max(40, Math.round(options.bpm))); }
    return deriveParametricMusicPlan(prompt).bpm;
  }
  private buildOptionLines(prompt: string, options?: ToneOptions): string[] {
    const plan = deriveParametricMusicPlan(prompt, options?.bpm);
    const bpm = this.resolveBpm(prompt, options);
    const lines = [
      `Target tempo: set Tone.Transport.bpm.value = ${bpm} (derived from brief/options).`,
      `Harmonic plan: key ${plan.key} ${plan.scale}, progression ${plan.progression}, Euclidean density E(${plan.euclidean.pulses},${plan.euclidean.steps}).`,
    ];
    if (options?.synth) lines.push(`Primary synth voice: Tone.${options.synth} (use appropriate Tone.js constructor).`);
    if (options?.effects?.length) lines.push(`Requested effects chain: ${options.effects.join(', ')}.`);
    if (options?.interactive === true) lines.push('Include interactive performance controls (e.g. filter/tempo/voice toggles) wired via addEventListener().');
    return lines;
  }
  private toneContract(): string { return this.tier === 'local' || this.tier === 'tiny' ? TONE_CRAFT_CONTRACT_COMPACT : TONE_CRAFT_CONTRACT; }
  async generate(prompt: string, options?: ToneOptions): Promise<string> {
    const optionLines = this.buildOptionLines(prompt, options);
    const tonePrompt = [
      this.toneContract(),
      '',
      'Generate a complete Tone.js artifact for browser playback.',
      'Use Tone.js APIs only. If returning HTML, include the Tone.js CDN script and close </body></html>.',
      'Include a visible user-click start control that actually triggers audible Tone output.',
      'Set Tone.Transport.bpm.value explicitly so Studio can sync visual motion to audio speed.',
      'If you create Tone.Part, Tone.Sequence, Tone.Loop, or Tone.Pattern, call .start(0) on it before Tone.Transport.start().',
      'Keep the output compact enough to finish in one response; no markdown fences or prose.',
      ...optionLines,
      '',
      `User request: ${prompt}`,
    ].join('\n');
    const direct = await this.retryToneDirect(prompt, options);
    if (direct) return direct;
    try {
      const code = await super.generate(tonePrompt, { ...options, maxTokensFloor: 8192 });
      return this.normalizeToneArtifact(code);
    } catch (error) {
      throw new GenerationError(
        `ToneGenerator: provider paths failed before returning valid Tone.js output: ${this.describeError(error)}`,
        'tone',
        { prompt },
        error instanceof Error ? error : undefined,
      );
    }
  }
  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const clean = this.normalizeToneArtifact(code);
    if (!clean.includes('Tone') && !clean.includes('tone')) { return { valid: false, error: 'Generated code does not use Tone.js' }; }
    const isCompleteHtml = isAlreadyWrapped(clean.replace(/^html\s*/i, ''));
    if (!isCompleteHtml && /<\/(?:script|body|html)>/i.test(clean)) { return { valid: false, error: 'Generated Tone output appears to be truncated or orphaned HTML' }; }
    if (isCompleteHtml) {
      const htmlValidation = HTMLValidator.validate(clean);
      if (!htmlValidation.valid) { return { valid: false, error: htmlValidation.errors.join('; ') }; }
    }
    const toneValidation = ToneValidator.validate(clean);
    if (!toneValidation.valid) { return { valid: false, error: toneValidation.errors[0] }; }
    return { valid: true };
  }
  private sanitizeCode(code: string): string {
    if (!code || code.trim().length === 0) { return ''; }
    const block = htmlBlock(code);
    let clean: string;
    if (block) {
      const doctype = /<!DOCTYPE\s+html>/i.test(block.before) && !/<!DOCTYPE\s+html>/i.test(block.body)
        ? '<!DOCTYPE html>\n'
        : '';
      clean = `${doctype}${block.body}`;
    } else { clean = answerCode(code, ['javascript', 'js', 'html']); }
    clean = stripTrailingHtmlComments(stripLeadingHtmlComments(clean));
    const htmlStart = clean.search(/<!DOCTYPE\s+html|<html\b/i);
    if (htmlStart > 0 && !isAlreadyWrapped(clean)) clean = clean.slice(htmlStart);
    return clean.trim();
  }
  private normalizeToneArtifact(code: string): string {
    let clean = this.sanitizeCode(code);
    if (!clean) return '';
    clean = normalizeToneModuleSyntax(clean.replace(/^html\s*/i, '').trim());
    const isCompleteHtml = isAlreadyWrapped(clean);
    const hasCharset = isCompleteHtml && walkMarkup(clean).tags.some((t) => (
      t.name === 'meta'
      && (
        t.attributes.some((a) => a.name === 'charset' && a.value.trim().length > 0)
        || (
          t.attributes.some((a) => a.name === 'http-equiv' && a.value.trim().toLowerCase() === 'content-type')
          && t.attributes.some((a) => a.name === 'content' && /charset=/i.test(a.value))
        )
      )
    ));
    if (isCompleteHtml && !hasCharset) {
      clean = HTMLWrapper.injectIntoHead(clean, '<meta charset="UTF-8">', 'start');
    }
    const usesToneRuntime = /\bTone\./.test(clean);
    const alreadyLoadsTone = this.hasToneRuntimeLoader(clean);
    if (isCompleteHtml && usesToneRuntime && !alreadyLoadsTone) {
      clean = HTMLWrapper.injectIntoHead(clean, TONE_CDN_SCRIPT, 'end');
    }
    return clean;
  }
  private hasToneRuntimeLoader(code: string): boolean {
    const walk = walkMarkup(code);
    const hasSrc = walk.tags.some((t) => (
      t.name === 'script'
      && t.attributes.some((a) => a.name === 'src' && /(?:tone(?:\.min)?\.js|Tone\.js|\/tone\/)/i.test(a.value))
    ));
    if (hasSrc) return true;
    return walk.scripts.some((s) => (
      s.kind === 'module'
      && scanImportSpecifiers(s.body).some((spec) => /^https?:\/\/.*tone/i.test(spec))
    ));
  }
  private async retryToneDirect(prompt: string, options?: ToneOptions): Promise<string | null> {
    await this.resolveConfigIfNeeded();
    const timeoutMs = directAttemptTimeoutMs(this.llm.getTimeoutOverride());
    const compactTier = this.tier === 'local' || this.tier === 'tiny';
    const contract = this.toneContract();
    const bpm = this.resolveBpm(prompt, options);
    const optionLines = this.buildOptionLines(prompt, options);
    const firstMaxTokens = options?.maxTokens ?? 1600;
    const retryMaxTokens = compactTier ? Math.min(options?.maxTokens ?? 2800, 3200) : Math.min(options?.maxTokens ?? 6144, 8192);
    const buildAttempts = (previousError?: string) => [
      {
        maxTokens: firstMaxTokens,
        temperature: 0.2,
        text: [
          contract,
          '',
          `Create a complete self-contained HTML Tone.js piece for: ${prompt}`,
          `Must start <!DOCTYPE html>, include <meta charset="UTF-8">, <title>, Tone.js script, a start button wired with addEventListener, Tone.start(), Tone.Transport.bpm.value=${bpm}, an evolving multi-note/chord pattern matching the brief routed through new Tone.Limiter(-1).toDestination(), and close </html>.`,
          ...optionLines,
        ].join('\n'),
      },
      {
        maxTokens: retryMaxTokens,
        temperature: 0.2,
        text: [
          contract,
          '',
          ...(previousError ? [`Previous attempt failed validation: ${previousError}. Fix this exact issue.`] : []),
          `Create a complete browser-playable Tone.js artifact for: ${prompt}`,
          'Return one complete HTML document with <!DOCTYPE html>, <html>, <head>, charset meta, title, <body>, and closing </body></html>.',
          'Include the Tone.js CDN script in <head> and a user-click start button.',
          `Set Tone.Transport.bpm.value = ${bpm}, route through a master new Tone.Limiter(-1).toDestination() so voices never clip, and start/trigger evolving melodic/chordal synths (avoid static single-note drones unless requested) from that button.`,
          'If using Tone.Part, Tone.Sequence, Tone.Loop, or Tone.Pattern, call .start(0) on it before Tone.Transport.start().',
          ...optionLines,
          'No markdown, prose, hidden reasoning, or partial fragments.',
        ].join('\n'),
      },
      {
        maxTokens: retryMaxTokens,
        temperature: 0.2,
        text: [
          ...(previousError ? [`Previous attempt failed validation: ${previousError}. Fix this exact issue.`] : []),
          'Return raw complete HTML only. First characters must be <!DOCTYPE html> and final characters must be </html>.',
          '<head> must contain <meta charset="UTF-8">, <title>Tone.js Patch</title>, and the Tone.js CDN script.',
          `<body> must contain a button and a script that calls Tone.start() from a click handler, sets Tone.Transport.bpm.value = ${bpm}, routes through new Tone.Limiter(-1).toDestination(), starts any Tone.Part/Sequence/Loop/Pattern with .start(0), and creates audible Tone synth output.`,
          ...optionLines,
          `User request: ${prompt}`,
        ].join('\n'),
      },
    ];
    let lastError: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const directPrompt = buildAttempts(lastError)[attempt];
      const result = await this.completeWithAttemptTimeout({
        systemPrompt: 'Return only complete runnable source. No markdown, no prose.',
        prompt: directPrompt.text,
        maxTokens: directPrompt.maxTokens,
        temperature: directPrompt.temperature,
        preferMiniMaxOpenAI: true,
      }, options?.signal, timeoutMs);
      if (!result.success || !result.text) {
        lastError = result.error ?? 'provider returned empty Tone text';
        continue;
      }
      const clean = this.normalizeToneArtifact(result.text);
      const validation = this.validateOutput(clean);
      if (validation.valid) return clean;
      lastError = validation.error;
    }
    return null;
  }
  private async completeWithAttemptTimeout(
    request: Parameters<LLMClient['complete']>[0], parentSignal: AbortSignal | undefined, timeoutMs: number,
  ): Promise<Awaited<ReturnType<LLMClient['complete']>>> {
    if (parentSignal?.aborted) { return { text: '', success: false, error: 'Parent signal already aborted' }; }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const abortFromParent = () => controller.abort(parentSignal?.reason);
    parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    try {
      return await this.llm.complete({ ...request, signal: controller.signal, providerTimeoutMs: timeoutMs });
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  }
  private describeError(error: unknown): string { return error instanceof Error ? error.message : String(error); }
  wrapForGallery(code: string): string {
    const playableCode = normalizeToneModuleSyntax(code);
    const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const canExecute = this.isPlainToneScript(playableCode);
    const safeScript = playableCode.replace(/<\/script/gi, '<\\/script');
    const runnerBlock = canExecute
      ? `<script>\nwindow.__sinterRunTonePatch = function(Tone) {\n${safeScript}\nreturn typeof play === 'function' ? play : null;\n};\n</script>`
      : '';
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tone.js</title>
<script src="${VENDOR_ASSETS.tone}"></script>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#1e1e2e;color:#cdd6f4;font-family:monospace;min-height:100vh;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;padding:20px}
button{border:1px solid #67e8f9;background:#0f172a;color:#e5e7eb;border-radius:6px;padding:10px 16px;font:inherit;cursor:pointer}
button:hover{background:#164e63}
pre{font-size:clamp(9px,1.5vw,14px);line-height:1.5;white-space:pre-wrap;max-width:95vw;max-height:60vh;overflow:auto}
.msg{color:#a5b4fc;font-size:12px}
.err{color:#fca5a5;font-size:12px}
</style>
</head>
<body>
<button id="playBtn" data-play-btn="start">Play Tone.js patch</button>
<p id="status" class="msg">Click Play to start audio.</p>
<pre>${escaped}</pre>
<div id="toneCode" data-executable="${canExecute}" hidden></div>
<canvas id="paper" width="640" height="240" hidden></canvas>
${TONE_DOM_PROXY_SCRIPT}
${runnerBlock}
<script>
const statusEl=document.getElementById('status');
const canExecuteGeneratedCode=document.getElementById('toneCode').dataset.executable==='true';
async function startTonePatch(){
  try { await Tone.start(); } catch (error) { console.warn('Tone audio context did not start:', error); }
  try {
    if (!canExecuteGeneratedCode || typeof window.__sinterRunTonePatch !== 'function') {
      statusEl.textContent='Generated full HTML/module artifact is preserved below; playback requires extracting its Tone.js script.';
      statusEl.className='err';
      return;
    }
    const maybePlay=window.__sinterRunTonePatch(Tone);
    if (typeof maybePlay === 'function') {
      await maybePlay();
    } else if (Tone.Transport && Tone.Transport.state !== 'started') {
      Tone.Transport.start();
    }
    statusEl.textContent='Playing. If the patch is transport-based, it should be audible now.';
    statusEl.className='msg';
  } catch (error) {
    console.error('Tone playback error:', error);
    statusEl.textContent='Playback error: '+(error&&error.message?error.message:String(error));
    statusEl.className='err';
  }
}
document.getElementById('playBtn').addEventListener('click', startTonePatch);
</script>
</body>
</html>`;
  }
  private isPlainToneScript(code: string): boolean {
    return !/<(?:!doctype|html|head|body|script|iframe|object|embed)\b/i.test(code)
      && !/^\s*(import|export)\s/m.test(code);
  }
}
