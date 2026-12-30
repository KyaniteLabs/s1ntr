import { ToolTelemetry, toolTelemetry } from './ToolTelemetry.js';
import type { Tool, ToolResult } from './types.js';
export interface ToolContext { reasoning?: string; reasoningTraceId?: string; taskId?: string; iteration?: number; retryCount?: number; }
export class TelemetryWrapper {
  private telemetry: ToolTelemetry;
  private context: ToolContext = {};
  constructor(telemetry?: ToolTelemetry) { this.telemetry = telemetry || toolTelemetry; }
  setContext(context: ToolContext): void { this.context = { ...this.context, ...context }; }
  clearContext(): void { this.context = {}; }
  wrap<T>(tool: Tool, params: unknown): Promise<ToolResult<T>> {
    const startTime = Date.now();
    return tool.execute(params).then(result => {
      const duration = Date.now() - startTime;
      this.telemetry.log({
        tool: tool.name,
        params,
        result,
        duration,
        reasoning: this.context.reasoning,
        reasoningTraceId: this.context.reasoningTraceId,
        taskId: this.context.taskId,
        iteration: this.context.iteration,
        retryCount: this.context.retryCount,
      });
      return result as ToolResult<T>;
    });
  }
  async wrapWithRetry<T>(
    tool: Tool, params: unknown, maxRetries: number = 3
  ): Promise<ToolResult<T>> {
    let lastError: ToolResult<T> | undefined;
    let retryCount = 0;
    while (retryCount < maxRetries) {
      const result = await this.wrap<T>(tool, params);
      if (result.success) { return result; }
      lastError = result;
      retryCount++;
      this.setContext({ retryCount });
      if (retryCount < maxRetries) {
        const delay = Math.min(1000 * Math.pow(2, retryCount), 10000);
        await new Promise(r => setTimeout(r, delay));
      }
    }
    return lastError!;
  }
  getAnalysis() { return this.telemetry.analyze(); }
  getSessionCalls() { return this.telemetry.getSessionCalls(); }
}
export const telemetryWrapper = new TelemetryWrapper();
