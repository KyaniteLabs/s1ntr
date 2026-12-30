import { isRuntimeProviderKey, PROVIDER_DEFAULTS, type RuntimeProviderKey } from '../config/ProviderRuntime.js';
export enum Provider {
  LMSTUDIO = 'lmstudio',
  OLLAMA = 'ollama',
  ANTHROPIC = 'anthropic',
  MINIMAX = 'minimax',
  OPENAI = 'openai',
  OPENROUTER = 'openrouter',
  GLM = 'glm',
  KIMI = 'kimi',
  MOONSHOT = 'moonshot',
  KILO = 'kilo',
  CUSTOM = 'custom'
}
export function isValidProvider(value: string): value is Provider { return isRuntimeProviderKey(value); }
export function getDefaultProvider(): Provider { return Provider.LMSTUDIO; }
export function getAllProviders(): Provider[] { return Object.keys(PROVIDER_DEFAULTS) as RuntimeProviderKey[] as Provider[]; }
