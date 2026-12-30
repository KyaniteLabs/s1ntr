const NIMA_HOST = '127.0.0.1';
const NIMA_PORT = 8765;
const NIMA_BASE = `http://${NIMA_HOST}:${NIMA_PORT}`;
const HEALTH_TIMEOUT_MS = 2000;
const SCORE_TIMEOUT_MS = 10000;
export interface NimaResult { score: number; histogram?: number[]; }
export interface NimaBatchResult { scores: number[]; }
export class NimaService {
  private static instance: NimaService | null = null;
  private _available: boolean | null = null;
  private _lastHealthCheck = 0;
  static getInstance(): NimaService {
    if (!NimaService.instance) { NimaService.instance = new NimaService(); }
    return NimaService.instance;
  }
  async isAvailable(): Promise<boolean> {
    const now = Date.now();
    if (this._available !== null && now - this._lastHealthCheck < 60_000) { return this._available; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const res = await fetch(`${NIMA_BASE}/health`, { signal: controller.signal });
      this._available = res.ok;
      await res.body?.cancel?.().catch(() => undefined);
    } catch { this._available = false; }
    finally { clearTimeout(timer); }
    this._lastHealthCheck = now;
    return this._available;
  }
  async score(image: Buffer | Uint8Array): Promise<NimaResult | null> {
    if (!(await this.isAvailable())) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCORE_TIMEOUT_MS);
    try {
      const res = await fetch(`${NIMA_BASE}/score`, { method: 'POST', body: image instanceof Buffer ? image : Buffer.from(image), signal: controller.signal, });
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => undefined);
        return null;
      }
      const data = await res.json() as NimaResult;
      if (!isValidNimaScore(data?.score)) return null;
      return { score: data.score, histogram: data.histogram };
    } catch { return null; }
    finally { clearTimeout(timer); }
  }
  async scoreBatch(images: (Buffer | Uint8Array)[]): Promise<number[] | null> {
    if (!(await this.isAvailable()) || images.length === 0) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCORE_TIMEOUT_MS * images.length);
    try {
      const res = await fetch(`${NIMA_BASE}/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(images.map(img => img instanceof Buffer ? img.toString('base64') : Buffer.from(img).toString('base64'))),
        signal: controller.signal,
      });
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => undefined);
        return null;
      }
      const data = await res.json() as NimaBatchResult;
      if (!Array.isArray(data?.scores) || data.scores.length !== images.length || !data.scores.every(isValidNimaScore)) { return null; }
      return data.scores;
    } catch { return null; }
    finally { clearTimeout(timer); }
  }
}
export function isValidNimaScore(score: unknown): score is number { return typeof score === 'number' && Number.isFinite(score) && score >= 1 && score <= 10; }
export async function scoreImage(image: Buffer | Uint8Array): Promise<number | null> {
  const result = await NimaService.getInstance().score(image);
  return result?.score ?? null;
}
