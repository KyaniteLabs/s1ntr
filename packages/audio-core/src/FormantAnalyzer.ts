export interface FormantData { f1: number; f2: number; openness: number; frontness: number; phonemeCategory: PhonemeCategory; }
export type PhonemeCategory = 'open-front' | 'open-back' | 'closed-front' | 'closed-back' | 'neutral';
const F1_MIN = 200;
const F1_MAX = 1000;
const F2_MIN = 600;
const F2_MAX = 2800;
export function estimateFormants(mfcc: number[]): FormantData {
  if (!mfcc || mfcc.length < 6) { return { f1: 500, f2: 1500, openness: 0.5, frontness: 0.5, phonemeCategory: 'neutral', }; }
  const mfcc1 = mfcc[1] ?? 0;
  const f1Estimate = F1_MIN + (1 - normalizeMfcc(mfcc1)) * (F1_MAX - F1_MIN);
  const mfcc3 = mfcc[3] ?? 0;
  const mfcc4 = mfcc[4] ?? 0;
  const mfcc5 = mfcc[5] ?? 0;
  const f2Estimate = F2_MIN + normalizeMfcc(mfcc3 + mfcc4 * 0.5 + mfcc5 * 0.3) * (F2_MAX - F2_MIN);
  const openness = clamp01((f1Estimate - F1_MIN) / (F1_MAX - F1_MIN));
  const frontness = clamp01((f2Estimate - F2_MIN) / (F2_MAX - F2_MIN));
  const phonemeCategory = classifyPhoneme(openness, frontness);
  return { f1: f1Estimate, f2: f2Estimate, openness, frontness, phonemeCategory, };
}
export function formantsToGeometry(formants: FormantData): { heightMultiplier: number; taperRatio: number; roundness: number; } {
  return {
    heightMultiplier: 0.5 + formants.openness * 1.5,     // 0.5 to 2.0
    taperRatio: 0.3 + formants.frontness * 0.7,           // 0.3 to 1.0
    roundness: 0.2 + (1 - formants.frontness) * 0.8,      // 0.2 to 1.0
  };
}
function classifyPhoneme(openness: number, frontness: number): PhonemeCategory {
  const isOpen = openness > 0.5;
  const isFront = frontness > 0.5;
  if (isOpen && isFront) return 'open-front';
  if (isOpen && !isFront) return 'open-back';
  if (!isOpen && isFront) return 'closed-front';
  if (!isOpen && !isFront) return 'closed-back';
  return 'neutral';
}
function normalizeMfcc(value: number): number { return clamp01((value + 10) / 20); }
function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }
