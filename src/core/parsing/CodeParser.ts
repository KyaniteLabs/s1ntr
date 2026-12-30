import * as ts from 'typescript';
import crypto from 'node:crypto';
import type { LIRCodeToken, SymbolKind } from '../lir/types.js';
import { LIRParseError } from '../lir/errors.js';
import { RelationshipExtractor } from './RelationshipExtractor.js';
interface CodeParserConfig { maxSymbolsPerFile: number; }
const DEFAULT_CONFIG: CodeParserConfig = { maxSymbolsPerFile: 200, };
interface SymbolParseResult {
  name: string;
  kind: SymbolKind;
  signature: string;
  source: string;
  startLine: number;
  endLine: number;
  isExported: boolean;
  isDefault: boolean;
  extends: string[];
  calls: string[];
  metrics: { loc: number; cyclomaticComplexity: number; paramCount: number; nestingDepth: number; callCount: number; classDepth: number; };
}
export class CodeParser {
  private config: CodeParserConfig;
  constructor(config: Partial<CodeParserConfig> = {}) { this.config = { ...DEFAULT_CONFIG, ...config }; }
  parse(content: string, filePath: string): LIRCodeToken[] {
    const language = this.detectLanguage(filePath);
    const sourceFile = this.createSourceFile(content, filePath);
    const importGraph = RelationshipExtractor.extractImports(sourceFile);
    const imports = importGraph.map(ig => ig.module);
    const symbols = this.extractSymbols(sourceFile, language, filePath, imports, importGraph);
    return symbols.slice(0, this.config.maxSymbolsPerFile);
  }
  private detectLanguage(filePath: string): string {
    const ext = filePath.toLowerCase();
    if (ext.endsWith('.ts') || ext.endsWith('.tsx')) { return 'typescript'; }
    if (ext.endsWith('.js') || ext.endsWith('.jsx') || ext.endsWith('.mjs')) { return 'javascript'; }
    return 'typescript';
  }
  private createSourceFile(content: string, filePath: string): ts.SourceFile {
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true, // setParentNodes
    );
    const diagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
    if (diagnostics && diagnostics.length > 0) {
      const error = diagnostics[0] as ts.Diagnostic;
      const line = error.start !== undefined ? sourceFile.getLineAndCharacterOfPosition(error.start).line + 1 : undefined;
      throw new LIRParseError(ts.flattenDiagnosticMessageText(error.messageText, '\n'), filePath, line,);
    }
    return sourceFile;
  }
  private extractSymbols(
    sourceFile: ts.SourceFile, language: string, filePath: string, imports: string[], importGraph: Array<{ callee: string; module: string }>,
  ): LIRCodeToken[] {
    const symbols: LIRCodeToken[] = [];
    const classHierarchy = this.buildClassHierarchy(sourceFile);
    const visit = (node: ts.Node) => {
      const symbol = this.tryExtractSymbol(node, sourceFile, classHierarchy);
      if (symbol) { symbols.push(this.buildLIRToken(symbol, filePath, language, imports, importGraph)); }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return symbols;
  }
  private buildClassHierarchy(sourceFile: ts.SourceFile): Map<string, number> {
    const depths = new Map<string, number>();
    const extendsMap = new Map<string, string>();
    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        const className = node.name.text;
        if (node.heritageClauses) {
          for (const clause of node.heritageClauses) {
            if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
              const baseType = clause.types[0];
              const baseName = this.getTypeName(baseType.expression);
              if (baseName) { extendsMap.set(className, baseName); }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    for (const className of extendsMap.keys()) { depths.set(className, this.computeClassDepth(className, extendsMap, new Set())); }
    const visit2 = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        if (!depths.has(node.name.text)) { depths.set(node.name.text, 0); }
      }
      ts.forEachChild(node, visit2);
    };
    visit2(sourceFile);
    return depths;
  }
  private computeClassDepth(
    className: string, extendsMap: Map<string, string>, visiting: Set<string>,
  ): number {
    if (visiting.has(className)) { return 0; }
    if (!extendsMap.has(className)) { return 0; }
    visiting.add(className);
    const baseClass = extendsMap.get(className)!;
    const depth = 1 + this.computeClassDepth(baseClass, extendsMap, visiting);
    visiting.delete(className);
    return depth;
  }
  private getTypeName(expression: ts.Expression): string | null {
    if (ts.isIdentifier(expression)) { return expression.text; }
    if (ts.isPropertyAccessExpression(expression)) { return this.getTypeName(expression.name); }
    return null;
  }
  private getTypeNodeName(type: ts.TypeNode): string | null {
    return type.getText().replace(/\s+/g, ' ').trim() || null;
  }
  private tryExtractSymbol(
    node: ts.Node, sourceFile: ts.SourceFile, classHierarchy: Map<string, number>,
  ): SymbolParseResult | null {
    if (ts.isFunctionDeclaration(node) && node.name) { return this.extractFunction(node, sourceFile, classHierarchy); }
    if (ts.isVariableStatement(node)) {
      const declaration = node.declarationList.declarations[0];
      if (declaration.initializer && ts.isArrowFunction(declaration.initializer)) { return this.extractArrowFunction(declaration, sourceFile, classHierarchy); }
    }
    if (ts.isClassDeclaration(node) && node.name) { return this.extractClass(node, sourceFile, classHierarchy); }
    if (ts.isMethodDeclaration(node)) { return this.extractMethod(node, sourceFile, classHierarchy); }
    if (ts.isInterfaceDeclaration(node) && node.name) { return this.extractInterface(node, sourceFile); }
    if (ts.isTypeAliasDeclaration(node) && node.name) { return this.extractTypeAlias(node, sourceFile); }
    if (ts.isEnumDeclaration(node) && node.name) { return this.extractEnum(node, sourceFile); }
    if (ts.isExportDeclaration(node)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        // Handle export { name } from 'module'
        // These are already captured by the original declarations
      }
    }
    return null;
  }
  private extractFunction(
    node: ts.FunctionDeclaration, sourceFile: ts.SourceFile, _classHierarchy: Map<string, number>,
  ): SymbolParseResult {
    const name = node.name!.text;
    const signature = this.getFunctionSignature(node);
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const metrics = this.computeFunctionMetrics(node, sourceFile);
    const calls = RelationshipExtractor.extractCallNames(node);
    const isExported = this.hasExportModifier(node);
    const isDefault = this.hasDefaultModifier(node);
    return { name, kind: 'function', signature, source, startLine: start.line, endLine: end.line, isExported, isDefault, extends: [], calls, metrics: { ...metrics, classDepth: 0, }, };
  }
  private extractArrowFunction(
    declaration: ts.VariableDeclaration, sourceFile: ts.SourceFile, _classHierarchy: Map<string, number>,
  ): SymbolParseResult | null {
    if (!declaration.name || !ts.isIdentifier(declaration.name)) { return null; }
    const arrowFunction = declaration.initializer as ts.ArrowFunction;
    const name = declaration.name.text;
    const signature = this.getArrowFunctionSignature(declaration);
    const source = this.getNodeSource(arrowFunction, sourceFile);
    const { start, end } = this.getNodeRange(declaration, sourceFile);
    const metrics = this.computeFunctionMetrics(arrowFunction, sourceFile);
    const calls = RelationshipExtractor.extractCallNames(arrowFunction);
    const varStatement = declaration.parent.parent;
    const isExported = this.hasExportModifier(varStatement) || this.hasExportModifier(declaration.parent);
    const isDefault = this.hasDefaultModifier(varStatement) || this.hasDefaultModifier(declaration.parent);
    return { name, kind: 'function', signature, source, startLine: start.line, endLine: end.line, isExported, isDefault, extends: [], calls, metrics: { ...metrics, classDepth: 0, }, };
  }
  private extractClass(
    node: ts.ClassDeclaration, sourceFile: ts.SourceFile, classHierarchy: Map<string, number>,
  ): SymbolParseResult {
    if (!node.name) { throw new Error('Class declaration must have a name'); }
    const name = node.name.text;
    const signature = this.getClassSignature(node);
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const metrics = this.computeClassMetrics(node, sourceFile, classHierarchy);
    const calls = RelationshipExtractor.extractCallNames(node);
    const isExported = this.hasExportModifier(node);
    const isDefault = this.hasDefaultModifier(node);
    const extendsList: string[] = [];
    if (node.heritageClauses) {
      for (const clause of node.heritageClauses) {
        if (clause.token === ts.SyntaxKind.ExtendsKeyword) {
          for (const type of clause.types) {
            const baseName = this.getTypeName(type.expression);
            if (baseName) { extendsList.push(baseName); }
          }
        }
      }
    }
    return { name, kind: 'class', signature, source, startLine: start.line, endLine: end.line, isExported, isDefault, extends: extendsList, calls, metrics, };
  }
  private extractMethod(
    node: ts.MethodDeclaration, sourceFile: ts.SourceFile, classHierarchy: Map<string, number>,
  ): SymbolParseResult | null {
    if (!node.name || !ts.isIdentifier(node.name)) { return null; }
    const name = node.name.text;
    const signature = this.getMethodSignature(node);
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const metrics = this.computeFunctionMetrics(node, sourceFile);
    const calls = RelationshipExtractor.extractCallNames(node);
    const isExported = false;
    const isDefault = false;
    return {
      name,
      kind: 'method',
      signature,
      source,
      startLine: start.line,
      endLine: end.line,
      isExported,
      isDefault,
      extends: [],
      calls,
      metrics: { ...metrics, classDepth: classHierarchy.get(name) ?? 0, },
    };
  }
  private extractInterface(
    node: ts.InterfaceDeclaration, sourceFile: ts.SourceFile,
  ): SymbolParseResult {
    const name = node.name.text;
    const signature = `interface ${name}`;
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const isExported = this.hasExportModifier(node);
    const isDefault = false;
    return {
      name,
      kind: 'interface',
      signature,
      source,
      startLine: start.line,
      endLine: end.line,
      isExported,
      isDefault,
      extends: [],
      calls: [],
      metrics: { loc: 0, cyclomaticComplexity: 1, paramCount: 0, nestingDepth: 0, callCount: 0, classDepth: 0, },
    };
  }
  private extractTypeAlias(
    node: ts.TypeAliasDeclaration, sourceFile: ts.SourceFile,
  ): SymbolParseResult {
    const name = node.name.text;
    const signature = `type ${name}`;
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const isExported = this.hasExportModifier(node);
    const isDefault = false;
    return {
      name,
      kind: 'type',
      signature,
      source,
      startLine: start.line,
      endLine: end.line,
      isExported,
      isDefault,
      extends: [],
      calls: [],
      metrics: { loc: 0, cyclomaticComplexity: 1, paramCount: 0, nestingDepth: 0, callCount: 0, classDepth: 0, },
    };
  }
  private extractEnum(
    node: ts.EnumDeclaration, sourceFile: ts.SourceFile,
  ): SymbolParseResult {
    const name = node.name.text;
    const signature = `enum ${name}`;
    const source = this.getNodeSource(node, sourceFile);
    const { start, end } = this.getNodeRange(node, sourceFile);
    const isExported = this.hasExportModifier(node);
    const isDefault = false;
    return {
      name,
      kind: 'enum',
      signature,
      source,
      startLine: start.line,
      endLine: end.line,
      isExported,
      isDefault,
      extends: [],
      calls: [],
      metrics: { loc: 0, cyclomaticComplexity: 1, paramCount: 0, nestingDepth: 0, callCount: 0, classDepth: 0, },
    };
  }
  private getFunctionSignature(node: ts.FunctionDeclaration): string {
    const name = node.name!.text;
    const params = this.getParameterList(node.parameters);
    const returnType = node.type ? `: ${this.getTypeNodeName(node.type) ?? 'unknown'}` : '';
    return `function ${name}(${params})${returnType}`;
  }
  private getArrowFunctionSignature(declaration: ts.VariableDeclaration): string {
    const name = (declaration.name as ts.Identifier).text;
    const arrowFunction = declaration.initializer as ts.ArrowFunction;
    const params = this.getParameterList(arrowFunction.parameters);
    const returnType = arrowFunction.type ? `: ${this.getTypeNodeName(arrowFunction.type) ?? 'unknown'}` : '';
    return `const ${name} = (${params})${returnType} =>`;
  }
  private getClassSignature(node: ts.ClassDeclaration): string {
    if (!node.name) { return 'class <anonymous>'; }
    const name = node.name.text;
    const extendsClause = node.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword,);
    const extendsPart = extendsClause
      ? ` extends ${extendsClause.types.map((t) => this.getTypeName(t.expression)).join(', ')}`
      : '';
    return `class ${name}${extendsPart}`;
  }
  private getMethodSignature(node: ts.MethodDeclaration): string {
    const name = (node.name as ts.Identifier).text;
    const params = this.getParameterList(node.parameters);
    const returnType = node.type ? `: ${this.getTypeNodeName(node.type) ?? 'unknown'}` : '';
    return `${name}(${params})${returnType}`;
  }
  private getParameterList(parameters: ts.NodeArray<ts.ParameterDeclaration>): string {
    return parameters.map((p) => {
      const name = (p.name as ts.Identifier).text;
      const type = p.type ? `: ${this.getTypeNodeName(p.type) ?? 'unknown'}` : '';
      return `${name}${type}`;
    }).join(', ');
  }
  private getNodeSource(node: ts.Node, sourceFile: ts.SourceFile): string {
    const { start, end } = this.getNodeRange(node, sourceFile);
    const lines = sourceFile.getFullText().split('\n');
    return lines.slice(start.line - 1, end.line).join('\n');
  }
  private getNodeRange(node: ts.Node, sourceFile: ts.SourceFile): { start: { line: number }; end: { line: number }; } {
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    return { start: { line: start.line + 1 }, end: { line: end.line + 1 }, };
  }
  private computeFunctionMetrics(
    node: ts.FunctionLikeDeclaration | ts.ArrowFunction, sourceFile: ts.SourceFile,
  ): { loc: number; cyclomaticComplexity: number; paramCount: number; nestingDepth: number; callCount: number; } {
    const body = node.body;
    if (!body) { return { loc: 0, cyclomaticComplexity: 1, paramCount: node.parameters.length, nestingDepth: 0, callCount: 0, }; }
    const loc = this.computeLOC(body, sourceFile);
    const cyclomaticComplexity = this.computeCyclomaticComplexity(body);
    const paramCount = node.parameters.length;
    const nestingDepth = this.computeNestingDepth(body);
    const callCount = RelationshipExtractor.extractCallNames(body).length;
    return { loc, cyclomaticComplexity, paramCount, nestingDepth, callCount, };
  }
  private computeClassMetrics(
    node: ts.ClassDeclaration, sourceFile: ts.SourceFile, classHierarchy: Map<string, number>,
  ): { loc: number; cyclomaticComplexity: number; paramCount: number; nestingDepth: number; callCount: number; classDepth: number; } {
    if (!node.name) { return { loc: 0, cyclomaticComplexity: 1, paramCount: 0, nestingDepth: 0, callCount: 0, classDepth: 0, }; }
    const loc = this.computeLOC(node, sourceFile);
    const cyclomaticComplexity = 1;
    const paramCount = 0;
    const nestingDepth = 0;
    const callCount = RelationshipExtractor.extractCallNames(node).length;
    const classDepth = classHierarchy.get(node.name.text) ?? 0;
    return { loc, cyclomaticComplexity, paramCount, nestingDepth, callCount, classDepth, };
  }
  private computeLOC(node: ts.Node, sourceFile: ts.SourceFile): number {
    const source = this.getNodeSource(node, sourceFile);
    const lines = source.split('\n');
    return lines.filter((line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0) return false;
      if (trimmed.startsWith('//')) return false;
      if (trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/')) { return false; }
      return true;
    }).length;
  }
  private computeCyclomaticComplexity(node: ts.Node): number {
    let complexity = 1;
    const visit = (n: ts.Node) => {
      if (
        ts.isIfStatement(n) || ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n) ||
        ts.isSwitchStatement(n) ||
        ts.isCaseClause(n) ||
        ts.isCatchClause(n)
      ) { complexity++; }
      if (ts.isBinaryExpression(n)) {
        if (
          n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ) { complexity++; }
      }
      if (ts.isConditionalExpression(n)) { complexity++; }
      if (ts.isToken(n) && n.kind === ts.SyntaxKind.QuestionDotToken) { complexity++; }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return complexity;
  }
  private computeNestingDepth(node: ts.Node): number {
    let maxDepth = 0;
    const visit = (n: ts.Node, currentDepth: number): void => {
      let depthIncrease = 0;
      if (
        ts.isIfStatement(n) || ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n) ||
        ts.isSwitchStatement(n) ||
        ts.isCatchClause(n)
      ) { depthIncrease = 1; }
      const newDepth = currentDepth + depthIncrease;
      maxDepth = Math.max(maxDepth, newDepth);
      ts.forEachChild(n, (child) => visit(child, newDepth));
    };
    visit(node, 0);
    return maxDepth;
  }
  private hasExportModifier(node: ts.Node): boolean {
    if (ts.canHaveModifiers(node)) {
      const modifiers = ts.getModifiers(node);
      if (modifiers) { return modifiers.some( (m) => m.kind === ts.SyntaxKind.ExportKeyword, ); }
    }
    return false;
  }
  private hasDefaultModifier(node: ts.Node): boolean {
    if (ts.canHaveModifiers(node)) {
      const modifiers = ts.getModifiers(node);
      if (modifiers) { return modifiers.some( (m) => m.kind === ts.SyntaxKind.DefaultKeyword, ); }
    }
    return false;
  }
  private buildLIRToken(
    symbol: SymbolParseResult, filePath: string, language: string, imports: string[], importGraph: Array<{ callee: string; module: string }>,
  ): LIRCodeToken {
    const exports = symbol.isExported ? [symbol.name] : [];
    return {
      id: this.generateId(),
      type: 'code',
      domain: 'code',
      layer: 'implementation',
      metadata: {},
      tags: [],
      name: symbol.name,
      kind: symbol.kind,
      signature: symbol.signature,
      summary: this.generateSummary(symbol),
      source: symbol.source,
      language,
      location: { file: filePath, startLine: symbol.startLine, endLine: symbol.endLine, },
      relationships: { calls: symbol.calls, imports, exports, extends: symbol.extends, importGraph, },
      metrics: {
        loc: symbol.metrics.loc,
        cyclomaticComplexity: symbol.metrics.cyclomaticComplexity,
        paramCount: symbol.metrics.paramCount,
        importCount: imports.length,
        exportCount: exports.length,
        callCount: symbol.metrics.callCount,
        classDepth: symbol.metrics.classDepth,
        nestingDepth: symbol.metrics.nestingDepth,
      },
    };
  }
  private generateId(): string { return crypto.randomBytes(16).toString('hex'); }
  private generateSummary(symbol: SymbolParseResult): string {
    const lines = symbol.source.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('/**') || trimmed.startsWith('*')) {
        const cleaned = trimmed.replace(/^\/\*\*/, '').replace(/^\*\s?/, '').trim();
        if (cleaned.length > 0 && !cleaned.startsWith('@')) { return cleaned; }
      }
    }
    const firstLine = lines.find((l) => l.trim().length > 0 && !l.trim().startsWith('//'));
    if (firstLine) { return firstLine.trim().substring(0, 200); }
    return symbol.signature;
  }
}
