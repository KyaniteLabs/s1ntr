import { createHash } from 'node:crypto';
import { decodeHtmlMarkupEntities, findDangerousMarkup, validatorLruGet, validatorLruSet, walkMarkup, } from '../core/validators/types.js';
import { resolveMediumName } from '../types/mediumNames.js';
const PREPRESS_CACHE_MAX_ENTRIES = 256;
const PREPRESS_CACHE_MAX_BYTES = 256 * 1024;
const svgSafetyCache = new Map<string, string[]>();
const svgTextLayersCache = new Map<string, string[]>();
const bladeRadiusCache = new Map<string, BladeRadiusVerdict>();
const prepressPacketCache = new Map<string, PrintCertificationPacket>();
const qaBatteryCache = new Map<string, QaBatteryVerdict>();
const certifiedEditionCache = new Map<string, CertifiedStickerEdition>();
function cloneBladeRadiusVerdict(v: BladeRadiusVerdict): BladeRadiusVerdict { return { approved: v.approved, minRadiusMm: v.minRadiusMm, violations: [...v.violations], }; }
function clonePrintCertificationPacket(p: PrintCertificationPacket): PrintCertificationPacket { return { ...p, errors: [...p.errors], }; }
function cloneStickerIpVerdict(v: StickerIpVerdict): StickerIpVerdict { return { ...v }; }
function cloneQaBatteryVerdict(q: QaBatteryVerdict): QaBatteryVerdict {
  return {
    approved: q.approved,
    score: q.score,
    passScore: q.passScore,
    battery1Programmatic: { approved: q.battery1Programmatic.approved, errors: [...q.battery1Programmatic.errors], },
    battery2IpScreen: { ...q.battery2IpScreen },
    battery3Vision: { approved: q.battery3Vision.approved, score: q.battery3Vision.score, reasons: [...q.battery3Vision.reasons], },
  };
}
function cloneCertifiedStickerEdition(e: CertifiedStickerEdition): CertifiedStickerEdition {
  return {
    ...e,
    seedIds: [...e.seedIds],
    finishOptions: [...e.finishOptions],
    ...(e.audioSpec ? { audioSpec: { bpm: e.audioSpec.bpm, rootHz: e.audioSpec.rootHz, pattern: [...e.audioSpec.pattern], }, } : {}),
    cert: clonePrintCertificationPacket(e.cert),
    ipVerdict: cloneStickerIpVerdict(e.ipVerdict),
    ...(e.qa ? { qa: cloneQaBatteryVerdict(e.qa) } : {}),
  };
}
function lp(value: string | undefined): string {
  return value === undefined ? 'U' : `S${value.length}:${value}`;
}
function editionPrepressKey(edition: StickerEditionInput): string | null {
  const srcLen = edition.sourceCode.length;
  const svgLen = edition.previewSvg?.length ?? 0;
  if (srcLen + svgLen > PREPRESS_CACHE_MAX_BYTES) return null;
  const p = edition.physics;
  const pe = p.pageErrors;
  const peKey = pe && pe.length > 0 ? `${pe.length}:${pe.join('\x01')}` : '0';
  return `${lp(edition.sku)}${lp(edition.slug)}${p.width}x${p.height}:${p.dpi ?? ''}:${p.activeRatio}:${p.borderInkRatio}:${p.bleedMm ?? ''}:${peKey.length}:${peKey}:${srcLen}:${edition.sourceCode}:${svgLen}:${edition.previewSvg ?? ''}`;
}
function editionFullKey(edition: StickerEditionInput): string | null {
  const prepressKey = editionPrepressKey(edition);
  if (prepressKey === null) return null;
  const a = edition.audioSpec;
  const aKey = a ? `${a.bpm},${a.rootHz},${a.pattern.join(',')}` : 'U';
  const f = edition.finishOptions;
  const fKey = f ? f.join('\x01') : 'U';
  const sKey = edition.seedIds.join('\x01');
  return `${prepressKey}|${lp(edition.title)}${lp(edition.titleEs)}${lp(edition.medium)}${lp(edition.slogan)}${lp(edition.originModel)}${lp(edition.prompt)}${lp(sKey)}${lp(fKey)}${lp(aKey)}`;
}
export interface StickerIpInput { title: string; slogan?: string; prompt?: string; textLayers?: readonly string[]; }
export interface StickerIpVerdict { approved: boolean; matchedTerm?: string; reason?: string; }
export type OfferTierId = 'single-3in' | 'pack-3' | 'pack-5' | 'pack-10' | 'commission-x402';
export interface OfferEconomicsInput {
  tierId: OfferTierId | string;
  quantity: number;
  unitPriceCents: number;
  podBaseCostCents: number;
  shippingCostCents: number;
  buyerShippingCents: number;
  minContributionMargin?: number;
  computeCreditCents?: number;
  requireBuyerShippingForSingle?: boolean;
}
export interface OfferEconomicsVerdict {
  approved: boolean;
  tierId: string;
  grossRevenueCents: number;
  stripeFeeCents: number;
  totalCostCents: number;
  contributionCents: number;
  contributionMargin: number;
  minRequiredMargin: number;
  reasons: string[];
}
export interface PrepressPhysics { width: number; height: number; dpi?: number; activeRatio: number; borderInkRatio: number; pageErrors?: readonly string[]; bleedMm?: number; }
export interface StickerEditionInput {
  sku: string;
  slug: string;
  title: string;
  titleEs: string;
  medium: string;
  slogan?: string;
  prompt: string;
  sourceCode: string;
  previewSvg: string;
  seedIds: readonly string[];
  originModel: string;
  finishOptions?: readonly VinylFinish[];
  physics: PrepressPhysics;
  audioSpec?: { bpm: number; rootHz: number; pattern: readonly number[]; };
}
export type VinylFinish = 'holographic' | 'matte' | 'clear' | 'gloss';
export interface PrintCertificationPacket {
  schemaVersion: 'k1ln.prepress-cert/1.0';
  sku: string;
  approved: boolean;
  bleedMm: number;
  safeAreaMm: number;
  dpi: number;
  cutLineMinRadiusMm: number;
  bladeVerdictScope?: 'generated_cut_contour';
  cutContourSvg: string;
  whiteUnderbaseSvg: string;
  sourceSha256: string;
  cutContourSha256: string;
  whiteUnderbaseSha256: string;
  packetSha256: string;
  errors: string[];
}
export interface CertifiedStickerEdition {
  sku: string;
  slug: string;
  title: string;
  titleEs: string;
  medium: string;
  prompt: string;
  sourceCode: string;
  previewSvg: string;
  seedIds: string[];
  originModel: string;
  finishOptions: VinylFinish[];
  singlePriceCents: number;
  playHash?: string;
  audioSpec?: { bpm: number; rootHz: number; pattern: number[]; };
  cert: PrintCertificationPacket;
  ipVerdict: StickerIpVerdict;
  qa?: QaBatteryVerdict;
}
const IP_BLOCKLIST: readonly string[] = [
  'factory must grow',
  'factorio',
  'nintendo',
  'pokemon',
  'pikachu',
  'mario',
  'zelda',
  'disney',
  'marvel',
  'avengers',
  'star wars',
  'warhammer',
  'pixar',
  'coca-cola',
  'coca cola',
  'nike',
  'playstation',
  'xbox',
  'minecraft',
  'fortnite',
  'lego',
  'hello kitty',
  'sanrio',
  'studio ghibli',
  'totoro',
];
export const STANDARD_OFFER_TIERS: Readonly<Record<OfferTierId, OfferEconomicsInput>> = {
  'single-3in': {
    tierId: 'single-3in',
    quantity: 1,
    unitPriceCents: 500,
    podBaseCostCents: 220,
    shippingCostCents: 399,
    buyerShippingCents: 399,
    minContributionMargin: 0.22,
    requireBuyerShippingForSingle: true,
  },
  'pack-3': { tierId: 'pack-3', quantity: 3, unitPriceCents: 1600, podBaseCostCents: 540, shippingCostCents: 399, buyerShippingCents: 399, minContributionMargin: 0.40, },
  'pack-5': { tierId: 'pack-5', quantity: 5, unitPriceCents: 2400, podBaseCostCents: 700, shippingCostCents: 450, buyerShippingCents: 0, minContributionMargin: 0.40, },
  'pack-10': { tierId: 'pack-10', quantity: 10, unitPriceCents: 3900, podBaseCostCents: 1150, shippingCostCents: 490, buyerShippingCents: 0, minContributionMargin: 0.40, },
  'commission-x402': {
    tierId: 'commission-x402',
    quantity: 3,
    unitPriceCents: 1900,
    podBaseCostCents: 550,
    shippingCostCents: 420,
    buyerShippingCents: 420,
    computeCreditCents: 50,
    minContributionMargin: 0.40,
  },
};
function sha256Hex(value: string): string { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function normalizeText(value: string): string {
  return value .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
export function screenStickerIpSafety(input: StickerIpInput): StickerIpVerdict {
  const haystack = normalizeText([input.title, input.slogan ?? '', input.prompt ?? '', ...(input.textLayers ?? [])].join(' '),);
  for (const rawTerm of IP_BLOCKLIST) {
    const term = normalizeText(rawTerm);
    if (!term) continue;
    const padded = ` ${haystack} `;
    if (padded.includes(` ${term} `)) {
      return {
        approved: false,
        matchedTerm: rawTerm,
        reason: `Quarantined by IP/trademark pre-mint screen: matched "${rawTerm}"`,
      };
    }
  }
  return { approved: true };
}
export function evaluateOfferEconomics(offer: OfferEconomicsInput): OfferEconomicsVerdict {
  const reasons: string[] = [];
  const numericChecks: Array<[string, number, boolean]> = [
    ['quantity', offer.quantity, offer.quantity > 0],
    ['unitPriceCents', offer.unitPriceCents, offer.unitPriceCents >= 0],
    ['podBaseCostCents', offer.podBaseCostCents, offer.podBaseCostCents >= 0],
    ['shippingCostCents', offer.shippingCostCents, offer.shippingCostCents >= 0],
    ['buyerShippingCents', offer.buyerShippingCents, offer.buyerShippingCents >= 0],
  ];
  if (offer.computeCreditCents !== undefined) {
    numericChecks.push(['computeCreditCents', offer.computeCreditCents, offer.computeCreditCents >= 0]);
  }
  if (offer.minContributionMargin !== undefined) {
    numericChecks.push(['minContributionMargin', offer.minContributionMargin, offer.minContributionMargin >= 0 && offer.minContributionMargin <= 1]);
  }
  for (const [name, value, validRange] of numericChecks) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !validRange) {
      reasons.push(`invalid_numeric_input:${name}`);
    }
  }
  if (reasons.length > 0) {
    return {
      approved: false,
      tierId: offer.tierId,
      grossRevenueCents: 0,
      stripeFeeCents: 0,
      totalCostCents: 0,
      contributionCents: 0,
      contributionMargin: -1,
      minRequiredMargin: offer.quantity === 1 ? 0.22 : 0.40,
      reasons,
    };
  }
  const grossRevenueCents = Math.max(0, Math.round(offer.unitPriceCents + offer.buyerShippingCents));
  const stripeFeeCents = Math.round(grossRevenueCents * 0.029) + 30;
  const computeCostCents = Math.round(offer.computeCreditCents ?? 0);
  const totalCostCents = Math.round(offer.podBaseCostCents + offer.shippingCostCents + stripeFeeCents + computeCostCents);
  const contributionCents = grossRevenueCents - totalCostCents;
  const contributionMargin = grossRevenueCents > 0 ? Math.round((contributionCents / grossRevenueCents) * 10000) / 10000 : -1;
  const isSingle = offer.quantity === 1;
  const minRequiredMargin = offer.minContributionMargin ?? (isSingle ? 0.22 : 0.40);
  if (offer.requireBuyerShippingForSingle !== false && isSingle && offer.buyerShippingCents < offer.shippingCostCents) { reasons.push('single_sticker_requires_buyer_shipping'); }
  if (contributionCents <= 0) {
    reasons.push(`negative_contribution:${contributionCents}c`);
  }
  if (contributionMargin < minRequiredMargin) {
    reasons.push(`margin_below_floor:${(contributionMargin * 100).toFixed(1)}%<${(minRequiredMargin * 100).toFixed(1)}%`);
  }
  return { approved: reasons.length === 0, tierId: offer.tierId, grossRevenueCents, stripeFeeCents, totalCostCents, contributionCents, contributionMargin, minRequiredMargin, reasons, };
}
interface SvgBounds { minX: number; minY: number; maxX: number; maxY: number; vbX: number; vbY: number; vbW: number; vbH: number; }
const IGNORED_SVG_CONTAINERS = new Set(['defs', 'mask', 'clippath', 'pattern', 'symbol']);
const FORBIDDEN_SVG_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'link', 'meta', 'base']);
const VISIBLE_SVG_GEOMETRY = new Set(['rect', 'circle', 'polygon', 'polyline', 'ellipse', 'path', 'line', 'text', 'use']);
function stripCssComments(css: string): string {
  let prev = css;
  let next = prev.replace(/\/\*[\s\S]*?\*\//g, '');
  while (next !== prev) {
    prev = next;
    next = prev.replace(/\/\*[\s\S]*?\*\//g, '');
  }
  return next;
}
function checkCssSafety(rawCss: string, reasons: Set<string>): void {
  const css = stripCssComments(decodeHtmlMarkupEntities(rawCss).text);
  if (/@import\b/i.test(css)) reasons.add('external_reference');
  if (/(?:^|[\s:(,'"])data\s*:/i.test(css) || /(?:^|[\s:(,'"])javascript\s*:/i.test(css)) {
    reasons.add('unsafe_url_scheme');
  }
  for (const m of css.matchAll(/url\s*\(([^)]*)\)/gi)) {
    const inner = (m[1] ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
    if (!inner || /^#[A-Za-z0-9_.:-]+$/.test(inner)) continue;
    if (/^(?:data|javascript):/i.test(inner)) reasons.add('unsafe_url_scheme');
    else reasons.add('external_reference');
  }
}
function attrValue(attrs: readonly { name: string; value: string }[], name: string): string | undefined { return attrs.find((a) => a.name === name)?.value; }
function parseFiniteAttr(attrs: readonly { name: string; value: string }[], name: string, fallback = 0): number {
  const raw = attrValue(attrs, name);
  if (raw === undefined) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function parseViewBox(svgAttrs: readonly { name: string; value: string }[], fallbackSize: number): { vbX: number; vbY: number; vbW: number; vbH: number } {
  const vb = attrValue(svgAttrs, 'viewbox');
  if (vb) {
    const nums = vb.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) { return { vbX: nums[0], vbY: nums[1], vbW: nums[2], vbH: nums[3] }; }
  }
  const w = parseFiniteAttr(svgAttrs, 'width', fallbackSize);
  const h = parseFiniteAttr(svgAttrs, 'height', fallbackSize);
  return { vbX: 0, vbY: 0, vbW: w > 0 ? w : fallbackSize, vbH: h > 0 ? h : fallbackSize };
}
function parseTransformScale(attrs: readonly { name: string; value: string }[]): number {
  const tf = attrValue(attrs, 'transform');
  if (!tf) return 1;
  let scale = 1;
  for (const m of tf.matchAll(/scale\(\s*([-+]?[\d.]+)(?:[\s,]+([-+]?[\d.]+))?\s*\)/gi)) {
    const sx = Math.abs(Number(m[1]));
    const sy = m[2] !== undefined ? Math.abs(Number(m[2])) : sx;
    if (Number.isFinite(sx) && Number.isFinite(sy) && sx > 0 && sy > 0) { scale *= Math.min(sx, sy); }
  }
  return scale;
}
function stripSvgComments(svg: string): string {
  return svg.replace(/<!--[\s\S]*?-->/g, '');
}
export function validateStickerSvgSafety(svg: string): string[] {
  const isStr = typeof svg === 'string';
  const raw = isStr ? svg : '';
  const canCache = isStr && raw.length <= PREPRESS_CACHE_MAX_BYTES;
  if (canCache) {
    const cached = validatorLruGet(svgSafetyCache, raw);
    if (cached !== undefined) return [...cached];
  }
  const reasons = new Set<string>();
  const walk = walkMarkup(raw);
  const hasRoot = walk.tags.some((t) => t.name === 'svg');
  if (!hasRoot) reasons.add('missing_svg_root');
  let hasGeometry = false;
  for (const tag of walk.tags) {
    if (VISIBLE_SVG_GEOMETRY.has(tag.name)) hasGeometry = true;
    if (FORBIDDEN_SVG_TAGS.has(tag.name)) reasons.add('script_injection');
    for (const attr of tag.attributes) {
      const decoded = decodeHtmlMarkupEntities(attr.value).text.replace(/[\t\n\r\f ]+/g, '');
      const isStandardSvgNs =
        (attr.name === 'xmlns' && decoded === 'http://www.w3.org/2000/svg')
        || (attr.name === 'xmlns:xlink' && decoded === 'http://www.w3.org/1999/xlink');
      if (!isStandardSvgNs && /^(?:https?:)?\/\//i.test(decoded)) { reasons.add('external_reference'); }
      if (attr.name === 'style') { checkCssSafety(attr.value, reasons); }
    }
  }
  if (!hasGeometry) reasons.add('no_visible_geometry');
  for (const msg of findDangerousMarkup(raw)) {
    if (/event handler/i.test(msg)) reasons.add('event_handler_attribute');
    else if (/javascript:|data:|meta refresh|SMIL srcdoc/i.test(msg)) reasons.add('unsafe_url_scheme');
    else reasons.add('script_injection');
  }
  for (const match of raw.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    checkCssSafety(match[1] ?? '', reasons);
  }
  const result = [...reasons];
  if (canCache) {
    validatorLruSet(svgSafetyCache, raw, result, PREPRESS_CACHE_MAX_ENTRIES);
    return [...result];
  }
  return result;
}
export function extractSvgTextLayers(svg: string): string[] {
  const isStr = typeof svg === 'string';
  const raw = isStr ? svg : '';
  const canCache = isStr && raw.length <= PREPRESS_CACHE_MAX_BYTES;
  if (canCache) {
    const cached = validatorLruGet(svgTextLayersCache, raw);
    if (cached !== undefined) return [...cached];
  }
  const cleaned = stripSvgComments(raw);
  const layers: string[] = [];
  for (const m of cleaned.matchAll(/<(text|title|desc)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const inner = (m[2] ?? '').replace(/<[^>]*>/g, ' ');
    const decoded = decodeHtmlMarkupEntities(inner).text.replace(/\s+/g, ' ').trim();
    if (decoded) layers.push(decoded);
  }
  if (canCache) {
    validatorLruSet(svgTextLayersCache, raw, layers, PREPRESS_CACHE_MAX_ENTRIES);
    return [...layers];
  }
  return layers;
}
function parsePathTokens(d: string): string[] {
  return d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
}
type Matrix2D = [number, number, number, number, number, number];
function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}
function parseTransformMatrix(tf: string | undefined): Matrix2D {
  let mat: Matrix2D = [1, 0, 0, 1, 0, 0];
  if (!tf) return mat;
  for (const m of tf.matchAll(/(translate|scale|rotate|matrix)\s*\(([^)]*)\)/gi)) {
    const fn = m[1].toLowerCase();
    const vals = m[2].trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (fn === 'translate' && vals.length >= 1) {
      mat = mulMatrix(mat, [1, 0, 0, 1, vals[0], vals[1] ?? 0]);
    } else if (fn === 'scale' && vals.length >= 1) {
      mat = mulMatrix(mat, [vals[0], 0, 0, vals[1] ?? vals[0], 0, 0]);
    } else if (fn === 'rotate' && vals.length >= 1) {
      const rad = (vals[0] * Math.PI) / 180;
      const c = Math.cos(rad); const s = Math.sin(rad);
      if (vals.length >= 3) {
        mat = mulMatrix(mat, [1, 0, 0, 1, vals[1], vals[2]]);
        mat = mulMatrix(mat, [c, s, -s, c, 0, 0]);
        mat = mulMatrix(mat, [1, 0, 0, 1, -vals[1], -vals[2]]);
      } else {
        mat = mulMatrix(mat, [c, s, -s, c, 0, 0]);
      }
    } else if (fn === 'matrix' && vals.length >= 6) {
      mat = mulMatrix(mat, [vals[0], vals[1], vals[2], vals[3], vals[4], vals[5]]);
    }
  }
  return mat;
}
function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
function extractSvgArtworkBounds(svg: string, fallbackSize: number): SvgBounds {
  const cleaned = stripSvgComments(svg);
  const walk = walkMarkup(cleaned);
  const root = walk.tags.find((t) => t.name === 'svg');
  const vb = parseViewBox(root?.attributes ?? [], fallbackSize);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const boundsById = new Map<string, { minX: number; minY: number; maxX: number; maxY: number }>();
  const ignoredRanges: Array<[number, number]> = [];
  for (const tag of walk.tags) {
    if (!IGNORED_SVG_CONTAINERS.has(tag.name) || tag.selfClosing) continue;
    const closeRe = new RegExp(`</${tag.name}\\s*>`, 'gi');
    closeRe.lastIndex = tag.end;
    const closeMatch = closeRe.exec(cleaned);
    ignoredRanges.push([tag.start, closeMatch ? closeMatch.index + closeMatch[0].length : cleaned.length]);
  }
  const inIgnored = (pos: number) => ignoredRanges.some(([s, e]) => pos >= s && pos < e);
  const gTransforms: Array<{ start: number; end: number; mat: Matrix2D }> = [];
  for (const tag of walk.tags) {
    if (tag.name !== 'g' || tag.selfClosing) continue;
    const tf = attrValue(tag.attributes, 'transform');
    if (!tf) continue;
    const closeRe = /<\/g\s*>/gi;
    closeRe.lastIndex = tag.end;
    const closeMatch = closeRe.exec(cleaned);
    gTransforms.push({ start: tag.start, end: closeMatch ? closeMatch.index + closeMatch[0].length : cleaned.length, mat: parseTransformMatrix(tf) });
  }
  const collectTagBox = (tag: typeof walk.tags[number]): { minX: number; minY: number; maxX: number; maxY: number } | null => {
    let bx0 = Infinity; let by0 = Infinity; let bx1 = -Infinity; let by1 = -Infinity;
    const addPt = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
    };
    if (tag.name === 'rect') {
      const x = parseFiniteAttr(tag.attributes, 'x', 0);
      const y = parseFiniteAttr(tag.attributes, 'y', 0);
      const w = parseFiniteAttr(tag.attributes, 'width', 0);
      const h = parseFiniteAttr(tag.attributes, 'height', 0);
      if (w > 0 && h > 0) { addPt(x, y); addPt(x + w, y); addPt(x, y + h); addPt(x + w, y + h); }
    } else if (tag.name === 'circle') {
      const cx = parseFiniteAttr(tag.attributes, 'cx', 0);
      const cy = parseFiniteAttr(tag.attributes, 'cy', 0);
      const r = parseFiniteAttr(tag.attributes, 'r', 0);
      if (r > 0) { addPt(cx - r, cy - r); addPt(cx + r, cy - r); addPt(cx - r, cy + r); addPt(cx + r, cy + r); }
    } else if (tag.name === 'ellipse') {
      const cx = parseFiniteAttr(tag.attributes, 'cx', 0);
      const cy = parseFiniteAttr(tag.attributes, 'cy', 0);
      const rx = parseFiniteAttr(tag.attributes, 'rx', 0);
      const ry = parseFiniteAttr(tag.attributes, 'ry', 0);
      if (rx > 0 && ry > 0) { addPt(cx - rx, cy - ry); addPt(cx + rx, cy - ry); addPt(cx - rx, cy + ry); addPt(cx + rx, cy + ry); }
    } else if (tag.name === 'line') {
      addPt(parseFiniteAttr(tag.attributes, 'x1', 0), parseFiniteAttr(tag.attributes, 'y1', 0));
      addPt(parseFiniteAttr(tag.attributes, 'x2', 0), parseFiniteAttr(tag.attributes, 'y2', 0));
    } else if (tag.name === 'text') {
      const x = parseFiniteAttr(tag.attributes, 'x', 0);
      const y = parseFiniteAttr(tag.attributes, 'y', 0);
      const fs = Math.max(1, parseFiniteAttr(tag.attributes, 'font-size', 16));
      const closeIdx = cleaned.indexOf('</text>', tag.end);
      const content = closeIdx > tag.end ? cleaned.slice(tag.end, closeIdx).replace(/<[^>]*>/g, '').trim() : '';
      const estW = Math.max(fs, content.length * fs * 0.6);
      addPt(x, y - fs); addPt(x + estW, y);
    } else if (tag.name === 'polygon' || tag.name === 'polyline') {
      const pts = (attrValue(tag.attributes, 'points') ?? '').trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < pts.length; i += 2) addPt(pts[i], pts[i + 1]);
    } else if (tag.name === 'path') {
      const tokens = parsePathTokens(attrValue(tag.attributes, 'd') ?? '');
      let i = 0; let cmd = ''; let cx = 0; let cy = 0;
      while (i < tokens.length) {
        if (/^[a-zA-Z]$/.test(tokens[i])) { cmd = tokens[i]; i += 1; }
        if (cmd === 'Z' || cmd === 'z') continue;
        if ((cmd === 'H' || cmd === 'h') && i < tokens.length) {
          const v = Number(tokens[i++]);
          cx = cmd === 'H' ? v : cx + v;
          addPt(cx, cy);
        } else if ((cmd === 'V' || cmd === 'v') && i < tokens.length) {
          const v = Number(tokens[i++]);
          cy = cmd === 'V' ? v : cy + v;
          addPt(cx, cy);
        } else if ((cmd === 'M' || cmd === 'm' || cmd === 'L' || cmd === 'l' || cmd === 'T' || cmd === 't') && i + 1 < tokens.length) {
          const x = Number(tokens[i++]); const y = Number(tokens[i++]);
          cx = cmd === cmd.toUpperCase() ? x : cx + x;
          cy = cmd === cmd.toUpperCase() ? y : cy + y;
          addPt(cx, cy);
          if (cmd === 'M') cmd = 'L';
          if (cmd === 'm') cmd = 'l';
        } else if ((cmd === 'Q' || cmd === 'q' || cmd === 'S' || cmd === 's') && i + 3 < tokens.length) {
          const x1 = Number(tokens[i++]); const y1 = Number(tokens[i++]);
          const x = Number(tokens[i++]); const y = Number(tokens[i++]);
          const abs = cmd === 'Q' || cmd === 'S';
          addPt(abs ? x1 : cx + x1, abs ? y1 : cy + y1);
          cx = abs ? x : cx + x; cy = abs ? y : cy + y;
          addPt(cx, cy);
        } else if ((cmd === 'C' || cmd === 'c') && i + 5 < tokens.length) {
          const x1 = Number(tokens[i++]); const y1 = Number(tokens[i++]);
          const x2 = Number(tokens[i++]); const y2 = Number(tokens[i++]);
          const x = Number(tokens[i++]); const y = Number(tokens[i++]);
          const abs = cmd === 'C';
          addPt(abs ? x1 : cx + x1, abs ? y1 : cy + y1);
          addPt(abs ? x2 : cx + x2, abs ? y2 : cy + y2);
          cx = abs ? x : cx + x; cy = abs ? y : cy + y;
          addPt(cx, cy);
        } else if ((cmd === 'A' || cmd === 'a') && i + 6 < tokens.length) {
          i += 5;
          const x = Number(tokens[i++]); const y = Number(tokens[i++]);
          cx = cmd === 'A' ? x : cx + x; cy = cmd === 'A' ? y : cy + y;
          addPt(cx, cy);
        } else { i += 1; }
      }
    } else if (tag.name === 'use') {
      const refRaw = attrValue(tag.attributes, 'href') ?? attrValue(tag.attributes, 'xlink:href') ?? '';
      const refId = refRaw.startsWith('#') ? refRaw.slice(1) : '';
      const ux = parseFiniteAttr(tag.attributes, 'x', 0);
      const uy = parseFiniteAttr(tag.attributes, 'y', 0);
      const refBox = refId ? boundsById.get(refId) : undefined;
      if (refBox) {
        addPt(refBox.minX + ux, refBox.minY + uy);
        addPt(refBox.maxX + ux, refBox.maxY + uy);
      } else {
        const uw = parseFiniteAttr(tag.attributes, 'width', 0);
        const uh = parseFiniteAttr(tag.attributes, 'height', 0);
        if (uw > 0 && uh > 0) { addPt(ux, uy); addPt(ux + uw, uy + uh); }
      }
    }
    return Number.isFinite(bx0) ? { minX: bx0, minY: by0, maxX: bx1, maxY: by1 } : null;
  };
  for (const tag of walk.tags) {
    const rawBox = collectTagBox(tag);
    if (!rawBox) continue;
    let mat: Matrix2D = [1, 0, 0, 1, 0, 0];
    for (const g of gTransforms) {
      if (tag.start > g.start && tag.start < g.end) mat = mulMatrix(mat, g.mat);
    }
    const ownTf = attrValue(tag.attributes, 'transform');
    if (ownTf) mat = mulMatrix(mat, parseTransformMatrix(ownTf));
    const corners: Array<[number, number]> = [
      applyMatrix(mat, rawBox.minX, rawBox.minY),
      applyMatrix(mat, rawBox.maxX, rawBox.minY),
      applyMatrix(mat, rawBox.minX, rawBox.maxY),
      applyMatrix(mat, rawBox.maxX, rawBox.maxY),
    ];
    let tx0 = Infinity; let ty0 = Infinity; let tx1 = -Infinity; let ty1 = -Infinity;
    for (const [cx, cy] of corners) {
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      tx0 = Math.min(tx0, cx); ty0 = Math.min(ty0, cy); tx1 = Math.max(tx1, cx); ty1 = Math.max(ty1, cy);
    }
    if (!Number.isFinite(tx0)) continue;
    const id = attrValue(tag.attributes, 'id');
    if (id) boundsById.set(id, { minX: tx0, minY: ty0, maxX: tx1, maxY: ty1 });
    if (!inIgnored(tag.start)) {
      minX = Math.min(minX, tx0); minY = Math.min(minY, ty0);
      maxX = Math.max(maxX, tx1); maxY = Math.max(maxY, ty1);
    }
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
    return { minX: vb.vbX + vb.vbW * 0.075, minY: vb.vbY + vb.vbH * 0.075, maxX: vb.vbX + vb.vbW * 0.925, maxY: vb.vbY + vb.vbH * 0.925, ...vb, };
  }
  return { minX, minY, maxX, maxY, ...vb };
}
function scaledArtworkBox(size: number, editionSvg: string | undefined, bleedPx = 0): { x: number; y: number; w: number; h: number } {
  const defaultInset = Math.round(size * 0.075);
  if (!editionSvg) { return { x: defaultInset, y: defaultInset, w: size - defaultInset * 2, h: size - defaultInset * 2 }; }
  const b = extractSvgArtworkBounds(editionSvg, size);
  const scaleX = size / b.vbW;
  const scaleY = size / b.vbH;
  const rawX = (b.minX - b.vbX) * scaleX - bleedPx;
  const rawY = (b.minY - b.vbY) * scaleY - bleedPx;
  const rawMaxX = (b.maxX - b.vbX) * scaleX + bleedPx;
  const rawMaxY = (b.maxY - b.vbY) * scaleY + bleedPx;
  const margin = Math.round(size * 0.03);
  const x = Math.max(margin, Math.round(rawX));
  const y = Math.max(margin, Math.round(rawY));
  const maxX = Math.min(size - margin, Math.round(rawMaxX));
  const maxY = Math.min(size - margin, Math.round(rawMaxY));
  const w = Math.max(Math.round(size * 0.25), maxX - x);
  const h = Math.max(Math.round(size * 0.25), maxY - y);
  return { x: Math.min(x, size - margin - w), y: Math.min(y, size - margin - h), w, h };
}
export function generateCutContourSvg(size = 1024, editionSvg?: string, dpi = 300, bleedMm = 3.175): string {
  const bleedPx = editionSvg ? Math.round((bleedMm / MM_PER_INCH) * dpi * (size / 1024)) : 0;
  const cutBox = scaledArtworkBox(size, editionSvg, Math.min(bleedPx, Math.round(size * 0.05)));
  const perfPad = Math.max(Math.round(size * 0.03), 12);
  const perfX = Math.max(4, cutBox.x - perfPad);
  const perfY = Math.max(4, cutBox.y - perfPad);
  const perfW = Math.min(size - perfX - 4, cutBox.w + perfPad * 2);
  const perfH = Math.min(size - perfY - 4, cutBox.h + perfPad * 2);
  const minCutSide = Math.min(cutBox.w, cutBox.h);
  const minPerfSide = Math.min(perfW, perfH);
  const cutRx = editionSvg
    ? Math.min(Math.round(minCutSide / 2), Math.max(Math.round(size * 0.10), Math.ceil((1.5 / MM_PER_INCH) * dpi)))
    : Math.round(size * 0.10);
  const perfRx = editionSvg
    ? Math.min(Math.round(minPerfSide / 2), Math.max(Math.round(size * 0.12), cutRx + Math.round(perfPad * 0.5)))
    : Math.round(size * 0.12);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" data-layer="rip-cutlines">`,
    `  <rect x="${perfX}" y="${perfY}" width="${perfW}" height="${perfH}" rx="${perfRx}" ry="${perfRx}" fill="none" stroke="#00aeef" stroke-width="2" stroke-dasharray="10 6" data-spot-color="PerfCutContour" data-cmyk="100,0,0,0" />`,
    `  <rect x="${cutBox.x}" y="${cutBox.y}" width="${cutBox.w}" height="${cutBox.h}" rx="${cutRx}" ry="${cutRx}" fill="none" stroke="#ec008c" stroke-width="3" data-spot-color="CutContour" data-cmyk="0,100,0,0" />`,
    `</svg>`,
  ].join('\n');
}
export function generateWhiteUnderbaseSvg(size = 1024, maskSeed = 'k1ln', editionSvg?: string): string {
  const hash = sha256Hex(maskSeed);
  const box = editionSvg ? scaledArtworkBox(size, editionSvg, 0) : { x: Math.round(size * 0.12), y: Math.round(size * 0.12), w: size - Math.round(size * 0.12) * 2, h: size - Math.round(size * 0.12) * 2, };
  const rx = Math.min(Math.round(Math.min(box.w, box.h) / 2), Math.round(size * 0.09));
  const jitterX = ((parseInt(hash.slice(0, 2), 16) / 255) - 0.5) * 0.08 * box.w;
  const jitterY = ((parseInt(hash.slice(2, 4), 16) / 255) - 0.5) * 0.08 * box.h;
  const cx = Math.round(box.x + box.w / 2 + jitterX);
  const cy = Math.round(box.y + box.h / 2 + jitterY);
  const haloR = Math.round(Math.min(box.w, box.h) * 0.30);
  const ringR = Math.round(Math.min(box.w, box.h) * 0.42);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" data-layer="white-underbase">`,
    `  <defs>`,
    `    <mask id="ws-${hash.slice(0, 6)}">`,
    `      <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="${rx}" fill="#ffffff" />`,
    `      <circle cx="${cx}" cy="${cy}" r="${ringR}" fill="none" stroke="#000000" stroke-width="${Math.round(size * 0.04)}" />`,
    `    </mask>`,
    `  </defs>`,
    `  <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="${rx}" fill="rgba(255,255,255,0.92)" mask="url(#ws-${hash.slice(0, 6)})" data-spot-color="White_Spot" />`,
    `  <circle cx="${cx}" cy="${cy}" r="${haloR}" fill="rgba(255,255,255,0.88)" data-spot-color="White_Spot" />`,
    `</svg>`,
  ].join('\n');
}
export interface BladeRadiusVerdict { approved: boolean; minRadiusMm: number; violations: string[]; }
const MM_PER_INCH = 25.4;
function pxToMm(px: number, dpi: number): number { return (px * MM_PER_INCH) / dpi; }
interface Vec2 { x: number; y: number; }
interface PathSeg { startTangent: Vec2; endTangent: Vec2; minRadiusPx: number; curved: boolean; }
function unit(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  return len > 1e-9 ? { x: x / len, y: y / len } : { x: 0, y: 0 };
}
function angleBetweenDeg(a: Vec2, b: Vec2): number {
  const la = Math.hypot(a.x, a.y);
  const lb = Math.hypot(b.x, b.y);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const cos = Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (la * lb)));
  return (Math.acos(cos) * 180) / Math.PI;
}
function bezierQuadMinRadius(p0: Vec2, p1: Vec2, p2: Vec2): number {
  let minR = Infinity;
  for (let s = 0; s <= 16; s += 1) {
    const t = s / 16;
    const dx = 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const dy = 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
    const ddx = 2 * (p2.x - 2 * p1.x + p0.x);
    const ddy = 2 * (p2.y - 2 * p1.y + p0.y);
    const speed3 = Math.pow(dx * dx + dy * dy, 1.5);
    const cross = Math.abs(dx * ddy - dy * ddx);
    if (cross > 1e-9) minR = Math.min(minR, speed3 / cross);
  }
  return minR;
}
function bezierCubicMinRadius(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): number {
  let minR = Infinity;
  for (let s = 0; s <= 16; s += 1) {
    const t = s / 16;
    const mt = 1 - t;
    const dx = 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x);
    const dy = 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y);
    const ddx = 6 * mt * (p2.x - 2 * p1.x + p0.x) + 6 * t * (p3.x - 2 * p2.x + p1.x);
    const ddy = 6 * mt * (p2.y - 2 * p1.y + p0.y) + 6 * t * (p3.y - 2 * p2.y + p1.y);
    const speed3 = Math.pow(dx * dx + dy * dy, 1.5);
    const cross = Math.abs(dx * ddy - dy * ddx);
    if (cross > 1e-9) minR = Math.min(minR, speed3 / cross);
  }
  return minR;
}
function analyzePathD(d: string): { segments: PathSeg[]; sharpCorner: boolean; unmeasurable: boolean } {
  const tokens = parsePathTokens(d);
  if (tokens.length === 0) return { segments: [], sharpCorner: false, unmeasurable: true };
  const segments: PathSeg[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let closed = false;
  let unmeasurable = false;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) { cmd = tokens[i]; i += 1; }
    if (cmd === 'Z' || cmd === 'z') {
      if (Math.hypot(sx - cx, sy - cy) > 1e-6) {
        const dir = unit(sx - cx, sy - cy);
        segments.push({ startTangent: dir, endTangent: dir, minRadiusPx: Infinity, curved: false });
      }
      cx = sx; cy = sy; closed = true;
      continue;
    }
    if ((cmd === 'M' || cmd === 'm') && i + 1 < tokens.length) {
      const x = num(); const y = num();
      cx = cmd === 'M' ? x : cx + x;
      cy = cmd === 'M' ? y : cy + y;
      sx = cx; sy = cy;
      cmd = cmd === 'M' ? 'L' : 'l';
    } else if ((cmd === 'L' || cmd === 'l') && i + 1 < tokens.length) {
      const x = num(); const y = num();
      const nx = cmd === 'L' ? x : cx + x;
      const ny = cmd === 'L' ? y : cy + y;
      if (Math.hypot(nx - cx, ny - cy) > 1e-6) {
        const dir = unit(nx - cx, ny - cy);
        segments.push({ startTangent: dir, endTangent: dir, minRadiusPx: Infinity, curved: false });
      }
      cx = nx; cy = ny;
    } else if ((cmd === 'H' || cmd === 'h') && i < tokens.length) {
      const v = num();
      const nx = cmd === 'H' ? v : cx + v;
      if (Math.abs(nx - cx) > 1e-6) {
        const dir = unit(nx - cx, 0);
        segments.push({ startTangent: dir, endTangent: dir, minRadiusPx: Infinity, curved: false });
      }
      cx = nx;
    } else if ((cmd === 'V' || cmd === 'v') && i < tokens.length) {
      const v = num();
      const ny = cmd === 'V' ? v : cy + v;
      if (Math.abs(ny - cy) > 1e-6) {
        const dir = unit(0, ny - cy);
        segments.push({ startTangent: dir, endTangent: dir, minRadiusPx: Infinity, curved: false });
      }
      cy = ny;
    } else if ((cmd === 'A' || cmd === 'a') && i + 6 < tokens.length) {
      const rx = Math.abs(num()); const ry = Math.abs(num());
      i += 3;
      const x = num(); const y = num();
      const nx = cmd === 'A' ? x : cx + x;
      const ny = cmd === 'A' ? y : cy + y;
      const maxR = Math.max(rx, ry);
      const minR = Math.min(rx, ry);
      const radiusPx = maxR > 0 ? (minR * minR) / maxR : 0;
      const dir = unit(nx - cx, ny - cy);
      segments.push({ startTangent: dir, endTangent: dir, minRadiusPx: radiusPx, curved: true });
      cx = nx; cy = ny;
    } else if ((cmd === 'Q' || cmd === 'q') && i + 3 < tokens.length) {
      const x1 = num(); const y1 = num(); const x = num(); const y = num();
      const p0 = { x: cx, y: cy };
      const p1 = { x: cmd === 'Q' ? x1 : cx + x1, y: cmd === 'Q' ? y1 : cy + y1 };
      const p2 = { x: cmd === 'Q' ? x : cx + x, y: cmd === 'Q' ? y : cy + y };
      segments.push({ startTangent: unit(p1.x - p0.x, p1.y - p0.y), endTangent: unit(p2.x - p1.x, p2.y - p1.y), minRadiusPx: bezierQuadMinRadius(p0, p1, p2), curved: true, });
      cx = p2.x; cy = p2.y;
    } else if ((cmd === 'C' || cmd === 'c') && i + 5 < tokens.length) {
      const x1 = num(); const y1 = num(); const x2 = num(); const y2 = num(); const x = num(); const y = num();
      const p0 = { x: cx, y: cy };
      const p1 = { x: cmd === 'C' ? x1 : cx + x1, y: cmd === 'C' ? y1 : cy + y1 };
      const p2 = { x: cmd === 'C' ? x2 : cx + x2, y: cmd === 'C' ? y2 : cy + y2 };
      const p3 = { x: cmd === 'C' ? x : cx + x, y: cmd === 'C' ? y : cy + y };
      segments.push({ startTangent: unit(p1.x - p0.x, p1.y - p0.y), endTangent: unit(p3.x - p2.x, p3.y - p2.y), minRadiusPx: bezierCubicMinRadius(p0, p1, p2, p3), curved: true, });
      cx = p3.x; cy = p3.y;
    } else {
      unmeasurable = true;
      break;
    }
  }
  let sharpCorner = false;
  for (let k = 1; k < segments.length; k += 1) {
    if (angleBetweenDeg(segments[k - 1].endTangent, segments[k].startTangent) > 5) {
      sharpCorner = true;
      break;
    }
  }
  if (closed && segments.length > 1 && angleBetweenDeg(segments[segments.length - 1].endTangent, segments[0].startTangent) > 5) { sharpCorner = true; }
  const hasCurved = segments.some((s) => s.curved && Number.isFinite(s.minRadiusPx));
  if (!hasCurved && !sharpCorner) unmeasurable = true;
  return { segments, sharpCorner, unmeasurable };
}
export function validateBladeRadius(svg: string, dpi = 300, minRadiusMm = 1.5, physicalWidthPx?: number): BladeRadiusVerdict {
  const canCache = svg.length <= PREPRESS_CACHE_MAX_BYTES;
  const cacheKey = canCache ? `${dpi}\0${minRadiusMm}\0${physicalWidthPx ?? ''}\0${svg}` : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(bladeRadiusCache, cacheKey);
    if (cached !== undefined) return cloneBladeRadiusVerdict(cached);
  }
  const violations: string[] = [];
  const floorMm = minRadiusMm;
  let minMeasuredMm = Infinity;
  let measured = 0;
  const cleaned = stripSvgComments(svg);
  const walk = walkMarkup(cleaned);
  const root = walk.tags.find((t) => t.name === 'svg');
  const vb = parseViewBox(root?.attributes ?? [], 1024);
  const rootWidth = parseFiniteAttr(root?.attributes ?? [], 'width', 0);
  const targetWidth = physicalWidthPx ?? (rootWidth > 0 ? rootWidth : vb.vbW);
  const viewBoxScale = vb.vbW > 0 ? targetWidth / vb.vbW : 1;
  const ignoredRanges: Array<[number, number]> = [];
  for (const tag of walk.tags) {
    if (!IGNORED_SVG_CONTAINERS.has(tag.name) || tag.selfClosing) continue;
    const closeRe = new RegExp(`</${tag.name}\\s*>`, 'gi');
    closeRe.lastIndex = tag.end;
    const closeMatch = closeRe.exec(cleaned);
    ignoredRanges.push([tag.start, closeMatch ? closeMatch.index + closeMatch[0].length : cleaned.length]);
  }
  const isIgnored = (pos: number) => ignoredRanges.some(([s, e]) => pos >= s && pos < e);
  const measure = (radiusPx: number, label: string) => {
    const radiusMm = pxToMm(radiusPx, dpi);
    measured += 1;
    minMeasuredMm = Math.min(minMeasuredMm, radiusMm);
    if (radiusMm < floorMm) {
      violations.push(`${label}:${radiusMm.toFixed(2)}mm<${floorMm}mm`);
    }
  };
  for (const tag of walk.tags) {
    if (isIgnored(tag.start)) continue;
    const scale = viewBoxScale * parseTransformScale(tag.attributes);
    if (tag.name === 'rect') {
      const width = parseFiniteAttr(tag.attributes, 'width', 0);
      const height = parseFiniteAttr(tag.attributes, 'height', 0);
      const hasRx = attrValue(tag.attributes, 'rx') !== undefined;
      const hasRy = attrValue(tag.attributes, 'ry') !== undefined;
      let rx = hasRx ? Math.max(0, parseFiniteAttr(tag.attributes, 'rx', 0)) : 0;
      let ry = hasRy ? Math.max(0, parseFiniteAttr(tag.attributes, 'ry', 0)) : 0;
      if (hasRx && !hasRy) ry = rx;
      else if (hasRy && !hasRx) rx = ry;
      if (width > 0) rx = Math.min(rx, width / 2);
      if (height > 0) ry = Math.min(ry, height / 2);
      measure(Math.min(rx, ry) * scale, 'rect_corner_radius_below_floor');
    } else if (tag.name === 'circle') {
      const r = Math.max(0, parseFiniteAttr(tag.attributes, 'r', 0));
      measure(r * scale, 'circle_radius_below_floor');
    } else if (tag.name === 'ellipse') {
      const rx = Math.max(0, parseFiniteAttr(tag.attributes, 'rx', 0));
      const ry = Math.max(0, parseFiniteAttr(tag.attributes, 'ry', 0));
      const major = Math.max(rx, ry);
      const minor = Math.min(rx, ry);
      const tipRadius = major > 0 ? (minor * minor) / major : 0;
      measure(tipRadius * scale, 'ellipse_min_curvature_below_floor');
    } else if (tag.name === 'polygon' || tag.name === 'polyline') {
      const pts = (attrValue(tag.attributes, 'points') ?? '').trim().split(/[\s,]+/).map(Number);
      if (pts.length >= 6) {
        measured += 1;
        minMeasuredMm = 0;
        violations.push(`sharp_vertex_geometry:${tag.name}`);
      } else {
        violations.push(`unmeasurable_geometry:${tag.name}`);
      }
    } else if (tag.name === 'path') {
      const d = attrValue(tag.attributes, 'd') ?? '';
      const analyzed = analyzePathD(d);
      if (analyzed.sharpCorner) {
        measured += 1;
        minMeasuredMm = 0;
        violations.push('path_sharp_corner');
      } else if (analyzed.unmeasurable) { violations.push('unmeasurable_geometry:path'); } else {
        const minPx = Math.min(...analyzed.segments.map((s) => s.minRadiusPx));
        measure(minPx * scale, 'path_curvature_below_floor');
      }
    }
  }
  if (measured === 0) { violations.push('no_measurable_contour_geometry'); }
  const verdict: BladeRadiusVerdict = { approved: violations.length === 0, minRadiusMm: measured > 0 && Number.isFinite(minMeasuredMm) ? Math.round(minMeasuredMm * 100) / 100 : 0, violations, };
  if (cacheKey !== null) { validatorLruSet(bladeRadiusCache, cacheKey, cloneBladeRadiusVerdict(verdict), PREPRESS_CACHE_MAX_ENTRIES); }
  return verdict;
}
export interface QaBatteryVerdict {
  approved: boolean;
  score: number;
  passScore: number;
  battery1Programmatic: { approved: boolean; errors: string[] };
  battery2IpScreen: { approved: boolean; matchedTerm?: string; reason?: string };
  battery3Vision: { approved: boolean; score: number; reasons: string[] };
}
export interface VisionEyeVerdict { approved: boolean; score: number; reasons?: string[]; }
export type VisionEyeVerifier = (edition: StickerEditionInput) => VisionEyeVerdict;
export function deterministicVisionEyeStub(edition: StickerEditionInput): VisionEyeVerdict {
  const reasons = validateStickerSvgSafety(edition.previewSvg ?? '');
  const textLength = edition.title.length + (edition.slogan?.length ?? 0);
  if (textLength > 120) reasons.push(`text_layer_too_long:${textLength}`);
  const score = Math.max(0, 100 - reasons.length * 20);
  return { approved: reasons.length === 0, score, reasons };
}
export const QA_PASS_SCORE = 90;
export const QA_MIN_VISION_SCORE = 85;
function runThreeBatteryQaInternal(
  edition: StickerEditionInput, visionEye: VisionEyeVerifier, precomputedPacket?: PrintCertificationPacket, precomputedIp?: StickerIpVerdict,
): QaBatteryVerdict {
  const isDefaultVision = visionEye === deterministicVisionEyeStub;
  const cacheKey = isDefaultVision ? editionFullKey(edition) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(qaBatteryCache, cacheKey);
    if (cached !== undefined) return cloneQaBatteryVerdict(cached);
  }
  const packet = precomputedPacket ?? buildPrepressPacket(edition);
  const ip = precomputedIp ?? screenStickerIpSafety({ title: edition.title, slogan: edition.slogan, prompt: edition.prompt, textLayers: extractSvgTextLayers(edition.previewSvg ?? ''), });
  const vision = visionEye(edition);
  const battery1Score = packet.errors.length === 0 ? 45 : Math.max(0, 45 - packet.errors.length * 9);
  const battery2Score = ip.approved ? 20 : 0;
  const battery3Score = Math.round((Math.min(100, Math.max(0, vision.score)) / 100) * 35);
  const score = battery1Score + battery2Score + battery3Score;
  const verdict: QaBatteryVerdict = {
    approved: packet.errors.length === 0 && ip.approved && vision.approved && vision.score >= QA_MIN_VISION_SCORE && score >= QA_PASS_SCORE,
    score,
    passScore: QA_PASS_SCORE,
    battery1Programmatic: { approved: packet.errors.length === 0, errors: [...packet.errors] },
    battery2IpScreen: { approved: ip.approved, ...(ip.matchedTerm ? { matchedTerm: ip.matchedTerm } : {}), ...(ip.reason ? { reason: ip.reason } : {}) },
    battery3Vision: { approved: vision.approved, score: vision.score, reasons: [...(vision.reasons ?? [])] },
  };
  if (cacheKey !== null) { validatorLruSet(qaBatteryCache, cacheKey, cloneQaBatteryVerdict(verdict), PREPRESS_CACHE_MAX_ENTRIES); }
  return verdict;
}
export function runThreeBatteryQa(
  edition: StickerEditionInput, visionEye: VisionEyeVerifier = deterministicVisionEyeStub,
): QaBatteryVerdict { return runThreeBatteryQaInternal(edition, visionEye); }
export function buildPrepressPacket(edition: StickerEditionInput): PrintCertificationPacket {
  const cacheKey = editionPrepressKey(edition);
  if (cacheKey !== null) {
    const cached = validatorLruGet(prepressPacketCache, cacheKey);
    if (cached !== undefined) return clonePrintCertificationPacket(cached);
  }
  const errors: string[] = [];
  const dpi = edition.physics.dpi ?? 300;
  const bleedMm = edition.physics.bleedMm ?? 3.175;
  const pageErrors = edition.physics.pageErrors ?? [];
  const { width, height, activeRatio, borderInkRatio } = edition.physics;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 900 || height < 900) {
    errors.push(`resolution_below_floor:${width}x${height}`);
  }
  if (!Number.isFinite(dpi) || dpi < 300) {
    errors.push(`dpi_below_300:${dpi}`);
  }
  if (!Number.isFinite(bleedMm) || bleedMm < 3.175) {
    errors.push(`bleed_below_eighth_inch:${bleedMm}`);
  }
  if (!Number.isFinite(activeRatio) || activeRatio < 0.05 || activeRatio > 0.92) {
    errors.push(`active_ratio_out_of_bounds:${activeRatio}`);
  }
  if (!Number.isFinite(borderInkRatio) || borderInkRatio < 0 || borderInkRatio > 0.35) {
    errors.push(`border_ink_violation:${borderInkRatio}`);
  }
  if (pageErrors.length > 0) {
    errors.push(`render_page_errors:${pageErrors.length}`);
  }
  for (const safetyReason of validateStickerSvgSafety(edition.previewSvg ?? '')) {
    errors.push(`svg_safety:${safetyReason}`);
  }
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 300;
  const safeBleedMm = Number.isFinite(bleedMm) && bleedMm >= 0 ? bleedMm : 3.175;
  const cutContourSvg = generateCutContourSvg(1024, edition.previewSvg, safeDpi, safeBleedMm);
  const whiteUnderbaseSvg = generateWhiteUnderbaseSvg(1024, `${edition.sku}:${edition.slug}`, edition.previewSvg);
  // Scope: validates the generated die-cut contour (PerfCutContour + CutContour), not raw artwork strokes.
  const generatedContourBladeVerdict = validateBladeRadius(cutContourSvg, safeDpi, 1.5);
  if (!generatedContourBladeVerdict.approved) { errors.push(...generatedContourBladeVerdict.violations); }
  const sourceSha256 = sha256Hex(edition.sourceCode);
  const cutContourSha256 = sha256Hex(cutContourSvg);
  const whiteUnderbaseSha256 = sha256Hex(whiteUnderbaseSvg);
  const packetSha256 = sha256Hex(JSON.stringify({ sku: edition.sku, bleedMm, dpi, sourceSha256, cutContourSha256, whiteUnderbaseSha256, }),);
  const packet: PrintCertificationPacket = {
    schemaVersion: 'k1ln.prepress-cert/1.0',
    sku: edition.sku,
    approved: errors.length === 0,
    bleedMm,
    safeAreaMm: 3.175,
    dpi,
    cutLineMinRadiusMm: 1.5,
    bladeVerdictScope: 'generated_cut_contour',
    cutContourSvg,
    whiteUnderbaseSvg,
    sourceSha256,
    cutContourSha256,
    whiteUnderbaseSha256,
    packetSha256,
    errors,
  };
  if (cacheKey !== null) { validatorLruSet(prepressPacketCache, cacheKey, clonePrintCertificationPacket(packet), PREPRESS_CACHE_MAX_ENTRIES); }
  return packet;
}
export interface CertifyStickerOptions { visionEye?: VisionEyeVerifier; }
export function normalizeKilnMedium(raw: unknown): string {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return 'freeform';
  return resolveMediumName(key);
}
export function certifyStickerEdition(edition: StickerEditionInput, options?: CertifyStickerOptions): CertifiedStickerEdition {
  const normalizedMedium = normalizeKilnMedium(edition.medium);
  const normalizedEdition = normalizedMedium === edition.medium ? edition : { ...edition, medium: normalizedMedium };
  const visionEye = options?.visionEye ?? deterministicVisionEyeStub;
  const isDefaultVision = visionEye === deterministicVisionEyeStub;
  const cacheKey = isDefaultVision ? editionFullKey(normalizedEdition) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(certifiedEditionCache, cacheKey);
    if (cached !== undefined) return cloneCertifiedStickerEdition(cached);
  }
  const ipVerdict = screenStickerIpSafety({ title: normalizedEdition.title, slogan: normalizedEdition.slogan, prompt: normalizedEdition.prompt, textLayers: extractSvgTextLayers(normalizedEdition.previewSvg ?? ''), });
  const cert = buildPrepressPacket(normalizedEdition);
  const qa = runThreeBatteryQaInternal(normalizedEdition, visionEye, cert, ipVerdict);
  const playHash = normalizedEdition.audioSpec
    ? sha256Hex(`${normalizedEdition.sku}:${JSON.stringify(normalizedEdition.audioSpec)}`).slice(0, 12)
    : undefined;
  const result: CertifiedStickerEdition = {
    sku: normalizedEdition.sku,
    slug: normalizedEdition.slug,
    title: normalizedEdition.title,
    titleEs: normalizedEdition.titleEs,
    medium: normalizedEdition.medium,
    prompt: normalizedEdition.prompt,
    sourceCode: normalizedEdition.sourceCode,
    previewSvg: normalizedEdition.previewSvg,
    seedIds: [...normalizedEdition.seedIds],
    originModel: normalizedEdition.originModel,
    finishOptions: [...(normalizedEdition.finishOptions ?? ['holographic', 'matte', 'clear', 'gloss'])],
    singlePriceCents: STANDARD_OFFER_TIERS['single-3in'].unitPriceCents,
    ...(playHash ? { playHash } : {}),
    ...(normalizedEdition.audioSpec
      ? { audioSpec: { bpm: normalizedEdition.audioSpec.bpm, rootHz: normalizedEdition.audioSpec.rootHz, pattern: [...normalizedEdition.audioSpec.pattern], }, }
      : {}),
    cert,
    ipVerdict,
    qa,
  };
  if (cacheKey !== null) { validatorLruSet(certifiedEditionCache, cacheKey, cloneCertifiedStickerEdition(result), PREPRESS_CACHE_MAX_ENTRIES); }
  return result;
}
export function buildPackPricing(selectedSkus: readonly string[]) {
  const count = selectedSkus.length;
  if (count === 0) { return { tierId: 'empty', count: 0, unitPriceCents: 0, shippingCents: 0, totalCents: 0, savingsCents: 0, economics: null, }; }
  const tier = count >= 10
    ? STANDARD_OFFER_TIERS['pack-10']
    : count >= 5 ? STANDARD_OFFER_TIERS['pack-5'] : count >= 3 ? STANDARD_OFFER_TIERS['pack-3'] : STANDARD_OFFER_TIERS['single-3in'];
  const effectivePrice = count === 2 ? 1000 : count === 4 ? 2100 : count > 5 && count < 10 ? 2400 + (count - 5) * 350 : count > 10 ? 3900 + (count - 10) * 350 : tier.unitPriceCents;
  const effectivePod = count === 1 ? tier.podBaseCostCents : Math.round((tier.podBaseCostCents / tier.quantity) * count);
  const economics = evaluateOfferEconomics({
    tierId: tier.tierId,
    quantity: count,
    unitPriceCents: effectivePrice,
    podBaseCostCents: effectivePod,
    shippingCostCents: tier.shippingCostCents,
    buyerShippingCents: tier.buyerShippingCents,
    minContributionMargin: count === 1 ? 0.22 : 0.40,
  });
  const alaCarte = count * STANDARD_OFFER_TIERS['single-3in'].unitPriceCents;
  return {
    tierId: tier.tierId,
    count,
    unitPriceCents: effectivePrice,
    shippingCents: tier.buyerShippingCents,
    totalCents: effectivePrice + tier.buyerShippingCents,
    savingsCents: Math.max(0, alaCarte - effectivePrice),
    economics,
  };
}
