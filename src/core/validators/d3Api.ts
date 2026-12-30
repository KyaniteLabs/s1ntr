import { parseJsFast } from './types.js';
import traverseModule from '@babel/traverse';
import { D3_EXPORTS } from './d3Api.generated.js';
const traverse = (
  typeof traverseModule === 'function' ? traverseModule : (traverseModule as unknown as { default: typeof traverseModule }).default
) as typeof traverseModule;
const D3_SCRIPT = /\bd3(?:-(contour|delaunay|geo))?(?:@|\.min|\.v\d|[/.])/i;
export function d3BundlesLoaded(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const hit = m[1].match(D3_SCRIPT);
    if (hit) out.add(hit[1] ? `d3-${hit[1].toLowerCase()}` : 'd3');
  }
  return [...out].filter((id) => Object.hasOwn(D3_EXPORTS, id));
}
export function unknownD3Members(code: string, bundles: readonly string[], sourceType: 'script' | 'module' = 'script'): string[] {
  if (bundles.length === 0) return [];
  let ast: ReturnType<typeof parseJsFast>;
  try {
    ast = parseJsFast(code, { sourceType, allowReturnOutsideFunction: sourceType === 'script' });
  } catch { return []; }
  const known = new Set(bundles.flatMap((id) => D3_EXPORTS[id] ?? []));
  const reads = new Set<string>();
  const visit = (path: { node: { object: unknown; property: unknown; computed: boolean }; scope: { hasBinding(n: string): boolean }; parentPath: { node: unknown } | null }) => {
    const { object, property, computed } = path.node as { object: { type: string; name?: string }; property: { type: string; name?: string }; computed: boolean };
    if (computed || object.type !== 'Identifier' || object.name !== 'd3' || property.type !== 'Identifier') return;
    if (path.scope.hasBinding('d3')) return;
    const parent = path.parentPath?.node as { type?: string; left?: unknown } | undefined;
    if (parent?.type === 'AssignmentExpression' && parent.left === path.node) known.add(property.name!);
    else reads.add(property.name!);
  };
  traverse(ast, { MemberExpression: visit as never, OptionalMemberExpression: visit as never });
  return [...reads].filter((name) => !known.has(name)).sort();
}
export function nearestD3Exports(name: string, bundles: readonly string[]): string[] {
  const lower = name.toLowerCase();
  const dist = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cur = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
      }
    }
    return row[b.length];
  };
  return [...new Set(bundles.flatMap((id) => D3_EXPORTS[id] ?? []))] .map((n) => [n, dist(lower, n.toLowerCase())] as const) .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, 2).map(([n]) => n);
}
