import { P5GeneratorLLM } from './P5GeneratorLLM.js';
import { Logger } from '../../utils/Logger.js';
export class P5Generator {
  static async generate(prompt: unknown, _context?: unknown): Promise<string> {
    const promptStr = this.normalizeInput(prompt);
    Logger.warn('P5Generator', 'Using LLM-based generation. Ensure LIMINAL_LLM_BASE_URL and LIMINAL_LLM_MODEL are set.');
    const generator = new P5GeneratorLLM();
    return generator.generate(promptStr);
  }
  private static normalizeInput(input: unknown): string {
    if (input === null) return '';
    if (input === undefined) return '';
    if (typeof input === 'string') return input;
    if (typeof input === 'number') return input.toString();
    if (typeof input === 'boolean') return input.toString();
    if (typeof input === 'object') return JSON.stringify(input);
    return String(input);
  }
}
