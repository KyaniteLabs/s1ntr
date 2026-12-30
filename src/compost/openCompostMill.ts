import { CompostMill } from './CompostMill.js';
import { mergeConfig } from './defaults.js';
import type { CompostConfig } from './types.js';
import type { ProjectStore } from './ProjectStore.js';
import type { ModelRouter } from './ModelRouter.js';
import type { MetabolicEntropyEngine } from '../entropy/MetabolicEntropyEngine.js';
import type { CompostParser } from '../core/parsing/CompostParser.js';
import type { LLMClientLike } from './SemanticExtractor.js';
export interface OpenCompostMillOptions {
  llm: LLMClientLike;
  fastLLM?: LLMClientLike;
  projectStore?: ProjectStore;
  modelRouter?: ModelRouter;
  parser?: CompostParser;
  config?: Partial<CompostConfig>;
  enableSoup?: boolean;
  entropy?: MetabolicEntropyEngine;
}
export function openCompostMill(options: OpenCompostMillOptions): CompostMill {
  const merged = mergeConfig(options.config);
  const soupRequested = options.enableSoup === true;
  if (soupRequested && options.entropy === undefined) { throw new Error('openCompostMill: enableSoup requires an entropy engine'); }
  const soupEnabled = soupRequested;
  return new CompostMill(options.llm, { ...merged, soupEnabled, entropy: options.entropy, projectStore: options.projectStore, fastLLM: options.fastLLM, modelRouter: options.modelRouter, parser: options.parser, });
}
