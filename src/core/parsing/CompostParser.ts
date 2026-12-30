import * as fs from 'node:fs/promises';
import * as path from 'path';
import type { CodeParser } from './CodeParser.js';
import type { DocParser } from './DocParser.js';
import type { TextParser } from './TextParser.js';
import { ParsingCache } from './ParsingCache.js';
import { LIRParseError } from '../lir/errors.js';
import type { LIRToken } from '../lir/types.js';
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const DOC_EXTENSIONS = ['.md', '.markdown'];
export class CompostParser {
  private codeParserPromise?: Promise<CodeParser>;
  private docParserPromise?: Promise<DocParser>;
  private textParserPromise?: Promise<TextParser>;
  private readonly cache: ParsingCache;
  constructor(cacheDir: string) { this.cache = new ParsingCache(cacheDir); }
  async parseFile(filePath: string): Promise<LIRToken[]> {
    const cached = await this.cache.get(filePath);
    if (cached) { return Array.isArray(cached) ? cached : [cached]; }
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      throw new LIRParseError(
        `Failed to read file: ${error instanceof Error ? error.message : 'Unknown error'}`,
        filePath,
        undefined,
        { cause: error instanceof Error ? error : undefined }
      );
    }
    let tokens: LIRToken[];
    try {
      tokens = await this.routeToParser(filePath, content);
    } catch (error) {
      if (error instanceof LIRParseError) { throw error; }
      throw new LIRParseError(
        `Failed to parse file: ${error instanceof Error ? error.message : 'Unknown error'}`,
        filePath,
        undefined,
        { cause: error instanceof Error ? error : undefined }
      );
    }
    if (tokens.length > 0) { await this.cache.set(filePath, tokens[0]); }
    return tokens;
  }
  private async routeToParser(
    filePath: string, content: string,
  ): Promise<LIRToken[]> {
    const ext = this.getExtension(filePath).toLowerCase();
    if (CODE_EXTENSIONS.includes(ext)) {
      this.codeParserPromise ??= import('./CodeParser.js').then(({ CodeParser }) => new CodeParser());
      return (await this.codeParserPromise).parse(content, filePath);
    }
    if (DOC_EXTENSIONS.includes(ext)) {
      this.docParserPromise ??= import('./DocParser.js').then(({ DocParser }) => new DocParser());
      return (await this.docParserPromise).parse(content, filePath);
    }
    this.textParserPromise ??= import('./TextParser.js').then(({ TextParser }) => new TextParser());
    return (await this.textParserPromise).parse(content, filePath);
  }
  private getExtension(filePath: string): string { return path.extname(filePath); }
  async clearCache(): Promise<void> { await this.cache.clear(); }
}
