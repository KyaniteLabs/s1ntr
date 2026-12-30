import type { LIRCodeToken, LIRDocToken, LIRTextToken, LIRToken, SymbolKind, } from './types.js';
import { fencedBlocks } from '../../llm/ModelOutput.js';
function detectLanguage(source: string): string {
  const ext = source.split('.').pop()?.toLowerCase();
  const languageMap: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', cs: 'csharp', cpp: 'cpp', c: 'c', php: 'php', swift: 'swift', scala: 'scala', sh: 'bash', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml', html: 'html', css: 'css', scss: 'scss', less: 'less', };
  return languageMap[ext || ''] || 'unknown';
}
function detectTokenType(source: string): 'code' | 'doc' | 'text' {
  const ext = source.split('.').pop()?.toLowerCase();
  const codeExtensions = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'cs', 'cpp', 'c', 'php', 'swift', 'scala', 'sh',];
  const docExtensions = ['md', 'mdx', 'rst'];
  if (codeExtensions.includes(ext || '')) { return 'code'; }
  if (docExtensions.includes(ext || '')) { return 'doc'; }
  return 'text';
}
function generateId(): string {
  return `lir-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}
function extractHeadings(content: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = [];
  const lines = content.split('\n');
  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      const level = match[1].length;
      const text = match[2].trim();
      headings.push({ level, text });
    }
  }
  return headings;
}
function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
function estimateParagraphs(text: string): number {
  return text.split(/\n\n+/).filter(Boolean).length;
}
export function stringToLIR(source: string, content: string): LIRToken {
  const tokenType = detectTokenType(source);
  const language = detectLanguage(source);
  const id = generateId();
  const baseProps = { id, domain: 'unknown', layer: 'unknown', tags: [], metadata: {}, };
  if (tokenType === 'code') {
    const codeToken: LIRCodeToken = {
      ...baseProps,
      type: 'code',
      name: source.split('/').pop() || 'unknown',
      kind: 'function' as SymbolKind,
      signature: '',
      summary: '',
      source: content,
      language,
      location: { file: source, startLine: 1, endLine: content.split('\n').length, },
      relationships: { calls: [], imports: [], exports: [], extends: [], importGraph: [], },
      metrics: {
        loc: content.split('\n').filter(line => line.trim()).length,
        cyclomaticComplexity: 1,
        paramCount: 0,
        importCount: 0,
        exportCount: 0,
        callCount: 0,
        classDepth: 0,
        nestingDepth: 0,
      },
    };
    return codeToken;
  }
  if (tokenType === 'doc') {
    const headings = extractHeadings(content);
    const firstHeading = headings[0];
    const level = firstHeading?.level || 1;
    const docToken: LIRDocToken = {
      ...baseProps,
      type: 'doc',
      heading: firstHeading?.text || source.split('/').pop() || 'Untitled',
      level,
      summary: content.split('\n')[0].substring(0, 100),
      content,
      hierarchy: { parent: null, children: [], path: [id], },
      codeReferences: [],
      metrics: {
        wordCount: countWords(content),
        codeBlockCount: fencedBlocks(content).length,
        linkCount: (content.match(/\[.*?\]\(.*?\)/g) || []).length,
        depth: 0,
      },
    };
    return docToken;
  }
  const headings = extractHeadings(content);
  const textToken: LIRTextToken = {
    ...baseProps,
    type: 'text',
    content,
    structure: { headings, codeBlocks: [], },
    metrics: { wordCount: countWords(content), paragraphCount: estimateParagraphs(content), headingCount: headings.length, },
  };
  return textToken;
}
export function lirToString(token: LIRToken): string {
  if (token.type === 'code') {
    const parts: string[] = [];
    if (token.name) {
      parts.push(`// Symbol: ${token.kind} ${token.name}`);
    }
    if (token.signature) {
      parts.push(`// Signature: ${token.signature}`);
    }
    if (token.summary) {
      parts.push(`// Summary: ${token.summary}`);
    }
    parts.push(`// Language: ${token.language}`);
    parts.push(`// Location: ${token.location.file}:${token.location.startLine}-${token.location.endLine}`);
    if (token.relationships.exports.length > 0) {
      parts.push(`// Exports: ${token.relationships.exports.join(', ')}`);
    }
    parts.push('');
    parts.push(token.source);
    return parts.join('\n');
  }
  if (token.type === 'doc') {
    const parts: string[] = [];
    const headingPrefix = '#'.repeat(token.level);
    parts.push(`${headingPrefix} ${token.heading}`);
    parts.push('');
    parts.push(token.content);
    parts.push('');
    if (token.summary) {
      parts.push(`<!-- Summary: ${token.summary} -->`);
    }
    if (token.hierarchy.path.length > 1) {
      parts.push(`<!-- Path: ${token.hierarchy.path.join(' → ')} -->`);
    }
    if (token.codeReferences.length > 0) {
      parts.push(`<!-- References: ${token.codeReferences.join(', ')} -->`);
    }
    return parts.join('\n');
  }
  if (token.type === 'text') {
    const lines: string[] = [];
    for (const heading of token.structure.headings) {
      const prefix = '#'.repeat(heading.level);
      lines.push(`${prefix} ${heading.text}`);
      lines.push('');
    }
    lines.push(token.content);
    return lines.join('\n');
  }
  return String(token);
}
export function lirArrayToString(tokens: LIRToken[]): string {
  if (tokens.length === 0) { return ''; }
  if (tokens.length === 1) { return lirToString(tokens[0]); }
  return tokens.map(lirToString).join('\n\n---\n\n');
}
