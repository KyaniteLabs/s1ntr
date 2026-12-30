import { DEFAULT_BOARD_AGENTS } from '../prompts/creativeBoardAgents.js';
export interface BoardAgent { name: string; role: string; expertise: string[]; systemPrompt: string; temperature: number; }
export interface BoardStance { agentName: string; position: 'for' | 'against' | 'neutral'; confidence: number; reasoning: string; keyPoints: string[]; }
export interface BoardDeliberation {
  admissionStatus: 'exploratory';
  stances: BoardStance[];
  tensions: string[];
  consensusPoints: string[];
  risks: string[];
  recommendedActions: string[];
  overallVerdict: 'approve' | 'revise' | 'reject';
  aggregateScore: number;
}
export class CreativeBoard {
  private agents: BoardAgent[];
  constructor(agents?: BoardAgent[]) { this.agents = agents ?? CreativeBoard.getDefaultAgents(); }
  static getDefaultAgents(): BoardAgent[] { return DEFAULT_BOARD_AGENTS; }
  deliberate(
    code: string, domain: string, evaluationScores?: Record<string, number>,
  ): BoardDeliberation {
    const stances = this.agents.map(agent => this.analyzeCode(code, agent, domain, evaluationScores),);
    const tensions = this.extractTensions(stances);
    const consensusPoints = this.extractConsensus(stances);
    const risks = this.extractRisks(stances, code);
    const recommendedActions = this.generateRecommendations(stances, tensions, risks);
    const aggregateScore = this.computeAggregateScore(stances, consensusPoints);
    const overallVerdict = this.determineVerdict(aggregateScore, stances);
    return { admissionStatus: 'exploratory', stances, tensions, consensusPoints, risks, recommendedActions, overallVerdict, aggregateScore, };
  }
  private analyzeCode(
    code: string, agent: BoardAgent, domain: string, evaluationScores?: Record<string, number>,
  ): BoardStance {
    if (agent.name === 'The Minimalist') { return this.analyzeAsMinimalist(code, domain, evaluationScores); }
    if (agent.name === 'The Expressionist') { return this.analyzeAsExpressionist(code, domain, evaluationScores); }
    if (agent.name === 'The Technician') { return this.analyzeAsTechnician(code, domain, evaluationScores); }
    return this.analyzeAsGeneric(code, agent, evaluationScores);
  }
  private analyzeAsMinimalist(
    code: string, domain: string, evaluationScores?: Record<string, number>,
  ): BoardStance {
    const lines = code.split('\n');
    const lineCount = lines.filter(l => l.trim().length > 0).length;
    const keyPoints: string[] = [];
    let confidence = 0.6;
    let scoreAdjustment = 0;
    if (lineCount > 50) {
      keyPoints.push(`Code is ${lineCount} non-empty lines — exceeds minimalism threshold of 50`);
      scoreAdjustment -= 0.2;
      confidence += 0.1;
    } else if (lineCount <= 20) {
      keyPoints.push('Concise codebase under 20 lines — good restraint');
      scoreAdjustment += 0.2;
      confidence += 0.05;
    } else {
      keyPoints.push(`Reasonable length at ${lineCount} non-empty lines`);
      scoreAdjustment += 0.05;
    }
    const indentLevels = new Set(
      lines.filter(l => l.trim().length > 0).map(l => l.match(/^(\s*)/)?.[1]?.length ?? 0),
    );
    if (indentLevels.size <= 4) {
      keyPoints.push('Consistent indentation — clean visual structure');
      scoreAdjustment += 0.15;
    } else {
      keyPoints.push(`${indentLevels.size} distinct indentation levels — visual clutter`);
      scoreAdjustment -= 0.1;
    }
    const functionCount = (code.match(/function\s|=>\s|def\s/g) || []).length;
    if (functionCount > 0 && lineCount / functionCount < 15) {
      keyPoints.push('Functions are short and focused');
      scoreAdjustment += 0.1;
    }
    const maxNesting = this.maxNestingDepth(code);
    if (maxNesting > 4) {
      keyPoints.push(`Maximum nesting depth of ${maxNesting} — consider flattening`);
      scoreAdjustment -= 0.15;
    }
    if (evaluationScores?.clarity != null) { scoreAdjustment += (evaluationScores.clarity - 0.5) * 0.2; }
    const finalScore = Math.max(0, Math.min(1, 0.5 + scoreAdjustment));
    const position = this.scoreToPosition(finalScore);
    return { agentName: 'The Minimalist', position, confidence: Math.max(0, Math.min(1, confidence)), reasoning: this.buildMinimalistReasoning(finalScore, keyPoints, domain), keyPoints, };
  }
  private analyzeAsExpressionist(
    code: string, domain: string, evaluationScores?: Record<string, number>,
  ): BoardStance {
    const keyPoints: string[] = [];
    const confidence = 0.55;
    let scoreAdjustment = 0;
    const identifierPattern = /\b([a-zA-Z_]\w*)\s*\(/g;
    const identifiers = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = identifierPattern.exec(code)) !== null) { identifiers.add(match[1]); }
    if (identifiers.size >= 8) {
      keyPoints.push(`Rich API surface with ${identifiers.size} distinct calls — creative variety`);
      scoreAdjustment += 0.25;
    } else if (identifiers.size >= 4) {
      keyPoints.push(`Moderate variety with ${identifiers.size} distinct calls`);
      scoreAdjustment += 0.1;
    } else {
      keyPoints.push(`Only ${identifiers.size} distinct calls — conservative palette`);
      scoreAdjustment -= 0.15;
    }
    const boringPatterns = [
      /console\.log\s*\(/g,
      /Math\.random\s*\(\)/g,
      /Math\.floor\s*\(/g,
    ];
    const boringCount = boringPatterns.reduce((sum, pat) => sum + (code.match(pat) || []).length, 0,);
    if (boringCount > 5) {
      keyPoints.push(`${boringCount} boilerplate calls — lacks creative ambition`);
      scoreAdjustment -= 0.2;
    }
    const creativeAPIs = [ 'fill', 'stroke', 'ellipse', 'rect', 'line', 'arc', 'curve', 'bezier', 'vertex', 'beginShape', 'endShape', 'push', 'pop', 'rotate', 'translate', 'scale', 'noise', 'sin', 'cos', 'map', 'lerp', 'createShader', 'uniform', 'fragment', 'color', 'background', 'frameCount', 'mouseX', 'mouseY', 'smoothstep', 'mix', 'clamp', ];
    const creativeHits = creativeAPIs.filter(api => code.includes(api));
    if (creativeHits.length >= 5) {
      keyPoints.push(`Uses ${creativeHits.length} creative APIs — expressive palette`);
      scoreAdjustment += 0.2;
    } else if (creativeHits.length === 0) {
      keyPoints.push('No creative/visual APIs detected — may lack expressiveness');
      scoreAdjustment -= 0.1;
    }
    const surprisePatterns = [
      /&/, /\|/, /\^/, /\?\.|!\?|\?\?/, /\.\.\./, /[{}]\s*[{}]/,
    ];
    const surpriseHits = surprisePatterns.filter(p => p.test(code)).length;
    if (surpriseHits >= 3) {
      keyPoints.push('Contains unconventional patterns — surprise factor');
      scoreAdjustment += 0.1;
    }
    if (evaluationScores?.originality != null) { scoreAdjustment += (evaluationScores.originality - 0.5) * 0.2; }
    const finalScore = Math.max(0, Math.min(1, 0.5 + scoreAdjustment));
    const position = this.scoreToPosition(finalScore);
    return {
      agentName: 'The Expressionist',
      position,
      confidence: Math.max(0, Math.min(1, confidence)),
      reasoning: this.buildExpressionistReasoning(finalScore, keyPoints, domain),
      keyPoints,
    };
  }
  private analyzeAsTechnician(
    code: string, domain: string, evaluationScores?: Record<string, number>,
  ): BoardStance {
    const keyPoints: string[] = [];
    let confidence = 0.65;
    let scoreAdjustment = 0;
    const isCreativeDomain = ['p5', 'three', 'glsl', 'revideo'].includes(domain);
    if (isCreativeDomain) {
      const hasSetup = /\bsetup\s*\(|function\s+setup\b/.test(code);
      const hasDraw = /\bdraw\s*\(|function\s+draw\b/.test(code);
      if (hasSetup) {
        keyPoints.push('Setup function present — correct lifecycle');
        scoreAdjustment += 0.1;
      } else {
        keyPoints.push('Missing setup function — incomplete lifecycle');
        scoreAdjustment -= 0.15;
      }
      if (hasDraw) {
        keyPoints.push('Draw loop present — correct lifecycle');
        scoreAdjustment += 0.1;
      }
    }
    if (['p5', 'three'].includes(domain)) {
      const hasResize = /windowResized|resize|onResize/i.test(code);
      if (hasResize) {
        keyPoints.push('Resize handler present — responsive');
        scoreAdjustment += 0.1;
      } else {
        keyPoints.push('No resize handler — may not adapt to viewport changes');
        scoreAdjustment -= 0.05;
      }
    }
    const infiniteLoopPatterns = [
      /while\s*\(\s*true\s*\)/,
      /for\s*\(\s*;\s*;\s*\)/,
      /while\s*\(\s*1\s*\)/,
    ];
    const hasInfiniteLoop = infiniteLoopPatterns.some(p => p.test(code));
    if (hasInfiniteLoop) {
      const hasBreak = /\bbreak\s*;/.test(code);
      if (!hasBreak) {
        keyPoints.push('Potential infinite loop without break — critical risk');
        scoreAdjustment -= 0.3;
        confidence += 0.15;
      } else {
        keyPoints.push('Loop with break — acceptable pattern');
        scoreAdjustment += 0.05;
      }
    }
    const riskyPatterns = [
      { pattern: /eval\s*\(/, label: 'eval() usage — security risk' },
      { pattern: /document\.write\s*\(/, label: 'document.write() — fragile pattern' },
      { pattern: /innerHTML\s*=/, label: 'innerHTML assignment — XSS risk' },
    ];
    for (const { pattern, label } of riskyPatterns) {
      if (pattern.test(code)) {
        keyPoints.push(label);
        scoreAdjustment -= 0.2;
      }
    }
    if (/try\s*\{|catch\s*\(|\.catch\s*\(|finally\s*\{/.test(code)) {
      keyPoints.push('Error handling present — robust');
      scoreAdjustment += 0.1;
    }
    if (/:\s*(number|string|boolean|void)\b/.test(code)) {
      keyPoints.push('Type annotations present — type-safe');
      scoreAdjustment += 0.05;
    }
    if (evaluationScores?.correctness != null) { scoreAdjustment += (evaluationScores.correctness - 0.5) * 0.25; }
    const finalScore = Math.max(0, Math.min(1, 0.5 + scoreAdjustment));
    const position = this.scoreToPosition(finalScore);
    return { agentName: 'The Technician', position, confidence: Math.max(0, Math.min(1, confidence)), reasoning: this.buildTechnicianReasoning(finalScore, keyPoints, domain), keyPoints, };
  }
  private analyzeAsGeneric(
    code: string, agent: BoardAgent, evaluationScores?: Record<string, number>,
  ): BoardStance {
    const lines = code.split('\n').filter(l => l.trim().length > 0).length;
    const keyPoints: string[] = [
      `Evaluated ${lines} non-empty lines in domain context`,
      `Applied ${agent.expertise.length} expertise areas: ${agent.expertise.slice(0, 3).join(', ')}`,
    ];
    let score = 0.5;
    if (lines >= 10 && lines <= 100) score += 0.1;
    if (evaluationScores) {
      const vals = Object.values(evaluationScores);
      if (vals.length > 0) { score += (vals.reduce((a, b) => a + b, 0) / vals.length - 0.5) * 0.2; }
    }
    const finalScore = Math.max(0, Math.min(1, score));
    return {
      agentName: agent.name,
      position: this.scoreToPosition(finalScore),
      confidence: 0.5,
      reasoning: `${agent.name} evaluated the code as ${this.scoreToPosition(finalScore)} based on general heuristics.`,
      keyPoints,
    };
  }
  private extractTensions(stances: BoardStance[]): string[] {
    const tensions: string[] = [];
    const positions = stances.map(s => s.position);
    const hasFor = positions.includes('for');
    const hasAgainst = positions.includes('against');
    if (hasFor && hasAgainst) {
      const forAgents = stances.filter(s => s.position === 'for').map(s => s.agentName);
      const againstAgents = stances.filter(s => s.position === 'against').map(s => s.agentName);
      tensions.push(
        `Strong disagreement: ${forAgents.join(', ')} approve while ${againstAgents.join(', ')} reject`,
      );
    }
    const minimalist = stances.find(s => s.agentName === 'The Minimalist');
    const expressionist = stances.find(s => s.agentName === 'The Expressionist');
    if (minimalist && expressionist) {
      if (
        minimalist.position !== expressionist.position && minimalist.position !== 'neutral' && expressionist.position !== 'neutral'
      ) { tensions.push( 'Classic simplicity vs. expressiveness trade-off: Minimalist and Expressionist disagree', ); }
    }
    const highConfStances = stances.filter(s => s.confidence >= 0.7);
    if (highConfStances.length >= 2) {
      const uniquePositions = new Set(highConfStances.map(s => s.position));
      if (uniquePositions.size >= 2) { tensions.push( 'High-confidence disagreement among agents — core philosophical tension', ); }
    }
    return tensions;
  }
  private extractConsensus(stances: BoardStance[]): string[] {
    const consensus: string[] = [];
    const positions = stances.map(s => s.position);
    const uniquePositions = new Set(positions);
    if (uniquePositions.size === 1) {
      consensus.push(`Unanimous ${positions[0]} — all agents agree on the verdict`);
      return consensus;
    }
    const positionCounts = new Map<string, number>();
    for (const p of positions) { positionCounts.set(p, (positionCounts.get(p) ?? 0) + 1); }
    const majority = [...positionCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (majority && majority[1] >= Math.ceil(stances.length / 2)) {
      consensus.push(
        `Majority consensus: ${majority[1]}/${stances.length} agents are ${majority[0]}`,
      );
    }
    const allPoints = stances.flatMap(s => s.keyPoints);
    const themes = [ { keywords: ['short', 'concise', 'length', 'lines'], label: 'Code length is appropriate' }, { keywords: ['variety', 'API', 'creative', 'palette'], label: 'Good use of creative APIs' }, { keywords: ['clean', 'structure', 'indentation'], label: 'Clean code structure' }, { keywords: ['error', 'handling', 'robust', 'correct'], label: 'Proper error handling' }, ];
    for (const theme of themes) {
      const matching = allPoints.filter(p => theme.keywords.some(kw => p.toLowerCase().includes(kw.toLowerCase())),);
      if (matching.length >= 2) { consensus.push(theme.label); }
    }
    return consensus;
  }
  private extractRisks(stances: BoardStance[], code: string): string[] {
    const risks: string[] = [];
    const riskKeywords = ['risk', 'missing', 'infinite', 'fragile', 'security', 'critical', 'lack'];
    for (const stance of stances) {
      for (const point of stance.keyPoints) {
        if (riskKeywords.some(kw => point.toLowerCase().includes(kw))) {
          risks.push(`[${stance.agentName}] ${point}`);
        }
      }
    }
    if (code.length > 5000) { risks.push('Code exceeds 5000 characters — maintenance and readability risk'); }
    const commentRatio = (code.match(/\/\*[\s\S]*?\*\/|\/\/.*/g) || []).length
      / Math.max(code.split('\n').length, 1);
    if (commentRatio < 0.05 && code.split('\n').length > 30) { risks.push('Very low comment ratio — intent may be hard to communicate'); }
    return [...new Set(risks)];
  }
  private generateRecommendations(
    stances: BoardStance[], tensions: string[], risks: string[],
  ): string[] {
    const actions: string[] = [];
    const forCount = stances.filter(s => s.position === 'for').length;
    const againstCount = stances.filter(s => s.position === 'against').length;
    if (forCount > againstCount) { actions.push('Proceed with code — majority approval from the board'); } else if (againstCount > forCount) { actions.push('Revise before proceeding — majority concerns raised'); } else { actions.push('Further evaluation recommended — board is split'); }
    if (tensions.some(t => t.includes('simplicity vs. expressiveness'))) { actions.push('Resolve simplicity/expressiveness trade-off by clarifying creative intent'); }
    if (tensions.some(t => t.includes('High-confidence'))) { actions.push('Seek external review to break high-confidence disagreement'); }
    if (risks.some(r => r.includes('infinite loop'))) { actions.push('Add explicit loop termination guards'); }
    if (risks.some(r => r.includes('security'))) { actions.push('Remove or sandbox security-risk patterns before production use'); }
    if (risks.some(r => r.includes('missing'))) { actions.push('Complete missing lifecycle handlers identified by the Technician'); }
    return actions;
  }
  private computeAggregateScore(
    stances: BoardStance[], consensusPoints: string[],
  ): number {
    if (stances.length === 0) return 0.5;
    const positionScores: Record<string, number> = { for: 1.0, neutral: 0.5, against: 0.0, };
    let totalWeight = 0;
    let weightedSum = 0;
    for (const stance of stances) {
      const weight = stance.confidence;
      weightedSum += weight * positionScores[stance.position];
      totalWeight += weight;
    }
    const baseScore = totalWeight > 0 ? weightedSum / totalWeight : 0.5;
    const consensusBonus = Math.min(consensusPoints.length * 0.03, 0.1);
    return Math.round(Math.max(0, Math.min(1, baseScore + consensusBonus)) * 100) / 100;
  }
  private determineVerdict(
    aggregateScore: number, stances: BoardStance[],
  ): 'approve' | 'revise' | 'reject' {
    if (stances.every(s => s.position === 'against')) { return 'reject'; }
    if (aggregateScore >= 0.65) return 'approve';
    if (aggregateScore >= 0.35) return 'revise';
    return 'reject';
  }
  private scoreToPosition(score: number): 'for' | 'against' | 'neutral' {
    if (score >= 0.6) return 'for';
    if (score <= 0.4) return 'against';
    return 'neutral';
  }
  private maxNestingDepth(code: string): number {
    let depth = 0;
    let maxDepth = 0;
    let inString = false;
    let escape = false;
    for (const ch of code) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
        escape = true;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') {
        depth++;
        if (depth > maxDepth) maxDepth = depth;
      } else if (ch === '}') { depth = Math.max(0, depth - 1); }
    }
    return maxDepth;
  }
  private buildMinimalistReasoning(
    score: number, keyPoints: string[], domain: string,
  ): string {
    const verdict = this.scoreToPosition(score);
    const summary = verdict === 'for'
      ? 'The code demonstrates admirable restraint.'
      : verdict === 'against' ? 'The code is unnecessarily complex.' : 'The code is acceptable but could be simpler.';
    return `${summary} In the ${domain} domain, ${keyPoints.length} factors were weighed. ${keyPoints[0] ?? 'No specific factors identified.'}`;
  }
  private buildExpressionistReasoning(
    score: number, keyPoints: string[], domain: string,
  ): string {
    const verdict = this.scoreToPosition(score);
    const summary = verdict === 'for'
      ? 'The code is delightfully expressive!'
      : verdict === 'against' ? 'The code is disappointingly formulaic.' : 'The code shows some creative spark but plays it safe.';
    return `${summary} For ${domain} creative work, ${keyPoints.length} signals were evaluated. ${keyPoints[0] ?? 'No specific signals detected.'}`;
  }
  private buildTechnicianReasoning(
    score: number, keyPoints: string[], domain: string,
  ): string {
    const verdict = this.scoreToPosition(score);
    const summary = verdict === 'for'
      ? 'The code meets technical standards.'
      : verdict === 'against'
        ? 'The code has technical deficiencies that must be addressed.'
        : 'The code is technically adequate with room for improvement.';
    return `${summary} In the ${domain} domain, ${keyPoints.length} checks were performed. ${keyPoints[0] ?? 'No specific checks performed.'}`;
  }
}
