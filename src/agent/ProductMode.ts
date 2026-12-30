import type { IntentClassification } from './types.js';
import type { IntentRouter } from './IntentRouter.js';
export type ProductMode = 'ask' | 'make' | 'remix' | 'improve';
export type AutonomyLevel = 'assist' | 'co-create' | 'autopilot';
export type WorkspaceProfile = 'creative' | 'engineering' | 'hybrid';
export interface ModeConfig { mode: ProductMode; profile?: WorkspaceProfile; autonomy?: AutonomyLevel; }
export const PRODUCT_MODES: Record<ProductMode, { label: string; description: string }> = { ask: { label: 'Ask', description: 'Operator Q&A — inspect through the harness instead of chat-only', }, make: { label: 'Make', description: 'Creative generation — bias toward making art and code', }, remix: { label: 'Remix', description: 'Creative remix — evolve and transform existing work', }, improve: { label: 'Improve', description: 'Hybrid mode — generate and verify quality', }, };
export class ModeAwareRouter {
  constructor(
    private readonly baseRouter: IntentRouter, private readonly getActiveMode: () => ModeConfig | undefined,
  ) {}
  classify(input: string): IntentClassification {
    const base = this.baseRouter.classify(input);
    const modeConfig = this.getActiveMode();
    if (!modeConfig) return base;
    switch (modeConfig.mode) {
      case 'ask':
        if (base.intent !== 'direct') return base;
        return { intent: 'engineering', confidence: 'medium', topic: base.topic ?? 'inspect', input, };
      case 'make':
        if (base.intent === 'direct') { return { intent: 'creative', confidence: 'medium', topic: base.topic ?? 'generate', input, }; }
        return base;
      case 'remix':
        return { intent: 'creative', confidence: 'high', topic: base.topic ?? 'remix', input, };
      case 'improve':
        return { intent: 'hybrid', confidence: 'high', topic: base.topic ?? 'improve', input, };
    }
  }
}
