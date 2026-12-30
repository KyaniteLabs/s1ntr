import { HeadlessRenderer } from '../render/HeadlessRenderer.js';
import { Logger } from '../utils/Logger.js';
import type { RenderPort } from './CycleDriver.js';
export class HeadlessRendererAdaptor implements RenderPort {
  private renderer: HeadlessRenderer | null = null;
  private async ensure(): Promise<HeadlessRenderer> {
    if (!this.renderer) {
      this.renderer = new HeadlessRenderer();
      await this.renderer.initialize();
    }
    return this.renderer;
  }
  async close(): Promise<void> {
    if (this.renderer) {
      const r = this.renderer;
      this.renderer = null;
      await r.close();
    }
  }
  async renderHtml(html: string): Promise<{ succeeded: boolean; runtimeErrors: number; renderMs: number; infraError?: string; screenshotBase64?: string }> {
    const renderer = await this.ensure();
    const startedAt = Date.now();
    try {
      const result = await renderer.render(html, { domain: 'html', timeout: 20000 });
      return { succeeded: result.success, runtimeErrors: result.errors.length, renderMs: Date.now() - startedAt, screenshotBase64: result.screenshot?.buffer?.toString('base64'), };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      Logger.warn('HeadlessRendererAdaptor', `Renderer infra failure: ${message}`);
      return { succeeded: false, runtimeErrors: 0, infraError: message, renderMs: Date.now() - startedAt };
    }
  }
}
