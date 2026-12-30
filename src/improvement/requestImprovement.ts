import { getEffectiveConfig } from '../config/ConfigLoader.js';
import { LLMClient } from '../llm/LLMClient.js';
import { Logger } from '../utils/Logger.js';
export interface RequestImprovementState { projectConfigPath?: string; llm?: LLMClient; }
export async function requestImprovement(
  currentCode: string, state?: RequestImprovementState
): Promise<{ code: string; improved: boolean; error?: string }> {
  const projectPath = state?.projectConfigPath;
  let llm: LLMClient;
  if (state?.llm) { llm = state.llm; } else {
    const effectiveConfig = await getEffectiveConfig(undefined, projectPath);
    llm = new LLMClient({ baseUrl: effectiveConfig.baseUrl, model: effectiveConfig.model, apiKey: effectiveConfig.apiKey, role: 'generator', });
  }
  if (!LLMClient.isConfigured()) { return { code: templateFallback(currentCode), improved: false, error: 'LLM not configured' }; }
  try {
    const response = await llm.improveP5Sketch(currentCode || '');
    if (response.success && response.code?.trim()) { return { code: response.code.trim(), improved: true }; }
    const fallback = templateFallback(currentCode);
    return { code: fallback, improved: false, error: response.error || 'LLM returned empty code' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    Logger.error('requestImprovement', `Failed: ${msg}`);
    return { code: templateFallback(currentCode), improved: false, error: msg };
  }
}
function templateFallback(currentCode: string): string {
  const trimmed = (currentCode || '').trim();
  if (trimmed && /function\s+setup\s*\(/.test(trimmed) && /createCanvas\s*\(/.test(trimmed)) {
    return trimmed.includes('draw()')
      ? trimmed
      : trimmed + '\n\nfunction draw() {\n  background(220);\n  ellipse(width/2, height/2, 50, 50);\n}';
  }
  return `function setup() {
  createCanvas(800, 600);
}

function draw() {
  background(220);
  fill(100, 150, 200);
  ellipse(width / 2, height / 2, 100, 100);
}`;
}
