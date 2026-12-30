import { normalizeGLSLDialect } from '../../generators/glsl/GLSLNormalizer.js';
export interface RepairResult { readonly code: string; readonly repairs: string[]; }
type Repair = { readonly id: string; readonly apply: (code: string) => string };
function statementEnd(code: string, from: number): number {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (depth === 0 && (c === ';' || c === '\n')) return c === ';' ? i + 1 : i;
  }
  return code.length;
}
function insertAfterStatement(code: string, pattern: RegExp, line: (name: string) => string): string {
  const m = pattern.exec(code);
  if (!m) return code;
  const end = statementEnd(code, m.index);
  return `${code.slice(0, end)}\n${line(m[1])}${code.slice(end)}`;
}
const LIT_MATERIAL = /THREE\.Mesh(?:Standard|Physical|Phong|Lambert|Toon)Material\b/;
const ANY_LIGHT = /THREE\.(?:Ambient|Directional|Point|Spot|Hemisphere|RectArea)Light\b/;
const TONE_MAPPED = /\.toneMapping\s*=|\btoneMappingExposure\b/;
const THREE_REPAIRS: Repair[] = [
  {
    id: 'three:lights',
    apply: code => (LIT_MATERIAL.test(code) && !ANY_LIGHT.test(code))
      ? insertAfterStatement(code, /\b(?:const|let|var)\s+(\w+)\s*=\s*new\s+THREE\.Scene\s*\(/, scene =>
        `${scene}.add(new THREE.AmbientLight(0xffffff, 0.4));\n`
        + `const __keyLight = new THREE.DirectionalLight(0xffffff, 1.2);\n__keyLight.position.set(3, 4, 5);\n${scene}.add(__keyLight);`)
      : code,
  },
  {
    id: 'three:toneMapping',
    apply: code => (LIT_MATERIAL.test(code) && !TONE_MAPPED.test(code))
      ? insertAfterStatement(code, /\b(?:const|let|var)\s+(\w+)\s*=\s*new\s+THREE\.WebGLRenderer\s*\(/, r =>
        `${r}.toneMapping = THREE.ACESFilmicToneMapping;\n${r}.toneMappingExposure = 1.0;`)
      : code,
  },
];
const HYDRA_REPAIRS: Repair[] = [
  {
    id: 'hydra:imports',
    apply: code => code.replace(/^[ \t]*import\b[^\n]*\n?/gm, '').replace(/^([ \t]*)export\s+(?:default\s+)?/gm, '$1'),
  },
  {
    id: 'hydra:out',
    apply: code => {
      if (/\.out\s*\(/.test(code)) return code;
      const trimmed = code.replace(/\s+$/, '');
      const body = trimmed.replace(/;$/, '');
      return /\)$/.test(body) ? `${body}.out()\n` : code;
    },
  },
];
const TYPOGRAPHY: ReadonlyArray<[RegExp, string]> = [
  [/[\u2018\u2019\u201A\u201B\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u201F\u2033]/g, '"'],
  [/[\u2013\u2014\u2015\u2212]/g, '-'],
  [/\u2192/g, '->'],
  [/\u2190/g, '<-'],
  [/\u2026/g, '...'],
  [/[\u00A0\u2002-\u200B\u202F]/g, ' '],
];
const STRUDEL_REPAIRS: Repair[] = [{ id: 'strudel:ascii', apply: code => TYPOGRAPHY.reduce((c, [re, to]) => c.replace(re, to), code) },];
const WRAPPER_UNIFORMS: Record<string, string> = { u_time: 'float', u_resolution: 'vec2', u_mouse: 'vec2' };
const GLSL_REPAIRS: Repair[] = [
  { id: 'glsl:dialect', apply: code => normalizeGLSLDialect(code).code, },
  {
    id: 'glsl:uniforms',
    apply: code => {
      const declared = new Set([...code.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+([A-Za-z_]\w*)\s*[,;]/g)].map(m => m[1]));
      const missing = Object.keys(WRAPPER_UNIFORMS).filter(u => !declared.has(u) && new RegExp(`\\b${u}\\b`).test(code));
      if (missing.length === 0) return code;
      const decl = missing.map(u => `uniform ${WRAPPER_UNIFORMS[u]} ${u};`).join('\n');
      const precision = /^[ \t]*precision\s+\w+\s+float\s*;[^\n]*\n?/m.exec(code);
      if (!precision) return `${decl}\n${code}`;
      const at = precision.index + precision[0].length;
      return `${code.slice(0, at)}${precision[0].endsWith('\n') ? '' : '\n'}${decl}\n${code.slice(at)}`;
    },
  },
];
const TONE_ALIASES: Record<string, string> = { OSC: 'Oscillator', NoiseSource: 'Noise' };
const TONE_REPAIRS: Repair[] = [
  {
    id: 'tone:aliases',
    apply: code => code.replace(/\bTone\.([A-Za-z]+)\b/g, (m, name: string) => TONE_ALIASES[name] ? `Tone.${TONE_ALIASES[name]}` : m),
  },
];
const REVIDEO_2D_NAMES = ['makeScene2D', 'Circle', 'Rect', 'Txt', 'Img', 'Video', 'Line', 'Path', 'Ray', 'Spline', 'Polygon', 'Layout', 'Node', 'Grid', 'Code', 'Latex', 'Icon', 'LinearGradient', 'RadialGradient', 'Gradient'];
const REVIDEO_CORE_NAMES = ['createRef', 'createRefArray', 'createSignal', 'createComputed', 'waitFor', 'waitUntil', 'chain', 'sequence', 'delay', 'loopFor', 'useScene', 'useTime', 'useRandom', 'Vector2', 'Easing', 'tween', 'fadeTransition'];
function missingNames(code: string, names: string[]): string[] {
  return names.filter(n => {
    const used = new RegExp(`(?<![\\w.$])${n}\\b`).test(code);
    const bound = new RegExp(`\\b(?:const|let|var|function|class)\\s+${n}\\b|\\bimport\\b[^;]*\\b${n}\\b`).test(code);
    return used && !bound;
  });
}
const REVIDEO_REPAIRS: Repair[] = [
  {
    id: 'revideo:imports',
    apply: code => {
      const lines: string[] = [];
      const twoD = missingNames(code, REVIDEO_2D_NAMES);
      const core = missingNames(code, REVIDEO_CORE_NAMES);
      if (twoD.length > 0) lines.push(`import { ${twoD.join(', ')} } from '@revideo/2d';`);
      if (core.length > 0) lines.push(`import { ${core.join(', ')} } from '@revideo/core';`);
      return lines.length > 0 ? `${lines.join('\n')}\n${code}` : code;
    },
  },
];
const BLENDER_REPAIRS: Repair[] = [
  {
    id: 'blender:import',
    apply: code => (/\bbpy\./.test(code) && !/^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(code)) ? `import bpy\n${code}` : code,
  },
];
const SVG_PRIMITIVE_RE = /<(?:path|circle|rect|polygon|ellipse|line|polyline|g|text)\b/i;
const SVG_REPAIRS: Repair[] = [
  {
    id: 'svg:rootTagBlend',
    apply: code => code.replace(
      /<html\b([^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["'][^>]*)>([\s\S]*?)<\/(?:svg|html)>/i,
      (full, attrs: string, inner: string) => (SVG_PRIMITIVE_RE.test(inner) ? `<svg${attrs}>${inner}</svg>` : full),
    ),
  },
  {
    id: 'svg:circleAliases',
    apply: code => code.replace(/<circle\b([^>]*)(\/?)>/gi, (_full, attrs: string, slash: string) => {
      let next = attrs;
      if (!/\bcx\s*=/i.test(next) && /\bx\s*=/i.test(next)) {
        next = next.replace(/(^|\s)x(\s*=)/i, '$1cx$2');
      }
      if (!/\bcy\s*=/i.test(next) && /\by\s*=/i.test(next)) {
        next = next.replace(/(^|\s)y(\s*=)/i, '$1cy$2');
      }
      if (!/\br\s*=/i.test(next) && /\bradius\s*=/i.test(next)) {
        next = next.replace(/(^|\s)radius(\s*=)/i, '$1r$2');
      }
      return `<circle${next}${slash}>`;
    }),
  },
  {
    id: 'svg:feCompositeOperator',
    apply: code => code.replace(/<feComposite\b([^>]*)\boperator\s*=\s*["']sum["']([^>]*?)(\/?)>/gi, (_full, before: string, after: string, slash: string) => {
      const attrs = `${before} operator="arithmetic"${/\bk1\s*=/.test(before + after) ? '' : ' k1="0" k2="1" k3="1" k4="0"'}${after}`;
      return `<feComposite${attrs}${slash}>`;
    }),
  },
  { id: 'svg:twoNumberViewBox', apply: normalizeTwoNumberViewBox, },
  { id: 'svg:negativeRectDimensions', apply: normalizeNegativeSvgRects, },
];
function normalizeTwoNumberViewBox(code: string): string {
  return code.replace(
    /(<svg\b[^>]*\bviewBox\s*=\s*)(["'])\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*\2/gi,
    '$1$20 0 $3 $4$2',
  );
}
function normalizeNegativeSvgRects(code: string): string {
  return code.replace(/<rect\b([^>]*?)(\/?)>/gi, (full, attrs: string, slash: string) => {
    const readNum = (name: string): number | null => {
      const m = new RegExp(`\\b${name}\\s*=\\s*(["'])([+-]?\\d*\\.?\\d+)\\1`, 'i').exec(attrs);
      return m ? Number(m[2]) : null;
    };
    const w = readNum('width');
    const h = readNum('height');
    if ((w === null || w >= 0) && (h === null || h >= 0)) return full;
    let next = attrs;
    const setNum = (name: string, val: number) => {
      const re = new RegExp(`(\\b${name}\\s*=\\s*)(["'])[+-]?\\d*\\.?\\d+\\2`, 'i');
      if (re.test(next)) {
        next = next.replace(re, `$1$2${val}$2`);
      } else {
        next += ` ${name}="${val}"`;
      }
    };
    if (w !== null && w < 0) {
      setNum('x', (readNum('x') ?? 0) + w);
      setNum('width', Math.abs(w));
    }
    if (h !== null && h < 0) {
      setNum('y', (readNum('y') ?? 0) + h);
      setNum('height', Math.abs(h));
    }
    return `<rect${next}${slash}>`;
  });
}
const ASCII_TYPOGRAPHY_REPAIR: Repair = { id: 'typography:ascii', apply: code => TYPOGRAPHY.reduce((c, [re, to]) => c.replace(re, to), code), };
const MINIMAL_SHELL_WRAP_REPAIR: Repair = {
  id: 'html:minimalShellWrap',
  apply: code => {
    if (/<!doctype\b|<html\b/i.test(code)) return code;
    const trimmed = code.trim();
    if (/<canvas\b/i.test(trimmed) && /<script\b/i.test(trimmed)) {
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>S1NTR</title></head><body style="margin:0">${trimmed}</body></html>`;
    }
    if (/\bgetContext\s*\(\s*["'](?:2d|canvas2d)["']\s*\)/.test(trimmed) && !/<script\b/i.test(trimmed)) {
      const idMatch = /getElementById\s*\(\s*["']([^"']+)["']\s*\)/.exec(trimmed);
      const rawId = idMatch?.[1] ?? '';
      const canvasId = /^[A-Za-z_][\w:-]{0,63}$/.test(rawId) ? rawId : 'c';
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>S1NTR</title></head><body style="margin:0"><canvas id="${canvasId}" width="1024" height="1024"></canvas><script>${trimmed}</script></body></html>`;
    }
    return code;
  },
};
const HTML_REPAIRS: Repair[] = [
  ASCII_TYPOGRAPHY_REPAIR,
  {
    id: 'html:canvas2dContext',
    apply: code => code.replace(/getContext\s*\(\s*(['"])canvas2d\1\s*\)/gi, 'getContext($12d$1)'),
  },
  {
    id: 'html:noNewCanvasContext2D',
    apply: code => code.replace(
      /\bnew\s+CanvasRenderingContext2D\s*\(([^)]*)\)/g,
      (_full, arg: string) => {
        const trimmed = arg.trim();
        if (!trimmed) return "(document.querySelector('canvas') || document.createElement('canvas')).getContext('2d')";
        return `((el) => el && typeof el.getContext === 'function' ? el.getContext('2d') : document.createElement('canvas').getContext('2d'))(${trimmed})`;
      },
    ),
  },
  { id: 'svg:twoNumberViewBox', apply: normalizeTwoNumberViewBox, },
  { id: 'svg:negativeRectDimensions', apply: normalizeNegativeSvgRects, },
  {
    id: 'html:unclosedCanvasBeforeScript',
    apply: code => code.replace(
      /(<canvas\b[^>]*>)((?![\s\S]*?<\/canvas>)[\s\S]*?)(<script\b)/i,
      '$1</canvas>$2$3',
    ),
  },
  MINIMAL_SHELL_WRAP_REPAIR,
];
const REPAIRS: Record<string, Repair[]> = {
  p5: [ASCII_TYPOGRAPHY_REPAIR, HTML_REPAIRS[2]],
  three: [ASCII_TYPOGRAPHY_REPAIR, ...THREE_REPAIRS],
  hydra: HYDRA_REPAIRS,
  strudel: STRUDEL_REPAIRS,
  glsl: GLSL_REPAIRS,
  shader: GLSL_REPAIRS,
  tone: TONE_REPAIRS,
  revideo: REVIDEO_REPAIRS,
  blender: BLENDER_REPAIRS,
  svg: SVG_REPAIRS,
  html: HTML_REPAIRS,
  kinetic: HTML_REPAIRS,
  dataviz: HTML_REPAIRS,
  canvas2d: HTML_REPAIRS,
};
export function repairRejected(code: string, domain: string): RepairResult | null {
  const repairs: string[] = [];
  let current = code;
  for (const repair of REPAIRS[domain] ?? []) {
    const next = repair.apply(current);
    if (next !== current) {
      repairs.push(repair.id);
      current = next;
    }
  }
  return repairs.length > 0 ? { code: current, repairs } : null;
}
