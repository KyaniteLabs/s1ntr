export const DEFAULT_SECOND_EYE = Object.freeze({
  provider: 'minimax',
  model: 'minimax-m3',
  baseUrl: 'https://api.minimax.io/anthropic',
  maxTokens: 1500,
});
const PROVIDER_JUDGE_BASE = Object.freeze({
  minimax: 'https://api.minimax.io/anthropic',
});
const DEFAULT_MAX_TOKENS = 1500;
function trimBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}
function inferWire(baseUrl, explicitWire) {
  const wire = String(explicitWire || '').trim().toLowerCase();
  if (wire) {
    if (wire !== 'anthropic' && wire !== 'openai') {
      throw new Error(`SSS_SCORE_SECOND_EYE_BAD_WIRE: ${wire} (expected anthropic|openai)`);
    }
    return wire;
  }
  return /(^|[./])anthropic([./]|$)/i.test(baseUrl) ? 'anthropic' : 'openai';
}
function wireUrl(base, wire) {
  if (wire === 'anthropic') {
    if (/\/v1\/messages$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return `${base}/messages`;
    return `${base}/v1/messages`;
  }
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
}
export function resolveSecondEye(config) {
  const raw = config?.sssScore?.secondEye;
  if (raw === undefined || raw === null) {
    const providers = config?.providers || {};
    return { ...DEFAULT_SECOND_EYE, wire: inferWire(DEFAULT_SECOND_EYE.baseUrl), apiKey: String(providers.minimax?.apiKey || ''), configured: false, };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) { throw new Error('SSS_SCORE_SECOND_EYE_INVALID: sssScore.secondEye must be an object'); }
  const provider = String(raw.provider || '').trim().toLowerCase();
  const model = String(raw.model || '').trim();
  if (!provider) throw new Error('SSS_SCORE_SECOND_EYE_NO_PROVIDER: sssScore.secondEye.provider is required');
  if (!model) throw new Error('SSS_SCORE_SECOND_EYE_NO_MODEL: sssScore.secondEye.model is required');
  const providerCfg = config?.providers?.[provider] || {};
  const baseUrl = trimBase(raw.baseUrl || PROVIDER_JUDGE_BASE[provider] || providerCfg.baseUrl);
  if (!baseUrl) {
    throw new Error(`SSS_SCORE_SECOND_EYE_NO_BASEURL: provider ${provider} has no baseUrl — set sssScore.secondEye.baseUrl`);
  }
  const maxTokens = Number.isFinite(Number(raw.maxTokens)) && Number(raw.maxTokens) > 0 ? Math.floor(Number(raw.maxTokens)) : DEFAULT_MAX_TOKENS;
  return { provider, model, baseUrl, wire: inferWire(baseUrl, raw.wire), maxTokens, apiKey: String(providerCfg.apiKey || ''), configured: true, };
}
export function buildSecondEyeRequest({ eye, imageB64, prompt }) {
  if (!eye || typeof eye !== 'object') throw new Error('SSS_SCORE_SECOND_EYE_MISSING');
  const base = trimBase(eye.baseUrl);
  if (!base) throw new Error('SSS_SCORE_SECOND_EYE_NO_BASEURL');
  const model = String(eye.model || '');
  if (!model) throw new Error('SSS_SCORE_SECOND_EYE_NO_MODEL');
  const maxTokens = Number.isFinite(Number(eye.maxTokens)) && Number(eye.maxTokens) > 0 ? Math.floor(Number(eye.maxTokens)) : DEFAULT_MAX_TOKENS;
  if (eye.wire === 'openai') {
    const headers = { 'Content-Type': 'application/json' };
    if (eye.apiKey) headers.Authorization = `Bearer ${eye.apiKey}`;
    return {
      url: wireUrl(base, 'openai'),
      headers,
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${imageB64}` } },
          ],
        }],
      }),
    };
  }
  const headers = { 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' };
  if (eye.apiKey) headers['x-api-key'] = eye.apiKey;
  return {
    url: wireUrl(base, 'anthropic'),
    headers,
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageB64 } }, { type: 'text', text: prompt },], }],
    }),
  };
}
