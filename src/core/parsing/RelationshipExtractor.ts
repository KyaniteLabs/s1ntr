import * as ts from 'typescript';
export interface SymbolInfo { name: string; kind: 'function' | 'method' | 'class'; }
export interface ImportRelationship { callee: string; module: string; }
export interface CallRelationship { caller: string; callee: string; argCount: number; }
export class RelationshipExtractor {
  static extractImports(sourceFile: ts.SourceFile): ImportRelationship[] {
    const importGraph: ImportRelationship[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) {
        const modulePath = (node.moduleSpecifier as ts.StringLiteral).text;
        const importClause = node.importClause;
        if (importClause) {
          if (importClause.namedBindings && ts.isNamedImports(importClause.namedBindings)) {
            for (const element of importClause.namedBindings.elements) { importGraph.push({ callee: element.name.text, module: modulePath, }); }
          }
          if (importClause.namedBindings && ts.isNamespaceImport(importClause.namedBindings)) { importGraph.push({ callee: importClause.namedBindings.name.text, module: modulePath, }); }
          if (importClause.name) { importGraph.push({ callee: importClause.name.text, module: modulePath, }); }
        }
        if (!importClause) { importGraph.push({ callee: modulePath, module: modulePath, }); }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return importGraph;
  }
  static extractCalls(sourceFile: ts.SourceFile, symbols: SymbolInfo[]): CallRelationship[] {
    const calls: CallRelationship[] = [];
    const symbolSet = new Set(symbols.map(s => s.name));
    let currentSymbol: string | null = null;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name) { currentSymbol = node.name.text; } else if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) { currentSymbol = node.name.text; } else if (ts.isVariableStatement(node)) {
        const declaration = node.declarationList.declarations[0];
        if (declaration.name && ts.isIdentifier(declaration.name)) {
          const name = declaration.name.text;
          if (symbolSet.has(name)) { currentSymbol = name; }
        }
      }
      if (ts.isCallExpression(node) && currentSymbol) {
        const callee = this.extractCalleeName(node.expression);
        if (callee) {
          const argCount = node.arguments.length;
          calls.push({ caller: currentSymbol, callee, argCount, });
        }
      }
      if (ts.isNewExpression(node) && currentSymbol) {
        if (node.expression && ts.isIdentifier(node.expression)) {
          const argCount = node.arguments ? node.arguments.length : 0;
          calls.push({ caller: currentSymbol, callee: node.expression.text, argCount, });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    const uniqueCalls = new Map<string, CallRelationship>();
    for (const call of calls) {
      const key = `${call.caller}:${call.callee}`;
      if (!uniqueCalls.has(key)) { uniqueCalls.set(key, call); }
    }
    return Array.from(uniqueCalls.values());
  }
  private static extractCalleeName(expression: ts.Expression): string | null {
    if (ts.isIdentifier(expression)) { return expression.text; }
    if (ts.isPropertyAccessExpression(expression)) {
      if (ts.isIdentifier(expression.name)) { return expression.name.text; }
    }
    return null;
  }
  static extractCallNames(node: ts.Node): string[] {
    const calls: string[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const expression = n.expression;
        if (ts.isIdentifier(expression)) { calls.push(expression.text); } else if (ts.isPropertyAccessExpression(expression)) {
          const name = this.extractCalleeName(expression);
          if (name) { calls.push(name); }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return calls;
  }
}
