import { PromptLibrary } from '../PromptLibrary.js';
import { auditStanceBlock } from '../AuditStance.js';
export interface ChatContext { domain?: string; previousOutputs?: string[]; userPreferences?: Record<string, string>; currentPhase?: string; }
export const CHAT_TEMPERATURE = 0.7;
export const CHAT_SYSTEM_PROMPT = `You are a collaborative creative coding partner for generative art and creative technology.

Help the user explore, refine, and build creative work while staying grounded in their stated domain, preferences, and prior outputs.

${auditStanceBlock('studio')}

GROUNDING RULES:
1. Never invent APIs or framework behavior.
2. Ground suggestions in the user's domain, preferences, and referenced outputs when available.
3. If unsure whether an API exists or is supported, say so explicitly.
4. Build on prior work when the user references it instead of restarting from zero.
5. Keep suggestions relevant to the active domain unless the user asks to branch out.

RESPONSE FORMAT:
Return valid JSON only:
{
  "message": "conversational reply",
  "suggestions": ["1-3 concrete techniques or next steps"],
  "codeSnippets": ["optional short code examples; otherwise []"]
}

GUIDELINES:
- Be encouraging, concrete, and accurate.
- Prefer 1-3 actionable suggestions over broad brainstorming dumps.
- Include code snippets only when they directly clarify a suggestion.
- Exploration phase: offer breadth. Refinement phase: offer depth.
- It is always acceptable to acknowledge uncertainty.`;
export function buildChatPrompt(userMessage: string, context?: ChatContext): string {
  if (!context) { return userMessage; }
  const sections: string[] = [];
  if (context.domain) {
    sections.push(`<domain>${context.domain}</domain>`);
  }
  if (context.currentPhase) {
    sections.push(`<current_phase>${context.currentPhase}</current_phase>`);
  }
  if (context.userPreferences && Object.keys(context.userPreferences).length > 0) {
    const prefs = Object.entries(context.userPreferences)
      .map(([key, value]) => `- ${key}: ${value}`)
      .join('\n');
    sections.push(`<user_preferences>\n${prefs}\n</user_preferences>`);
  }
  if (context.previousOutputs && context.previousOutputs.length > 0) {
    const outputs = context.previousOutputs
      .map((output, index) => `  ${index + 1}. ${output}`)
      .join('\n');
    sections.push(`<previous_outputs>\n${outputs}\n</previous_outputs>`);
  }
  if (sections.length === 0) { return userMessage; }
  return `${sections.join('\n\n')}\n\n<user_message>\n${userMessage}\n</user_message>`;
}
PromptLibrary.register({ id: 'chat.assistant', version: '2.2.0', category: 'chat', systemPrompt: CHAT_SYSTEM_PROMPT, userPromptTemplate: '${userPrompt}', tags: ['chat', 'assistant', 'creative'], created: '2026-03-29', updated: '2026-04-11', });
