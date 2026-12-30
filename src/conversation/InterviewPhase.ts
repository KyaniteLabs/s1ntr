import type { InterviewQuestion } from './types.js';
type InterviewPhase = 'greeting' | 'discovery' | 'confirm' | 'generating';
const QUESTIONS_BY_PHASE: Record<InterviewPhase, InterviewQuestion[]> = {
  greeting: [{ id: 'intent', phase: 'greeting', question: "Welcome to Sinter! What would you like to create today?", type: 'text', required: true }],
  discovery: [
    { id: 'context', phase: 'discovery', question: "What's the context for this creation? (e.g., web background, installation, gallery piece, sketch)", type: 'text', required: false },
    { id: 'mood', phase: 'discovery', question: "What feeling or mood should it evoke? (e.g., meditative, dreamy, hypnotic, energetic, chaotic)", type: 'text', required: false },
    { id: 'references', phase: 'discovery', question: "Any references or inspirations? (artists, styles, past work, techniques)", type: 'text', required: false },
    { id: 'constraints', phase: 'discovery', question: "Any constraints or requirements? (e.g., performance, browser support, file size)", type: 'text', required: false },
    { id: 'audioPreference', phase: 'discovery', question: "Would you like to use voice or singing to influence the visuals?", type: 'choice', options: ['No, text only', 'Yes, voice input', 'Yes, upload audio file'], required: false },
    { id: 'aestheticPreset', phase: 'discovery', question: "Any aesthetic preferences?", type: 'choice', options: ['Minimalist', 'Vibrant', 'Cinematic', 'Playful', 'Surprise me'], required: false }
  ],
  confirm: [{ id: 'confirmed', phase: 'confirm', question: "Ready to generate?", type: 'choice', options: ['Yes, generate!', 'No, go back'], required: true }],
  generating: [{ id: 'generating', phase: 'generating', question: "Generating your creation...", type: 'text', required: false }]
};
export function getPhaseOrder(): InterviewPhase[] { return ['greeting', 'discovery', 'confirm', 'generating']; }
export function getAllQuestions(): InterviewQuestion[] {
  const phases = getPhaseOrder();
  const allQuestions: InterviewQuestion[] = [];
  for (const phase of phases) { allQuestions.push(...QUESTIONS_BY_PHASE[phase]); }
  return allQuestions;
}
export function getNextQuestion(
  currentPhase: InterviewPhase, answers: Map<string, unknown>
): InterviewQuestion | null {
  const phaseOrder = getPhaseOrder();
  const currentPhaseIndex = phaseOrder.indexOf(currentPhase);
  if (currentPhaseIndex >= phaseOrder.length) { return null; }
  const phaseQuestions = QUESTIONS_BY_PHASE[currentPhase];
  for (const question of phaseQuestions) {
    if (!answers.has(question.id)) { return question; }
  }
  if (currentPhaseIndex < phaseOrder.length - 1) {
    const nextPhase = phaseOrder[currentPhaseIndex + 1];
    return getNextQuestion(nextPhase, answers);
  }
  return null;
}
export function generateSummary(answers: Map<string, unknown>): string {
  const summary: string[] = [];
  const allQuestions = getAllQuestions();
  const questionMap = new Map(allQuestions.map(q => [q.id, q]));
  const displayIds = ['intent', 'context', 'mood', 'references', 'constraints'];
  for (const id of displayIds) {
    const value = answers.get(id);
    if (value && questionMap.has(id)) {
      const question = questionMap.get(id)!;
      const displayValue = Array.isArray(value) ? value.join(', ') : value;
      summary.push(`${question.question} ${displayValue}`);
    }
  }
  return summary.join('\n');
}
