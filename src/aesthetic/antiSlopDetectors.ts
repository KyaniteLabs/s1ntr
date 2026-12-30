import type { AestheticViolation } from './types.js';

export interface OklchColor {
  hex: string;
  L: number;
  C: number;
  H: number;
}

export const DIAGNOSTIC_COLOR_DECL_RE =
  /--(?:[a-z0-9-]+-)?(?:error|err|danger|warning|warn)\s*:\s*#[0-9a-fA-F]{3,8}\b/gi;
export const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
const GRADIENT_FN_RE = /(?:linear|radial|conic)-gradient\([^;{}]{0,400}\)/gi;
const TAILWIND_INDIGO_RE = /\bfrom-(?:indigo|blue)-\d{2,3}\b/i;
const TAILWIND_VIOLET_RE = /\b(?:via|to)-(?:purple|violet|fuchsia)-\d{2,3}\b/i;
const INDIGO_HEX_RE = /#(?:4f46e5|6366f1|3b82f6|4338ca)\b/i;
const VIOLET_HEX_RE = /#(?:8b5cf6|a855f7|9333ea|7c3aed|c084fc)\b/i;
const LAVENDER_SLOP_HEX_RE = /#(?:b29cff|6366f1|8b5cf6|a855f7)\b/i;
const OKLCH_FN_RE = /oklch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)(?:deg)?/gi;
const HSL_FN_RE = /hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/gi;
const CSS_RULE_BLOCK_RE = /([^{}]{1,160})\{([^{}]{0,400})\}/g;
const BUTTON_SELECTOR_RE = /(?:^|[\s,>+~])(?:\.btn\b|\.cta\b|button\b)/i;
const BADGE_PILL_SELECTOR_RE = /(?:^|[\s,>+~])(?:\.gate-pill\b|\.badge\b|\.pill\b)/i;
const EXCLUDED_PILL_SELECTOR_RE = /\.(?:badge|chip|pill-badge|dot|tag)\b|\[data-chip\]/i;
const PILL_RADIUS_DECL_RE = /border-radius\s*:\s*(?:9999?px|100vmax|50vh)\b/i;
const HTML_PILL_BTN_RE =
  /<button\b[^>]*class\s*=\s*["'][^"']*\brounded-full\b[^"']*["'][^>]*>\s*[A-Za-z0-9][^<]{5,}<\/button>/i;
export const DEFAULT_UI_FONT_RE =
  /(?:font-family|--font-(?:sans|body|display))\s*:\s*["']?(?:Inter|Roboto|Arial|Helvetica(?:\s+Neue)?|Open\s+Sans)\b/i;
const CLAUDE_CREAM_RE = /#(?:f3ede2|f4f1ea|faf9f5)\b/i;
const CLAUDE_TERRACOTTA_RE = /#(?:a83b1c|c44a27|d97757)\b/i;
const TORUS_KNOT_STARTER_RE = /\bTorusKnotGeometry\b[\s\S]{0,600}\bOctahedronGeometry\b|\bprimitive_torus_add\b/;
const HYDRA_KALEID_RAINBOW_RE = /\bosc\s*\([^)]*\)\s*(?:\.[a-zA-Z]+\s*\([^)]*\)\s*)*\.kaleid\s*\(/;
const MAX_UNIQUE_HEX_COLORS = 500;

export function hexToOklch(rawHex: string): OklchColor | null {
  let h = rawHex.replace('#', '').trim();
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6) return null;
  const r8 = parseInt(h.slice(0, 2), 16) / 255;
  const g8 = parseInt(h.slice(2, 4), 16) / 255;
  const b8 = parseInt(h.slice(4, 6), 16) / 255;
  if (Number.isNaN(r8) || Number.isNaN(g8) || Number.isNaN(b8)) return null;
  const linearize = (c: number): number => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const r = linearize(r8);
  const g = linearize(g8);
  const b = linearize(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { hex: `#${h.toLowerCase()}`, L, C, H };
}

export function hasIndigoVioletGradient(content: string): string | null {
  if (TAILWIND_INDIGO_RE.test(content) && TAILWIND_VIOLET_RE.test(content)) {
    const ind = content.match(TAILWIND_INDIGO_RE)?.[0] ?? 'from-indigo';
    const vio = content.match(TAILWIND_VIOLET_RE)?.[0] ?? 'to-purple';
    return `${ind} -> ${vio}`;
  }
  GRADIENT_FN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = GRADIENT_FN_RE.exec(content)) !== null) {
    const expr = match[0];
    if (INDIGO_HEX_RE.test(expr) && VIOLET_HEX_RE.test(expr)) {
      const ind = expr.match(INDIGO_HEX_RE)?.[0] ?? '';
      const vio = expr.match(VIOLET_HEX_RE)?.[0] ?? '';
      return `${ind} -> ${vio}`;
    }
    let hasBlue = false;
    let hasViolet = false;
    let blueTok = '';
    let violetTok = '';
    HEX_COLOR_RE.lastIndex = 0;
    let hexMatch: RegExpExecArray | null;
    while ((hexMatch = HEX_COLOR_RE.exec(expr)) !== null) {
      const c = hexToOklch(hexMatch[0]);
      if (!c) continue;
      if (c.H >= 225 && c.H <= 280 && c.C >= 0.13) { hasBlue = true; blueTok = c.hex; }
      else if (c.H >= 285 && c.H <= 325 && c.C >= 0.14) { hasViolet = true; violetTok = c.hex; }
      if (hasBlue && hasViolet) return `${blueTok} -> ${violetTok}`;
    }
    OKLCH_FN_RE.lastIndex = 0;
    let okMatch: RegExpExecArray | null;
    while ((okMatch = OKLCH_FN_RE.exec(expr)) !== null) {
      const chroma = parseFloat(okMatch[2]);
      const hue = ((parseFloat(okMatch[3]) % 360) + 360) % 360;
      if (hue >= 225 && hue <= 280 && chroma >= 0.13) { hasBlue = true; blueTok = okMatch[0]; }
      else if (hue >= 285 && hue <= 325 && chroma >= 0.14) { hasViolet = true; violetTok = okMatch[0]; }
      if (hasBlue && hasViolet) return `${blueTok} -> ${violetTok}`;
    }
    HSL_FN_RE.lastIndex = 0;
    let hslMatch: RegExpExecArray | null;
    while ((hslMatch = HSL_FN_RE.exec(expr)) !== null) {
      const hue = ((parseFloat(hslMatch[1]) % 360) + 360) % 360;
      const sat = parseFloat(hslMatch[2]);
      if (sat < 40) continue;
      if (hue >= 215 && hue <= 250) { hasBlue = true; blueTok = hslMatch[0]; }
      else if (hue >= 255 && hue <= 300) { hasViolet = true; violetTok = hslMatch[0]; }
      if (hasBlue && hasViolet) return `${blueTok} -> ${violetTok}`;
    }
  }
  return null;
}

