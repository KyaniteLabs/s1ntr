export type AmbiguityType = | 'vague' | 'missing_context' | 'contradiction' | 'multiple_approaches';
export type Severity = 'low' | 'medium' | 'high';
export interface AmbiguityIssue { type: AmbiguityType; severity: Severity; description: string; suggestedQuestion: string; }
export class AmbiguityDetector {
  private static readonly VAGUE_TERMS: ReadonlyArray<{ pattern: RegExp; label: string; suggestion: string; }> = [
    { pattern: /\bbetter\b/i, label: 'better', suggestion: 'Specify what "better" means — faster, more readable, more accessible?' },
    { pattern: /\bfaster\b/i, label: 'faster', suggestion: 'Specify the performance target — render time, build time, interaction response?' },
    { pattern: /\bfix it\b/i, label: 'fix it', suggestion: 'Describe what is broken and what the expected behavior should be.' },
    { pattern: /\bimprove\b/i, label: 'improve', suggestion: 'Identify the specific metric or quality attribute to improve.' },
    { pattern: /\bnicer\b/i, label: 'nicer', suggestion: 'Describe the visual or experiential quality you are aiming for.' },
    { pattern: /\bcooler\b/i, label: 'cooler', suggestion: 'Describe the specific aesthetic or interaction you find "cool".' },
    { pattern: /\bmore interesting\b/i, label: 'more interesting', suggestion: 'Explain what kind of engagement you want — narrative, visual, interactive?' },
    { pattern: /\bmake it pop\b/i, label: 'make it pop', suggestion: 'Specify color contrast, animation, typography weight, or layout emphasis.' },
    { pattern: /\bsomething\b/i, label: 'something', suggestion: 'Replace with a concrete noun or description of the desired element.' },
    { pattern: /\bstuff\b/i, label: 'stuff', suggestion: 'Replace with specific items or features you want included.' },
    { pattern: /\bthings\b/i, label: 'things', suggestion: 'Replace with the specific elements or components you are referring to.' },
  ];
  private detectVagueTerms(request: string): AmbiguityIssue[] {
    const issues: AmbiguityIssue[] = [];
    for (const { pattern, label, suggestion } of AmbiguityDetector.VAGUE_TERMS) {
      if (pattern.test(request)) {
        issues.push({
          type: 'vague',
          severity: 'medium',
          description: `Vague term "${label}" found — the intent is unclear.`,
          suggestedQuestion: suggestion,
        });
      }
    }
    return issues;
  }
  private detectMissingContext(request: string): AmbiguityIssue[] {
    const issues: AmbiguityIssue[] = [];
    const pronouns: ReadonlyArray<{ pattern: RegExp; label: string }> = [
      { pattern: /\bit\b/i, label: 'it' },
      { pattern: /\bthis\b/i, label: 'this' },
      { pattern: /\bthat\b/i, label: 'that' },
      { pattern: /\bthey\b/i, label: 'they' },
    ];
    const wordCount = request.split(/\s+/).filter(Boolean).length;
    const isShortRequest = wordCount < 20;
    for (const { pattern, label } of pronouns) {
      if (!pattern.test(request)) { continue; }
      if (isShortRequest) {
        issues.push({
          type: 'missing_context',
          severity: 'high',
          description: `Pronoun "${label}" used without a clear referent in a short request.`,
          suggestedQuestion: `What does "${label}" refer to? Please name the specific element or component.`,
        });
        continue;
      }
      const tokens = request.split(/\s+/);
      let hasReferent = false;
      for (let i = 0; i < tokens.length; i++) {
        if (pattern.test(tokens[i])) {
          const start = Math.max(0, i - 6);
          const preceding = tokens.slice(start, i);
          const stopWords = new Set([ 'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'can', 'shall', 'not', 'so', 'if', ]);
          for (const token of preceding) {
            const cleaned = token.replace(/[^a-zA-Z]/g, '').toLowerCase();
            if (cleaned.length > 3 && !stopWords.has(cleaned)) {
              hasReferent = true;
              break;
            }
          }
          if (!hasReferent) {
            issues.push({
              type: 'missing_context',
              severity: 'high',
              description: `Pronoun "${label}" appears without a clear referent nearby.`,
              suggestedQuestion: `What does "${label}" refer to? Please provide the specific element name.`,
            });
          }
          break;
        }
      }
    }
    return issues;
  }
  private static readonly CONTRADICTION_PAIRS: ReadonlyArray<{ left: RegExp; right: RegExp; labelLeft: string; labelRight: string; }> = [
    { left: /\bsimple\b/i, right: /\bcomplex\b/i, labelLeft: 'simple', labelRight: 'complex' },
    { left: /\bminimal\b/i, right: /\bdetailed\b/i, labelLeft: 'minimal', labelRight: 'detailed' },
    { left: /\bfast\b/i, right: /\bthorough\b/i, labelLeft: 'fast', labelRight: 'thorough' },
    { left: /\bbright\b/i, right: /\bdark\b/i, labelLeft: 'bright', labelRight: 'dark' },
    { left: /\bcalm\b/i, right: /\benergetic\b/i, labelLeft: 'calm', labelRight: 'energetic' },
  ];
  private detectContradictions(request: string): AmbiguityIssue[] {
    const issues: AmbiguityIssue[] = [];
    for (const { left, right, labelLeft, labelRight } of AmbiguityDetector.CONTRADICTION_PAIRS) {
      if (left.test(request) && right.test(request)) {
        issues.push({
          type: 'contradiction',
          severity: 'high',
          description: `Potentially contradictory goals: "${labelLeft}" and "${labelRight}" both appear.`,
          suggestedQuestion: `You mentioned both "${labelLeft}" and "${labelRight}" — which direction should take priority, or do you need a balance between them?`,
        });
      }
    }
    return issues;
  }
  private static readonly APPROACH_PAIRS: ReadonlyArray<{ left: RegExp; right: RegExp; labelLeft: string; labelRight: string; description: string; }> = [
    {
      left: /\bauth\b/i,
      right: /\blogin\b/i,
      labelLeft: 'auth',
      labelRight: 'login',
      description: 'Authentication approach',
    },
    {
      left: /\bdatabase\b/i,
      right: /\bstorage\b/i,
      labelLeft: 'database',
      labelRight: 'storage',
      description: 'Data persistence approach',
    },
    {
      left: /\banimation\b/i,
      right: /\binteractive\b/i,
      labelLeft: 'animation',
      labelRight: 'interactive',
      description: 'Interaction model',
    },
    {
      left: /\b2d\b/i,
      right: /\b3d\b/i,
      labelLeft: '2D',
      labelRight: '3D',
      description: 'Rendering dimension',
    },
    {
      left: /\bmusic\b/i,
      right: /\bvisual\b/i,
      labelLeft: 'music',
      labelRight: 'visual',
      description: 'Media focus',
    },
  ];
  private detectMultipleApproaches(request: string): AmbiguityIssue[] {
    const issues: AmbiguityIssue[] = [];
    for (const { left, right, labelLeft, labelRight, description }
      of AmbiguityDetector.APPROACH_PAIRS) {
      if (left.test(request) && right.test(request)) {
        issues.push({
          type: 'multiple_approaches',
          severity: 'medium',
          description: `${description}: "${labelLeft}" and "${labelRight}" suggest different directions.`,
          suggestedQuestion: `You mentioned "${labelLeft}" and "${labelRight}" — which should be the primary focus?`,
        });
      }
    }
    return issues;
  }
  detect(request: string): AmbiguityIssue[] {
    return [...this.detectVagueTerms(request), ...this.detectMissingContext(request), ...this.detectContradictions(request), ...this.detectMultipleApproaches(request),];
  }
  isAmbiguous(request: string): boolean { return this.detect(request).length > 0; }
  getHighPriorityIssues(request: string): AmbiguityIssue[] { return this.detect(request).filter((issue) => issue.severity === 'high'); }
  getDomainHints(prompt: string): string[] {
    const hints: string[] = [];
    const lower = prompt.toLowerCase();
    if (/circles?|particles?|sketch|draw|paint|animation/i.test(lower)) { hints.push('p5'); }
    if (/three\.js|threejs|\bthree\b|\b3d\b|webgl|cube|sphere|mesh|geometry/i.test(lower)) { hints.push('three'); }
    if (/landing\s*page|portfolio|dashboard|website|web\s*page|html|css|responsive/i.test(lower)) { hints.push('html'); }
    if (/music|melody|rhythm|beat|chord|piano|guitar|harmony|tempo|audio|drum/i.test(lower)) { hints.push('music'); }
    if (/shader|glsl|ray\s*march|sdf|fragment/i.test(lower)) { hints.push('shader'); }
    if (/hydra|video\s*synth|visual\s*synthesis|kaleid/i.test(lower)) { hints.push('hydra'); }
    if (/strudel|tidal|live\s*coding\s*music|sequencer/i.test(lower)) { hints.push('music'); }
    if (/tone\.?js|tonejs|synthesizer|synth|arp|drone/i.test(lower)) { hints.push('tone'); }
    if (/ascii|text\s*art|character\s*art/i.test(lower)) { hints.push('ascii'); }
    return [...new Set(hints)];
  }
}
