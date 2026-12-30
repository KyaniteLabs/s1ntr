import { PROVIDER_DEFAULTS } from '../config/ProviderRuntime.js';
import { VENDOR_ASSETS } from '../utils/vendorAssets.js';
export const SERVICE_DEFAULTS = {
  PREVIEW_PORT: 3456,
  LOCAL_LLM_URL: process.env.LOCAL_LLM_URL || PROVIDER_DEFAULTS.lmstudio.baseUrl,
  OLLAMA_URL: process.env.OLLAMA_URL || PROVIDER_DEFAULTS.ollama.baseUrl,
  REASONING_URL: process.env.REASONING_URL || 'http://localhost:8000',
  MINIMAX_URL: PROVIDER_DEFAULTS.minimax.baseUrl,
  P5_VERSION: '1.9.0',
  THREE_VERSION: '0.160.0',
  DEFAULT_MODEL: 'auto',
} as const;
export const P5_CDN = VENDOR_ASSETS.p5;
export const P5_SOUND_CDN = VENDOR_ASSETS.p5Sound;
export const THREE_CDN = VENDOR_ASSETS.threeModule;