export function findPillTextCta(content: string, includeBadges = false): string | null {
  const htmlHit = content.match(HTML_PILL_BTN_RE);
  if (htmlHit) return htmlHit[0].slice(0, 96);
  CSS_RULE_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_RULE_BLOCK_RE.exec(content)) !== null) {
    const selector = match[1].trim();
    const body = match[2];
    const isBtn = BUTTON_SELECTOR_RE.test(selector) && !EXCLUDED_PILL_SELECTOR_RE.test(selector);
    const isBadgePill = includeBadges && BADGE_PILL_SELECTOR_RE.test(selector);
    if (!isBtn && !isBadgePill) continue;
    if (PILL_RADIUS_DECL_RE.test(body)) {
      return `${selector.slice(0, 48)} { border-radius pill }`;
    }
  }
  return null;
}

export function findKetchupMustardPalette(content: string): string | null {
  const scrubbed = content.replace(DIAGNOSTIC_COLOR_DECL_RE, '');
  const seen = new Set<string>();
  let hotRed: OklchColor | null = null;
  let hazardYellow: OklchColor | null = null;
  HEX_COLOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEX_COLOR_RE.exec(scrubbed)) !== null) {
    const raw = match[0].toLowerCase();
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (seen.size > MAX_UNIQUE_HEX_COLORS) break;
    const c = hexToOklch(raw);
    if (!c) continue;
    if (!hotRed && c.H >= 10 && c.H <= 34 && c.C >= 0.155 && c.L >= 0.42) hotRed = c;
    if (!hazardYellow && c.H >= 82 && c.H <= 108 && c.C >= 0.12 && c.L >= 0.70) hazardYellow = c;
    if (hotRed && hazardYellow) return `${hotRed.hex} + ${hazardYellow.hex}`;
  }
  return null;
}

