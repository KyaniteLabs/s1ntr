import { readFile } from 'fs/promises';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { detectModelTier, getModelProfile, type ModelTier } from './ModelTier.js';
import type { LLMConfig } from './LLMClient.js';
import { Logger } from '../utils/Logger.js';
import { deriveBriefColorPalette } from '../aesthetic/ColorTheoryEngine.js';
import { deriveParametricMusicPlan } from '../music/TheoryEngine.js';
import { synthesizeParametricExemplar } from './ParametricExemplarSynthesizer.js';
const PROMPT_BUILDER_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '../..');
import {
  CRAFT_CONTRACT,
  CRAFT_CONTRACT_COMPACT,
  SVG_CRAFT_CONTRACT,
  SVG_CRAFT_CONTRACT_COMPACT,
  HYDRA_CRAFT_CONTRACT,
  HYDRA_CRAFT_CONTRACT_COMPACT,
  THREE_CRAFT_CONTRACT,
  THREE_CRAFT_CONTRACT_COMPACT,
  P5_CRAFT_CONTRACT,
  P5_CRAFT_CONTRACT_COMPACT,
  TONE_CRAFT_CONTRACT,
  TONE_CRAFT_CONTRACT_COMPACT,
  STRUDEL_CRAFT_CONTRACT,
  STRUDEL_CRAFT_CONTRACT_COMPACT,
  GLSL_CRAFT_CONTRACT,
  GLSL_CRAFT_CONTRACT_COMPACT,
  CINEMA_CRAFT_CONTRACT,
  CINEMA_CRAFT_CONTRACT_COMPACT,
} from '../prompts/CraftContract.js';
import { auditStanceBlock } from '../prompts/AuditStance.js';
import { formatSlopAvoidExamples, selectSlopAvoidExamples } from '../aesthetic/slopExamples.js';
export interface PromptContext { soul?: string; rules?: string; domainDocs?: string; recentAdaptations?: string[]; userPreferences?: string; userRequest: string; domain: string; }
export interface BuiltPrompt { system: string; user: string; combined?: string; }
export class PromptBuilder {
  private tier: ModelTier;
  private profile: ReturnType<typeof getModelProfile>;
  constructor(config: LLMConfig) {
    this.tier = detectModelTier(config);
    this.profile = getModelProfile(this.tier);
  }
  static contractFor(domain: string | undefined, tier: ModelTier): string {
    const d = (domain ?? '').trim().toLowerCase();
    const compact = tier === 'local' || tier === 'tiny';
    if (d === 'svg') return compact ? SVG_CRAFT_CONTRACT_COMPACT : SVG_CRAFT_CONTRACT;
    if (d === 'hydra') return compact ? HYDRA_CRAFT_CONTRACT_COMPACT : HYDRA_CRAFT_CONTRACT;
    if (d === 'three') return compact ? THREE_CRAFT_CONTRACT_COMPACT : THREE_CRAFT_CONTRACT;
    if (d === 'p5') return compact ? P5_CRAFT_CONTRACT_COMPACT : P5_CRAFT_CONTRACT;
    if (d === 'tone') return compact ? TONE_CRAFT_CONTRACT_COMPACT : TONE_CRAFT_CONTRACT;
    if (d === 'strudel') return compact ? STRUDEL_CRAFT_CONTRACT_COMPACT : STRUDEL_CRAFT_CONTRACT;
    if (d === 'shader' || d === 'glsl') return compact ? GLSL_CRAFT_CONTRACT_COMPACT : GLSL_CRAFT_CONTRACT;
    if (d === 'cinema') return compact ? CINEMA_CRAFT_CONTRACT_COMPACT : CINEMA_CRAFT_CONTRACT;
    return compact ? CRAFT_CONTRACT_COMPACT : CRAFT_CONTRACT;
  }
  private aestheticDirective(ctx: PromptContext): string {
    const d = (ctx.domain || '').toLowerCase();
    const requestText = ctx.userRequest || ctx.domain || '';
    const visual = ['p5', 'shader', 'three', 'hydra', 'svg', 'kinetic', 'html', 'dataviz', 'freeform', 'custom', 'nbe', 'cinema'].includes(d);
    const audio = ['tone', 'strudel', 'music'].includes(d);
    const slopAvoid = formatSlopAvoidExamples(selectSlopAvoidExamples({
      categories: audio ? ['code', 'language'] : ['ui', 'code'], appliesTo: ['code', 'ui'], maxCount: 8,
    }));
    const slopAvoidParts = slopAvoid ? ['', slopAvoid] : [];
    if (audio) {
      const musicPlan = deriveParametricMusicPlan(requestText);
      return [
        '<aesthetics>',
        `Unless the request specifies a mood, lean toward: ${musicPlan.textureHint} (${musicPlan.key} ${musicPlan.scale}, ${musicPlan.bpm} BPM, ${musicPlan.progression}, E(${musicPlan.euclidean.pulses},${musicPlan.euclidean.steps})).`,
        'Vary dynamics, timbre and rhythm over time — never a single flat repeating loop.',
        '</aesthetics>',
        ...slopAvoidParts,
      ].join('\n');
    }
    if (visual) {
      const pal = deriveBriefColorPalette(requestText);
      const paletteLine = `${pal.harmonyMode} OKLCH palette (${pal.colors.map(c => `${c.role} ${c.hex}`).join(', ')}; contrast ${pal.evaluation.contrastRatio}:1)`;
      const domainRules = d === 'p5'
        ? [ '- Both light and dark grounds are valid; place the subject at the opposite value end; neither is the default.', '- p5 consistency floor: fill the full canvas with the composition (no sparse corner cluster on empty black).', '- Particle/point fields need density (many elements), readable size, high subject alpha, and soft glow/halos so the frame reads luminous — never a handful of dim low-alpha dots.', ]
        : d === 'hydra'
          ? [ '- Hydra anti-mud discipline: NEVER average opposing layers into olive/grey-brown mud camo via stacked .blend(..., 0.5) or chained sub-1.0 .mult()/.color() multipliers.', '- Separate clean, saturated color zones with .mask(), .layer(), or .thresh(), distinct .color(r, g, b) channels, .saturate(1.2-1.6), and .contrast(1.3-1.7) so deep darks, clean hues, and bright highlights stay distinct.', ]
          : (d === 'shader' || d === 'glsl')
            ? [ '- Shader exposure discipline: map lighting cleanly with balanced exposure, tonemapping, and gamma correction (pow(col, vec3(1.0/2.2))) — never dark underexposed murk or muddy grey.', '- Frame the primary procedural form completely inside normalized viewport UV bounds with clear figure-ground value separation.', ]
            : d === 'three'
              ? [ '- Three.js exposure & framing: use ACESFilmicToneMapping (exposure 1.0-1.25), key+rim lights for crisp figure-ground silhouette separation, and keep the whole hero subject comfortably inside the camera frustum.', ]
              : d === 'nbe'
                ? ['- NBE fluid exposure: choose a clean, high-contrast palette ramp with bright top highlights and crisp midtones — avoid muddy olive/grey stops that dim the currents.',]
                : [];
      return [
        '<aesthetics>',
        '- Composition & framing: deliberate focal point, intentional negative space, level and complete in-frame composition with balanced margins (never accidentally clip the primary subject at viewport edges or just center everything).',
        `- Palette: unless the request names colors/mood, commit to ONE specific palette — e.g. ${paletteLine}. Do NOT default to a dark/muted background or dark background with neon glow unless the concept truly calls for it.`,
        '- Exposure & contrast are MANDATORY and bidirectional: deliver crisp, well-exposed midtones and clean highlights with strong figure-ground value separation. Place background and subject at OPPOSITE ends of the lightness scale — a LIGHT background needs dark/deeply-saturated subjects; a DARK background needs bright/luminous subjects. NEVER dark-on-dark underexposed murk, light-on-light washout, or opposing hues averaged into muddy grey/olive.',
        ...domainRules,
        '- Anti-slop discipline: no unrequested indigo/violet gradients, full-pill buttons, Inter/Arial defaults, spinning torus-knot/octahedron clichés, or HUD reticle wallpaper on non-instrument briefs.',
        '- Aim for work a senior designer would be proud of: finished detail, refined and intentional, not generic.',
        '</aesthetics>',
        ...slopAvoidParts,
      ].join('\n');
    }
    return ['<aesthetics>', 'Favor strong structure, rhythm and legibility; high-contrast text against its ground; let the form itself be expressive.', '</aesthetics>', ...slopAvoidParts,].join('\n');
  }
  private learnedGuidanceBlock(ctx: PromptContext): string {
    const items = (ctx.recentAdaptations ?? []).map(s => s.trim()).filter(Boolean);
    if (items.length === 0) return '';
    return [
      '<learned_guidance>',
      ...items.map(g => `- ${g}`),
      '</learned_guidance>',
    ].join('\n');
  }
  build(context: PromptContext): BuiltPrompt {
    switch (this.tier) {
      case 'flagship':
        return this.buildFlagshipPrompt(context);
      case 'medium':
        return this.buildMediumPrompt(context);
      case 'local':
        return this.buildLocalPrompt(context);
      case 'tiny':
        return this.buildTinyPrompt(context);
    }
  }
  private buildFlagshipPrompt(ctx: PromptContext): BuiltPrompt {
    const system = [
      ctx.soul || 'You are a creative coding assistant.',
      '',
      auditStanceBlock('generator'),
      '',
      '<rules>',
      ctx.rules || 'Output valid code only.',
      '</rules>',
      '',
      PromptBuilder.contractFor(ctx.domain, 'flagship'),
      '',
      ctx.domainDocs ? `<${ctx.domain}_docs>\n${ctx.domainDocs}\n</${ctx.domain}_docs>` : '',
      '',
      ctx.userPreferences ? `<user_prefs>\n${ctx.userPreferences}\n</user_prefs>` : '',
      this.learnedGuidanceBlock(ctx),
    ].filter(Boolean).join('\n');
    const user = [
      '<request>',
      ctx.userRequest,
      '</request>',
      '',
      this.aestheticDirective(ctx),
      '',
      '<instruction>',
      `Generate ${ctx.domain} code. Output ONLY code, no explanations.`,
      '</instruction>',
    ].join('\n');
    return { system, user };
  }
  private buildMediumPrompt(ctx: PromptContext): BuiltPrompt {
    const example = this.getExample(ctx.domain, ctx.userRequest);
    const hasAnchor = example && example.trim() !== '// Code here';
    const system = [
      ctx.soul || 'You are a creative coding assistant.',
      '',
      auditStanceBlock('generator'),
      '',
      '<rules>',
      '1. ' + (ctx.rules || 'Output valid code only.'),
      '2. Output code only unless the caller explicitly asks for explanation.',
      '3. Include necessary imports and setup.',
      '</rules>',
      '',
      PromptBuilder.contractFor(ctx.domain, 'medium'),
      '',
      ctx.domainDocs ? `<domain_knowledge name="${ctx.domain}">\n${ctx.domainDocs}\n</domain_knowledge>` : '',
      this.learnedGuidanceBlock(ctx),
    ].filter(Boolean).join('\n');
    const user = [
      ...(hasAnchor ? [
        '<blueprint_first>',
        'Open with a concise 3-line blueprint (PALETTE / LAYERS / MOTION or ACTS). Deliver full three-scale Macro/Meso/Micro craft — calibrated subdivisions, hatching, contours, ticks, rim highlights, and clean typography. Never emit sparse flat-rectangle placeholders.',
        '</blueprint_first>',
        '',
        '<structural_anchor>',
        'Match or exceed the multi-scale density, contrast, and exact API contracts shown below while inventing original composition and geometry for <request>:',
        example,
        '</structural_anchor>',
        '',
      ] : []),
      '<request>',
      ctx.userRequest,
      '</request>',
      '',
      this.aestheticDirective(ctx),
      '',
      '<instruction>',
      'Generate valid ' + ctx.domain + ' code.',
      'Return code only.',
      '</instruction>',
    ].join('\n');
    return { system, user };
  }
  private buildLocalPrompt(ctx: PromptContext): BuiltPrompt {
    const example = this.getExample(ctx.domain, ctx.userRequest);
    const system = [
      'You generate code.',
      '',
      auditStanceBlock('generator'),
      '',
      '<rules>',
      '- Output ONLY code',
      '- No explanations',
      '- Valid ' + ctx.domain + ' code',
      '</rules>',
      '',
      PromptBuilder.contractFor(ctx.domain, 'local'),
      '',
      ctx.domainDocs ? `<domain_summary name="${ctx.domain}">\n${this.summarizeDocs(ctx.domainDocs, 1600)}\n</domain_summary>` : '',
      this.learnedGuidanceBlock(ctx),
    ].filter(Boolean).join('\n');
    const user = [
      '<example>',
      example,
      '</example>',
      '',
      '<blueprint_first>',
      'Start your code with a 3-line comment committing to PALETTE (3 hues + 1 accent), LAYERS (bg/mid/fg/micro), and MOTION/ACTS (multi-rate phased progression). Never emit a sparse single-primitive sketch.',
      '</blueprint_first>',
      '',
      '<request>',
      ctx.userRequest,
      '</request>',
      '',
      this.aestheticDirective(ctx),
      '',
      '<instruction>',
      'Return executable code only.',
      '</instruction>',
    ].join('\n');
    return { system, user };
  }
  private compactAestheticDirective(ctx: PromptContext): string {
    const full = this.aestheticDirective(ctx);
    const core = full.split('\n').filter(line => line.startsWith('- Composition') || line.startsWith('- Palette'));
    if (core.length === 0) return full;
    return ['<aesthetics>', ...core, '- Exposure: clear darks and bright highlights with readable midtones; never a dark, muddy frame.', '</aesthetics>',].join('\n');
  }
  private buildTinyPrompt(ctx: PromptContext): BuiltPrompt {
    const combined = [
      `<task domain="${ctx.domain}">`,
      ctx.userRequest,
      '</task>',
      '<rules>code only; no explanations</rules>',
      PromptBuilder.contractFor(ctx.domain, 'tiny'),
      this.compactAestheticDirective(ctx),
    ].join('\n');
    return { system: '', user: combined, combined, };
  }
  static async loadContext(
    domain: string, userRequest: string, memoryOptions?: { recentAdaptations?: string[]; userPreferences?: string; }
  ): Promise<PromptContext> {
    const ctx: PromptContext = { userRequest, domain, };
    try {
      ctx.soul = await readFile(join(PROMPT_BUILDER_ROOT, 'SOUL.md'), 'utf-8');
    } catch (err) {
      Logger.debug('PromptBuilder', 'SOUL.md not found, using default soul:', err);
      ctx.soul = 'You are Sinter, a creative coding assistant.';
    }
    try {
      ctx.rules = await readFile(join(PROMPT_BUILDER_ROOT, 'PROJECT_RULES.md'), 'utf-8');
    } catch (err) {
      Logger.debug('PromptBuilder', 'PROJECT_RULES.md not found, using default rules:', err);
      ctx.rules = 'Output valid, working code only.';
    }
    try {
      ctx.domainDocs = await readFile(
        join(PROMPT_BUILDER_ROOT, 'docs', 'domains', `${domain}.md`),
        'utf-8'
      );
    } catch (err) {
      Logger.debug('PromptBuilder', `Domain docs for '${domain}' not found:`, err);
    }
    if (memoryOptions) {
      ctx.recentAdaptations = memoryOptions.recentAdaptations;
      ctx.userPreferences = memoryOptions.userPreferences;
    }
    return ctx;
  }
  private getExample(domain: string, brief: string = ''): string {
    return synthesizeParametricExemplar(domain, brief);
  }
  private summarizeDocs(docs: string, maxChars: number): string {
    if (docs.length <= maxChars) return docs;
    return docs.slice(0, maxChars) + '\n\n[... docs truncated ...]';
  }
  getTierInfo(): { tier: ModelTier; contextWindow: number } { return { tier: this.tier, contextWindow: this.profile.contextWindow, }; }
}
