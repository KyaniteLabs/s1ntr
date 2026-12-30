import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { PromptLibrary } from '../prompts/PromptLibrary.js';
import { CompostParser } from '../core/parsing/CompostParser.js';
import { lirArrayToString } from '../core/lir/CompatibilityAdapter.js';
import { LIRParseError } from '../core/lir/errors.js';
import type { CompostConfig } from './types.js';
import type { LIRToken } from '../core/lir/types.js';
import { Logger } from '../utils/Logger.js';
export interface LLMClientLike { generate(systemPrompt: string, userPrompt: string, signal?: AbortSignal): Promise<{ code: string; success: boolean }>; }
const FALLBACK_PATTERN = /^\[(?:Code|Image|Audio|Video|Text) [a-z-]+: [^\]]*\]$/;
export function isExtractionFallback(content: string): boolean { return FALLBACK_PATTERN.test(content.trim()); }
function formatFallback(kind: 'Code' | 'Image' | 'Audio' | 'Video' | 'Text', mode: string, basename: string, detail?: string): string {
  return `[${kind} ${mode}: ${basename}${detail ? ` — ${detail}` : ''}]`;
}
export class SemanticExtractor {
  private llm: LLMClientLike;
  private config: CompostConfig;
  private cache = new Map<string, string>();
  private parser?: CompostParser;
  constructor(config: CompostConfig, llm: LLMClientLike, parser?: CompostParser) {
    this.llm = llm;
    this.config = config;
    this.parser = parser;
  }
  setParser(parser: CompostParser): void { this.parser = parser; }
  extractText(content: string, filePath: string): string {
    if (!content.trim()) return `[Empty file: ${path.basename(filePath)}]`;
    return content.length > 10000 ? content.slice(0, 10000) + '\n... [truncated]' : content;
  }
  async extractCode(filePath: string): Promise<string> {
    const cacheKey = `code:${filePath}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
      const fallback = formatFallback('Code', 'unreadable', path.basename(filePath), err instanceof Error ? err.message : String(err));
      this.cache.set(cacheKey, fallback);
      return fallback;
    }
    const ext = path.extname(filePath).replace('.', '');
    try {
      const { system, user } = PromptLibrary.render('compost.extract-code', { filename: path.basename(filePath), extension: ext, content: content.slice(0, 5000), });
      const result = await this.llm.generate(system, user);
      const summary = result.success
        ? result.code
        : formatFallback('Code', 'llm-unsuccessful', path.basename(filePath), `extension=${ext}`);
      if (result.success) { this.cache.set(cacheKey, summary); }
      return summary;
    } catch (err) {
      Logger.warn('SemanticExtractor', 'extractCode failed:', err);
      return formatFallback('Code', 'llm-error', path.basename(filePath), err instanceof Error ? err.message : String(err));
    }
  }
  extractImage(filePath: string): string {
    const basename = path.basename(filePath);
    try {
      const stat = fsSync.statSync(filePath);
      Logger.warn('SemanticExtractor', `extractImage called for ${basename} — vision LLM not available, returning metadata only`);
      return formatFallback('Image', 'metadata-only', basename, `${(stat.size / 1024).toFixed(1)}KB — vision extraction requires multimodal LLM client`);
    } catch { return formatFallback('Image', 'unreadable', basename); }
  }
  async extractAudio(filePath: string): Promise<string> {
    const basename = path.basename(filePath);
    try {
      const stat = fsSync.statSync(filePath);
      let durationStr = '';
      try {
        const { MetadataExtractor } = await import('./MetadataExtractor.js');
        const meta = await MetadataExtractor.extractAudioMetadata(filePath);
        if (meta?.duration) {
          durationStr = `, ${Math.round(meta.duration)}s`;
        }
      } catch {
        // music-metadata not available — duration unknown
      }
      const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
      const meta = `${sizeMB}MB${durationStr}`;
      let renderedAudioPrompt: | { system: string; user: string } | null = null;
      try {
        renderedAudioPrompt = PromptLibrary.render('compost.describe-audio', {
          filename: basename,
          size: sizeMB,
          duration: durationStr ? `${durationStr.replace(', ', '')}` : 'unknown',
        });
      } catch {
        Logger.warn('SemanticExtractor', `extractAudio for ${basename} — prompt unavailable, using metadata fallback`);
        return formatFallback('Audio', 'prompt-unavailable', basename, meta);
      }
      try {
        const result = await this.llm.generate(renderedAudioPrompt.system, renderedAudioPrompt.user);
        if (result.success) return result.code;
        return formatFallback('Audio', 'llm-unsuccessful', basename, meta);
      } catch {
        Logger.warn('SemanticExtractor', `extractAudio for ${basename} — LLM error, using metadata fallback`);
        return formatFallback('Audio', 'llm-error', basename, meta);
      }
    } catch { return formatFallback('Audio', 'unreadable', basename); }
  }
  async extractVideo(filePath: string): Promise<string> {
    const basename = path.basename(filePath);
    try {
      const stat = fsSync.statSync(filePath);
      const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
      const meta = `${sizeMB}MB`;
      let renderedVideoPrompt: | { system: string; user: string } | null = null;
      try {
        renderedVideoPrompt = PromptLibrary.render('compost.describe-video', { filename: basename, size: sizeMB, });
      } catch {
        Logger.warn('SemanticExtractor', `extractVideo for ${basename} — prompt unavailable, using metadata fallback`);
        return formatFallback('Video', 'prompt-unavailable', basename, meta);
      }
      try {
        const result = await this.llm.generate(renderedVideoPrompt.system, renderedVideoPrompt.user);
        if (result.success) return result.code;
        return formatFallback('Video', 'llm-unsuccessful', basename, meta);
      } catch {
        Logger.warn('SemanticExtractor', `extractVideo for ${basename} — LLM error, using metadata fallback`);
        return formatFallback('Video', 'llm-error', basename, meta);
      }
    } catch { return formatFallback('Video', 'unreadable', basename); }
  }
  async extractLIR(filePath: string): Promise<LIRToken[] | null> {
    if (!this.config.lirEnabled) { return null; }
    if (!this.parser) {
      Logger.warn('SemanticExtractor', 'LIR enabled but no CompostParser provided');
      return null;
    }
    try {
      const tokens = await this.parser.parseFile(filePath);
      return tokens.length > 0 ? tokens : null;
    } catch (error) {
      if (error instanceof LIRParseError) {
        Logger.warn('SemanticExtractor', `LIR parsing failed for ${filePath}: ${error.message}`);
      } else if (error instanceof Error) {
        Logger.warn('SemanticExtractor', `Unexpected error during LIR extraction for ${filePath}: ${error.message}`);
      }
      return null;
    }
  }
  async extract(filePath: string): Promise<string | null> {
    const ext = path.extname(filePath).toLowerCase().replace('.', '');
    const textExts = ['md', 'txt', 'json', 'yaml', 'yml', 'toml', 'csv', 'xml', 'html', 'css'];
    const codeExts = ['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java', 'kt', 'rb', 'php', 'swift', 'c', 'cpp', 'h', 'glsl', 'frag', 'vert'];
    const imageExts = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'tiff'];
    const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'];
    const videoExts = ['mp4', 'mov', 'avi', 'mkv', 'webm'];
    if (this.config.lirEnabled && codeExts.includes(ext)) {
      const lirTokens = await this.extractLIR(filePath);
      if (lirTokens && lirTokens.length > 0) { return lirArrayToString(lirTokens); }
      // Fall through to legacy extraction if LIR fails
    }
    if (textExts.includes(ext)) {
      const content = await fs.readFile(filePath, 'utf-8').catch((err) => {
        Logger.warn('SemanticExtractor', `Failed to read ${filePath}:`, err instanceof Error ? err.message : err);
        return formatFallback('Text', 'unreadable', path.basename(filePath), err instanceof Error ? err.message : String(err));
      });
      if (content.startsWith('[Text unreadable:')) return content;
      return this.extractText(content, filePath);
    }
    if (codeExts.includes(ext)) { return this.extractCode(filePath); }
    if (imageExts.includes(ext)) { return this.extractImage(filePath); }
    if (audioExts.includes(ext)) { return await this.extractAudio(filePath); }
    if (videoExts.includes(ext)) { return await this.extractVideo(filePath); }
    return null;
  }
  clearCache(): void { this.cache.clear(); }
}
