import type { LIRTextToken } from '../lir/types.js';
import { fencedBlocks } from '../../llm/ModelOutput.js';
export class TextParser {
  private counter = 0;
  parse(content: string, _file: string): LIRTextToken[] {
    const normalizedContent = content.trim();
    const structure = this.extractStructure(normalizedContent);
    const metrics = this.computeMetrics(normalizedContent, structure);
    const id = this.generateId();
    const token: LIRTextToken = { id, type: 'text', domain: 'unstructured', layer: 'content', metadata: {}, tags: [], content: normalizedContent, structure, metrics, };
    return [token];
  }
  private extractStructure(content: string): LIRTextToken['structure'] {
    const headings = this.extractHeadings(content);
    const codeBlocks = this.extractCodeBlocks(content);
    return { headings, codeBlocks, };
  }
  private extractHeadings(content: string): Array<{ level: number; text: string }> {
    const headings: Array<{ level: number; text: string }> = [];
    const headingRegex = /^(#{1,6})\s+(.+)$/gm;
    let match: RegExpExecArray | null;
    while ((match = headingRegex.exec(content)) !== null) {
      const level = match[1].length;
      const text = match[2].trim();
      headings.push({ level, text });
    }
    return headings;
  }
  private extractCodeBlocks(content: string): Array<{ language: string; code: string }> { return fencedBlocks(content).map((block) => ({ language: block.lang || 'unknown', code: block.body.trim() })); }
  private computeMetrics(
    content: string, structure: LIRTextToken['structure']
  ): LIRTextToken['metrics'] {
    const paragraphs = this.splitIntoParagraphs(content);
    const words = content.split(/\s+/).filter((w) => w.length > 0);
    const wordCount = words.length;
    const paragraphCount = paragraphs.filter((p) => p.length > 0).length;
    const headingCount = structure.headings.length;
    return { wordCount, paragraphCount, headingCount, };
  }
  private splitIntoParagraphs(content: string): string[] {
    const normalized = content.replace(/\r\n/g, '\n');
    const paragraphs = normalized.split(/\n\n+/);
    return paragraphs.map((p) => p.trim());
  }
  private generateId(): string {
    return `text-${Date.now()}-${this.counter++}`;
  }
}
