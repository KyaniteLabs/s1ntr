import type { CreativeBrief, Domain, Technique, Reference } from './types.js';
export interface InterviewAnswers { intent?: string; context?: string; mood?: string; constraints?: string[]; references?: Reference[]; preferredDomain?: Domain; }
const TECHNIQUE_DEFINITIONS: Omit<Technique, 'domain'>[] = [ { name: 'Particle Systems', description: 'Systems of particles that move and interact', keywords: ['particle'] }, { name: 'Flow Fields', description: 'Vector fields that guide movement', keywords: ['flow'] }, { name: 'Perlin Noise', description: 'Gradient noise for organic textures', keywords: ['noise'] }, { name: 'Cellular Automata', description: 'Grid-based computational systems', keywords: ['cellular', 'automata'] } ];
export function buildCreativeBrief(answers: InterviewAnswers): CreativeBrief {
  const intent = answers.intent ?? '';
  const context = answers.context ?? '';
  const mood = answers.mood ?? '';
  const constraints = answers.constraints ?? [];
  const references = answers.references ?? [];
  const domain: Domain = answers.preferredDomain ?? 'p5';
  const techniques = inferTechniques(intent, domain);
  const complexity = inferComplexity(intent, constraints);
  return { intent, context, mood, constraints, references, domain, techniques, complexity, useArchiveLearning: undefined, useCompostSeeds: undefined };
}
function inferTechniques(intent: string, domain: Domain): Technique[] {
  const techniques: Technique[] = [];
  const lowerIntent = intent.toLowerCase();
  for (const def of TECHNIQUE_DEFINITIONS) {
    if (def.keywords.some(keyword => lowerIntent.includes(keyword))) { techniques.push({ ...def, domain }); }
  }
  return techniques;
}
function inferComplexity(
  intent: string, constraints: string[]
): 'simple' | 'medium' | 'complex' {
  const intentLength = intent.length;
  const constraintCount = constraints.length;
  if (intentLength < 20 && constraintCount < 2) { return 'simple'; }
  if (intentLength > 50 || constraintCount >= 3) { return 'complex'; }
  return 'medium';
}
