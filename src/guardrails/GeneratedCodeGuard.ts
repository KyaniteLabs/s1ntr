/**
 * GeneratedCodeGuard - the single place where LLM-generated browser code is
 * compiled and executed (Tone, Three, Hydra, p5 adapters).
 *
 * The old guard was a per-adapter regex denylist, which string concatenation,
 * unicode escapes, `[].constructor.constructor(...)`, `globalThis['fe'+'tch']`
 * and friends walked straight past. This module replaces it with structure:
 *
 *  1. Parse with @babel/parser. Unparseable code is rejected.
 *  2. Walk the AST (scope-aware): reject free references to dangerous globals,
 *     dangerous property names (`constructor`, `prototype`, `window`, ...),
 *     dynamic `import()`, `with`, and string-literal timers.
 *  3. Instrument every non-literal computed member access `a[k]` as
 *     `a[guard(k)]`, so keys built at runtime ('con'+'structor') are checked
 *     when they are used, and coerced to a primitive once (no toString race).
 *  4. Execute as strict-mode code in a function with `this === undefined`,
 *     so a plain-call `this` can never be the global object. Timers are
 *     shadowed by wrappers that refuse non-function callbacks, and free
 *     names that are neither globals nor env bindings live on a scope object,
 *     so sloppy-style `x = 0` works without writing to `window`.
 *
 * This remains a denylist over a language with many reachability paths (DOM
 * objects reach `window` through `event.view`, for one). It is defence in
 * depth, not a sandbox; see the PR notes on running generated code in a
 * sandboxed Worker/iframe.
 */
import { parseJsFast } from '../core/validators/types.js';
import traverse from '@babel/traverse';
import type { Node } from '@babel/types';
const BLOCKED_GLOBALS = new Set([
  'eval', 'Function', 'globalThis', 'window', 'self', 'top', 'parent', 'frames', 'opener',
  'document', 'location', 'history', 'navigator', 'open', 'postMessage', 'importScripts',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'Worker',
  'SharedWorker', 'ServiceWorker', 'BroadcastChannel', 'Notification', 'WebAssembly',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore',
  'process', 'require', 'module', 'exports', 'global', 'Buffer', 'Deno', 'Bun',
  '__dirname', '__filename', 'Reflect', 'execScript',
]);
const TIMER_GLOBALS = new Set(['setTimeout', 'setInterval', 'setImmediate']);
/**
 * V8 stack-introspection names. Blocked as property names (#1987) and as string
 * values (#2048): `Object.defineProperty(Error, 'prepareStackTrace', fn)` or a
 * key built from `Object.fromEntries([['prepareStackTrace', fn]])` installs the
 * hook as well as a literal key does.
 */
const V8_INTROSPECTION_NAMES = new Set(['prepareStackTrace', 'getThis', 'getFunction', 'getEvalOrigin', 'getFunctionName',]);
/**
 * The V8 introspection name a string literal or constant template carries when
 * it is a value rather than a key. Key positions (`a['prepareStackTrace']`,
 * `{ prepareStackTrace: fn }`) are reported once by the member / object-key checks.
 */
