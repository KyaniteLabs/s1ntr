import { CapabilityRegistry } from './CapabilityRegistry.js';
import { assertProviderAttemptAllowed } from './LLMClient.js';
import { TIMEOUT_EVALUATOR_MS } from '../constants/limits.js';
import { sanitizeLLMEndpoint, sanitizeLLMErrorBody } from './errors.js';
export type DecisionQuestion =
  | { readonly type: 'noul'; readonly instructions: string }
  | { readonly type: 'choice'; readonly instructions: string; readonly criteria: Readonly<Record<string, string>> }
  | { readonly type: 'score'; readonly instructions: string; readonly criteria: readonly string[] };
export type DecisionAnswer =
  | { readonly type: 'noul'; readonly probability: number }
  | { readonly type: 'choice'; readonly choice: string; readonly probabilities?: Readonly<Record<string, number>> }
  | { readonly type: 'score'; readonly score: number; readonly label: string };
export interface DecisionImage { readonly mimeType: string; readonly data: Buffer; }
export interface DecisionRequest { readonly state: string; readonly questions: Readonly<Record<string, DecisionQuestion>>; readonly images?: readonly DecisionImage[]; }
export interface DecisionResult { readonly model: string; readonly answers: Readonly<Record<string, DecisionAnswer>>; }
export interface DecisionModelClientConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly allowRemoteHttp?: boolean;
  readonly retries?: number;
  readonly fetchImpl?: typeof fetch;
  readonly sleepImpl?: (ms: number) => Promise<void>;
}
const DEFAULT_TIMEOUT_MS = TIMEOUT_EVALUATOR_MS;
const DEFAULT_RETRIES = 2;
const RETRY_BASE_MS = 1_000;
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}
function isRetryableDecisionFailure(error: unknown, status?: number): boolean {
  if (status !== undefined) return status === 503;
  if (!(error instanceof Error) || error.name === 'TimeoutError' || error.name === 'AbortError') return false;
  return /fetch failed|econnrefused|econnreset|socket hang up/i.test(
    `${error.message} ${String((error as { cause?: { code?: unknown } }).cause?.code ?? '')}`);
}
const ERROR_BODY_MAX_BYTES = 8192;
const ERROR_BODY_SNIPPET_LIMIT = 400;
async function readBoundedText(response: Response, maxBytes = ERROR_BODY_MAX_BYTES): Promise<string> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    if (typeof response.text !== 'function') return '';
    const text = await response.text().catch(() => '');
    return text.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let reachedEof = false;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) {
        reachedEof = true;
        break;
      }
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    // Return any bytes already buffered.
  } finally {
    if (!reachedEof) {
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}
function redactDecisionErrorBody(rawBody: string): string {
  const collapsed = sanitizeLLMEndpoint(rawBody.replace(/\s+/g, ' ').trim());
  const redactedHeaders = collapsed
    .replace(/(authorization\s*[:=]\s*(?:basic|bearer|digest|token)\s+)[^\s,;'"}\]]+/gi, '$1[REDACTED]')
    .replace(/(authorization\s*[:=]\s*)(?!(?:basic|bearer|digest|token)\s+\[REDACTED\])[^\s,;'"}\]]+/gi, '$1[REDACTED]')
    .replace(/(?<![?&])((?:x-api-key|api-key|api_key)\s*[:=]\s*)[^\s&,;'"}\]]+/gi, '$1[REDACTED]');
  return sanitizeLLMErrorBody(redactedHeaders, ERROR_BODY_SNIPPET_LIMIT);
}
const SUPPORTED_TYPES = new Set(['noul', 'choice', 'score']);
export class DecisionModelClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(private readonly config: DecisionModelClientConfig) {
    if (!config.model || !CapabilityRegistry.isDecisionModel(config.model)) {
      throw new Error(`DECISION_MODEL_KIND_MISMATCH: ${config.model || '(empty)'} is not a decision model`);
    }
    if (!/^https?:\/\//.test(config.baseUrl ?? '')) {
      throw new Error(`DECISION_MODEL_BASE_URL_INVALID: ${config.baseUrl || '(empty)'}`);
    }
    const url = new URL(config.baseUrl);
    if (url.protocol === 'http:' && !isLoopbackHost(url.hostname) && config.allowRemoteHttp !== true) {
      throw new Error(`DECISION_MODEL_BASE_URL_REMOTE_HTTP: ${url.host} is not loopback; use https or set allowRemoteHttp`);
    }
    this.baseUrl = config.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.retries = Math.max(0, Math.floor(config.retries ?? DEFAULT_RETRIES));
    this.sleep = config.sleepImpl ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }
  get model(): string { return this.config.model; }
  async decide(request: DecisionRequest): Promise<DecisionResult> {
    validateRequest(request);
    const body = {
      state: request.state,
      images: (request.images ?? []).map(image =>
        `data:${image.mimeType};base64,${image.data.toString('base64')}`),
      questions: request.questions,
    };
    const response = await this.post(JSON.stringify(body));
    let payload: unknown;
    try {
      payload = await response.json();
    } catch { throw new Error('DECISION_RESPONSE_INVALID: body is not JSON'); }
    return { model: this.config.model, answers: parseAnswers(payload, request.questions) };
  }
  private async post(body: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      await assertProviderAttemptAllowed();
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}/v1/systemone`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(this.timeoutMs), });
      } catch (error) {
        if (attempt < this.retries && isRetryableDecisionFailure(error)) {
          await this.sleep(RETRY_BASE_MS * 2 ** attempt);
          continue;
        }
        throw new Error(`DECISION_TRANSPORT_FAILED: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.ok) return response;
      if (attempt < this.retries && isRetryableDecisionFailure(undefined, response.status)) {
        await response.body?.cancel().catch(() => undefined);
        await this.sleep(RETRY_BASE_MS * 2 ** attempt);
        continue;
      }
      const rawBody = await readBoundedText(response);
      const snippet = redactDecisionErrorBody(rawBody);
      throw new Error(`DECISION_TRANSPORT_FAILED: HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
    }
  }
}
function validateRequest(request: DecisionRequest): void {
  if (typeof request.state !== 'string' || request.state.trim() === '') { throw new Error('DECISION_REQUEST_INVALID: state must be non-empty text'); }
  const entries = Object.entries(request.questions ?? {});
  if (entries.length === 0) throw new Error('DECISION_REQUEST_INVALID: at least one question is required');
  for (const [name, question] of entries) {
    if (!SUPPORTED_TYPES.has(question?.type)) {
      throw new Error(`DECISION_QUESTION_UNSUPPORTED: ${name} has type ${String(question?.type)}; /v1/systemone serves noul, choice, score`);
    }
    if (!question.instructions?.trim()) {
      throw new Error(`DECISION_REQUEST_INVALID: ${name} has no instructions`);
    }
    if (question.type === 'choice' && Object.keys(question.criteria ?? {}).length < 2) {
      throw new Error(`DECISION_REQUEST_INVALID: ${name} choice needs at least two options`);
    }
    if (question.type === 'score' && (question.criteria?.length ?? 0) < 2) {
      throw new Error(`DECISION_REQUEST_INVALID: ${name} score needs at least two labels`);
    }
  }
}
function isProbability(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1; }
function parseAnswers(payload: unknown, questions: Readonly<Record<string, DecisionQuestion>>): Record<string, DecisionAnswer> {
  const answers = (payload as { answers?: unknown } | null)?.answers;
  if (!answers || typeof answers !== 'object') { throw new Error('DECISION_RESPONSE_INVALID: missing answers object'); }
  const out: Record<string, DecisionAnswer> = {};
  for (const [name, question] of Object.entries(questions)) {
    const raw = (answers as Record<string, unknown>)[name] as Record<string, unknown> | undefined;
    if (!raw || typeof raw !== 'object') throw new Error(`DECISION_ANSWER_MISSING: ${name}`);
    out[name] = parseAnswer(name, question, raw);
  }
  return out;
}
function parseAnswer(name: string, question: DecisionQuestion, raw: Record<string, unknown>): DecisionAnswer {
  const bad = (why: string): never => { throw new Error(`DECISION_ANSWER_INVALID: ${name} ${why}`); };
  switch (question.type) {
    case 'noul':
      if (!isProbability(raw.noul)) bad('noul is not a probability in [0,1]');
      return { type: 'noul', probability: raw.noul as number };
    case 'choice': {
      const choice = raw.choice;
      if (typeof choice !== 'string' || !(choice in question.criteria)) bad('choice is not one of the options');
      const probabilities = raw.probabilities;
      if (probabilities !== undefined) {
        if (!probabilities || typeof probabilities !== 'object' || !Object.values(probabilities).every(isProbability)) bad('probabilities are not all in [0,1]');
        return { type: 'choice', choice: choice as string, probabilities: probabilities as Record<string, number> };
      }
      return { type: 'choice', choice: choice as string };
    }
    case 'score': {
      const score = raw.score;
      if (typeof score !== 'number' || !Number.isFinite(score)) bad('score is not a finite number');
      const legend = raw.legend as Record<string, unknown> | undefined;
      const label = legend?.[String(Math.trunc(score as number))];
      if (typeof label !== 'string' || !question.criteria.includes(label)) bad('score does not map to a label');
      return { type: 'score', score: score as number, label: label as string };
    }
  }
}
