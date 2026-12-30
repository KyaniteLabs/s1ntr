import fs from 'fs/promises';
import path from 'path';
import archiver from 'archiver';
import { createWriteStream } from 'fs';
import { HTMLWrapper } from '../utils/htmlWrapper.js';
import { CodeValidator } from '../core/CodeValidator.js';
import { extractInlineJsScriptBodies, isAlreadyWrapped } from '../core/validators/types.js';
import { validateCode, validateOutputPath, validateProjectName, } from '../utils/validation.js';
import { ValidationError } from '../errors/ValidationError.js';
import { ExportError } from '../errors/index.js';
import { CanvasRecorder } from '../render/CanvasRecorder.js';
import { RevideoRenderer } from '../render/RevideoRenderer.js';
import { HyperFramesRenderer } from '../render/HyperFramesRenderer.js';
import { VideoCapabilityDetector } from '../render/VideoCapabilityDetector.js';
export interface ProjectIteration { version: number; code: string; timestamp: string; }
export interface Project { name: string; iterations: ProjectIteration[]; }
export interface VideoExportOptions { domain: string; fps?: number; duration?: number; width?: number; height?: number; timeoutMs?: number; allowUpstreamRenderer?: boolean; }
export class Exporter {
  async exportHTML(code: string, outputPath: string, domain?: string): Promise<void> {
    validateCode(code);
    validateOutputPath(outputPath);
    const validation = CodeValidator.validate(code, domain);
    if (!validation.valid) {
      throw new ValidationError(
        `Code validation failed: ${validation.errors[0] ?? 'unknown error'}${validation.errors.length > 1 ? ` (+${validation.errors.length - 1} more)` : ''}`,
        validation.errors,
      );
    }
    code = validation.cleanedCode;
    const html = this.generateHTML(code);
    const dir = path.dirname(outputPath);
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      throw new ExportError(
        `Failed to create directory: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: dir, format: 'html' }
      );
    }
    try {
      await fs.writeFile(outputPath, html, 'utf-8');
    } catch (error) {
      throw new ExportError(
        `Failed to export HTML: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: outputPath, format: 'html' }
      );
    }
  }
  async exportJS(code: string, outputPath: string, domain?: string): Promise<void> {
    validateCode(code);
    validateOutputPath(outputPath);
    const validation = CodeValidator.validate(code, domain);
    if (!validation.valid) {
      throw new ValidationError(
        `Code validation failed: ${validation.errors[0] ?? 'unknown error'}${validation.errors.length > 1 ? ` (+${validation.errors.length - 1} more)` : ''}`,
        validation.errors,
      );
    }
    code = validation.cleanedCode ?? code;
    const dir = path.dirname(outputPath);
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      throw new ExportError(
        `Failed to create directory: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: dir, format: 'js' }
      );
    }
    let jsContent = code;
    if (isAlreadyWrapped(code)) {
      const scripts = extractInlineJsScriptBodies(code)
        .map((s) => s.body.trim())
        .filter((s) => s.length > 0);
      if (scripts.length > 0) { jsContent = scripts.join('\n\n'); }
    }
    try {
      await fs.writeFile(outputPath, jsContent, 'utf-8');
    } catch (error) {
      throw new ExportError(
        `Failed to export JS: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: outputPath, format: 'js' }
      );
    }
  }
  async exportZIP(project: Project, outputPath: string): Promise<void> {
    if (!project || typeof project !== 'object') { throw new ValidationError('Project is required'); }
    validateProjectName(project.name);
    validateOutputPath(outputPath);
    if (project.iterations && Array.isArray(project.iterations)) {
      for (const iteration of project.iterations) {
        if (typeof iteration.version !== 'number' || !Number.isInteger(iteration.version) || iteration.version <= 0) {
          throw new ValidationError(`Invalid iteration version for ZIP export: ${String(iteration.version)}`);
        }
        const validation = CodeValidator.validate(iteration.code);
        if (!validation.valid) {
          throw new ValidationError(`Iteration ${iteration.version} failed validation: ${validation.errors[0] ?? 'unknown error'}`, validation.errors);
        }
      }
    }
    const dir = path.dirname(outputPath);
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      throw new ExportError(
        `Failed to create directory: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: dir, format: 'zip' }
      );
    }
    return new Promise((resolve, reject) => {
      const tempZipPath = path.join(
        dir,
        `.sinter-zip-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`,
      );
      const output = createWriteStream(tempZipPath);
      const archive = archiver('zip', { zlib: { level: 9 } });
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try { archive.abort(); } catch { /* ignore */ }
        output.destroy();
        void fs.unlink(tempZipPath).catch(() => undefined);
        reject(err);
      };
      archive.on('warning', (err) => {
        if (err.code !== 'ENOENT') {
          fail(new ExportError(`ZIP warning: ${err.message}`, { cause: err, path: outputPath, format: 'zip' }));
        }
      });
      archive.on('error', (err) => {
        fail(new ExportError(`Failed to create ZIP: ${err.message}`, { cause: err, path: outputPath, format: 'zip' }));
      });
      output.on('error', (err) => {
        fail(new ExportError(`Failed to write ZIP: ${err.message}`, { cause: err, path: outputPath, format: 'zip' }));
      });
      output.on('close', () => {
        if (settled) return;
        fs.rename(tempZipPath, outputPath).then(
          () => { if (!settled) { settled = true; resolve(); } },
          (renameErr: unknown) => fail(new ExportError(
            `Failed to finalize ZIP: ${renameErr instanceof Error ? renameErr.message : String(renameErr)}`,
            { cause: renameErr instanceof Error ? renameErr : undefined, path: outputPath, format: 'zip' },
          )),
        );
      });
      archive.pipe(output);
      const metadata = { name: project.name, exportDate: new Date().toISOString(), iterationsCount: project.iterations?.length || 0 };
      archive.append(JSON.stringify(metadata, null, 2), { name: 'project.json' });
      if (project.iterations && Array.isArray(project.iterations)) {
        for (const iteration of project.iterations) {
          const filename = `${iteration.version}.js`;
          archive.append(iteration.code, { name: `iterations/${filename}` });
        }
      }
      const latestIteration = this.getLatestIteration(project);
      if (latestIteration) {
        const html = this.generateHTML(latestIteration.code);
        archive.append(html, { name: 'index.html' });
      }
      if (latestIteration) { archive.append(latestIteration.code, { name: 'sketch.js' }); }
      archive.finalize().catch((err: unknown) => { fail(err instanceof Error ? err : new ExportError(String(err), { path: outputPath, format: 'zip' })); });
    });
  }
  async exportVideo(code: string, outputPath: string, options: VideoExportOptions): Promise<void> {
    validateCode(code);
    validateOutputPath(outputPath, 'Output path is required');
    if (!options?.domain) { throw new ValidationError('VideoExportOptions domain is required'); }
    const validation = CodeValidator.validate(code, options.domain);
    if (!validation.valid) {
      throw new ValidationError(
        `Code validation failed: ${validation.errors[0] ?? 'unknown error'}${validation.errors.length > 1 ? ` (+${validation.errors.length - 1} more)` : ''}`,
        validation.errors,
      );
    }
    code = validation.cleanedCode ?? code;
    const { domain, fps = 30, duration = 10, width = 1920, height = 1080, allowUpstreamRenderer = false, timeoutMs = 300_000, } = options;
    const dir = path.dirname(outputPath);
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      throw new ExportError(
        `Failed to create directory: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error instanceof Error ? error : undefined, path: dir, format: 'video' }
      );
    }
    if (domain === 'revideo') {
      VideoCapabilityDetector.require('revideo');
      const renderer = new RevideoRenderer();
      await renderer.render(code, outputPath, { fps, width, height, allowUpstreamRenderer, timeoutMs });
    } else if (domain === 'hyperframes') {
      VideoCapabilityDetector.require('hyperframes');
      const renderer = new HyperFramesRenderer();
      await renderer.render(code, outputPath, { fps, width, height, timeoutMs });
    } else {
      const recorder = new CanvasRecorder({ fps, duration, width, height, timeoutMs });
      await recorder.record(code, domain as import('../types/domains.js').Domain, outputPath);
    }
  }
  private generateHTML(code: string): string {
    const usesP5Sound = /p5\.sound/i.test(code);
    return HTMLWrapper.wrap(code, { includeP5Sound: usesP5Sound });
  }
  private getLatestIteration(project: Project): ProjectIteration | undefined {
    if (!project.iterations || !Array.isArray(project.iterations) || project.iterations.length === 0) { return undefined; }
    return project.iterations.reduce((latest, current) => { return current.version > latest.version ? current : latest; });
  }
}