export function findThanksgivingPalette(content: string): string | null {
  const scrubbed = content.replace(DIAGNOSTIC_COLOR_DECL_RE, '');
  const seen = new Set<string>();
  const warmEarth: OklchColor[] = [];
  const harvestOrange: OklchColor[] = [];
  HEX_COLOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEX_COLOR_RE.exec(scrubbed)) !== null) {
    const raw = match[0].toLowerCase();
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (seen.size > MAX_UNIQUE_HEX_COLORS) break;
    const c = hexToOklch(raw);
    if (!c) continue;
    if (c.H >= 42 && c.H <= 88 && c.C >= 0.014 && c.C <= 0.095) warmEarth.push(c);
    if (c.H >= 34 && c.H <= 72 && c.C >= 0.115 && c.L >= 0.42 && c.L <= 0.80) harvestOrange.push(c);
    if (warmEarth.length >= 3 && harvestOrange.length >= 1) return `${warmEarth[0].hex}/${warmEarth[1].hex} + ${harvestOrange[0].hex}`;
  }
  return null;
}

export function detectUiAndVisualSlop(
  code: string,
  options: { domain?: string; brief?: string } = {},
): AestheticViolation[] {
  const content = typeof code === 'string' ? code : '';
  if (!content.trim()) return [];
  const brief = String(options.brief ?? '').toLowerCase();
  const wantsPurple = /\b(purple|violet|indigo|lavender|lilac|synthwave|vaporwave|amethyst|plum)\b/.test(brief);
  const wantsTorus = /\b(torus\s*knot|donut|doughnut|torus)\b/.test(brief);
  const wantsKaleid = /\b(kaleid|kaleidoscope|rainbow|prism\s+tunnel)\b/.test(brief);
  const violations: AestheticViolation[] = [];

  if (!wantsPurple) {
    const grad = hasIndigoVioletGradient(content);
    if (grad) {
      violations.push({
        rule: 'ai-slop-indigo-violet-gradient',
        severity: 'warning',
        message: `Unrequested indigo/violet AI gradient detected (${grad})`,
      });
    }
    const lav = content.match(LAVENDER_SLOP_HEX_RE);
    if (lav && !grad) {
      violations.push({
        rule: 'ai-slop-lavender-accent',
        severity: 'warning',
        message: `Default AI lavender/indigo accent (${lav[0]}) used without brief request`,
      });
    }
  }

  const pill = findPillTextCta(content, true);
  if (pill) {
    violations.push({
      rule: 'ai-slop-pill-text-cta',
      severity: 'warning',
      message: `Full-pill border-radius used on button or status badge (${pill})`,
    });
  }

  const defaultFont = content.match(DEFAULT_UI_FONT_RE);
  if (defaultFont) {
    violations.push({
      rule: 'banned-default-ui-fonts',
      severity: 'warning',
      message: `Generic default UI font leads stack (${defaultFont[0].slice(0, 64)})`,
    });
  }

  if (CLAUDE_CREAM_RE.test(content) && CLAUDE_TERRACOTTA_RE.test(content) && /radial-gradient\s*\(/i.test(content)) {
    violations.push({
      rule: 'ai-slop-claude-cream-terracotta',
      severity: 'warning',
      message: 'Second-generation cream + terracotta + corner radial-gradient template detected',
    });
  }

  if (!wantsTorus && TORUS_KNOT_STARTER_RE.test(content)) {
    violations.push({
      rule: 'ai-slop-torus-knot-starter',
      severity: 'warning',
      message: 'Unrequested TorusKnot/primitive_torus_add starter-pack cliché detected',
    });
  }

  if (!wantsKaleid && HYDRA_KALEID_RAINBOW_RE.test(content)) {
    violations.push({
      rule: 'ai-slop-hydra-kaleid-rainbow',
      severity: 'warning',
      message: 'Unrequested Hydra osc().kaleid() rainbow starter-pack cliché detected',
    });
  }

  return violations;
}
