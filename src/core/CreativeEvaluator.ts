import { extractBehavior } from '../evolution/BehaviorVectors.js';
import type { NoveltyArchive } from '../evolution/NoveltyArchive.js';
import type { AestheticModel } from '../evolution/AestheticModel.js';
import { CreativeBoard } from '../collab/CreativeBoard.js';
import type { BoardDeliberation } from '../collab/CreativeBoard.js';
import { splitThinking } from '../llm/ModelOutput.js';
import { detectUiAndVisualSlop } from '../aesthetic/antiSlopDetectors.js';
import { stripJsCommentsSafe } from './validators/types.js';
export interface AssessOptions { evaluationCriteria?: string[]; noveltyArchive?: NoveltyArchive; aestheticModel?: AestheticModel; behaviorVector?: number[]; domain?: string; }
export interface AssessmentResult {
  passed: boolean;
  score: number;
  issues: string[];
  technicalScore: number;
  creativeScore: number;
  metrics: CodeMetrics;
  noveltyScore?: number;
  aestheticScore?: number;
  emergenceScore?: number;
  interestingnessScore?: number;
  unscoredDimensions?: string[];
}
interface CodeMetrics {
  codeLength: number;
  hasSetup: boolean;
  hasDraw: boolean;
  usesAnimation: boolean;
  usesColor: boolean;
  hasInteractivity: boolean;
  complexity: number;
  usesClasses: boolean;
  usesArrays: boolean;
  usesComments: boolean;
}
const MIN_QUALITY_THRESHOLD = 0.7;
const UNSCORED_VISUAL_DIMENSIONS = ['emergence', 'interestingness'] as const;
export class CreativeEvaluator {
  static assess(output: string, options?: AssessOptions): AssessmentResult {
    if (typeof output !== 'string') {
      return { passed: false, score: 0, issues: ['Invalid output type'], technicalScore: 0, creativeScore: 0, metrics: this.getEmptyMetrics(), emergenceScore: 0, interestingnessScore: 0, };
    }
    const trimmed = output.trim();
    if (trimmed.length === 0) {
      return { passed: false, score: 0, issues: ['Empty output'], technicalScore: 0, creativeScore: 0, metrics: this.getEmptyMetrics(), emergenceScore: 0, interestingnessScore: 0, };
    }
    const codeIndicators = /(?:function\s|const\s|let\s|var\s|class\s|import\s|=>|setup\(|draw\(|createElement|\.push\(|\.map\(|\.log\(|console\.|return\s|if\s*\(|for\s*\(|void\s+main|uniform\s|varying\s|attribute\s|gl_Position|gl_FragColor|gl_FragCoord|precision\s|vec[234]\s|mat[234]\s|sampler2D|float\s|ivec[234]|uvec[234]|#define|#ifdef|#endif|#version|out\s+vec|in\s+vec|layout\s*\()/;
    const hasCodeStructure = codeIndicators.test(output);
    const isSpecializedArtifact =
      this.detectsASCIIUsage(output) || this.detectsShaderUsage(output) || this.detectsThreeUsage(output) || this.detectsHydraUsage(output) ||
      this.detectsStrudelUsage(output) ||
      this.detectsSVGUsage(output) ||
      this.detectsKineticUsage(output) ||
      this.detectsCinemaUsage(output) ||
      this.detectsNbeUsage(output) ||
      this.detectsBlenderUsage(output) ||
      this.detectsHTMLUsage(output) ||
      this.detectsVideoComponentUsage(output);
    if (!hasCodeStructure && output.length < 500 && !isSpecializedArtifact) {
      return {
        passed: false,
        score: 0.1,
        issues: ['No code detected in output'],
        technicalScore: 0,
        creativeScore: 0,
        metrics: this.getEmptyMetrics(),
        emergenceScore: 0,
        interestingnessScore: 0,
      };
    }
    if (this.detectsCinemaUsage(output)) { return this.assessCinema(output); }
    if (this.detectsNbeUsage(output)) { return this.assessNbe(output); }
    if (this.detectsBlenderUsage(output)) { return this.assessBlender(output); }
    if (this.detectsShaderUsage(output)) { return this.assessShader(output, options); }
    if (this.detectsThreeUsage(output)) { return this.assessThree(output, options); }
    if (this.detectsVideoComponentUsage(output)) { return this.assessVideoComponent(output, options); }
    if (this.detectsHydraUsage(output)) { return this.assessHydra(output, options); }
    if (this.detectsStrudelUsage(output)) { return this.assessStrudel(output, options); }
    if (this.detectsToneUsage(output)) { return this.assessTone(output, options); }
    if (this.detectsSVGUsage(output)) { return this.assessSVG(output); }
    if (options?.domain === 'html' && this.detectsHTMLUsage(output)) { return this.assessHTML(output); }
    if (this.detectsKineticUsage(output)) { return this.assessKinetic(output); }
    if (this.detectsHTMLUsage(output)) { return this.assessHTML(output); }
    if (this.detectsASCIIUsage(output)) { return this.assessASCII(output); }
    const metrics = this.analyzeMetrics(output);
    const technicalScore = this.calculateTechnicalScore(output, metrics);
    const creativeScore = this.calculateCreativeScore(output, metrics);
    const soundScore = this.getSoundScore(output);
    let noveltyScore: number | undefined;
    let aestheticScore: number | undefined;
    if (options?.noveltyArchive || options?.aestheticModel) {
      const behavior = options?.behaviorVector ?? extractBehavior(output, options?.domain || undefined);
      if (options?.noveltyArchive && options.noveltyArchive.size() > 0) { noveltyScore = options.noveltyArchive.noveltyScore(behavior); }
      if (options?.aestheticModel) { aestheticScore = options.aestheticModel.predict(behavior, { domain: options?.domain || 'p5' }); }
    }
    const emergenceScore = this.calculateEmergenceScore(output, metrics);
    const interestingnessScore = this.calculateInterestingnessScore(output, metrics);
    let overallScore: number;
    if (options?.evaluationCriteria && options.evaluationCriteria.length > 0) {
      const dimensionScores: number[] = [];
      for (const criterion of options.evaluationCriteria) {
        if (criterion === 'technical') dimensionScores.push(technicalScore);
        // Aesthetic = visual + sound for launch (creativeScore + getSoundScore).
        else if (criterion === 'aesthetic') dimensionScores.push(aestheticScore ?? (creativeScore + soundScore) / 2);
        else if (criterion === 'novelty') dimensionScores.push(noveltyScore ?? creativeScore);
        else if (criterion === 'emergence') dimensionScores.push(emergenceScore);
        else if (criterion === 'interestingness') dimensionScores.push(interestingnessScore);
        else dimensionScores.push(creativeScore);
      }
      overallScore = dimensionScores.reduce((a, b) => a + b, 0) / dimensionScores.length;
    } else { overallScore = technicalScore * 0.6 + creativeScore * 0.4; }
    const issues = this.identifyIssues(output, metrics, technicalScore, creativeScore);
    const passed = overallScore >= MIN_QUALITY_THRESHOLD;
    return { passed, score: overallScore, issues, technicalScore, creativeScore, metrics, noveltyScore, aestheticScore, emergenceScore, interestingnessScore, };
  }
  private static analyzeMetrics(code: string): CodeMetrics {
    const trimmed = code.trim();
    return {
      codeLength: trimmed.length,
      hasSetup: this.hasFunction(code, 'setup'),
      hasDraw: this.hasFunction(code, 'draw'),
      usesAnimation: this.detectsAnimationUsage(code),
      usesColor: this.detectsColorUsage(code),
      hasInteractivity: this.detectsInteractivity(code),
      complexity: this.calculateComplexity(code),
      usesClasses: this.detectsClasses(code),
      usesArrays: this.detectsArrays(code),
      usesComments: this.detectsComments(code),
    };
  }
  private static calculateTechnicalScore(code: string, metrics: CodeMetrics): number {
    let score = 0;
    if (metrics.hasSetup) score += 0.15;
    if (metrics.hasDraw) score += 0.15;
    if (metrics.hasSetup && metrics.hasDraw) {
      if (this.checkBasicSyntax(code)) score += 0.2;
      if (this.hasNonTrivialDrawBody(code)) score += 0.1;
    }
    const errorCount = this.detectErrors(code);
    if (errorCount === 0) { score += 0.2; } else { score -= Math.min(errorCount * 0.1, 0.2); }
    if (metrics.codeLength > 100) score += 0.1;
    if (metrics.codeLength > 300) score += 0.1;
    return Math.max(0, Math.min(1, score));
  }
  private static hasNonTrivialDrawBody(code: string): boolean {
    const drawMatch = code.match(/function\s+draw\s*\([^)]*\)\s*\{/s);
    if (!drawMatch) return false;
    const startIdx = drawMatch.index! + drawMatch[0].length;
    let braceCount = 1;
    let endIdx = startIdx;
    for (let i = startIdx; i < code.length; i++) {
      if (code[i] === '{') braceCount++;
      else if (code[i] === '}') {
        braceCount--;
        if (braceCount === 0) { endIdx = i; break; }
      }
    }
    const drawBody = code.substring(startIdx, endIdx).trim();
    const apiCalls = drawBody.match(/\b(background|fill|stroke|noFill|noStroke|ellipse|rect|line|triangle|quad|arc|circle|square|point|beginShape|endShape|vertex|curveVertex|text|textSize|textAlign|image|push|pop|translate|rotate|scale|shearX|shearY|noise|random|map|constrain|lerp|dist|color|lerpColor|colorMode|blendMode|filter|tint|clear|cursor)\b/g);
    const distinctCalls = new Set(apiCalls || []);
    const hasLoop = /\b(for|while)\b/.test(drawBody);
    const hasConditional = /\bif\s*\(/.test(drawBody);
    return distinctCalls.size >= 1 || hasLoop || hasConditional;
  }
  private static calculateCreativeScore(_code: string, metrics: CodeMetrics): number {
    let score = 0;
    if (metrics.hasSetup && metrics.hasDraw) score += 0.2;
    if (metrics.codeLength > 150) score += 0.1;
    if (metrics.usesAnimation) score += 0.15;
    if (metrics.usesColor) score += 0.1;
    if (metrics.hasInteractivity) score += 0.15;
    if (metrics.usesClasses) score += 0.15;
    if (metrics.usesArrays) score += 0.15;
    return Math.max(0, Math.min(1, score));
  }
  private static identifyIssues(
    code: string, metrics: CodeMetrics, _technicalScore: number, _creativeScore: number
  ): string[] {
    const issues: string[] = [];
    if (!metrics.hasSetup) issues.push('Missing setup() function');
    if (!metrics.hasDraw) issues.push('Missing draw() function');
    if (this.detectErrors(code)) issues.push('Syntax or structural errors detected');
    if (!this.checkBasicSyntax(code)) issues.push('Basic syntax issues');
    if (!metrics.usesAnimation && !metrics.hasInteractivity) { issues.push('Lacks animation or interactivity'); }
    if (metrics.codeLength < 50) issues.push('Code too short/trivial');
    if (metrics.complexity < 10) issues.push('Low complexity');
    return issues;
  }
  private static hasFunction(code: string, functionName: string): boolean {
    const functionPattern = new RegExp(`function\\s+${functionName}\\s*\\(`, 'i');
    const arrowPattern = new RegExp(`const\\s+${functionName}\\s*=\\s*\\(`, 'i');
    return functionPattern.test(code) || arrowPattern.test(code);
  }
  private static checkBasicSyntax(code: string): boolean {
    const stripped = code
      .replace(/\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/'(?:[^'\\]|\\.)*'/g, '""')
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/`(?:[^`\\]|\\.)*`/g, '""');
    const openBraces = (stripped.match(/\{/g) || []).length;
    const closeBraces = (stripped.match(/\}/g) || []).length;
    if (openBraces !== closeBraces) return false;
    const openParens = (stripped.match(/\(/g) || []).length;
    const closeParens = (stripped.match(/\)/g) || []).length;
    if (openParens !== closeParens) return false;
    const openBrackets = (stripped.match(/\[/g) || []).length;
    const closeBrackets = (stripped.match(/\]/g) || []).length;
    if (openBrackets !== closeBrackets) return false;
    return true;
  }
  private static detectErrors(code: string): number {
    let errorCount = 0;
    const trimmedCode = code.trim();
    const openBraces = (trimmedCode.match(/\{/g) || []).length;
    const closeBraces = (trimmedCode.match(/\}/g) || []).length;
    if (openBraces > closeBraces) {
      const incompleteFunction = /function\s+\w+\s*\([^)]*\)\s*\{[^}]*$/;
      if (incompleteFunction.test(trimmedCode)) errorCount++;
    }
    const commonMisspellings = [
      /\bcreatCanvas\s*\(/,
      /\bbackgound\s*\(/,
      /\bfil\s*\(/,
      /\bstrok\s*\(/,
    ];
    for (const pattern of commonMisspellings) {
      if (pattern.test(code)) errorCount++;
    }
    const undefinedCallPatterns = [
      /\bundefinedFunction\s*\(/,
      /\bnonExistent\s*\(/,
      /\bnotDefined\s*\(/,
    ];
    for (const pattern of undefinedCallPatterns) {
      if (pattern.test(code)) errorCount++;
    }
    return errorCount;
  }
  private static detectsAnimationUsage(code: string): boolean {
    const animationPatterns = [
      /\bframeCount\b/,
      /\bframeRate\(/,
      /\bloop\(\)/,
      /\bnoLoop\(\)/,
      /\bredraw\(\)/,
    ];
    return animationPatterns.some(pattern => pattern.test(code));
  }
  private static detectsColorUsage(code: string): boolean {
    const colorPatterns = [
      /\bcolorMode\(/,
      /\bfill\(/,
      /\bstroke\(/,
      /\bbackground\(/,
      /\bblendMode\(/,
    ];
    return colorPatterns.some(pattern => pattern.test(code));
  }
  private static detectsInteractivity(code: string): boolean {
    const interactionPatterns = [
      /\bmouseX\b/,
      /\bmouseY\b/,
      /\bmouseIsPressed\b/,
      /\bmouseButton\b/,
      /\bkeyIsDown\(/,
      /\bkey\b/,
      /\bkeyCode\b/,
      /\btouches\b/,
      /function\s+mousePressed/,
      /function\s+mouseReleased/,
      /function\s+keyPressed/,
      /function\s+keyReleased/,
    ];
    return interactionPatterns.some(pattern => pattern.test(code));
  }
  private static detectsClasses(code: string): boolean {
    return /class\s+\w+/.test(code);
  }
  private static detectsArrays(code: string): boolean {
    return /\[\s*\]/.test(code) || /\w+\[\w+\]/.test(code) || /Array\(/.test(code);
  }
  private static detectsComments(code: string): boolean {
    return /\/\/.*|\/\*[\s\S]*?\*\//.test(code);
  }
  private static calculateComplexity(code: string): number {
    let complexity = 0;
    const functionMatches = code.match(/function\s+\w+/g);
    complexity += (functionMatches?.length || 0) * 5;
    const loopMatches = code.match(/\b(for|while|do)\s*\(/g);
    complexity += (loopMatches?.length || 0) * 3;
    const conditionalMatches = code.match(/\b(if|else)\s*\(/g);
    complexity += (conditionalMatches?.length || 0) * 2;
    const methodMatches = code.match(/\w+\.\w+\(/g);
    complexity += (methodMatches?.length || 0) * 0.5;
    const operatorMatches = code.match(/[+\-*/%=<>!&|^~]/g);
    complexity += (operatorMatches?.length || 0) * 0.2;
    return complexity;
  }
  private static getEmptyMetrics(): CodeMetrics {
    return { codeLength: 0, hasSetup: false, hasDraw: false, usesAnimation: false, usesColor: false, hasInteractivity: false, complexity: 0, usesClasses: false, usesArrays: false, usesComments: false, };
  }
  private static getSoundScore(code: string): number {
    const soundPatterns = [
      /\bp5\.sound\b/,
      /\bp5\.Oscillator\b/,
      /\bAudioContext\b/,
      /\bcreateOscillator\b/,
      /\bWeb Audio\b/i
    ];
    const hasSound = soundPatterns.some(p => p.test(code));
    if (!hasSound) return 0;
    return this.checkBasicSyntax(code) ? 0.5 : 0;
  }
  private static calculateEmergenceScore(code: string, _metrics: CodeMetrics): number {
    let score = 0;
    if (/\bparticles?\b/i.test(code) && /\b(velocity|acceleration|force|vx|vy)\b/.test(code)) score += 0.2;
    const arrayPushMatches = code.match(/\.(push|splice|pop)\(/g);
    if ((arrayPushMatches?.length ?? 0) >= 2) score += 0.15;
    if (/\bnoise\b/i.test(code) && (/\b(perlin|simplex|randomSeed|noiseSeed)\b/i.test(code) || /\bnoise2D|noise3D|noiseDetail\b/.test(code))) score += 0.2;
    else if (/\bnoise\b/i.test(code)) score += 0.1;
    if (/\bgrid\b/i.test(code) && /\bneighbors?\b/i.test(code)) score += 0.2;
    if (/\bcell|automaton|conway|game\s+of\s+life/i.test(code)) score += 0.15;
    if (/\bprev|previous|last[A-Z]|prevState/.test(code) && /\b(frameCount|delta|time|t)\b/.test(code)) score += 0.15;
    if (/\b(separate|cohesion|alignment|flock|boid|steer)\b/i.test(code)) score += 0.2;
    if (/\bnew\s+\w+/.test(code) && /\b(splice|filter|length\s*[><])/.test(code)) score += 0.1;
    if (/\b(sin|cos)\s*\(/.test(code) && /\bframeCount|time|t\b/.test(code)) score += 0.1;
    if (/\brandom\s*\(/.test(code) && (/\bnoise\b/i.test(code) || /\bmap|constrain|lerp\b/.test(code))) score += 0.1;
    return Math.max(0, Math.min(1, score));
  }
  private static calculateInterestingnessScore(code: string, metrics: CodeMetrics): number {
    let score = 0;
    if (/\bnoise\b/i.test(code)) score += 0.15;
    if (/\brandom\s*\(/.test(code)) score += 0.1;
    if (metrics.complexity > 30) score += 0.15;
    else if (metrics.complexity > 15) score += 0.1;
    const fillCount = (code.match(/\bfill\s*\(/g) || []).length;
    const strokeCount = (code.match(/\bstroke\s*\(/g) || []).length;
    if (fillCount + strokeCount >= 4) score += 0.15;
    if (/\bcolorMode\s*\(\s*HSB/i.test(code)) score += 0.1;
    if (/\bif\s*\(.*frameCount/.test(code) || /\bif\s*\(.*time/.test(code) || /\bif\s*\(.*mouse/.test(code)) score += 0.15;
    if (/\bswitch\s*\(/.test(code) || /\bmap\s*\(/.test(code)) score += 0.1;
    const shapeTypes = new Set();
    if (/\bellipse\b/.test(code)) shapeTypes.add('ellipse');
    if (/\brect\b/.test(code)) shapeTypes.add('rect');
    if (/\btriangle\b/.test(code)) shapeTypes.add('triangle');
    if (/\bline\b/.test(code)) shapeTypes.add('line');
    if (/\b(beginShape|vertex|curveVertex)\b/.test(code)) shapeTypes.add('custom');
    if (/\btext\b/.test(code)) shapeTypes.add('text');
    if (/\bpoint\b/.test(code)) shapeTypes.add('point');
    if (shapeTypes.size >= 3) score += 0.15;
    else if (shapeTypes.size >= 2) score += 0.08;
    if (/\b(translate|rotate|scale|shearX|shearY)\b/.test(code)) score += 0.1;
    if (/\b(for|while)\s*\(/.test(code) && /\b(random|noise)\b/.test(code)) score += 0.1;
    return Math.max(0, Math.min(1, score));
  }
  static detectsShaderUsage(code: string): boolean {
    return /void\s+main\s*\(/.test(code) && /gl_FragColor|out\s+vec4/.test(code);
  }
  static detectsThreeUsage(code: string): boolean {
    return /import.*from\s+['"]three['"]/.test(code) || /\bTHREE\.(Scene|PerspectiveCamera|WebGLRenderer|Mesh|BoxGeometry|MeshStandardMaterial)\b/.test(code);
  }
  static detectsVideoComponentUsage(code: string): boolean {
    return /@revideo\/(core|2d)|\bmakeScene2D?\b|\bcreateSignal\b|\byield\*/.test(code);
  }
  static detectsHydraUsage(code: string): boolean {
    return /\b(osc|src|shape|solid|gradient|noise|voronoi)\s*\([^)]*\)\s*\.\s*(out|modulate|rotate|scale|color|blend|mult|add|diff)\b/.test(code);
  }
  static detectsStrudelUsage(code: string): boolean {
    return /\b(n|s|note|sound)\s*\(\s*["']/.test(code) ||
      /\$:\s*(s|n|note|sound)\s*\(/.test(code) ||
      /\bstack\s*\(/.test(code);
  }
  static detectsToneUsage(code: string): boolean {
    const isP5Wrapped = /function\s+setup\s*\(\s*\)/.test(code) && /createCanvas/.test(code);
    const hasToneApi = /\bTone\./.test(code) ||
      /from\s+['"]tone['"]/.test(code) ||
      /cdnjs\.cloudflare\.com\/ajax\/libs\/tone\//.test(code) ||
      /\/vendor\/tone\//.test(code);
    const hasGenericWebAudio = /\bAudioContext\b|\bcreateOscillator\b/.test(code);
    if (isP5Wrapped && !hasToneApi) return false;
    return hasToneApi || hasGenericWebAudio;
  }
  static detectsHTMLUsage(code: string): boolean {
    const hasHTML = /<!DOCTYPE\s+html/i.test(code) || /<html/i.test(code);
    const hasCSS = /<style/i.test(code) || /<link[^>]*stylesheet/i.test(code);
    const hasJS = /<script/i.test(code);
    const isP5Wrapped = /function\s+setup\s*\(\s*\)/.test(code) && /createCanvas/.test(code);
    return hasHTML && (hasCSS || hasJS) && !isP5Wrapped;
  }
  static detectsSVGUsage(code: string): boolean {
    const codeOnly = splitThinking(code).answer.trim();
    const startsWithSVG = /^<svg\b/i.test(codeOnly) || /^<\?xml[^>]*\?>\s*<svg\b/i.test(codeOnly);
    const hasSVGTag = /<svg\b/i.test(codeOnly) && /<\/svg>/i.test(codeOnly);
    const isFullHTMLDoc = /<!DOCTYPE\s+html/i.test(codeOnly) || /<html\b/i.test(codeOnly);
    const isP5Wrapped = /function\s+setup\s*\(\s*\)/.test(codeOnly) && /createCanvas/.test(codeOnly);
    return startsWithSVG && hasSVGTag && !isFullHTMLDoc && !isP5Wrapped;
  }
  static detectsKineticUsage(code: string): boolean {
    const codeOnly = splitThinking(code).answer.trim();
    const isHTMLDoc = /<!DOCTYPE\s+html/i.test(codeOnly) || /<html\b/i.test(codeOnly);
    const hasKeyframes = /@keyframes\b/i.test(codeOnly);
    const hasAnimation = /\banimation\s*:/i.test(codeOnly) || /\banimation-name\s*:/i.test(codeOnly);
    const hasScript = /<script\b/i.test(codeOnly);
    const isP5Wrapped = /function\s+setup\s*\(\s*\)/.test(codeOnly) && /createCanvas/.test(codeOnly);
    return isHTMLDoc && hasKeyframes && hasAnimation && !hasScript && !isP5Wrapped;
  }
  static detectsASCIIUsage(code: string): boolean {
    const hasASCIIChars = /[\u2580-\u259F█▓▒░@#%*+=-]/.test(code);
    const isP5 = /function\s+setup\s*\(\s*\)/.test(code) && /createCanvas/.test(code);
    const isHTML = /<html/i.test(code) || /<!DOCTYPE/i.test(code);
    return hasASCIIChars && !isP5 && !isHTML;
  }
  private static stripExecutableSource(output: string, kind: 'js' | 'html' | 'python' = 'js'): string {
    const codeOnly = splitThinking(output).answer.trim();
    if (kind === 'python') {
      let out = '';
      let i = 0;
      while (i < codeOnly.length) {
        if (codeOnly.startsWith('"""', i) || codeOnly.startsWith("'''", i)) {
          const q = codeOnly.slice(i, i + 3);
          out += q;
          i += 3;
          while (i < codeOnly.length && !codeOnly.startsWith(q, i)) {
            if (codeOnly[i] === '\\' && i + 1 < codeOnly.length) { out += codeOnly.slice(i, i + 2); i += 2; continue; }
            out += codeOnly[i]!; i += 1;
          }
          if (codeOnly.startsWith(q, i)) { out += q; i += 3; }
          continue;
        }
        const ch = codeOnly[i]!;
        if (ch === '"' || ch === "'") {
          out += ch; i += 1;
          while (i < codeOnly.length && codeOnly[i] !== ch) {
            if (codeOnly[i] === '\\' && i + 1 < codeOnly.length) { out += codeOnly.slice(i, i + 2); i += 2; continue; }
            if (codeOnly[i] === '\n') break;
            out += codeOnly[i]!; i += 1;
          }
          if (codeOnly[i] === ch) { out += ch; i += 1; }
          continue;
        }
        if (ch === '#') { while (i < codeOnly.length && codeOnly[i] !== '\n') i += 1; continue; }
        out += ch; i += 1;
      }
      return out;
    }
    if (kind === 'html') {
      return codeOnly
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_m, open: string, body: string, close: string) => `${open}${stripJsCommentsSafe(body)}${close}`)
        .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open: string, body: string, close: string) => `${open}${body.replace(/\/\*[\s\S]*?\*\//g, ' ')}${close}`);
    }
    return stripJsCommentsSafe(codeOnly);
  }
  private static assessShader(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'js');
    if (/precision\s+highp\s+float/.test(codeOnly)) technicalScore += 0.15;
    if (/uniform\s+vec2\s+u_resolution/.test(codeOnly)) technicalScore += 0.1;
    if (/uniform\s+float\s+u_time/.test(codeOnly)) technicalScore += 0.1;
    if (/gl_FragColor|out\s+vec4/.test(codeOnly)) technicalScore += 0.15;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.2;
    if (codeOnly.length > 200) technicalScore += 0.1;
    if (codeOnly.length > 500) technicalScore += 0.1;
    if (/sin|cos|atan/.test(codeOnly)) creativeScore += 0.12;
    if (/noise|random|fract/.test(codeOnly)) creativeScore += 0.1;
    if (/ray\s*march|sdf|sdSphere|sdBox|length\(/.test(codeOnly)) creativeScore += 0.12;
    if (/vec3.*col|mix|smoothstep/.test(codeOnly)) creativeScore += 0.1;
    if (/for\s*\(/.test(codeOnly)) creativeScore += 0.1;
    if (/u_time/.test(codeOnly)) creativeScore += 0.08;
    if (/gl_FragCoord\.xy/.test(codeOnly)) creativeScore += 0.1;
    if (/sqrt|pow\(|abs\(|mod\(|clamp|normalize|dot\(|reflect/.test(codeOnly)) creativeScore += 0.1;
    if (/col\.[rgb]|\.r\s*=|\.g\s*=|\.b\s*=/.test(codeOnly)) creativeScore += 0.08;
    const uniformCount = (codeOnly.match(/\buniform\s+/g) || []).length;
    if (uniformCount >= 3) creativeScore += 0.1;
    if (codeOnly.length < 100) issues.push('Shader code too short');
    if (!/uniform\s+float\s+u_time/.test(codeOnly)) issues.push('Missing u_time uniform');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessThree(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'js');
    if (/Scene|scene/.test(codeOnly)) technicalScore += 0.15;
    if (/Camera|camera/.test(codeOnly)) technicalScore += 0.15;
    if (/WebGLRenderer|renderer/.test(codeOnly)) technicalScore += 0.15;
    if (/Mesh|mesh/.test(codeOnly)) technicalScore += 0.1;
    if (/Geometry|geometry|BufferGeometry/.test(codeOnly)) technicalScore += 0.1;
    if (/Material|material/.test(codeOnly)) technicalScore += 0.1;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.15;
    if (codeOnly.length > 500) technicalScore += 0.1;
    if (/Light|AmbientLight|DirectionalLight|PointLight/.test(codeOnly)) creativeScore += 0.15;
    if (/animate|requestAnimationFrame/.test(codeOnly)) creativeScore += 0.2;
    if (/Color|color\(/.test(codeOnly)) creativeScore += 0.15;
    if (/rotation|position\.|scale/.test(codeOnly)) creativeScore += 0.15;
    if (/for\s*\(/.test(codeOnly)) creativeScore += 0.15;
    if (/import/.test(codeOnly)) creativeScore += 0.1;
    if (codeOnly.length < 200) issues.push('Three.js code too short');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessVideoComponent(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = splitThinking(output).answer.trim();
    const isRevideo = /@revideo\/(core|2d)|\bmakeScene2D?\b|\bcreateSignal\b|\byield\*/.test(codeOnly);
    if (isRevideo) technicalScore += 0.15;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.15;
    if (isRevideo && /@revideo\/2d|Txt|Rect|Circle|Node/.test(codeOnly)) technicalScore += 0.15;
    if (isRevideo && /\bmakeScene2D?\b|\bview\.add\b/.test(codeOnly)) technicalScore += 0.1;
    if (/export\s+(default\s+)?(const|function|class)|React\.FC|=>\s*\{/.test(codeOnly)) technicalScore += 0.1;
    if (/useTime|createSignal|interpolate|spring/.test(codeOnly)) technicalScore += 0.1;
    if (codeOnly.length > 200) technicalScore += 0.1;
    if (codeOnly.length > 500) technicalScore += 0.1;
    if (/interpolate|spring|ease|opacity|fade|scale|rotate|translate|position/.test(codeOnly)) creativeScore += 0.2;
    if (isRevideo && /\byield\*|\.\s*opacity\s*\(|\.\s*scale\s*\(|\.\s*position\s*\(/.test(codeOnly)) creativeScore += 0.15;
    if (/frame|fps|durationInFrames|useTime/.test(codeOnly)) creativeScore += 0.15;
    if (/style=\{\{|background|gradient|color|fontSize|textShadow/.test(codeOnly)) creativeScore += 0.15;
    if (/Txt|Rect|Circle|div|span|h1|h2/.test(codeOnly)) creativeScore += 0.1;
    if (/typing|cursor|subtitle|title|word|text/i.test(codeOnly)) creativeScore += 0.1;
    if (/createRef|createSignal|yield\*|map\(|for\s*\(/.test(codeOnly)) creativeScore += 0.1;
    if (codeOnly.split('\n').length > 10) creativeScore += 0.1;
    if (/frame\.value\b/.test(codeOnly)) technicalScore -= 0.15;
    if (/\b<Video\b/.test(codeOnly) && !/from\s+['"][^'"]*Video[^'"]*['"]/.test(codeOnly)) technicalScore -= 0.1;
    if (!isRevideo) issues.push('Missing video-component imports or APIs');
    if (!/interpolate|spring|useTime|yield\*/.test(codeOnly)) issues.push('Missing animation timing logic');
    if (codeOnly.length < 120) issues.push('Video component code too short');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessHydra(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'js');
    if (/\bosc\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\bsrc\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\bshape\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\.out\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\.modulate|\.blend|\.mult|\.add|\.diff/.test(codeOnly)) technicalScore += 0.1;
    if (/render\s*\(/.test(codeOnly)) technicalScore += 0.1;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.1;
    if (/\.modulate\s*\(/.test(codeOnly)) creativeScore += 0.2;
    if (/\.rotate\s*\(/.test(codeOnly)) creativeScore += 0.15;
    if (/\.scale\s*\(/.test(codeOnly)) creativeScore += 0.15;
    if (/\.color\s*\(/.test(codeOnly)) creativeScore += 0.15;
    if (/noise|voronoi/.test(codeOnly)) creativeScore += 0.2;
    if (/feedback|src\(o0\)/.test(codeOnly)) creativeScore += 0.15;
    if (codeOnly.length < 50) issues.push('Hydra code too short');
    if (!/\.out\s*\(/.test(codeOnly)) issues.push('Missing .out() call');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessStrudel(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'js');
    const soundCallCount = (codeOnly.match(/\bs\s*\(\s*["'][^"']+["']\s*\)/g) || []).length;
    if (/\bsetc\s*\(/.test(codeOnly) || /\bbpm\s*:/.test(codeOnly)) technicalScore += 0.1;
    if (/\bn\s*\(/.test(codeOnly)) technicalScore += 0.2;
    if (/\bs\s*\(/.test(codeOnly)) technicalScore += 0.3;
    if (/\bstack\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\.s\(|\.n\(|\.cut\(|\.resonance\(/.test(codeOnly)) technicalScore += 0.15;
    if (/\bs\s*\(\s*["'][^"']+\s+[^"']+["']\s*\)/.test(codeOnly)) technicalScore += 0.15;
    if (/\bs\s*\(\s*["'][^"']*(\s+[^"'\s]+){3,}["']\s*\)/.test(codeOnly)) technicalScore += 0.05;
    if (soundCallCount >= 3) technicalScore += 0.1;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.1;
    if (codeOnly.length > 25) technicalScore += 0.05;
    if (codeOnly.length > 80) technicalScore += 0.05;
    if (/["'][^"']+["'].*\.s\(/.test(codeOnly)) creativeScore += 0.15;
    if (/~|\*|\?|!|#/.test(codeOnly)) creativeScore += 0.15;
    if (/\.delay|\.room|\.distort|\.cutoff/.test(codeOnly)) creativeScore += 0.15;
    if (/\.add|\.sub|\.mul/.test(codeOnly)) creativeScore += 0.1;
    if (codeOnly.split('\n').length > 5) creativeScore += 0.1;
    if (/\$:/.test(codeOnly)) creativeScore += 0.1;
    if (/\bs\s*\(\s*["'][^"']+["']\s*\)/.test(codeOnly)) creativeScore += 0.25;
    if (/\b(note|n)\s*\(\s*["'][^"']+["']\s*\)/.test(codeOnly)) creativeScore += 0.15;
    if (/\bs\s*\(\s*["'][^"']+["']\s*\)\s*(?:\.\w+\([^)]*\))*/.test(codeOnly)) creativeScore += 0.1;
    if (/\bstack\s*\(/.test(codeOnly) || /\$:/.test(codeOnly)) creativeScore += 0.15;
    if (/\bs\s*\(\s*["'][^"']+\s+[^"']+["']\s*\)/.test(codeOnly)) creativeScore += 0.1;
    if (/\bs\s*\(\s*["'][^"']*(\s+[^"'\s]+){3,}["']\s*\)/.test(codeOnly)) creativeScore += 0.1;
    if (soundCallCount >= 3) creativeScore += 0.15;
    if (codeOnly.length < 20) issues.push('Strudel code too short');
    if (!/\bs\s*\(/.test(codeOnly) && !/\.s\(/.test(codeOnly)) issues.push('Missing sound() call');
    if (/\bs\s*\(\s*\d+\s*\)/.test(codeOnly)) issues.push('Strudel sound() call should use pattern strings');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessTone(output: string, _options?: AssessOptions): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, /<script\b/i.test(output) ? 'html' : 'js');
    if (/\bTone\./.test(codeOnly) || /from\s+['"]tone['"]/.test(codeOnly)) technicalScore += 0.25;
    if (/Tone\.start|AudioContext|createOscillator/.test(codeOnly)) technicalScore += 0.1;
    if (/Synth|PolySynth|MonoSynth|Sampler|Oscillator|Filter|Reverb|Chorus|Delay|LFO/.test(codeOnly)) technicalScore += 0.2;
    if (/toDestination|connect\(/.test(codeOnly)) technicalScore += 0.1;
    if (/triggerAttackRelease|triggerAttack|triggerRelease|Transport\.start/.test(codeOnly)) technicalScore += 0.15;
    if ((codeOnly.match(/\bTone\.Oscillator\b/g) || []).length >= 2) technicalScore += 0.1;
    if (/\.start\(\)/.test(codeOnly)) technicalScore += 0.05;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.1;
    if (codeOnly.length > 200) technicalScore += 0.05;
    if (codeOnly.length > 500) technicalScore += 0.05;
    if (/Reverb|Chorus|Delay|Filter|LFO/.test(codeOnly)) creativeScore += 0.2;
    if (/sine|square|sawtooth|triangle/.test(codeOnly)) creativeScore += 0.1;
    if (/attack|decay|sustain|release/.test(codeOnly)) creativeScore += 0.15;
    if (/\[[^\]]+,[^\]]+\]/.test(codeOnly) || /\["[^"]+","[^"]+"/.test(codeOnly)) creativeScore += 0.1;
    if (/triggerAttackRelease|Transport\.start/.test(codeOnly)) creativeScore += 0.15;
    if (/ambient|drone|reverb|delay|chorus/i.test(codeOnly)) creativeScore += 0.1;
    if (/onclick|addEventListener|button/i.test(codeOnly)) creativeScore += 0.05;
    if (codeOnly.split('\n').length > 10) creativeScore += 0.05;
    if ((codeOnly.match(/\bTone\.Oscillator\b/g) || []).length >= 2) creativeScore += 0.1;
    if (/Tone\.LFO|\.connect\(gain\.gain\)|Tone\.Gain/.test(codeOnly)) creativeScore += 0.1;
    technicalScore = Math.max(0, Math.min(1, technicalScore));
    creativeScore = Math.max(0, Math.min(1, creativeScore));
    if (/LLM generation failed|API error|Generated code does not use Tone\.js|❌/i.test(codeOnly)) {
      creativeScore = Math.max(0, creativeScore - 0.35);
      technicalScore = Math.max(0, technicalScore - 0.15);
    }
    if (!/\bTone\./.test(codeOnly) && !/from\s+['"]tone['"]/.test(codeOnly) && !/\bAudioContext\b|\bcreateOscillator\b/.test(codeOnly)) { issues.push('Missing Tone.js or Web Audio APIs'); }
    if (!/triggerAttackRelease|triggerAttack|Transport\.start|start\(\)/.test(codeOnly)) { issues.push('Missing playback or transport trigger'); }
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessHTML(output: string): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'html');
    if (/<!DOCTYPE\s+html/i.test(codeOnly)) technicalScore += 0.1;
    if (/<html[^>]*>/i.test(codeOnly)) technicalScore += 0.1;
    if (/<head[^>]*>/i.test(codeOnly) && /<\/head>/i.test(codeOnly)) technicalScore += 0.1;
    if (/<body[^>]*>/i.test(codeOnly) && /<\/body>/i.test(codeOnly)) technicalScore += 0.1;
    if (/<style[^>]*>/i.test(codeOnly)) technicalScore += 0.15;
    if (/<link[^>]*stylesheet/i.test(codeOnly)) technicalScore += 0.1;
    if (/<script[^>]*>/i.test(codeOnly)) technicalScore += 0.15;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.1;
    if (codeOnly.length > 500) technicalScore += 0.05;
    if (codeOnly.length > 1000) technicalScore += 0.05;
    if (codeOnly.length > 2000) technicalScore += 0.05;
    if (/@keyframes|animation:|transition:/i.test(codeOnly)) creativeScore += 0.2;
    if (/<canvas/i.test(codeOnly) || /getContext\s*\(\s*['"]2d['"]/i.test(codeOnly)) creativeScore += 0.2;
    if (/<svg/i.test(codeOnly)) creativeScore += 0.15;
    if (/getContext\s*\(\s*['"]webgl['"]/i.test(codeOnly) || /WebGL/i.test(codeOnly)) creativeScore += 0.2;
    if (/gradient|transform|filter/i.test(codeOnly)) creativeScore += 0.15;
    if (/addEventListener|onclick|onmousemove/i.test(codeOnly)) creativeScore += 0.1;
    if (/@font-face|font-family/i.test(codeOnly)) creativeScore += 0.1;
    if (/<main|<section|<article|<figure/i.test(codeOnly)) creativeScore += 0.18;
    if (/display:\s*grid|grid-template-columns|display:\s*flex/i.test(codeOnly)) creativeScore += 0.14;
    if (/clamp\(|minmax\(|@media\b/i.test(codeOnly)) creativeScore += 0.1;
    if (/feTurbulence|feDisplacementMap/i.test(codeOnly)) creativeScore += 0.15;
    if (/--[a-z][a-z0-9-]*\s*:/i.test(codeOnly)) creativeScore += 0.1;
    if (/requestAnimationFrame/i.test(codeOnly)) creativeScore += 0.12;
    technicalScore = Math.max(0, Math.min(1, technicalScore));
    creativeScore = Math.max(0, Math.min(1, creativeScore));
    const htmlSlop = detectUiAndVisualSlop(codeOnly, { domain: 'html' });
    if (htmlSlop.length > 0) {
      creativeScore = Math.max(0, creativeScore - Math.min(0.65, htmlSlop.length * 0.22));
      for (const v of htmlSlop) issues.push(v.message);
    }
    if (/LLM generation failed|API error|Generated Page|<title>ERROR<\/title>|❌/i.test(codeOnly)) {
      creativeScore = Math.max(0, creativeScore - 0.3);
    }
    if (!/<html/i.test(codeOnly)) issues.push('Missing <html> tag');
    if (!/<body/i.test(codeOnly)) issues.push('Missing <body> tag');
    if (codeOnly.length < 200) issues.push('HTML page too short');
    const overallScore = Math.max(0, Math.min(1, technicalScore * 0.5 + creativeScore * 0.5 - (htmlSlop.length >= 2 ? 0.12 : 0)));
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: overallScore,
      issues,
      technicalScore,
      creativeScore,
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static detectsCinemaUsage(output: string): boolean {
    return /\bSinterCinema\.create\s*\(/.test(output);
  }
  private static detectsNbeUsage(output: string): boolean {
    return /\bnbe:converged\b|id=["']sinter-engine-choice["']/.test(output);
  }
  private static detectsBlenderUsage(output: string): boolean {
    return /\bimport\s+bpy\b/.test(output);
  }
  private static assessCinema(output: string): AssessmentResult {
    const codeOnly = this.stripExecutableSource(output, /<script\b/i.test(output) ? 'html' : 'js');
    const issues: string[] = [];
    const acts = (codeOnly.match(/stage\.act\s*\(/g) ?? []).length;
    const drawCalls = (codeOnly.match(/s\.draw\.\w+\s*\(/g) ?? []).length;
    let technicalScore = 0.1;
    let creativeScore = 0.1;
    if (acts >= 3) technicalScore += 0.3; else issues.push('Cinema needs at least 3 stage.act() beats');
    if (/stage\.score\s*\(/.test(codeOnly)) technicalScore += 0.2;
    if (!/\bMath\.random\s*\(/.test(codeOnly)) technicalScore += 0.15; else issues.push('Use s.rng/s.noise instead of Math.random()');
    if (drawCalls >= 3) technicalScore += 0.25; else { technicalScore -= 0.15; issues.push('Cinema acts need substantive s.draw.* calls (empty act stubs rejected)'); }
    if (drawCalls >= 2 && /s\.layers\.(?:bg|mid|fg|hud)/.test(codeOnly)) creativeScore += 0.35;
    if (/optics\s*:|style\s*:\s*['"]custom['"]/.test(codeOnly)) creativeScore += 0.2;
    if (/contourLines|fieldStreamlines|wireframeSolid|project3D|layeredPlate|kineticType|swissTitle|cutoutPolygon/.test(codeOnly)) creativeScore += 0.2;
    if (/s\.cam\.begin/.test(codeOnly)) creativeScore += 0.1;
    const score = Math.max(0, Math.min(1, technicalScore * 0.5 + creativeScore * 0.5));
    return { passed: score >= MIN_QUALITY_THRESHOLD, score, issues, technicalScore: Math.min(1, technicalScore), creativeScore: Math.min(1, creativeScore), metrics: this.getEmptyMetrics(), unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS] };
  }
  private static assessNbe(output: string): AssessmentResult {
    const codeOnly = this.stripExecutableSource(output, /<script\b/i.test(output) ? 'html' : 'js');
    const issues: string[] = [];
    let technicalScore = 0.2;
    let creativeScore = 0.2;
    if (/var\s+CASCADE\s*=/.test(codeOnly)) technicalScore += 0.2; else issues.push('Missing CASCADE weights');
    if (/var\s+PALETTE\s*=/.test(codeOnly)) technicalScore += 0.2;
    if (/rgbToOklab/.test(codeOnly) && /oklabToRgb/.test(codeOnly)) technicalScore += 0.2;
    if (/nbe:converged/.test(codeOnly)) technicalScore += 0.2;
    if (/fieldLaw|CONVERGENCE_STEPS/.test(codeOnly)) creativeScore += 0.35;
    if (/sinter-engine-choice/.test(codeOnly)) creativeScore += 0.25;
    if (/vorticity|rimLight|normal/.test(codeOnly)) creativeScore += 0.2;
    const score = Math.max(0, Math.min(1, technicalScore * 0.5 + creativeScore * 0.5));
    return { passed: score >= MIN_QUALITY_THRESHOLD, score, issues, technicalScore: Math.min(1, technicalScore), creativeScore: Math.min(1, creativeScore), metrics: this.getEmptyMetrics(), unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS] };
  }
  private static assessBlender(output: string): AssessmentResult {
    const codeOnly = this.stripExecutableSource(output, 'python');
    const issues: string[] = [];
    let technicalScore = 0.25;
    let creativeScore = 0.15;
    if (/bpy\.data\.|bpy\.ops\.mesh/.test(codeOnly)) technicalScore += 0.25; else issues.push('Missing Blender mesh construction');
    if (/camera/i.test(codeOnly)) technicalScore += 0.2; else issues.push('Missing Blender camera');
    if (/light/i.test(codeOnly)) technicalScore += 0.2; else issues.push('Missing Blender lighting');
    if (!/bpy\.ops\.render/.test(codeOnly)) technicalScore += 0.1;
    if (/Principled BSDF|ShaderNodeBsdfPrincipled/.test(codeOnly)) creativeScore += 0.35;
    if (/bevel|subsurf|array|mirror/i.test(codeOnly)) creativeScore += 0.2;
    if (/for\s+\w+\s+in\s+range/.test(codeOnly)) creativeScore += 0.15;
    if (/World|background|energy/i.test(codeOnly)) creativeScore += 0.15;
    const score = Math.max(0, Math.min(1, technicalScore * 0.5 + creativeScore * 0.5));
    return { passed: score >= MIN_QUALITY_THRESHOLD, score, issues, technicalScore: Math.min(1, technicalScore), creativeScore: Math.min(1, creativeScore), metrics: this.getEmptyMetrics(), unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS] };
  }
  private static assessASCII(output: string): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = splitThinking(output).answer.trim();
    const lines = codeOnly.split('\n').map((line) => line.replace(/\s+$/g, '')).filter((line) => line.trim().length > 0);
    const asciiCharMatches = codeOnly.match(/[\u2580-\u259F█▓▒░@#%*+=\-\\/|_.()<>^]/g) || [];
    const densityMatches = codeOnly.match(/[█▓▒░@#%*+=-]/g) || [];
    const hasRawAsciiArt = lines.length >= 4 && asciiCharMatches.length >= 20;
    const widths = lines.map((line) => line.length).filter((n) => n > 0);
    const widthSpread = widths.length ? Math.max(...widths) - Math.min(...widths) : 0;
    if (hasRawAsciiArt) technicalScore += 0.3;
    if (lines.length >= 6) technicalScore += 0.15;
    if (densityMatches.length >= 10) technicalScore += 0.15;
    if (widthSpread <= 30 && widths.length >= 4) technicalScore += 0.1;
    if (/function\s+\w+\s*\(/.test(codeOnly)) technicalScore += 0.15;
    if (/console\.log|print|process\.stdout\.write/.test(codeOnly)) technicalScore += 0.1;
    if (/\b(for|while)\s*\(/.test(codeOnly)) technicalScore += 0.1;
    if (/\.repeat\(|\.join\(|\.map\(/.test(codeOnly)) technicalScore += 0.1;
    if (this.checkBasicSyntax(codeOnly)) technicalScore += 0.05;
    if (codeOnly.length > 100) technicalScore += 0.05;
    if (codeOnly.length > 300) technicalScore += 0.05;
    if (/[\u2580-\u259F]/.test(codeOnly)) creativeScore += 0.2;
    if (/[█▓▒░@#%*+=-]/.test(codeOnly)) creativeScore += 0.15;
    if (/[▀▄█]/.test(codeOnly)) creativeScore += 0.15;
    if (/frame|animate|setInterval|setTimeout/.test(codeOnly)) creativeScore += 0.2;
    if (/Math\.random|random|noise/.test(codeOnly)) creativeScore += 0.15;
    if ((codeOnly.match(/\b(for|while)\s*\(/g) || []).length >= 2) creativeScore += 0.15;
    if (hasRawAsciiArt && /[\\/|_]/.test(codeOnly)) creativeScore += 0.2;
    if (hasRawAsciiArt && lines.length >= 8) creativeScore += 0.1;
    if (hasRawAsciiArt && densityMatches.length >= 25) creativeScore += 0.1;
    if (codeOnly.length < 50) issues.push('ASCII code too short');
    if (!/[\u2580-\u259F█▓▒░@#%*+=-]/.test(codeOnly)) issues.push('Missing ASCII art characters');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessSVG(output: string): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'html');
    if (/<svg\b/i.test(codeOnly) && /<\/svg>/i.test(codeOnly)) technicalScore += 0.3;
    if (/viewBox\s*=/i.test(codeOnly)) technicalScore += 0.2;
    if (/\b(?:width|height)\s*=/i.test(codeOnly)) technicalScore += 0.1;
    if (/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(codeOnly)) technicalScore += 0.1;
    const primitives = new Set<string>();
    for (const tag of ['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'g', 'use']) {
      if (new RegExp(`<${tag}\\b`, 'i').test(codeOnly)) primitives.add(tag);
    }
    if (primitives.size >= 1) technicalScore += 0.1;
    if (primitives.size >= 3) technicalScore += 0.1;
    if (primitives.size >= 4) creativeScore += 0.2;
    else if (primitives.size >= 2) creativeScore += 0.1;
    if (/<(?:linearGradient|radialGradient)\b/i.test(codeOnly)) creativeScore += 0.2;
    if (/<filter\b/i.test(codeOnly) || /\bfilter\s*=/i.test(codeOnly)) creativeScore += 0.15;
    if (/<(?:animate|animateTransform|animateMotion)\b/i.test(codeOnly) || /@keyframes\b/i.test(codeOnly)) creativeScore += 0.2;
    if (/\btransform\s*=/i.test(codeOnly) || /\btransform\s*:/i.test(codeOnly)) creativeScore += 0.1;
    if (/<path\b[^>]*\bd\s*=/i.test(codeOnly)) creativeScore += 0.15;
    const colorTokens = new Set((codeOnly.match(/#[0-9a-f]{3,8}\b/gi) || []).map((c) => c.toLowerCase()));
    if (colorTokens.size >= 3) creativeScore += 0.1;
    if (!/<svg\b/i.test(codeOnly)) issues.push('Missing <svg> root element');
    if (primitives.size === 0) issues.push('SVG has no drawing primitives');
    if (!/viewBox\s*=/i.test(codeOnly)) issues.push('Missing viewBox (SVG may not scale)');
    const overallScore = technicalScore * 0.5 + creativeScore * 0.5;
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues,
      technicalScore: Math.max(0, Math.min(1, technicalScore)),
      creativeScore: Math.max(0, Math.min(1, creativeScore)),
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  private static assessKinetic(output: string): AssessmentResult {
    const issues: string[] = [];
    let technicalScore = 0;
    let creativeScore = 0;
    const codeOnly = this.stripExecutableSource(output, 'html');
    if (/<!DOCTYPE\s+html/i.test(codeOnly) || /<html\b/i.test(codeOnly)) technicalScore += 0.15;
    if (/<style\b/i.test(codeOnly)) technicalScore += 0.15;
    if (/@keyframes\b/i.test(codeOnly)) technicalScore += 0.25;
    if (/\banimation\s*:/i.test(codeOnly) || /\banimation-name\s*:/i.test(codeOnly)) technicalScore += 0.2;
    if (/<body\b[\s\S]*?<\/body>/i.test(codeOnly)) technicalScore += 0.1;
    const hasVisualElements = /<(?:div|svg|span|section|circle|rect|path)\b/i.test(codeOnly);
    if (hasVisualElements) technicalScore += 0.15;
    const keyframeBlocks = new Set((codeOnly.match(/@keyframes\s+([\w-]+)/gi) || []));
    if (keyframeBlocks.size >= 2) creativeScore += 0.22;
    else if (keyframeBlocks.size >= 1) creativeScore += 0.1;
    if (/\btransform\s*:/i.test(codeOnly)) creativeScore += 0.18;
    if (/\bclip-path\s*:/i.test(codeOnly)) creativeScore += 0.16;
    if (/\banimation-delay\s*:/i.test(codeOnly)) creativeScore += 0.12;
    if (/cubic-bezier\s*\(|\bsteps\s*\(/i.test(codeOnly)) creativeScore += 0.14;
    if (/(?:linear|radial)-gradient\s*\(/i.test(codeOnly)) creativeScore += 0.08;
    if (/\bopacity\b/i.test(codeOnly)) creativeScore += 0.06;
    const colorTokens = new Set((codeOnly.match(/#[0-9a-f]{3,8}\b/gi) || []).map((c) => c.toLowerCase()));
    if (colorTokens.size >= 3) creativeScore += 0.1;
    technicalScore = Math.max(0, Math.min(1, technicalScore));
    creativeScore = Math.max(0, Math.min(1, creativeScore));
    const kineticSlop = detectUiAndVisualSlop(codeOnly, { domain: 'kinetic' });
    if (kineticSlop.length > 0) {
      creativeScore = Math.max(0, creativeScore - Math.min(0.65, kineticSlop.length * 0.22));
      for (const v of kineticSlop) issues.push(v.message);
    }
    if (/<script\b/i.test(codeOnly)) issues.push('Kinetic artwork must be JavaScript-free (found <script>)');
    if (!/@keyframes\b/i.test(codeOnly)) issues.push('Missing @keyframes animation');
    if (!hasVisualElements) issues.push('No visible elements for animations to target');
    const overallScore = Math.max(0, Math.min(1, technicalScore * 0.5 + creativeScore * 0.5 - (kineticSlop.length >= 2 ? 0.12 : 0)));
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: overallScore,
      issues,
      technicalScore,
      creativeScore,
      metrics: this.getEmptyMetrics(),
      emergenceScore: undefined,
      interestingnessScore: undefined,
      unscoredDimensions: [...UNSCORED_VISUAL_DIMENSIONS],
    };
  }
  static assessWithLIR(
    output: string, lirTokens: import('../core/lir/types.js').LIRCodeToken[], options?: AssessOptions,
  ): AssessmentResult {
    const baseline = this.assess(output, options);
    if (!lirTokens || lirTokens.length === 0) { return baseline; }
    const totalLoc = lirTokens.reduce((s, t) => s + t.metrics.loc, 0);
    const maxComplexity = Math.max(...lirTokens.map(t => t.metrics.cyclomaticComplexity));
    const avgNesting = lirTokens.reduce((s, t) => s + t.metrics.nestingDepth, 0) / lirTokens.length;
    const allCalls = new Set(lirTokens.flatMap(t => t.relationships.calls));
    const totalImportCount = lirTokens.reduce((s, t) => s + t.metrics.importCount, 0);
    const totalCallCount = lirTokens.reduce((s, t) => s + t.metrics.callCount, 0);
    let technicalScore = baseline.technicalScore;
    if (totalLoc >= 10 && totalLoc <= 500) technicalScore = Math.min(1, technicalScore + 0.05);
    if (maxComplexity <= 15) technicalScore = Math.min(1, technicalScore + 0.05);
    if (avgNesting <= 4) technicalScore = Math.min(1, technicalScore + 0.03);
    let creativeScore = baseline.creativeScore;
    const apiRichness = Math.min(allCalls.size / 8, 1);
    creativeScore = Math.min(1, creativeScore * 0.7 + apiRichness * 0.3);
    let emergenceScore = baseline.emergenceScore ?? 0;
    const emergentPatterns = ['particle', 'noise', 'flock', 'boid', 'cellular', 'automata', 'reaction', 'diffusion', 'feedback'];
    const hasEmergence = allCalls.size > 0 && [...allCalls].some(c => emergentPatterns.some(p => c.toLowerCase().includes(p)),);
    if (hasEmergence) emergenceScore = Math.min(1, emergenceScore + 0.2);
    let interestingnessScore = baseline.interestingnessScore ?? 0;
    const richness = Math.min((totalImportCount + totalCallCount) / 15, 1);
    interestingnessScore = Math.min(1, interestingnessScore * 0.6 + richness * 0.4);
    let overallScore: number;
    if (options?.evaluationCriteria && options.evaluationCriteria.length > 0) {
      const dimensionScores: number[] = [];
      for (const criterion of options.evaluationCriteria) {
        if (criterion === 'technical') dimensionScores.push(technicalScore);
        else if (criterion === 'aesthetic') dimensionScores.push(baseline.aestheticScore ?? (creativeScore + 0.5) / 2);
        else if (criterion === 'novelty') dimensionScores.push(baseline.noveltyScore ?? creativeScore);
        else if (criterion === 'emergence') dimensionScores.push(emergenceScore);
        else if (criterion === 'interestingness') dimensionScores.push(interestingnessScore);
        else dimensionScores.push(creativeScore);
      }
      overallScore = dimensionScores.reduce((a, b) => a + b, 0) / dimensionScores.length;
    } else { overallScore = technicalScore * 0.6 + creativeScore * 0.4; }
    return {
      passed: overallScore >= MIN_QUALITY_THRESHOLD,
      score: Math.max(0, Math.min(1, overallScore)),
      issues: baseline.issues,
      technicalScore,
      creativeScore,
      metrics: baseline.metrics,
      noveltyScore: baseline.noveltyScore,
      aestheticScore: baseline.aestheticScore,
      emergenceScore,
      interestingnessScore,
    };
  }
  static assessWithBoard(
    code: string, domain: string, options?: AssessOptions,
  ): AssessmentResult & { boardDeliberation: BoardDeliberation } {
    const baseline = this.assess(code, options);
    const board = new CreativeBoard();
    const deliberation = board.deliberate(code, domain, { technical: baseline.technicalScore, creative: baseline.creativeScore, });
    return { ...baseline, boardDeliberation: deliberation, };
  }
}
