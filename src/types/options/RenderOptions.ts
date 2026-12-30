export type RecordingFormat = 'webm' | 'mp4' | 'gif';
export interface RecordingOptions { enabled?: boolean; duration?: number; fps?: number; format?: RecordingFormat; }
export interface PreviewOptions { enabled?: boolean; port?: number; autoOpen?: boolean; }
export interface CanvasDimensions { width?: number; height?: number; }
export interface RenderOptions { canvas?: CanvasDimensions; recording?: RecordingOptions; preview?: PreviewOptions; }
export const DEFAULT_RENDER_OPTIONS: Required<
  Record<keyof RenderOptions, NonNullable<unknown>>
> & { canvas: Required<CanvasDimensions>; recording: Required<RecordingOptions>; preview: Required<PreviewOptions>; } = {
  canvas: { width: 800, height: 600, },
  recording: { enabled: false, duration: 5, fps: 30, format: 'webm' as RecordingFormat, },
  preview: { enabled: false, port: 3000, autoOpen: true, },
};
export function normalizeRenderOptions(
  options?: RenderOptions
): Required<
  Record<keyof RenderOptions, NonNullable<unknown>>
> & { canvas: Required<CanvasDimensions>; recording: Required<RecordingOptions>; preview: Required<PreviewOptions>; } {
  return {
    canvas: { width: options?.canvas?.width ?? DEFAULT_RENDER_OPTIONS.canvas.width, height: options?.canvas?.height ?? DEFAULT_RENDER_OPTIONS.canvas.height, },
    recording: {
      enabled: options?.recording?.enabled ?? DEFAULT_RENDER_OPTIONS.recording.enabled,
      duration: options?.recording?.duration ?? DEFAULT_RENDER_OPTIONS.recording.duration,
      fps: options?.recording?.fps ?? DEFAULT_RENDER_OPTIONS.recording.fps,
      format: options?.recording?.format ?? DEFAULT_RENDER_OPTIONS.recording.format,
    },
    preview: {
      enabled: options?.preview?.enabled ?? DEFAULT_RENDER_OPTIONS.preview.enabled,
      port: options?.preview?.port ?? DEFAULT_RENDER_OPTIONS.preview.port,
      autoOpen: options?.preview?.autoOpen ?? DEFAULT_RENDER_OPTIONS.preview.autoOpen,
    },
  };
}
