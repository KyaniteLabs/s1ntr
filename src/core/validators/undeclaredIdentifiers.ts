import { parseJsFast } from './types.js';
import traverseModule from '@babel/traverse';
import { BROWSER_GLOBALS } from './browserGlobals.generated.js';
const traverse = (
  typeof traverseModule === 'function' ? traverseModule : (traverseModule as unknown as { default: typeof traverseModule }).default
) as typeof traverseModule;
const BROWSER = new Set(BROWSER_GLOBALS);
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self']);
export interface UndeclaredOptions { provided?: Iterable<string>; module?: boolean; }
export function findUndeclaredIdentifiers(code: string, options: UndeclaredOptions = {}): string[] {
  let ast: ReturnType<typeof parseJsFast>;
  try {
    ast = parseJsFast(code, { sourceType: options.module ? 'module' : 'script', allowReturnOutsideFunction: !options.module, });
  } catch { return []; }
  const known = new Set<string>(options.provided ?? []);
  const reads = new Set<string>();
  traverse(ast, {
    AssignmentExpression(path) {
      const left = path.node.left;
      if (left.type === 'Identifier' && !path.scope.hasBinding(left.name) && !BROWSER.has(left.name)) {
        if (options.module) reads.add(left.name);
        else known.add(left.name);
      }
      if (left.type === 'MemberExpression' && !left.computed && left.object.type === 'Identifier' && GLOBAL_OBJECTS.has(left.object.name) && left.property.type === 'Identifier') { known.add(left.property.name); }
    },
    ReferencedIdentifier(path) {
      const name = (path.node as { name: string }).name;
      if (path.scope.hasBinding(name) || BROWSER.has(name)) return;
      if (path.parentPath?.isUnaryExpression({ operator: 'typeof' })) return;
      reads.add(name);
    },
  });
  return [...reads].filter((name) => !known.has(name)).sort();
}
