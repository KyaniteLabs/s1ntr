import { ALLOWED_SVG_ELEMENTS, PAINT_SERVER_ATTR_RE, SAFE_RASTER_DATA_URL_RE, decodeBasicEntities, hasExternalUrl, hasUnsafeStyleCss, isUnsafeSmilAttrs, salvageSVG, sanitizeSVG, scanXmlTag, } from './SVGSanitizer.js';
import { SVG_MODE_PROFILES, type SVGMode } from './SVGModeProfiles.js';
export interface SVGValidationOptions { mode?: SVGMode; hostTokens?: readonly string[]; }
export interface SVGValidationResult { valid: boolean; error?: string; sanitized?: string; }
const VISIBLE_ELEMENT_RE = /<(path|rect|circle|ellipse|line|polyline|polygon|text)\b/i;
const CONNECTOR_RE = /<(line|polyline)\b|<path\b[^>]*\bmarker-end\s*=|<path\b[^>]*\bd\s*=\s*["'][^"']*[ML][^"']*/i;
const SMIL_SVG_TAGS = new Set(['set', 'animate', 'animatetransform', 'animatemotion']);
const SAFE_FRAGMENT_RE = /^#[A-Za-z_][\w.-]*$/;
const HOST_COLOR_RE = /^(?:none|transparent|currentcolor|inherit|url\(#[^)]+\)|var\(\s*--[a-z0-9_-]+(?:\s*,\s*[^)]+)?\))$/i;
function parseViewBox(svg: string): [number, number, number, number] | null {
  const m = svg.match(/\bviewBox\s*=\s*["']\s*([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s*["']/i);
  if (!m) return null;
  const values = m.slice(1).map(Number);
  return values.every(Number.isFinite) ? values as [number, number, number, number] : null;
}
function pathDataValues(svg: string): string[] {
  return [...svg.matchAll(/<path\b[^>]*\bd\s*=\s*["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]);
}
function countColors(svg: string): number {
  const colors = new Set<string>();
  const add = (raw: string) => {
    const c = raw.trim().toLowerCase();
    if (!c || c === 'none' || c === 'transparent' || c === 'currentcolor' || c.startsWith('url(')) return;
    colors.add(c);
  };
  for (const m of svg.matchAll(/\b(?:fill|stroke|stop-color)\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  for (const s of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const c of s[1].matchAll(/(?:fill|stroke|stop-color|color)\s*:\s*([^;}\n]+)/gi)) add(c[1]);
  }
  return colors.size;
}
function hostEmbedError(svg: string, hostTokens: readonly string[] = []): string | null {
  const root = svg.match(/^<svg\b[^>]*>/i)?.[0] ?? '';
  if (!/\baria-hidden\s*=\s*["']true["']/i.test(root) && !/\brole\s*=\s*["']img["']/i.test(root)) { return 'embed SVG root must be aria-hidden="true" or role="img"'; }
  if (/\s(?:width|height)\s*=/i.test(root)) return 'embed SVG root must not set width or height; size it through the viewBox';
  if (/<(?:animate|animateTransform|animateMotion|set)\b/i.test(svg)) return 'embed SVG must be static; the host page owns motion';
  const values = [
    ...[...svg.matchAll(/\s(?:fill|stroke|stop-color)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]),
    ...[...svg.matchAll(/(?:^|[;"'\s])(?:fill|stroke|stop-color)\s*:\s*([^;"']+)/gi)].map((m) => m[1]),
  ];
  if (hostTokens.length) {
    const allowed = new Set(hostTokens);
    const off = values.map((v) => v.trim()).find((v) => {
      if (/^(?:none|transparent|url\(#[^)]+\))$/i.test(v)) return false;
      const token = v.match(/^var\(\s*--([a-z0-9_-]+)\s*(?:,[^)]*)?\)$/i)?.[1];
      return token === undefined || !allowed.has(token);
    });
    return off === undefined ? null : `embed SVG color "${off}" is not one of the host tokens: ${hostTokens.map((t) => `var(--${t})`).join(', ')}`;
  }
  const bare = values.map((v) => v.trim()).find((v) => !HOST_COLOR_RE.test(v));
  return bare === undefined ? null : `embed SVG color "${bare}" must use a host token var(--name) or currentColor`;
}
function hasUnsafeRawContent(raw: string): boolean {
  let svgDepth = 0;
  let seenRoot = false;
  for (let i = 0; i < raw.length; ) {
    const lt = raw.indexOf('<', i);
    if (lt === -1) break;
    if (raw.startsWith('<!--', lt)) { const end = raw.indexOf('-->', lt + 4); if (end === -1) return true; i = end + 3; continue; }
    if (raw.startsWith('<![CDATA[', lt)) return true;
    const tag = scanXmlTag(raw, lt);
    if (!tag) {
      const tail = raw.slice(lt);
      if (/<(?:[a-z_][\w.-]*:)?(?:script|foreignobject|iframe|object|embed|applet)\b|[\s/"'](?:[a-z_][\w.-]*:)?on[a-z]+\s*=|\b(?:href|src|style)\s*=/i.test(tail)) return true;
      break;
    }
    i = tag.end;
    if (!ALLOWED_SVG_ELEMENTS.has(tag.lowerName)) return true;
    if (tag.lowerName === 'svg') {
      if (tag.isClose) { if (svgDepth === 0) return true; svgDepth -= 1; }
      else { if (svgDepth === 0 && seenRoot) return true; seenRoot = true; if (!tag.isSelfClose) svgDepth += 1; }
    } else if (svgDepth === 0) return true;
    if (tag.isClose) continue;
    for (const attr of tag.attrs) {
      if (/["'<=]|[^\x21-\x7e]/.test(attr.name) || /(?:^|:)on[a-z]+$/i.test(attr.name) || attr.name === 'ev:event') return true;
      if (attr.name.startsWith('xmlns:') && (attr.name !== 'xmlns:xlink' || decodeBasicEntities(attr.value).trim() !== 'http://www.w3.org/1999/xlink')) return true;
      if (attr.name === 'href' || attr.name.endsWith(':href') || attr.name === 'src') {
        if (attr.name !== 'href' && attr.name !== 'xlink:href' && attr.name !== 'src') return true;
        const val = decodeBasicEntities(attr.value).trim();
        if (!SAFE_FRAGMENT_RE.test(val) && !SAFE_RASTER_DATA_URL_RE.test(val)) return true;
      }
      if (attr.name === 'style' && hasUnsafeStyleCss(attr.value)) return true;
      if (PAINT_SERVER_ATTR_RE.test(attr.name) && hasExternalUrl(attr.value)) return true;
    }
    if (tag.lowerName === 'image') {
      const hrefAttr = tag.attrs.find((a) => a.name === 'href' || a.name === 'xlink:href');
      if (!hrefAttr || !SAFE_RASTER_DATA_URL_RE.test(decodeBasicEntities(hrefAttr.value).trim())) return true;
    }
    if (SMIL_SVG_TAGS.has(tag.lowerName) && isUnsafeSmilAttrs(tag.attrs)) return true;
    if (tag.lowerName === 'style' && !tag.isSelfClose) {
      const closeRe = /<\/style\s*>/gi;
      closeRe.lastIndex = tag.end;
      const closeMatch = closeRe.exec(raw);
      const closeIdx = closeMatch ? closeMatch.index : -1;
      if (hasUnsafeStyleCss(raw.slice(tag.end, closeIdx === -1 ? raw.length : closeIdx))) return true;
      i = closeMatch ? closeMatch.index + closeMatch[0].length : raw.length;
    }
  }
  return false;
}
function rawRootHasExplicitDimensions(raw: string): boolean {
  const root = /<svg\b[^>]*>/i.exec(raw)?.[0] ?? '';
  if (!root) return false;
  if (parseViewBox(root) !== null) return true;
  const w = Number(root.match(/\bwidth\s*=\s*["']?([0-9.]+)/i)?.[1]);
  const h = Number(root.match(/\bheight\s*=\s*["']?([0-9.]+)/i)?.[1]);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
}
function hasInvalidAttrNumericToken(svg: string): boolean {
  for (let i = 0; i < svg.length; ) {
    const lt = svg.indexOf('<', i);
    if (lt === -1) break;
    const tag = scanXmlTag(svg, lt);
    if (!tag) { i = lt + 1; continue; }
    i = tag.end;
    if (tag.isClose) continue;
    for (const attr of tag.attrs) {
      if (attr.hasValue && /\b(?:NaN|Infinity|undefined|null)\b/i.test(attr.value)) return true;
    }
  }
  return false;
}
export function validateSVG(input: string, options: SVGValidationOptions = {}): SVGValidationResult {
  const raw = input.trim();
  const rawXmlns = /<svg\b[^>]*\bxmlns\s*=\s*["']([^"']+)["']/i.exec(raw);
  if (rawXmlns && rawXmlns[1].trim() !== 'http://www.w3.org/2000/svg') return { valid: false, error: `SVG uses non-standard xmlns "${rawXmlns[1]}"` };
  if (/(<([a-z][a-z0-9-]*)\b[^<>]*>\s*)\1{24,}/i.test(raw)) return { valid: false, error: 'SVG contains degenerate repeated tag loop' };
  if (/<circle\b(?![^<>]*\bcx\s*=)[^<>]*\bx\s*=|<circle\b(?![^<>]*\bcy\s*=)[^<>]*\by\s*=|<circle\b(?![^<>]*\br\s*=)[^<>]*\bradius\s*=/i.test(raw)) return { valid: false, error: 'SVG <circle> must use cx, cy, and r attributes' };
  if (/<feComposite\b[^>]*\boperator\s*=\s*["']sum["']/i.test(raw)) return { valid: false, error: 'SVG <feComposite> operator="sum" is invalid' };
  const salvaged = salvageSVG(input);
  if (hasUnsafeRawContent(salvaged)) return { valid: false, error: 'SVG contains unsafe content that must not be accepted silently' };
  const hasExplicitDims = rawRootHasExplicitDimensions(salvaged);
  const sanitized = sanitizeSVG(salvaged);
  if (!/^<svg\b/i.test(sanitized) || !/<\/svg>$/i.test(sanitized)) return { valid: false, error: 'SVG output must be a raw <svg> document', sanitized };
  if (hasInvalidAttrNumericToken(sanitized)) return { valid: false, error: 'SVG contains invalid numeric tokens', sanitized };
  if (!VISIBLE_ELEMENT_RE.test(sanitized)) return { valid: false, error: 'SVG must contain visible vector geometry', sanitized };
  const mode = options.mode;
  if (mode && SVG_MODE_PROFILES[mode].requireSquareViewBox && !hasExplicitDims) return { valid: false, error: 'SVG must include a valid viewBox', sanitized };
  const viewBox = parseViewBox(sanitized);
  if (!viewBox) return { valid: false, error: 'SVG must include a valid viewBox', sanitized };
  if (viewBox[2] <= 0 || viewBox[3] <= 0) return { valid: false, error: 'SVG viewBox dimensions must be positive', sanitized };
  if (!mode) return { valid: true, sanitized };
  const profile = SVG_MODE_PROFILES[mode];
  if (profile.requireSquareViewBox && Math.abs(viewBox[2] - viewBox[3]) > 0.001) return { valid: false, error: `${mode} SVG must use a square viewBox`, sanitized };
  if (!profile.allowText && /<text\b/i.test(sanitized)) return { valid: false, error: `${mode} SVG must not use text elements`, sanitized };
  if (!profile.allowGradients && /<(linearGradient|radialGradient|pattern|mask)\b|url\(#/i.test(sanitized)) return { valid: false, error: `${mode} SVG must not use gradients, patterns, masks, or paint servers`, sanitized };
  if (!profile.allowFilters && /<filter\b|\bfilter\s*=\s*["']url\(/i.test(sanitized)) return { valid: false, error: `${mode} SVG must not use filters`, sanitized };
  if (profile.requireText && !/<text\b/i.test(sanitized)) return { valid: false, error: `${mode} SVG must include readable text labels`, sanitized };
  if (profile.requireConnector && !CONNECTOR_RE.test(sanitized)) return { valid: false, error: `${mode} SVG must include connector lines or arrows`, sanitized };
  if (profile.requireClosedPaths && pathDataValues(sanitized).some((d) => !/[zZ]\s*$/.test(d.trim()))) return { valid: false, error: `${mode} SVG cutfile paths must be closed paths`, sanitized };
  if (profile.requireHostEmbed) { const error = hostEmbedError(sanitized, options.hostTokens); if (error) return { valid: false, error, sanitized }; }
  if (profile.maxColorCount !== undefined && countColors(sanitized) > profile.maxColorCount) return { valid: false, error: `${mode} SVG uses too many distinct colors`, sanitized };
  return { valid: true, sanitized };
}