function v8IntrospectionString(node: Node, parent: Node): string | undefined {
  if ((parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression') && parent.property === node) return undefined;
  if ((parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod' || parent.type === 'ClassMethod' || parent.type === 'ClassProperty')
    && parent.key === node) return undefined;
  const value = isStaticKey(node);
  return value !== undefined && V8_INTROSPECTION_NAMES.has(value) ? value : undefined;
}
const BLOCKED_PROPERTIES = new Set([
  'constructor', '__proto__', '__defineGetter__', '__defineSetter__',
  '__lookupGetter__', '__lookupSetter__',
  'getPrototypeOf', 'setPrototypeOf', 'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors', 'defineProperty', 'defineProperties',
  'ownerDocument', 'defaultView', 'contentWindow', 'contentDocument',
  'getRootNode', 'parentNode', 'cookie', 'sendBeacon', 'fetch',
  'prototype',
  'window', 'document', 'globalThis', 'self', 'frames', 'opener', 'eval', 'Function',
  'view', 'composedPath',
  ...V8_INTROSPECTION_NAMES,
]);
/** Object/class literal keys that mutate prototypes or V8 stack hooks. */
const BLOCKED_OBJECT_KEYS = new Set(['__proto__', 'prepareStackTrace']);
export class GeneratedCodeViolation extends Error {
  constructor(public readonly violations: string[]) {
    super(`Blocked unsafe generated code: ${violations.join('; ')}`);
    this.name = 'GeneratedCodeViolation';
  }
}
function guardKey(key: unknown, objectLiteral = false): unknown {
  if (typeof key === 'number' || typeof key === 'symbol') return key;
  const text = String(key);
  const blocked = objectLiteral ? BLOCKED_OBJECT_KEYS : BLOCKED_PROPERTIES;
  if (blocked.has(text)) {
    throw new GeneratedCodeViolation([`computed access to "${text}"`]);
  }
  return text;
}
interface Inspection { violations: string[]; instrumented: string; }
function isStaticKey(node: Node): string | undefined {
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) { return node.quasis[0]?.value.cooked ?? undefined; }
  return undefined;
}
function guardTimer(name: string) {
  return (callback: unknown, ...args: unknown[]): unknown => {
    if (typeof callback !== 'function') {
      throw new GeneratedCodeViolation([`${name} without a function argument`]);
    }
    const timer = (globalThis as Record<string, unknown>)[name];
    return (timer as (...a: unknown[]) => unknown)(callback, ...args);
  };
}
function inspect(
  source: string, guardName: string, scopeName?: string, envNames: ReadonlySet<string> = new Set(),
): Inspection {
  const violations: string[] = [];
  const add = (message: string) => { if (!violations.includes(message)) violations.push(message); };
  let ast;
  try {
    ast = parseJsFast(source, { sourceType: 'script', allowReturnOutsideFunction: true });
  } catch (error) {
    return {
      violations: [`unparseable code: ${error instanceof Error ? error.message : String(error)}`],
      instrumented: source,
    };
  }
  if (source.includes(guardName) || (scopeName && source.includes(scopeName))) { add('reserved guard identifier in source'); }
  const inserts: Array<{ at: number; text: string }> = [];
  const checkPropertyName = (name: string, node: Node) => {
    if (BLOCKED_PROPERTIES.has(name)) add(`property "${name}"`);
    void node;
  };
  const checkLiteralKey = (node: { key: Node; computed: boolean }) => {
    if (node.computed) {
      const staticKey = isStaticKey(node.key);
      if (staticKey !== undefined) {
        if (BLOCKED_OBJECT_KEYS.has(staticKey)) add(`property "${staticKey}"`);
      } else { wrapKey(node.key, true); }
      return;
    }
    const key = node.key.type === 'Identifier' ? node.key.name : node.key.type === 'StringLiteral' ? node.key.value : undefined;
    if (key !== undefined && BLOCKED_OBJECT_KEYS.has(key)) add(`property "${key}"`);
  };
  traverse(ast, {
    ImportDeclaration() { add('import declaration'); },
    ExportNamedDeclaration() { add('export declaration'); },
    ExportDefaultDeclaration() { add('export declaration'); },
    WithStatement() { add('with statement'); },
    Import() { add('dynamic import()'); },
    MetaProperty(path) {
      if (path.node.meta.name === 'import') add('import.meta');
    },
    Identifier(path) {
      const { node, parent } = path;
      const name = node.name;
      if ((parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression') && parent.property === node && !parent.computed) return;
      if ((parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod' || parent.type === 'ClassMethod' || parent.type === 'ClassProperty')
        && parent.key === node && !parent.computed
        && !(parent.type === 'ObjectProperty' && parent.shorthand)) return;
      if (parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement') return;
      if (path.scope.getBinding(name)) return;
      if (BLOCKED_GLOBALS.has(name) || BLOCKED_PROPERTIES.has(name)) {
        add(`global "${name}"`);
        return;
      }
      if (TIMER_GLOBALS.has(name)) {
        const call = parent.type === 'CallExpression' && parent.callee === node ? parent : undefined;
        const first = call?.arguments[0];
        if (first && (first.type === 'StringLiteral' || first.type === 'TemplateLiteral')) {
          add(`${name} without a function argument`);
        }
        return;
      }
      if (scopeName && !envNames.has(name) && name !== 'arguments' && name !== 'undefined' && !(name in globalThis) && node.start != null && node.end != null) {
        if (parent.type === 'ObjectProperty' && parent.shorthand) {
          if (parent.value === node) inserts.push({ at: node.end, text: `: ${scopeName}.${name}` });
          return;
        }
        inserts.push({ at: node.start, text: `${scopeName}.` });
      }
    },
    ThisExpression() { /* strict-mode wrapper makes plain-call `this` undefined */ },
    MemberExpression(path) { member(path.node); },
    OptionalMemberExpression(path) { member(path.node); },
    ObjectProperty(path) {
      const { node } = path;
      if (path.parentPath.isObjectExpression()) {
        // Block prototype mutation and V8 `prepareStackTrace` hooks in object literals.
        checkLiteralKey(node);
        return;
      }
      if (!path.parentPath.isObjectPattern()) return;
      if (node.computed) {
        const staticKey = isStaticKey(node.key);
        if (staticKey !== undefined) checkPropertyName(staticKey, node);
        else wrapKey(node.key);
      } else if (node.key.type === 'Identifier') { checkPropertyName(node.key.name, node); } else if (node.key.type === 'StringLiteral') { checkPropertyName(node.key.value, node); }
    },
    ObjectMethod(path) { checkLiteralKey(path.node); },
    ClassMethod(path) { checkLiteralKey(path.node); },
    ClassProperty(path) { checkLiteralKey(path.node); },
    // V8 stack-hook names smuggled as string values (#2048).
    StringLiteral(path) {
      const value = v8IntrospectionString(path.node, path.parent);
      if (value !== undefined) add(`string "${value}"`);
    },
    TemplateLiteral(path) {
      const value = v8IntrospectionString(path.node, path.parent);
      if (value !== undefined) add(`string "${value}"`);
    },
  });
  function wrapKey(key: Node, objectLiteral = false) {
    if (key.start == null || key.end == null) return;
    if (key.type === 'NumericLiteral') return;
    inserts.push({ at: key.start, text: `${guardName}((` });
    inserts.push({ at: key.end, text: objectLiteral ? '), true)' : '))' });
  }
  function member(node: Node) {
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return;
    const { property } = node;
    if (!node.computed) {
      if (property.type === 'Identifier') checkPropertyName(property.name, node);
      return;
    }
    const staticKey = isStaticKey(property);
    if (staticKey !== undefined) {
      checkPropertyName(staticKey, node);
      return;
    }
    wrapKey(property);
  }
  let instrumented = source;
  inserts .map((insert, index) => ({ ...insert, index })) .sort((a, b) => (b.at - a.at) || (b.index - a.index))
    .forEach(({ at, text }) => { instrumented = instrumented.slice(0, at) + text + instrumented.slice(at); });
  return { violations, instrumented };
}
export function findGeneratedCodeViolations(source: string): string[] { return inspect(source, '__gcg_probe__').violations; }
export type GeneratedCodeScope = Record<string, unknown>;
export function createGeneratedCodeScope(): GeneratedCodeScope { return Object.create(null) as GeneratedCodeScope; }
let compileCounter = 0;
export function compileGeneratedCode(
  source: string, env: Record<string, unknown> = {}, scope: GeneratedCodeScope = createGeneratedCodeScope(),
): () => unknown {
  compileCounter += 1;
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${compileCounter}`;
  const guardName = `__gcg_${suffix}`;
  const envName = `__gce_${suffix}`;
  const scopeName = `__gcs_${suffix}`;
  const fullEnv = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(env)) {
    if (!TIMER_GLOBALS.has(key)) fullEnv[key] = value;
  }
  for (const name of TIMER_GLOBALS) {
    if (name in globalThis) fullEnv[name] = guardTimer(name);
  }
  const names = Object.keys(fullEnv).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
  const { violations, instrumented } = inspect(source, guardName, scopeName, new Set(names));
  if (violations.length > 0) throw new GeneratedCodeViolation(violations);
  if (Object.getPrototypeOf(scope) !== null) { throw new TypeError('compileGeneratedCode: scope must come from createGeneratedCodeScope()'); }
  const destructure = names.length > 0 ? `const { ${names.join(', ')} } = ${envName};` : '';
  const body = `"use strict";${destructure}\nreturn (function () {\n${instrumented}\n}).call(undefined);`;
  // eslint-disable-next-line no-new-func -- sole generated-code execution site; guarded by the AST checks and runtime key guard above
  const run = new Function(envName, guardName, scopeName, body) as (e: unknown, g: unknown, s: unknown) => unknown;
  return () => run.call(undefined, fullEnv, guardKey, scope);
}
