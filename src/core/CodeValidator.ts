import { parseMoshPlan } from '../render/DatamoshPlan.js';
import { FootageLibrary } from '../footage/FootageLibrary.js';
import { EngineSettingsError, parseEngineReply } from '../generators/engine/EngineSettings.js';
import { validateNbeSettings } from '../generators/nbe/NbeSettings.js';
import { answerCode } from '../llm/ModelOutput.js';
import { repairRejected } from './recovery/DeterministicRepair.js';
import path from 'path';
import { P5Validator } from './validators/P5Validator.js';
import { GLSLValidator } from './validators/GLSLValidator.js';
import { ThreeValidator } from './validators/ThreeValidator.js';
import { StrudelValidator } from './validators/StrudelValidator.js';
import { HydraValidator } from './validators/HydraValidator.js';
import { ToneValidator } from './validators/ToneValidator.js';
import { RevideoValidator } from './validators/RevideoValidator.js';
import { KineticValidator } from './validators/KineticValidator.js';
import { HTMLValidator } from './validators/HTMLValidator.js';
import { ASCIIValidator } from './validators/ASCIIValidator.js';
import { HyperFramesValidator } from './validators/HyperFramesValidator.js';
import { CinemaValidator } from './validators/CinemaValidator.js';
import { TextGenValidator } from './validators/TextGenValidator.js';
import { LibraryRulesValidator } from './validators/LibraryRulesValidator.js';
import { findForbiddenBlenderConstruct } from '../render/BlenderRenderer.js';
import { validateSVG } from '../generators/svg/SVGValidator.js';
import { stripLeadingMetaDescriptor } from './validators/MetaDescriptor.js';
import { canonicalDomainId } from '../types/domains.js';
import { validateImportPath, ImportValidationError } from '../security/ImportValidator.js';
import {
  type ValidationResult,
  type Domain,
  VALIDATOR_CACHE_MAX_BYTES,
  VALIDATOR_RESULT_CACHE_MAX_BYTES,
  VALIDATOR_RESULT_CACHE_MAX_ENTRIES,
  validatorCacheKey,
  beginTransientValidatorCache,
  endTransientValidatorCache,
  extractBlankedJsSurface,
  extractInlineJsScriptBodies,
  extractJsAstFacts,
  findDangerousMarkup,
  hasFunctionOption,
  isHtmlDocumentOrFragment,
  parseJsFast,
  stripContamination,
  stripLeadingHtmlComments,
  stripReasoningText,
  stripJsCommentsSafe,
  isAlreadyWrapped,
  detectContamination,
  REASONING_PATTERNS,
  stripToMarkup,
  validatorLruGet,
} from './validators/types.js';
// Executable-JS security screen
const EXECUTABLE_JS_DOMAINS: ReadonlySet<Domain> = new Set<Domain>(['p5', 'three', 'hydra', 'tone', 'kinetic', 'strudel', 'shader', 'glsl', 'nbe', 'hyperframes', 'music', 'revideo', 'cinema', 'html', 'dataviz', 'freeform', 'custom',]);
const DANGEROUS_JS_PATTERNS: ReadonlyArray<{ pattern: RegExp; msg: string }> = [
  { pattern: /\beval\s*(?:\?\.\s*)?[(`]/i, msg: 'Dangerous eval() detected' },
  { pattern: /\b(?:new\s+)?Function\s*(?:\?\.\s*)?[(`]/, msg: 'Dangerous new Function() detected' },
  { pattern: /document\s*(?:(?:\?\.)?\s*\.\s*(?:write|writeln)|(?:\?\.)?\s*\[\s*['"`](?:write|writeln)['"`]\s*\])\s*(?:\?\.\s*)?[(`]/i, msg: 'document.write() is discouraged' },
  { pattern: /\[\s*['"`]insertAdjacentHTML['"`]\s*\]\s*(?:\?\.\s*)?[(`]/i, msg: 'insertAdjacentHTML (bracket form) is disallowed' },
  { pattern: /innerHTML\s*=(?!=)\s*[A-Za-z_$(]/i, msg: 'innerHTML assigned a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /innerHTML\s*=(?!=)\s*`[^`]*\$\{/i, msg: 'innerHTML assigned an interpolated template - sanitize or build with textContent/createElement' },
  { pattern: /innerHTML\s*(?:\|\||&&|\?\?|\+)=\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'innerHTML appended a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /\[\s*['"`]innerHTML['"`]\s*\]\s*(?:\|\||&&|\?\?|\+)?=(?!=)\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'innerHTML (bracket form) assigned a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /outerHTML\s*(?:\|\||&&|\?\?|\+)?=(?!=)\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'outerHTML assigned a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /(?:\.\s*insertAdjacentHTML|\[\s*['"`]insertAdjacentHTML['"`]\s*\])\s*(?:\?\.\s*)?\(\s*['"`][^'"`]+['"`]\s*,\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'insertAdjacentHTML called with a dynamic value - sanitize or build with textContent/createElement' },
];
const DANGEROUS_MARKUP_PATTERNS: ReadonlyArray<{ pattern: RegExp; msg: string }> = [
  { pattern: /<[^<>]*[\s/"']on[a-z]+\s*=/i, msg: 'Event handler attributes (on*) are not allowed' },
  { pattern: /javascript:/i, msg: 'javascript: URLs are not allowed' },
];
const FORBIDDEN_IMPORT_SPECIFIERS: ReadonlyArray<RegExp> = [
  /^node:/i,
  /^(?:fs|path|child_process|os|net|http|https|crypto|process|vm|module|worker_threads|cluster|dgram|tls|repl|dns|stream|inspector|v8)(?:\/|$)/i,
];
function validateJSSecurity(code: string, domain: Domain): string[] {
  if (!EXECUTABLE_JS_DOMAINS.has(domain)) return [];
  const errors: string[] = [];
  const isHtmlDoc = isAlreadyWrapped(code);
  const hasMarkup = isHtmlDoc || /<[a-z][a-z0-9-]*[\s/>]/i.test(code);
  const execBlocks: string[] = [];
  if (hasMarkup) {
    for (const s of extractInlineJsScriptBodies(code)) { execBlocks.push(s.body); }
  }
  if (!isHtmlDoc) { execBlocks.push(code); }
  for (const block of execBlocks) {
    const facts = extractJsAstFacts(block);
    for (const msg of facts.qualityErrors) {
      errors.push(`JS Security: ${msg}`);
    }
    let stripped: string | undefined;
    if (!facts.parsedCleanly) {
      stripped = stripJsCommentsSafe(block);
      for (const { pattern, msg } of DANGEROUS_JS_PATTERNS) {
        if (pattern.test(stripped)) {
          errors.push(`JS Security: ${msg}`);
        }
      }
    }
    errors.push(...validateImportSources(block, facts, stripped));
  }
  if (hasMarkup && (isHtmlDoc || /^<[a-z]/i.test(code.trim()) || /<\/[a-z]/i.test(code))) {
    const markupOnly = stripToMarkup(code);
    for (const { pattern, msg } of DANGEROUS_MARKUP_PATTERNS) {
      if (pattern.test(markupOnly)) {
        errors.push(`JS Security: ${msg}`);
      }
    }
    for (const msg of findDangerousMarkup(code)) errors.push(`JS Security: ${msg}`);
  }
  return [...new Set(errors)];
}
function validateImportSources(code: string, facts = extractJsAstFacts(code), preStripped?: string): string[] {
  const errors: string[] = [];
  const specifiers: string[] = [...facts.imports];
  if (!facts.parsedCleanly) {
    const stripped = preStripped ?? stripJsCommentsSafe(code);
    const specifierRe = /\b(?:import|export)\s+(?:(?![\s'"`;])[^'"`;]{0,240}?\bfrom\s+)?['"`]([^'"`]+)['"`]|\b(?:import|require)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = specifierRe.exec(stripped)) !== null) { specifiers.push((match[1] ?? match[2] ?? '').trim()); }
  }
  const ARTIFACT_ROOT = '/__sinter_artifact_root__';
  for (const rawSpec of specifiers) {
    const spec = rawSpec.trim();
    if (!spec) continue;
    const normalized = spec.replace(/\\/g, '/');
    if (FORBIDDEN_IMPORT_SPECIFIERS.some((p) => p.test(normalized))) {
      errors.push(`Import Security: disallowed module import "${spec}" - node/runtime modules are not available in browser art`);
      continue;
    }
    if (/^data:/i.test(normalized)) {
      errors.push(`Import Security: disallowed data: module import "${spec}"`);
      continue;
    }
    const isLocal = normalized.startsWith('./') || normalized.startsWith('../') || normalized.startsWith('/');
    if (!isLocal || /^\/\//.test(normalized) || /^[a-z]+:\/\//i.test(normalized)) continue;
    if (normalized.startsWith('/')) {
      errors.push(`Import Security: import path "${spec}" escapes the artifact root`);
      continue;
    }
    try {
      validateImportPath(path.resolve(ARTIFACT_ROOT, normalized), ARTIFACT_ROOT);
    } catch (error) {
      if (error instanceof ImportValidationError) {
        errors.push(`Import Security: import path "${spec}" escapes the artifact root`);
      } else { throw error; }
    }
  }
  return errors;
}
const MIN_SIZE_REQUIREMENTS: Record<Domain, number> = {
  'p5': P5Validator.getMinSize(),
  'shader': GLSLValidator.getMinSize(),
  'glsl': GLSLValidator.getMinSize(),
  'three': ThreeValidator.getMinSize(),
  'strudel': StrudelValidator.getMinSize(),
  'hydra': HydraValidator.getMinSize(),
  'tone': ToneValidator.getMinSize(),
  'svg': 40,
  'revideo': RevideoValidator.getMinSize(),
  'hyperframes': HyperFramesValidator.getMinSize(),
  'html': HTMLValidator.getMinSize(),
  'dataviz': HTMLValidator.getMinSize(),
  'cinema': CinemaValidator.getMinSize(),
  'freeform': HTMLValidator.getMinSize(),
  'custom': HTMLValidator.getMinSize(),
  'ascii': ASCIIValidator.getMinSize(),
  'kinetic': KineticValidator.getMinSize(),
  'music': 100,
  'textgen': TextGenValidator.getMinSize(),
  'blender': 40,
  'nbe': HTMLValidator.getMinSize(),
  'unknown': 100,
};
function detectDomain(code: string): Domain {
  if (/^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(code)) return 'blender';
  if (/<!--SINTER-META-DESCRIPTOR\b/.test(code)) return 'freeform';
  if (/\bSinterCinema\s*\.\s*create\s*\(|\b__sinterStep\b|data-sinter-cinema-stage/.test(code)) return 'cinema';
  if (/data-composition-id/i.test(code) && (/gsap\.(?:timeline|from|to)\s*\(/.test(code) || /window\.__timelines/.test(code))) return 'hyperframes';
  if (/window\.__timelines/.test(code) && /class\s*=\s*["'][^"']*\bclip\b[^"']*["']/i.test(code)) return 'hyperframes';
  if (isAlreadyWrapped(code)) {
    const hasThreeImport = code.includes('import * as THREE') || code.includes('from "three"') || code.includes('from \'three\'') ||
                           /<script\s+type="importmap"[^>]*>[\s\S]*?"three"[\s\S]*?<\/script>/.test(code);
    if (hasThreeImport) return 'three';
    const hasToneImport = /from\s+['"]tone['"]/.test(code) || /\bTone\./.test(code);
    if (hasToneImport) return 'tone';
    const hasP5Import = /p5\.js|p5\.min\.js/.test(code);
    if (hasP5Import) return 'p5';
    const hasWebGL = /getContext\(['"]webgl/.test(code);
    if (hasWebGL) return 'shader';
    return 'html';
  }
  if (/^<svg\b/i.test(code.trim())) return 'svg';
  if (/<html\b[^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(code)) return 'svg';
  const hasDoctype = /^<!doctype\b/i.test(stripLeadingHtmlComments(code));
  const hasHTMLTag = /<html[^>]*>/i.test(code);
  if (hasDoctype || hasHTMLTag) return 'html';
  const hasVoidMain = /void\s+main\s*\(/.test(code);
  const hasMainImage = /void\s+mainImage\s*\(/.test(code);
  const hasFragColor = /gl_FragColor|\bout\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+\w+\s*;/.test(code);
  const hasUniforms = /uniform\s+(vec2|vec3|vec4|float|int|mat)/.test(code);
  const hasPrecision = /\bprecision\s+(?:lowp|mediump|highp)\s+float\s*;/.test(code);
  const hasShaderBuiltins = /\b(?:gl_FragCoord|iResolution|iTime|fragCoord|fragColor)\b/.test(code);
  const glslCount = [hasVoidMain, hasMainImage, hasFragColor, hasUniforms, hasPrecision, hasShaderBuiltins].filter(Boolean).length;
  if (glslCount >= 2 && !code.includes('function setup()') && !code.includes('function draw()')) return 'shader';
  if (/\bmakeScene|@revideo\/core/.test(code)) return 'revideo';
  if (
    /\bbpm\s*\(/.test(code) ||
    /\bsetcp[ms]\s*\(/.test(code) ||
    /\bs\s*\(\s*["']/.test(code) ||
    /\b(?:sound|note|n|seq|stack)\s*\(/.test(code) ||
    /\$:\s*s\(|\.stack\(|\.slow\(|\.fast\(/.test(code)
  ) { return 'strudel'; }
  if (/\b(osc|src|noise|shape|gradient|solid|voronoi)\s*\(/.test(code) && /\.out\(/.test(code) && !/\$:/.test(code)) { return 'hydra'; }
  if (/\bTone\./.test(code) || /from\s+['"]tone['"]/.test(code)) return 'tone';
  if (/\bTHREE\.|import.*three|new\s+THREE\./.test(code)) return 'three';
  if (/\$:\s*s\(/.test(code) || /\bosc\(|\bsrc\(|\brender\(/.test(code) || /strudel|hydra/i.test(code)) return 'music';
  if (ASCIIValidator.detectASCII(code)) return 'ascii';
  return 'p5';
}
function stripCommentsAndStringLiterals(code: string): string {
  return extractBlankedJsSurface(code);
}
const ENTRYPOINT_FUNCTION_NAMES = new Set(['setup', 'draw', 'preload', 'init', 'main', 'render', 'animate', 'start',]);
interface AstNodeLike {
  type?: string;
  body?: AstNodeLike | AstNodeLike[] | null;
  declarations?: AstNodeLike[];
  init?: AstNodeLike | null;
  expression?: AstNodeLike | null;
  callee?: AstNodeLike | null;
  id?: { name?: string } | null;
  block?: AstNodeLike | null;
  handler?: AstNodeLike | null;
  finalizer?: AstNodeLike | null;
  test?: AstNodeLike | null;
  consequent?: AstNodeLike | null;
  alternate?: AstNodeLike | null;
  value?: unknown;
}
function statementListHasUnconditionalThrow(statements: readonly AstNodeLike[] | undefined): boolean {
  if (!Array.isArray(statements)) return false;
  for (const stmt of statements) {
    if (!stmt || typeof stmt !== 'object') continue;
    if (stmt.type === 'ThrowStatement') return true;
    if (stmt.type === 'ReturnStatement') return false;
    if (stmt.type === 'BlockStatement' && Array.isArray(stmt.body)) {
      if (statementListHasUnconditionalThrow(stmt.body)) return true;
    }
    if (stmt.type === 'TryStatement') {
      if (!stmt.handler && stmt.block && Array.isArray(stmt.block.body) && statementListHasUnconditionalThrow(stmt.block.body)) { return true; }
      if (stmt.finalizer && Array.isArray(stmt.finalizer.body) && statementListHasUnconditionalThrow(stmt.finalizer.body)) { return true; }
    }
    if (stmt.type === 'IfStatement' && stmt.test?.type === 'BooleanLiteral' && stmt.test.value === true) {
      const cons = stmt.consequent;
      if (cons?.type === 'ThrowStatement') return true;
      if (cons?.type === 'BlockStatement' && Array.isArray(cons.body) && statementListHasUnconditionalThrow(cons.body)) { return true; }
    }
    if (stmt.type === 'FunctionDeclaration' && stmt.id?.name && ENTRYPOINT_FUNCTION_NAMES.has(stmt.id.name)) {
      const fnBody = stmt.body as AstNodeLike | undefined;
      if (fnBody && Array.isArray(fnBody.body) && statementListHasUnconditionalThrow(fnBody.body)) { return true; }
    }
    if (stmt.type === 'VariableDeclaration' && Array.isArray(stmt.declarations)) {
      for (const decl of stmt.declarations) {
        const name = decl.id?.name;
        const init = decl.init;
        if (name && ENTRYPOINT_FUNCTION_NAMES.has(name) && init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          const fnBody = init.body as AstNodeLike | undefined;
          if (fnBody && Array.isArray(fnBody.body) && statementListHasUnconditionalThrow(fnBody.body)) { return true; }
        }
      }
    }
    if (stmt.type === 'ExpressionStatement' && stmt.expression?.type === 'CallExpression') {
      const callee = stmt.expression.callee;
      if (callee && (callee.type === 'ArrowFunctionExpression' || callee.type === 'FunctionExpression')) {
        const fnBody = callee.body as AstNodeLike | undefined;
        if (fnBody && Array.isArray(fnBody.body) && statementListHasUnconditionalThrow(fnBody.body)) { return true; }
      }
    }
  }
  return false;
}
function extractExecutableScriptBlocks(code: string): string[] {
  if (isHtmlDocumentOrFragment(code)) {
    return extractInlineJsScriptBodies(code).map((s) => s.body);
  }
  return [code];
}
function validateNoGuaranteedRuntimeThrow(code: string, domain: Domain): string[] {
  if (domain === 'shader' || domain === 'glsl' || domain === 'svg' || domain === 'ascii' || domain === 'textgen' || domain === 'blender') { return []; }
  if (!/\bthrow\b/.test(code)) { return []; }
  const executableSurface = stripCommentsAndStringLiterals(code);
  if (!/\bthrow\b/.test(executableSurface)) { return []; }
  for (const script of extractExecutableScriptBlocks(code)) {
    if (!/\bthrow\b/.test(stripCommentsAndStringLiterals(script))) continue;
    try {
      const ast = parseJsFast(script, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, errorRecovery: true, plugins: ['jsx', 'typescript'], });
      const body = (ast.program as unknown as { body?: AstNodeLike[] }).body;
      if (statementListHasUnconditionalThrow(body)) { return ['Generated code contains an explicit throw statement that would fail at runtime']; }
    } catch { return ['Generated code contains an explicit throw statement that would fail at runtime']; }
  }
  return [];
}
function validateStructure(code: string, domain: Domain, allowRepair: boolean = true): { errors: string[]; theoryAssessment?: readonly string[] } {
  const errors: string[] = [];
  let theoryAssessment: readonly string[] | undefined;
  const trimmed = code.trim();
  if (!trimmed) {
    errors.push('Code is empty after stripping reasoning text');
    return { errors };
  }
  errors.push(...detectContamination(trimmed));
  errors.push(...validateNoGuaranteedRuntimeThrow(trimmed, domain));
  errors.push(...validateJSSecurity(trimmed, domain));
  errors.push(...LibraryRulesValidator.validate(trimmed, domain).errors);
  switch (domain) {
    case 'p5': {
      const result = P5Validator.validate(trimmed, { sanitizeNonAscii: allowRepair });
      errors.push(...result.errors);
      break;
    }
    case 'shader':
    case 'glsl': {
      if (isAlreadyWrapped(trimmed)) { errors.push(...HTMLValidator.validateSecurity(trimmed)); } else {
        const result = GLSLValidator.validate(trimmed);
        errors.push(...result.errors);
      }
      break;
    }
    case 'three': {
      if (isAlreadyWrapped(trimmed)) { errors.push(...HTMLValidator.validateSecurity(trimmed)); }
      const result = ThreeValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'strudel': {
      const result = StrudelValidator.validate(trimmed);
      errors.push(...result.errors);
      if (result.theoryAssessment && result.theoryAssessment.length > 0) { theoryAssessment = result.theoryAssessment; }
      break;
    }
    case 'hydra': {
      const result = HydraValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'tone': {
      const result = ToneValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'svg': {
      const result = validateSVG(trimmed);
      if (!result.valid && result.error) errors.push(result.error);
      break;
    }
    case 'revideo': {
      const result = RevideoValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'hyperframes': {
      const result = HyperFramesValidator.validate(trimmed);
      errors.push(...result.errors);
      if (isAlreadyWrapped(trimmed)) { errors.push(...HTMLValidator.validate(trimmed).errors); }
      break;
    }
    case 'kinetic': {
      const result = KineticValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'html': {
      const result = HTMLValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'cinema': {
      const result = CinemaValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'dataviz': {
      const result = HTMLValidator.validate(trimmed);
      errors.push(...result.errors);
      const markup = stripToMarkup(trimmed);
      const uncommentedJs = extractInlineJsScriptBodies(trimmed).map((s) => stripJsCommentsSafe(s.body)).join('\n');
      const blankedJs = extractBlankedJsSurface(trimmed);
      if (!/\bd3\b/i.test(blankedJs) && !/\/d3\/|d3(?:\.min)?\.js/i.test(markup)) { errors.push('dataviz code must load D3.js or use the d3 global'); }
      if (!/<svg\b/i.test(markup) && !/<canvas\b/i.test(markup) && !/\.append\s*\(\s*["']svg["']\s*\)/.test(uncommentedJs)) {
        errors.push("dataviz code must include an <svg> or <canvas> visualization mount: selecting a <div> is not enough, create the svg in it, like d3.select('#chart').append('svg').attr('viewBox', '0 0 800 500'), then draw the marks into that svg");
      }
      break;
    }
    case 'freeform':
    case 'custom': {
      const withoutDesc = stripLeadingMetaDescriptor(trimmed);
      const result = HTMLValidator.validate(withoutDesc);
      errors.push(...result.errors);
      const markup = stripToMarkup(withoutDesc);
      const uncommentedJs = extractInlineJsScriptBodies(withoutDesc).map((s) => stripJsCommentsSafe(s.body)).join('\n');
      if (
        !/<svg\b/i.test(markup) &&
        !/<canvas\b/i.test(markup) &&
        !/getContext\s*\(\s*["'](?:webgl2?|2d)["']/i.test(uncommentedJs) &&
        !/\.append\s*\(\s*["'](?:svg|canvas)["']\s*\)/i.test(uncommentedJs) &&
        !/createElement\s*\(\s*["'](?:canvas|svg)["']\s*\)/i.test(uncommentedJs)
      ) { errors.push('freeform code must include a <canvas>, <svg>, WebGL, or render mount for the freeform medium'); }
      break;
    }
    case 'ascii': {
      const result = ASCIIValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'music': {
      const hasStrudel = /\$:\s*s\(/.test(trimmed);
      const hasHydra = /\bosc\(|\bsrc\(|\brender\(/.test(trimmed);
      if (!hasStrudel && !hasHydra) { errors.push('Music code must contain Strudel or Hydra patterns'); }
      break;
    }
    case 'textgen': {
      const result = TextGenValidator.validate(trimmed);
      errors.push(...result.errors);
      break;
    }
    case 'blender': {
      if (!/^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(trimmed)) { errors.push('blender code must be a Python script that imports bpy'); }
      const forbidden = findForbiddenBlenderConstruct(trimmed);
      if (forbidden) {
        errors.push(`blender script uses "${forbidden}", which is not allowed in the sandboxed render (no network, subprocess, shell or dynamic code)`);
      }
      if (!/camera/i.test(trimmed) && /\brender\s*\(/i.test(trimmed)) { errors.push('blender script should define or configure a camera before rendering'); }
      break;
    }
    case 'nbe': {
      const result = HTMLValidator.validate(trimmed);
      errors.push(...result.errors);
      if (!/<canvas\b/i.test(trimmed)) { errors.push('nbe code must include a <canvas> for the cascade neural-field simulation'); }
      if (!/postMessage\s*\(\s*['"]nbe:converged['"]/.test(trimmed)) { errors.push('nbe code must post the "nbe:converged" signal via window.postMessage once the field has evolved'); }
      break;
    }
  }
  return { errors, ...(theoryAssessment ? { theoryAssessment } : {}) };
}
function validateSelfContained(code: string, domain: Domain): string[] {
  const errors: string[] = [];
  if (!isAlreadyWrapped(code)) return errors;
  switch (domain) {
    case 'p5': {
      if (!/p5\.js|p5\.min\.js/.test(code)) errors.push('HTML-wrapped p5.js must include p5.js CDN');
      break;
    }
    case 'three': {
      errors.push(...ThreeValidator.validateHTMLWrapped(code));
      break;
    }
    case 'shader':
    case 'glsl': {
      errors.push(...GLSLValidator.validateHTMLWrapped(code));
      break;
    }
    case 'tone': {
      if (!/tone(?:\.min)?\.js|\/tone\/|from\s+['"]tone['"]/i.test(code)) { errors.push('HTML-wrapped Tone.js should include Tone.js CDN or module import'); }
      errors.push(...HTMLValidator.validate(code).errors);
      break;
    }
    case 'revideo': { break; }
    case 'hyperframes': { break; }
    case 'cinema': { break; }
    case 'html': { break; }
    case 'dataviz': {
      if (!/\bd3\b/i.test(code)) { errors.push('HTML-wrapped dataviz must include D3.js (CDN script or d3 global)'); }
      break;
    }
    case 'freeform':
    case 'custom': { break; }
  }
  return errors;
}
function validateSize(code: string, domain: Domain): string[] {
  const size = code.trim().length;
  const minSize = MIN_SIZE_REQUIREMENTS[domain] || MIN_SIZE_REQUIREMENTS['unknown'];
  if (size < minSize) {
    return [`${domain} code is too small (${size}b) - minimum is ${minSize}b`];
  }
  return [];
}
function validateDatamoshPlan(code: string): ValidationResult {
  try {
    const { plan } = parseMoshPlan(code);
    const lib = new FootageLibrary();
    if (lib.list().length === 0) lib.ensureSeedClips();
    const known = new Set(lib.list().map((m) => m.id));
    const unknown = plan.segments.find((seg) => !known.has(seg.clip));
    if (unknown) {
      return { valid: false, cleanedCode: code, errors: [`datamosh plan names footage "${unknown.clip}" which is not in the library (${[...known].join(', ') || 'library is empty'})`] };
    }
    return { valid: true, cleanedCode: JSON.stringify(plan), errors: [] };
  } catch (error) {
    return { valid: false, cleanedCode: code, errors: [`datamosh plan invalid: ${error instanceof Error ? error.message : String(error)}`] };
  }
}
function looksLikeNbeSettingsJson(code: string): boolean {
  const candidate = answerCode(code, ['json', 'jsonc', 'json5']).trim();
  return candidate.startsWith('{');
}
function validateNbeSettingsJson(code: string): ValidationResult {
  try {
    const parsed = parseEngineReply('nbe', code);
    const choice = validateNbeSettings(parsed);
    return { valid: true, cleanedCode: JSON.stringify({ ...choice.settings, reason: choice.reason }), errors: [], };
  } catch (error) {
    if (error instanceof EngineSettingsError) {
      return {
        valid: false,
        cleanedCode: code.trim(),
        errors: error.problems.map((p) => `NBE_SETTINGS: ${p}`),
      };
    }
    return {
      valid: false,
      cleanedCode: code.trim(),
      errors: [`NBE_SETTINGS: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}
function cloneValidationResult(res: ValidationResult): ValidationResult {
  const cloned: ValidationResult = { ...res, errors: [...res.errors], };
  if (res.theoryAssessment) cloned.theoryAssessment = [...res.theoryAssessment];
  if (res.repairs) cloned.repairs = [...res.repairs];
  return cloned;
}
export class CodeValidator {
  private static readonly validationCache = new Map<string, { result: ValidationResult; bytes: number }>();
  private static validationCacheBytes = 0;
  static validate(code: string, domain?: string, options?: { allowRepair?: boolean }): ValidationResult {
    const allowRepair = options?.allowRepair ?? true;
    const normalizedDomain = domain !== undefined ? canonicalDomainId(domain) : undefined;
    domain = normalizedDomain;
    if (!code || typeof code !== 'string') { return { valid: false, cleanedCode: '', errors: ['No code provided'] }; }
    if (domain === 'datamosh') return validateDatamoshPlan(code);
    const canCache = code.length <= VALIDATOR_CACHE_MAX_BYTES && !hasFunctionOption(options);
    const cacheKey = canCache ? validatorCacheKey(code, `${normalizedDomain ?? ''}\0${allowRepair ? '1' : '0'}`) : null;
    if (cacheKey !== null) {
      const cached = validatorLruGet(CodeValidator.validationCache, cacheKey);
      if (cached !== undefined) return cloneValidationResult(cached.result);
    }
    const finish = (result: ValidationResult): ValidationResult => {
      if (cacheKey !== null) {
        const bytes = result.cleanedCode.length;
        if (bytes <= VALIDATOR_RESULT_CACHE_MAX_BYTES) {
          const prev = CodeValidator.validationCache.get(cacheKey);
          if (prev) {
            CodeValidator.validationCache.delete(cacheKey);
            CodeValidator.validationCacheBytes -= prev.bytes;
          }
          CodeValidator.validationCache.set(cacheKey, { result: cloneValidationResult(result), bytes });
          CodeValidator.validationCacheBytes += bytes;
          while (
            CodeValidator.validationCache.size > VALIDATOR_RESULT_CACHE_MAX_ENTRIES
            || CodeValidator.validationCacheBytes > VALIDATOR_RESULT_CACHE_MAX_BYTES
          ) {
            const oldestKey = CodeValidator.validationCache.keys().next().value;
            if (oldestKey === undefined) break;
            const oldest = CodeValidator.validationCache.get(oldestKey);
            CodeValidator.validationCache.delete(oldestKey);
            if (oldest) CodeValidator.validationCacheBytes -= oldest.bytes;
          }
        }
      }
      return cloneValidationResult(result);
    };
    if (domain === 'nbe' && looksLikeNbeSettingsJson(code)) return finish(validateNbeSettingsJson(code));
    const explicitTextOutput = domain === 'textgen' || domain === 'ascii';
    const decontaminated = stripContamination(code, explicitTextOutput);
    const firstContentLine = decontaminated.split('\n').find(line => line.trim().length > 0)?.trim() ?? '';
    const explicitDomain = (domain === 'canvas2d' ? 'html' : domain) as Domain | undefined;
    const preserveTextOutput = explicitDomain === 'textgen' ||
      ((explicitTextOutput || ASCIIValidator.detectASCII(decontaminated)) && !REASONING_PATTERNS.some(pattern => pattern.test(firstContentLine)));
    let cleaned = preserveTextOutput
      ? explicitTextOutput ? decontaminated : decontaminated.replace(/^\s*\n/, '').trimEnd()
      : stripReasoningText(decontaminated);
    if (!cleaned.trim()) {
      const preserved = decontaminated.replace(/^\s*\n/, '').trimEnd();
      const looksLikeReasoning = REASONING_PATTERNS.some(pattern => pattern.test(firstContentLine));
      if (!preserved.trim() || looksLikeReasoning) { return finish({ valid: false, cleanedCode: '', errors: ['Code is empty after stripping LLM reasoning text'] }); }
      cleaned = preserved;
    }
    const detectedDomain = explicitDomain || detectDomain(cleaned);
    if (allowRepair && (detectedDomain === 'glsl' || detectedDomain === 'shader')) { cleaned = GLSLValidator.balancePreprocessor(cleaned); }
    const finalCode = !allowRepair
      ? cleaned
      : detectedDomain === 'ascii'
        ? ASCIIValidator.sanitize(cleaned)
        : detectedDomain === 'p5' ? P5Validator.sanitizeNonAsciiOperators(cleaned) : cleaned;
    const check = (candidate: string) => {
      const structure = validateStructure(candidate, detectedDomain, allowRepair);
      return { errors: [...structure.errors, ...validateSelfContained(candidate, detectedDomain), ...validateSize(candidate, detectedDomain),], theoryAssessment: structure.theoryAssessment, };
    };
    const withTheory = (t: readonly string[] | undefined) => (t && t.length > 0 ? { theoryAssessment: t } : {});
    beginTransientValidatorCache();
    try {
      const first = check(finalCode);
      const hasSecurityRejection = first.errors.some((err) =>
        /\bSecurity:/i.test(err)
        || /unsafe content|not allowed in the sandboxed render|escapes the artifact root|forbidden/i.test(err));
      if (first.errors.length > 0 && allowRepair && !hasSecurityRejection) {
        // Security rejections never run through repair so repairs cannot launder an attack.
        const repair = repairRejected(finalCode, detectedDomain);
        if (repair) {
          const second = check(repair.code);
          if (second.errors.length === 0) { return finish({ valid: true, cleanedCode: repair.code, errors: [], repairs: repair.repairs, ...withTheory(second.theoryAssessment) }); }
        }
      }
      return finish({ valid: first.errors.length === 0, cleanedCode: finalCode, errors: first.errors, ...withTheory(first.theoryAssessment) });
    } finally {
      endTransientValidatorCache();
    }
  }
  static detectDomain(code: string): string { return detectDomain(code); }
  static getMinSize(domain: Domain): number { return MIN_SIZE_REQUIREMENTS[domain] || MIN_SIZE_REQUIREMENTS['unknown']; }
}
