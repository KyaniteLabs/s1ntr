import { PromptBuilder } from '../llm/PromptBuilder.js';
import { compileCreativeThesis, creativeThesisPromptContext } from '../creative-intelligence/CreativeIntelligence.js';
import { synthesizeBriefVocabularyGuidance } from '../creative-vocabulary/ParametricDesignSpace.js';
export function briefCraftEnabled(env: NodeJS.ProcessEnv = process.env): boolean { return (env.SINTER_BRIEF_CRAFT ?? env.LIMINAL_BRIEF_CRAFT) !== 'off'; }
export function craftSection(domain: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!briefCraftEnabled(env)) return '';
  const tier = env.SINTER_CRAFT_TIER === 'local' || env.SINTER_CRAFT_TIER === 'tiny' || env.SINTER_CRAFT_TIER === 'medium'
    ? env.SINTER_CRAFT_TIER
    : 'flagship';
  return PromptBuilder.contractFor(domain, tier);
}
export function creativePlanSection(prompt: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!briefCraftEnabled(env)) return '';
  try { return creativeThesisPromptContext(compileCreativeThesis(prompt)); } catch { return ''; }
}
export function parametricDesignSection(prompt: string, domain: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!briefCraftEnabled(env) || !String(prompt ?? '').trim()) return '';
  try { return synthesizeBriefVocabularyGuidance(prompt, domain); } catch { return ''; }
}
export const OPERATOR_BRIEF_BEGIN = 'BEGIN_OPERATOR_BRIEF';
export const OPERATOR_BRIEF_END = 'END_OPERATOR_BRIEF';
export function fenceOperatorBrief(brief: string): string {
  return [OPERATOR_BRIEF_BEGIN, brief.replace(/(BEGIN|END)_(?=[A-Z])/g, '$1-'), OPERATOR_BRIEF_END].join('\n');
}
