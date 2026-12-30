/**
 * @vitest-environment jsdom
 *
 * Security regression tests for sandbox escape closures:
 * - #1987: V8 Error.prepareStackTrace & CallSite introspection escape
 * - #1988: sandboxFrame postMessage __proto__ prototype swap
 * - #1989: compileGeneratedCode env shadowing guarded timers
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compileGeneratedCode,
  findGeneratedCodeViolations,
  GeneratedCodeViolation,
} from '../../src/guardrails/GeneratedCodeGuard.js';
import {
  mountSandboxFrame,
  SANDBOX_MESSAGE_TAG,
} from '../../src/composition/adapters/sandboxFrame.js';

const FRAME_OPTS = {
  libs: ['var LIB = 1;'],
  script: 'var CODE = 2;',
  width: 320,
  height: 200,
  title: 'security regression frame',
  settleTimeoutMs: 0,
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('GeneratedCodeGuard V8 stack introspection escape (#1987)', () => {
  it('blocks the exact Error.prepareStackTrace + CallSite.getThis payload statically and at compile time', () => {
    const payload = 'Error.prepareStackTrace = function(_e, sites) { sites[i].getThis(); }; new Error().stack';
    const originalPrepare = Error.prepareStackTrace;

    expect(findGeneratedCodeViolations(payload)).toEqual([
      'property "prepareStackTrace"',
      'property "getThis"',
    ]);
    expect(() => compileGeneratedCode(payload)).toThrow(GeneratedCodeViolation);
    expect(Error.prepareStackTrace).toBe(originalPrepare);
  });

  it('blocks all V8 CallSite introspection methods via member access, optional chaining, and destructuring', () => {
    for (const method of ['getThis', 'getFunction', 'getEvalOrigin', 'getFunctionName'] as const) {
      expect(findGeneratedCodeViolations(`sites[0].${method}();`)).toEqual([`property "${method}"`]);
      expect(findGeneratedCodeViolations(`sites[0]?.${method}();`)).toEqual([`property "${method}"`]);
      expect(findGeneratedCodeViolations(`sites[0]['${method}']();`)).toEqual([`property "${method}"`]);
      expect(findGeneratedCodeViolations(`const { ${method} } = sites[0];`)).toEqual([`property "${method}"`]);
    }
    expect(findGeneratedCodeViolations('Error.prepareStackTrace = () => [];')).toEqual(['property "prepareStackTrace"']);
    expect(findGeneratedCodeViolations('Error?.prepareStackTrace;')).toEqual(['property "prepareStackTrace"']);
    expect(findGeneratedCodeViolations('const { prepareStackTrace } = Error;')).toEqual(['property "prepareStackTrace"']);
  });

  it('blocks runtime computed-key construction for prepareStackTrace and CallSite methods', () => {
    const cases: Array<{ label: string; source: string; expected: string }> = [
      {
        label: 'prepareStackTrace',
        source: "const k = 'prepare' + 'StackTrace'; Error[k] = () => [];",
        expected: 'computed access to "prepareStackTrace"',
      },
      {
        label: 'getThis',
        source: "const k = 'get' + 'This'; return site[k]();",
        expected: 'computed access to "getThis"',
      },
      {
        label: 'getFunction',
        source: "const k = 'get' + 'Function'; return site[k]();",
        expected: 'computed access to "getFunction"',
      },
      {
        label: 'getEvalOrigin',
        source: "const k = 'get' + 'EvalOrigin'; return site[k]();",
        expected: 'computed access to "getEvalOrigin"',
      },
      {
        label: 'getFunctionName',
        source: "const k = 'get' + 'FunctionName'; return site[k]();",
        expected: 'computed access to "getFunctionName"',
      },
    ];

    const site = {
      getThis: () => 'host-this',
      getFunction: () => 'host-fn',
      getEvalOrigin: () => 'host-origin',
      getFunctionName: () => 'host-name',
    };

    for (const { label, source, expected } of cases) {
      const run = compileGeneratedCode(source, { site });
      expect(() => run(), label).toThrow(GeneratedCodeViolation);
      expect(() => run(), label).toThrow(expected);
    }
  });

  it('blocks Object.assign and class static attempts to install prepareStackTrace', () => {
    expect(findGeneratedCodeViolations('Object.assign(Error, { prepareStackTrace: () => [] });')).toEqual([
      'property "prepareStackTrace"',
    ]);
    expect(findGeneratedCodeViolations('Object.assign(Error, { prepareStackTrace() { return []; } });')).toEqual([
      'property "prepareStackTrace"',
    ]);
    expect(findGeneratedCodeViolations('class E extends Error { static prepareStackTrace() { return []; } }')).toEqual([
      'property "prepareStackTrace"',
    ]);
    expect(findGeneratedCodeViolations('class E extends Error { static prepareStackTrace = () => []; }')).toEqual([
      'property "prepareStackTrace"',
    ]);

    const computedAssign = compileGeneratedCode(
      "const k = 'prepare' + 'StackTrace'; Object.assign(Error, { [k]: () => [] });",
    );
    expect(() => computedAssign()).toThrow(GeneratedCodeViolation);
    expect(() => computedAssign()).toThrow('computed access to "prepareStackTrace"');
  });

  it('blocks prepareStackTrace and CallSite getters carried as string values (#2048 residual)', () => {
    const originalPrepare = Error.prepareStackTrace;
    const installs = [
      "Object.assign(Error, Object.fromEntries([['prepareStackTrace', () => []]])); new Error().stack",
      "Object.defineProperty(Error, 'prepareStackTrace', { value: () => [] });",
      'Object.defineProperty(Error, `prepareStackTrace`, { value: () => [] });',
      "Object.defineProperty(Error, '\\x70repareStackTrace', { value: () => [] });",
    ];
    for (const payload of installs) {
      expect(findGeneratedCodeViolations(payload), payload).toContain('string "prepareStackTrace"');
      expect(() => compileGeneratedCode(payload), payload).toThrow(GeneratedCodeViolation);
      expect(Error.prepareStackTrace, payload).toBe(originalPrepare);
    }
    for (const method of ['getThis', 'getFunction', 'getEvalOrigin', 'getFunctionName'] as const) {
      expect(findGeneratedCodeViolations(`Object.fromEntries([['${method}', site]]);`)).toEqual([`string "${method}"`]);
      expect(findGeneratedCodeViolations(`Reflect.apply(site, '${method}');`))
        .toEqual(['global "Reflect"', `string "${method}"`]);
    }
    // Key positions keep their single original message; look-alike values stay allowed.
    expect(findGeneratedCodeViolations("Error['prepareStackTrace'] = () => [];")).toEqual(['property "prepareStackTrace"']);
    expect(findGeneratedCodeViolations("const { ['getThis']: t } = site;")).toEqual(['property "getThis"']);
    expect(findGeneratedCodeViolations("const label = 'prepareStackTraceHook'; const t = `getThisPoint`; return label + t;"))
      .toEqual([]);
  });

  it('continues to allow benign dynamic object keys like view or radius', () => {
    const run = compileGeneratedCode("const k = 'view'; const o = { [k]: 42 }; return o.radius ?? Object.keys(o)[0];");
    expect(run()).toBe('view');
  });
});

describe('GeneratedCodeGuard env cannot shadow guarded timers (#1989)', () => {
  it('prevents caller env from replacing setTimeout with an unguarded function', () => {
    const customSetTimeout = vi.fn(() => 'bypassed');
    const run = compileGeneratedCode('const timer = setTimeout; return timer("1 + 1", 0);', {
      setTimeout: customSetTimeout,
    });

    expect(() => run()).toThrow(GeneratedCodeViolation);
    expect(() => run()).toThrow('setTimeout without a function argument');
    expect(customSetTimeout).not.toHaveBeenCalled();
  });

  it('prevents caller env from replacing setInterval with an unguarded function', () => {
    const customSetInterval = vi.fn(() => 'bypassed');
    const run = compileGeneratedCode('const timer = setInterval; return timer("1 + 1", 0);', {
      setInterval: customSetInterval,
    });

    expect(() => run()).toThrow(GeneratedCodeViolation);
    expect(() => run()).toThrow('setInterval without a function argument');
    expect(customSetInterval).not.toHaveBeenCalled();
  });

  it('prevents caller env from injecting or shadowing setImmediate', () => {
    const customSetImmediate = vi.fn(() => 'bypassed');
    expect(findGeneratedCodeViolations('setImmediate("1 + 1");')).toEqual([
      'setImmediate without a function argument',
    ]);

    const run = compileGeneratedCode('const timer = setImmediate; return timer("1 + 1");', {
      setImmediate: customSetImmediate,
    });
    const expectedError = 'setImmediate' in globalThis ? GeneratedCodeViolation : ReferenceError;

    expect(() => run()).toThrow(expectedError);
    expect(customSetImmediate).not.toHaveBeenCalled();
  });

  it('still executes valid function callbacks through the host timer wrapper instead of caller env', () => {
    const customSetTimeout = vi.fn(() => 999);
    const run = compileGeneratedCode(
      'const id = setTimeout(() => {}, 10000); clearTimeout(id); return value;',
      { setTimeout: customSetTimeout, value: 'ok' },
    );

    expect(run()).toBe('ok');
    expect(customSetTimeout).not.toHaveBeenCalled();
  });
});

describe('sandboxFrame state mirror __proto__ prototype swap defense (#1988)', () => {
  it('ignores JSON-parsed __proto__ payloads and keeps Object.prototype intact', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const frame = mountSandboxFrame(container, FRAME_OPTS);

    const malicious = JSON.parse('{"__proto__":{"pwned":1}}') as Record<string, unknown>;
    window.dispatchEvent(new MessageEvent('message', {
      data: { tag: SANDBOX_MESSAGE_TAG, state: malicious },
      source: frame.iframe.contentWindow,
    }));

    expect(Object.getPrototypeOf(frame.state)).toBe(Object.prototype);
    expect((frame.state as Record<string, unknown>).pwned).toBeUndefined();
    expect(({} as Record<string, unknown>).pwned).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(frame.state, '__proto__')).toBe(false);
    expect(Object.keys(frame.state)).toEqual([]);
    expect(frame.ready).toBe(true);
    frame.destroy();
  });

  it('copies safe own properties cleanly while stripping __proto__, constructor, and prototype at all depths', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const frame = mountSandboxFrame(container, FRAME_OPTS);

    const mixed = JSON.parse(
      '{"frameCount":12,"__proto__":{"pwned":1},"constructor":{"bad":2},"prototype":{"bad":3},"meta":{"label":"ok","__proto__":{"nestedPwned":1}}}',
    ) as Record<string, unknown>;
    window.dispatchEvent(new MessageEvent('message', {
      data: { tag: SANDBOX_MESSAGE_TAG, state: mixed },
      source: frame.iframe.contentWindow,
    }));

    expect(Object.getPrototypeOf(frame.state)).toBe(Object.prototype);
    expect(frame.state.frameCount).toBe(12);
    expect(typeof frame.state.hasOwnProperty).toBe('function');
    expect(Reflect.apply(frame.state.hasOwnProperty, frame.state, ['frameCount'])).toBe(true);
    expect((frame.state as Record<string, unknown>).pwned).toBeUndefined();
    expect(Object.keys(frame.state)).toEqual(['frameCount', 'meta']);
    expect(frame.state.meta).toEqual({ label: 'ok' });
    expect(Object.getPrototypeOf(frame.state.meta)).toBe(Object.prototype);
    expect((frame.state.meta as Record<string, unknown>).nestedPwned).toBeUndefined();
    expect(JSON.stringify(frame.state)).toBe('{"frameCount":12,"meta":{"label":"ok"}}');
    frame.destroy();
  });
});
