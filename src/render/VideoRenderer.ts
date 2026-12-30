export interface VideoRenderOptions {
  fps?: number;
  duration?: number;
  width?: number;
  height?: number;
  logProgress?: boolean;
  progressCallback?: (worker: number, progress: number) => void;
  allowUpstreamRenderer?: boolean;
  timeoutMs?: number;
}
export type VideoRenderErrorCode = 'RENDER_TIMEOUT' | 'SCENE_TOO_LONG';
export class VideoRenderError extends Error {
  constructor(readonly code: VideoRenderErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'VideoRenderError';
  }
}
export interface VideoRenderResult { outputPath: string; duration: number; width: number; height: number; format: 'mp4' | 'webm' | 'mov'; }
export interface VideoRenderer { render(code: string, outputPath: string, opts: VideoRenderOptions): Promise<VideoRenderResult>; }
