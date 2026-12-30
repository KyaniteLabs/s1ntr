export interface ClarifyingQuestion { question: string; options: string[] | null; default: string; }
export interface ClarifyResult { needsClarification: true; clarifyingQuestions: ClarifyingQuestion[]; suggestions: string[]; }
export interface GenerationSuccess {
  needsClarification: false;
  code: string;
  thinking?: string;
  provider?: string;
  model?: string;
  activeAdaptationIds?: string[];
  recoveredFromThinking?: boolean;
  warnings?: string[];
}
export type GenerationOutcome = ClarifyResult | GenerationSuccess;
