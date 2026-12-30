import { CreativeEvaluator } from '../core/CreativeEvaluator.js';
export async function generateFiveVariations(
  prompt: string, generator: (p: string) => Promise<string>
): Promise<{ code: string; fitness: number }[]> {
  const codes = await Promise.all([generator(prompt), generator(prompt + ' — variation 2'), generator(prompt + ' — variation 3'), generator(prompt + ' — variation 4'), generator(prompt + ' — variation 5'),]);
  return codes.map((code) => { const result = CreativeEvaluator.assess(code); return { code, fitness: result.score }; });
}
