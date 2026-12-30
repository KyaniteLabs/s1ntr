import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs/promises';
import { validateFilePath, PathSanitizationError } from '../security/PathSanitizer.js';
import { ExportError } from '../errors/ExportError.js';
import { getAllowedTmpDirs } from '../utils/scratchSpace.js';
const execFileAsync = promisify(execFile);
export interface VideoExporterOptions { ffmpegPath?: string; ffprobePath?: string; deadlineAt?: number; }
export interface ProbedMedia { width: number; height: number; durationSec: number }
export class VideoExporter {
  private ffmpegPath: string;
  private ffprobePath: string;
  private deadlineAt: number | undefined;
  constructor(options: VideoExporterOptions = {}) {
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg';
    this.ffprobePath = options.ffprobePath ?? 'ffprobe';
    if (options.deadlineAt !== undefined && !Number.isFinite(options.deadlineAt)) { throw new ExportError('VideoExporter deadlineAt must be a finite epoch timestamp', { format: 'video' }); }
    this.deadlineAt = options.deadlineAt;
  }
  async probe(file: string): Promise<ProbedMedia> {
    const target = this.validateWorkspaceOrTmp(file);
    const left = this.deadlineAt === undefined ? Infinity : this.deadlineAt - Date.now();
    if (left <= 0) { throw new ExportError('ffprobe not started: the render deadline was already spent before verification', { format: 'video' }); }
    try {
      const { stdout } = await execFileAsync(this.ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', target], { timeout: Math.min(30000, left), killSignal: 'SIGKILL' });
      const parsed = JSON.parse(stdout) as { streams?: Array<{ width?: number; height?: number }>; format?: { duration?: string } };
      const width = parsed.streams?.[0]?.width; const height = parsed.streams?.[0]?.height;
      const durationSec = Number(parsed.format?.duration);
      if (typeof width !== 'number' || !Number.isInteger(width) || width <= 0 || typeof height !== 'number' || !Number.isInteger(height) || height <= 0
        || !Number.isFinite(durationSec) || durationSec <= 0) {
        throw new ExportError(`ffprobe found no video stream in '${path.basename(target)}'`, { format: 'video' });
      }
      return { width, height, durationSec };
    } catch (error: unknown) {
      if (error instanceof ExportError) throw error;
      throw new ExportError(`ffprobe failed on '${path.basename(target)}': ${(error as Error).message}`,
        { cause: error instanceof Error ? error : undefined, format: 'video' });
    }
  }
  private async runStagedFFmpeg(output: string, buildArgs: (stagedOutput: string) => string[]): Promise<void> {
    if (this.deadlineAt !== undefined && this.deadlineAt - Date.now() <= 0) {
      await this.execFFmpeg(buildArgs(output));
      return;
    }
    const outputDir = path.dirname(output);
    await fs.mkdir(outputDir, { recursive: true });
    const stagedOutput = path.join(outputDir, `.sinter-vidx-${randomUUID()}${path.extname(output)}`);
    try {
      await this.execFFmpeg(buildArgs(stagedOutput));
      await fs.rename(stagedOutput, output);
    } catch (err) {
      await fs.rm(stagedOutput, { force: true }).catch(() => {});
      throw err;
    }
  }
  async convert(input: string, output: string, format: 'mp4' | 'webm' | 'gif'): Promise<void> {
    const sanitizedInput = this.validateWorkspaceOrTmp(input);
    const sanitizedOutput = this.validateWorkspaceOrTmp(output);
    await this.runStagedFFmpeg(sanitizedOutput, (staged) => this.buildConvertArgs(sanitizedInput, staged, format));
  }
  async resize(input: string, output: string, width: number, height: number): Promise<void> {
    const sanitizedInput = this.validateWorkspaceOrTmp(input);
    const sanitizedOutput = this.validateWorkspaceOrTmp(output);
    await this.runStagedFFmpeg(sanitizedOutput, (staged) => this.buildResizeArgs(sanitizedInput, staged, width, height));
  }
  private validateWorkspaceOrTmp(filepath: string): string {
    try {
      return validateFilePath(filepath, process.cwd());
    } catch (err) {
      if (!(err instanceof PathSanitizationError)) throw err;
    }
    let lastErr: PathSanitizationError | undefined;
    for (const root of getAllowedTmpDirs()) {
      try {
        return validateFilePath(filepath, root);
      } catch (err) {
        if (err instanceof PathSanitizationError) lastErr = err;
        else throw err;
      }
    }
    throw lastErr ?? new PathSanitizationError(`Path escapes allowed directory: ${filepath}`);
  }
  async addAudio(video: string, audio: string, output: string): Promise<void> {
    const sanitizedVideo = this.validateWorkspaceOrTmp(video);
    const sanitizedAudio = this.validateWorkspaceOrTmp(audio);
    const sanitizedOutput = this.validateWorkspaceOrTmp(output);
    await this.runStagedFFmpeg(sanitizedOutput, (staged) => this.buildAddAudioArgs(sanitizedVideo, sanitizedAudio, staged));
  }
  async extractFrames(input: string, outputDir: string, fps: number = 24): Promise<void> {
    const sanitizedInput = this.validateWorkspaceOrTmp(input);
    const sanitizedDir = this.validateWorkspaceOrTmp(outputDir);
    await fs.mkdir(sanitizedDir, { recursive: true });
    const args = this.buildExtractFramesArgs(sanitizedInput, sanitizedDir, fps);
    await this.execFFmpeg(args);
  }
  async framesToVideo(framesDir: string, output: string, fps: number): Promise<void> {
    const sanitizedDir = this.validateWorkspaceOrTmp(framesDir);
    const sanitizedOutput = this.validateWorkspaceOrTmp(output);
    await this.runStagedFFmpeg(sanitizedOutput, (staged) => this.buildFramesToVideoArgs(sanitizedDir, staged, fps));
  }
  buildConvertArgs(input: string, output: string, format: string): string[] {
    const args = ['-i', input, '-y'];
    if (format === 'gif') { args.push( '-vf', 'fps=15,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse', ); } else if (format === 'webm') { args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0'); } else { args.push('-c:v', 'libx264', '-crf', '23', '-preset', 'medium', '-pix_fmt', 'yuv420p'); }
    args.push(output);
    return args;
  }
  buildResizeArgs(input: string, output: string, width: number, height: number): string[] {
    if (!Number.isInteger(width) || width < 1 || width > 8192 || !Number.isInteger(height) || height < 1 || height > 8192) {
      throw new ExportError(`Invalid video resize dimensions: ${width}x${height}`, { format: 'video' });
    }
    return [
      '-i', input, '-y',
      '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      '-c:a', 'copy',
      output,
    ];
  }
  buildAddAudioArgs(video: string, audio: string, output: string): string[] {
    const ext = path.extname(output).toLowerCase();
    const audioArgs = ext === '.webm'
      ? ['-c:a', 'libopus', '-b:a', '128k']
      : ['-c:a', 'aac', '-b:a', '192k'];
    return ['-i', video, '-i', audio, '-y', '-c:v', 'copy', ...audioArgs, '-af', 'apad', '-map', '0:v:0', '-map', '1:a:0', '-shortest', output,];
  }
  buildExtractFramesArgs(input: string, outputDir: string, fps: number): string[] {
    if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
      throw new ExportError(`Invalid fps for extractFrames: ${fps}`, { format: 'video' });
    }
    const pattern = path.join(outputDir, 'frame_%05d.png');
    return [
      '-i', input, '-y',
      '-vf', `fps=${fps}`,
      pattern,
    ];
  }
  buildFramesToVideoArgs(framesDir: string, output: string, fps: number): string[] {
    if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
      throw new ExportError(`Invalid fps for framesToVideo: ${fps}`, { format: 'video' });
    }
    const pattern = path.join(framesDir, 'frame_%05d.png');
    const ext = path.extname(output).toLowerCase();
    if (ext === '.webm') {
      return ['-framerate', String(fps), '-i', pattern, '-y', '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-pix_fmt', 'yuv420p', output,];
    }
    if (ext === '.gif') {
      return ['-framerate', String(fps), '-i', pattern, '-y', '-vf', 'fps=15,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse', output,];
    }
    return ['-framerate', String(fps), '-i', pattern, '-y', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', output,];
  }
  private async execFFmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
    const left = this.deadlineAt === undefined ? Infinity : this.deadlineAt - Date.now();
    if (!Number.isFinite(left) && this.deadlineAt !== undefined) { throw new ExportError('FFmpeg not started: invalid deadline', { format: 'video' }); }
    if (left <= 0) { throw new ExportError('FFmpeg not started: the render deadline was already spent before encoding', { format: 'video' }); }
    const timeout = Math.min(300000, left);
    try {
      return await execFileAsync(this.ffmpegPath, ['-nostdin', ...args], { timeout, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024, });
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string; killed?: boolean };
      if (err.killed) {
        throw new ExportError(`FFmpeg killed (SIGKILL) after exceeding its ${Math.round(timeout)} ms budget`,
          { cause: error instanceof Error ? error : undefined, format: 'video' });
      }
      if (err.code === 'ENOENT') {
        throw new ExportError(
          `FFmpeg not found at '${this.ffmpegPath}'. Install FFmpeg and ensure it is on PATH.`,
          { cause: error instanceof Error ? error : undefined, format: 'video' }
        );
      }
      throw new ExportError(
        `FFmpeg failed: ${err.message}`,
        { cause: error instanceof Error ? error : undefined, format: 'video' }
      );
    }
  }
}
export { PathSanitizationError };
