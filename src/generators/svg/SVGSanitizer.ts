import { answerCode } from '../../llm/ModelOutput.js';
export const ALLOWED_SVG_ELEMENTS: ReadonlySet<string> = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line',
  'polyline', 'polygon', 'text', 'tspan', 'textpath', 'title', 'desc', 'style',
  'lineargradient', 'radialgradient', 'stop', 'pattern', 'clippath', 'mask', 'filter',
  'feblend', 'fecolormatrix', 'fecomponenttransfer', 'fecomposite', 'feconvolvematrix',
  'fediffuselighting', 'fedisplacementmap', 'fedistantlight', 'fedropshadow', 'feflood',
  'fefunca', 'fefuncb', 'fefuncg', 'fefuncr', 'fegaussianblur', 'feimage', 'femerge',
  'femergenode', 'femorphology', 'feoffset', 'fepointlight', 'fespecularlighting',
  'fespotlight', 'fetile', 'feturbulence', 'marker', 'metadata', 'switch', 'view',
  'image', 'animate', 'animatetransform', 'animatemotion', 'set', 'mpath',
]);
const DROP_BLOCK_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'applet', 'canvas', 'audio', 'video']);
const SMIL_TAGS = new Set(['set', 'animate', 'animatetransform', 'animatemotion']);
export const PAINT_SERVER_ATTR_RE = /^(?:fill|stroke|filter|clip-path|mask|marker(?:-start|-mid|-end)?)$/i;
export const SAFE_RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_FRAGMENT_RE = /^#[A-Za-z_][\w.-]*$/;
const URL_CALL_RE = /\burl[\t\n\f\r ]*\(([^)]*)\)/gi;
const BASIC_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const isWs = (ch: string | undefined) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
const escapeXmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export interface XmlAttr { rawName: string; name: string; value: string; hasValue: boolean; }
export interface XmlTag { start: number; end: number; rawName: string; lowerName: string; isClose: boolean; isSelfClose: boolean; attrs: XmlAttr[]; }
export function decodeBasicEntities(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+);?|#([0-9]+);?|(amp|lt|gt|quot|apos|nbsp);?)/gi, (full, hex?: string, dec?: string, named?: string) => {
    const cp = hex !== undefined ? Number.parseInt(hex, 16) : dec !== undefined ? Number.parseInt(dec, 10) : Number.NaN;
    if (Number.isFinite(cp)) return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
    return named ? (BASIC_ENTITIES[named.toLowerCase()] ?? full) : full;
  });
}
function stripCssComments(raw: string): string {
  // eslint-disable-next-line no-control-regex
  let css = decodeBasicEntities(raw).replace(/[\u0000-\u001f]+/g, ' ');
  for (let pass = 0; pass < 4 && css.includes('/*'); pass += 1) css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return css;
}
export function hasExternalUrl(text: string): boolean {
  const decoded = decodeBasicEntities(text);
  URL_CALL_RE.lastIndex = 0;
  for (let m = URL_CALL_RE.exec(decoded); m !== null; m = URL_CALL_RE.exec(decoded)) {
    if (!SAFE_FRAGMENT_RE.test(m[1].trim().replace(/^["']|["']$/g, '').trim())) return true;
  }
  return false;
}
export function hasUnsafeStyleCss(rawCss: string): boolean {
  const css = stripCssComments(rawCss);
  return /[<>\\]/.test(css) || /@(?:import|charset)\b|\b(?:expression\s*\(|-moz-binding\s*:|behavior\s*:|(?:java|vb)script\s*:)/i.test(css) || hasExternalUrl(css);
}
export function sanitizeStyleCss(rawCss: string): string {
  const css = stripCssComments(rawCss).replace(/@(?:import|charset)\b[^;]*;?/gi, '').replace(/\\[0-9a-fA-F]{1,6}\s?|\\./g, '').replace(/[<>]/g, '')
    .replace(/[^;{}]*(?:\bexpression\s*\(|\b-moz-binding\s*:|\bbehavior\s*:|(?:java|vb)script\s*:)[^;{}]*/gi, '')
    .replace(URL_CALL_RE, (full, inner: string) => (SAFE_FRAGMENT_RE.test(inner.trim().replace(/^["']|["']$/g, '').trim()) ? full : 'none'))
    .replace(/;\s*;/g, ';').replace(/\{\s*;\s*/g, '{ ').replace(/\s+/g, ' ').trim().replace(/[^{};]+\{\s*\}/g, '').trim();
  return /[a-z0-9_-]+\s*:/i.test(css) ? css : '';
}
export function isUnsafeSmilAttrs(attrs: readonly XmlAttr[]): boolean {
  for (const attr of attrs) {
    const val = decodeBasicEntities(attr.value).trim();
    if (attr.name === 'attributename') {
      const target = val.toLowerCase();
      if (!target || target === 'href' || target === 'src' || target === 'style' || target.includes(':') || /^on[a-z]+$/.test(target)) return true;
    }
    if ((attr.name === 'from' || attr.name === 'to' || attr.name === 'by' || attr.name === 'values') && (/(?:java|vb)script:/i.test(val) || hasExternalUrl(val))) return true;
  }
  return false;
}
export function scanXmlTag(src: string, ltIdx: number): XmlTag | null {
  const len = src.length;
  let pos = ltIdx + 1;
  const isClose = src[pos] === '/';
  if (isClose) pos += 1;
  const nameStart = pos;
  while (pos < len && !isWs(src[pos]) && src[pos] !== '>' && src[pos] !== '/') pos += 1;
  if (pos === nameStart || pos >= len) return null;
  const rawName = src.slice(nameStart, pos);
  if (!/^[A-Za-z_][\w.:-]*$/.test(rawName)) return null;
  const attrs: XmlAttr[] = [];
  while (pos < len) {
    while (pos < len && isWs(src[pos])) pos += 1;
    if (pos >= len) return null;
    if (src[pos] === '>') return { start: ltIdx, end: pos + 1, rawName, lowerName: rawName.toLowerCase(), isClose, isSelfClose: false, attrs };
    if (src[pos] === '/') { if (src[pos + 1] === '>') return { start: ltIdx, end: pos + 2, rawName, lowerName: rawName.toLowerCase(), isClose, isSelfClose: true, attrs }; pos += 1; continue; }
    const aStart = pos;
    while (pos < len && !isWs(src[pos]) && src[pos] !== '=' && src[pos] !== '>' && src[pos] !== '/') pos += 1;
    if (pos === aStart) { pos += 1; continue; }
    const aRaw = src.slice(aStart, pos);
    while (pos < len && isWs(src[pos])) pos += 1;
    let value = '';
    const hasValue = src[pos] === '=';
    if (hasValue) {
      pos += 1;
      while (pos < len && isWs(src[pos])) pos += 1;
      const q = src[pos];
      if (q === '"' || q === "'") { const vStart = ++pos; while (pos < len && src[pos] !== q) pos += 1; value = src.slice(vStart, pos); if (src[pos] === q) pos += 1; }
      else { const vStart = pos; while (pos < len && !isWs(src[pos]) && src[pos] !== '>') pos += 1; value = src.slice(vStart, pos); }
    }
    if (!isClose) attrs.push({ rawName: aRaw, name: aRaw.toLowerCase(), value, hasValue });
  }
  return null;
}
export function salvageSVG(input: string): string {
  if (typeof input !== 'string' || input.length === 0) return '';
  const clean = answerCode(input, ['svg', 'xml', 'html']).trim();
  let start = -1;
  let depth = 0;
  for (let i = 0; i < clean.length; ) {
    const lt = clean.indexOf('<', i);
    if (lt === -1) break;
    if (clean.startsWith('<!--', lt)) { const end = clean.indexOf('-->', lt + 4); if (end === -1) break; i = end + 3; continue; }
    const tag = scanXmlTag(clean, lt);
    if (!tag) { i = lt + 1; continue; }
    i = tag.end;
    if (tag.lowerName !== 'svg') continue;
    if (tag.isClose) { if (depth > 0 && --depth === 0) return clean.slice(start, tag.end); }
    else if (tag.isSelfClose) { if (depth === 0) return clean.slice(tag.start, tag.end); }
    else { if (depth === 0) start = tag.start; depth += 1; }
  }
  return clean;
}
function serializeAttrs(tag: XmlTag): string | null {
  const parts: string[] = [];
  let hasSafeImageHref = false;
  for (const attr of tag.attrs) {
    if (/["'<=]|[^\x21-\x7e]/.test(attr.name) || /(?:^|:)on[a-z]+$/i.test(attr.name) || attr.name === 'ev:event') continue;
    if (attr.name.startsWith('xmlns:') && (attr.name !== 'xmlns:xlink' || decodeBasicEntities(attr.value).trim() !== 'http://www.w3.org/1999/xlink')) continue;
    if (attr.name === 'href' || attr.name.endsWith(':href') || attr.name === 'src') {
      if (attr.name !== 'href' && attr.name !== 'xlink:href' && attr.name !== 'src') continue;
      const val = decodeBasicEntities(attr.value).trim();
      const ok = tag.lowerName === 'image' ? SAFE_RASTER_DATA_URL_RE.test(val) : (SAFE_FRAGMENT_RE.test(val) || SAFE_RASTER_DATA_URL_RE.test(val));
      if (!ok) continue;
      if (tag.lowerName === 'image') hasSafeImageHref = true;
      parts.push(`${attr.rawName}="${val.replace(/"/g, '&quot;')}"`);
      continue;
    }
    if (attr.name === 'style') {
      const safe = sanitizeStyleCss(attr.value);
      if (safe) parts.push(`style="${safe.replace(/"/g, "'")}"`);
      continue;
    }
    let val = attr.value;
    if (PAINT_SERVER_ATTR_RE.test(attr.name) && hasExternalUrl(val)) {
      val = decodeBasicEntities(val).replace(URL_CALL_RE, (full, inner: string) =>
        SAFE_FRAGMENT_RE.test(inner.trim().replace(/^["']|["']$/g, '').trim()) ? full : 'none');
    }
    parts.push(attr.hasValue ? `${attr.rawName}="${val.replace(/"/g, '&quot;')}"` : attr.rawName);
  }
  return tag.lowerName === 'image' && !hasSafeImageHref ? null : (parts.length > 0 ? ` ${parts.join(' ')}` : '');
}
function ensureRootAttributes(svg: string): string {
  if (!/^<svg\b/i.test(svg)) return svg;
  return svg.replace(/^<svg\b([^>]*)>/i, (_match, attrs: string) => {
    let next = /\bxmlns\s*=\s*["'][^"']*["']/i.test(attrs)
      ? attrs.replace(/\bxmlns\s*=\s*["'][^"']*["']/i, 'xmlns="http://www.w3.org/2000/svg"')
      : `${attrs} xmlns="http://www.w3.org/2000/svg"`;
    if (!/\bviewBox\s*=/i.test(next)) {
      const w = Number(attrs.match(/\bwidth\s*=\s*["']?([0-9.]+)/i)?.[1]);
      const h = Number(attrs.match(/\bheight\s*=\s*["']?([0-9.]+)/i)?.[1]);
      const vb = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? `0 0 ${Number(w.toFixed(3))} ${Number(h.toFixed(3))}` : '0 0 1024 1024';
      next += ` viewBox="${vb}"`;
    }
    return `<svg${next}>`;
  });
}
export function sanitizeSVG(input: string): string {
  const src = salvageSVG(input).replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, '').replace(/^\s*<!DOCTYPE[^>]*>\s*/i, '');
  const out: string[] = [];
  let dropTag: string | null = null;
  let dropDepth = 0;
  for (let i = 0; i < src.length; ) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { if (!dropTag) out.push(src.slice(i)); break; }
    if (!dropTag && lt > i) out.push(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const end = src.indexOf('-->', lt + 4); i = end === -1 ? src.length : end + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const end = src.indexOf(']]>', lt + 9); i = end === -1 ? src.length : end + 3; continue; }
    if (src.startsWith('<?', lt) || src[lt + 1] === '!') { const end = src.indexOf('>', lt + 2); i = end === -1 ? src.length : end + 1; continue; }
    const tag = scanXmlTag(src, lt);
    if (!tag) { i = lt + 1; continue; }
    i = tag.end;
    if (dropTag) {
      if (tag.lowerName === dropTag) {
        if (tag.isClose) { if (--dropDepth === 0) dropTag = null; } else if (!tag.isSelfClose) dropDepth += 1;
      }
      continue;
    }
    if (tag.isClose) { if (ALLOWED_SVG_ELEMENTS.has(tag.lowerName)) out.push(`</${tag.rawName}>`); continue; }
    if (DROP_BLOCK_TAGS.has(tag.lowerName)) { if (!tag.isSelfClose) { dropTag = tag.lowerName; dropDepth = 1; } continue; }
    if (!ALLOWED_SVG_ELEMENTS.has(tag.lowerName)) continue;
    if (tag.lowerName === 'style' || tag.lowerName === 'title' || tag.lowerName === 'desc') {
      if (tag.isSelfClose) continue;
      const closeRe = new RegExp(`</${tag.lowerName}\\s*>`, 'gi');
      closeRe.lastIndex = tag.end;
      const closeMatch = closeRe.exec(src);
      const closeIdx = closeMatch ? closeMatch.index : -1;
      const closeEnd = closeMatch ? closeMatch.index + closeMatch[0].length : -1;
      const body = src.slice(tag.end, closeIdx === -1 ? src.length : closeIdx);
      i = closeEnd === -1 ? src.length : closeEnd;
      if (tag.lowerName === 'style') {
        const safeCss = sanitizeStyleCss(body);
        const typeAttr = tag.attrs.find((a) => a.name === 'type' && /^[a-z0-9/+-]+$/i.test(a.value));
        if (safeCss) out.push(`<${tag.rawName}${typeAttr ? ` type="${typeAttr.value}"` : ''}>${safeCss}</${tag.rawName}>`);
      } else if (!body.includes('<')) {
        out.push(`<${tag.rawName}>${escapeXmlText(body)}</${tag.rawName}>`);
      }
      continue;
    }
    if (SMIL_TAGS.has(tag.lowerName) && isUnsafeSmilAttrs(tag.attrs)) continue;
    const attrs = serializeAttrs(tag);
    if (attrs !== null) out.push(`<${tag.rawName}${attrs}${tag.isSelfClose ? '/>' : '>'}`);
  }
  const joined = ensureRootAttributes(out.join('').trim());
  // Preserve inter-tag whitespace inside <text> and <tspan> elements
  const parts: string[] = [];
  let textDepth = 0;
  let pos = 0;
  while (pos < joined.length) {
    const lt = joined.indexOf('<', pos);
    if (lt === -1) { parts.push(textDepth > 0 ? joined.slice(pos) : joined.slice(pos)); break; }
    const between = joined.slice(pos, lt);
    parts.push(textDepth === 0 && /^\s+$/.test(between) && pos > 0 ? '' : between);
    const gt = joined.indexOf('>', lt);
    if (gt === -1) { parts.push(joined.slice(lt)); break; }
    const tagStr = joined.slice(lt, gt + 1);
    if (/^<(?:text|tspan)\b/i.test(tagStr) && !/\/>$/.test(tagStr)) textDepth += 1;
    else if (/^<\/(?:text|tspan)\s*>/i.test(tagStr) && textDepth > 0) textDepth -= 1;
    parts.push(tagStr);
    pos = gt + 1;
  }
  return parts.join('').trim();
}
