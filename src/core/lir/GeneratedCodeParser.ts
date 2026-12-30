import { CodeParser } from '../parsing/CodeParser.js';
import { Logger } from '../../utils/Logger.js';
import type { LIRCodeToken } from './types.js';
export class GeneratedCodeParser {
  private parser = new CodeParser({ maxSymbolsPerFile: 100 });
  parse(generatedCode: string): LIRCodeToken[] {
    if (!generatedCode || generatedCode.trim().length === 0) { return []; }
    try {
      return this.parser.parse(generatedCode, 'generated.js');
    } catch (err) {
      Logger.debug('GeneratedCodeParser', 'Parse failed, returning empty:', err instanceof Error ? err.message : err);
      return [];
    }
  }
}
