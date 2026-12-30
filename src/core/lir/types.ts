export type SymbolKind = | 'function' | 'class' | 'method' | 'interface' | 'variable' | 'property' | 'enum' | 'type';
interface LIRTokenBase { id: string; domain: string; layer: string; metadata: Record<string, unknown>; tags: string[]; score?: number; }
export interface LIRCodeToken extends LIRTokenBase {
  type: 'code';
  name: string;
  kind: SymbolKind;
  signature: string;
  summary: string;
  source: string;
  language: string;
  location: { file: string; startLine: number; endLine: number; };
  relationships: { calls: string[]; imports: string[]; exports: string[]; extends: string[]; importGraph: Array<{ callee: string; module: string; }>; };
  metrics: { loc: number; cyclomaticComplexity: number; paramCount: number; importCount: number; exportCount: number; callCount: number; classDepth: number; nestingDepth: number; };
}
export interface LIRDocToken extends LIRTokenBase {
  type: 'doc';
  heading: string;
  level: number;
  summary: string;
  content: string;
  hierarchy: { parent: string | null; children: string[]; path: string[]; };
  codeReferences: string[];
  metrics: { wordCount: number; codeBlockCount: number; linkCount: number; depth: number; };
}
export interface LIRTextToken extends LIRTokenBase {
  type: 'text';
  content: string;
  structure: { headings: Array<{ level: number; text: string; }>; codeBlocks: Array<{ language: string; code: string; }>; };
  metrics: { wordCount: number; paragraphCount: number; headingCount: number; };
}
export type LIRToken = LIRCodeToken | LIRDocToken | LIRTextToken;
