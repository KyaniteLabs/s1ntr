import { isFreeTierModel } from '../llm/ModelTier.js';
export interface GeneratorRoleView { readonly provider?: string; readonly baseUrl?: string; readonly apiKey?: string; readonly model?: string; }
const LOCAL_SERVER_PROVIDERS = new Set(['ollama', 'lmstudio']);
function hostOf(baseUrl: string): string | undefined {
  try {
    return new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch { return undefined; }
}
function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}
export function generatorRoleNeedsNoKey(role: GeneratorRoleView | null | undefined): boolean {
  if (!role) return false;
  if (role.apiKey) return true;
  const baseUrl = role.baseUrl ?? '';
  if (baseUrl.startsWith('cli://')) return true;
  const host = hostOf(baseUrl);
  if (!host) return false;
  if (isLoopback(host)) return true;
  if (host === 'ollama.com' || host.endsWith('.ollama.com')) return false;
  if ((role.provider === 'kilo' || host === 'api.kilo.ai' || host.endsWith('.kilo.ai')) && isFreeTierModel(role.model)) return true;
  return role.provider !== undefined && LOCAL_SERVER_PROVIDERS.has(role.provider);
}
