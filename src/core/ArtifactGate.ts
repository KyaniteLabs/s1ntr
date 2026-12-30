import { answerCode, htmlBlock, splitThinking } from '../llm/ModelOutput.js';
import { CodeValidator } from './CodeValidator.js';
import { repairRejected } from './recovery/DeterministicRepair.js';
import { salvageSVG, sanitizeSVG } from '../generators/svg/SVGSanitizer.js';
import { validateSVG } from '../generators/svg/SVGValidator.js';
import { canonicalDomainId } from '../types/domains.js';
import { isAlreadyWrapped } from './validators/types.js';
export interface ArtifactGateOptions {
  svgMode?: Parameters<typeof validateSVG>[1] extends infer O ? O extends { mode?: infer M } ? M : undefined : undefined;
  allowRepair?: boolean;
}
export interface ArtifactGateResult { valid: boolean; domain: string; code: string; kind: 'svg' | 'html' | 'code' | 'none'; errors: string[]; repairs: string[]; }
function wrapSvgAsHtml(svg: string): string {
  return [ '<!DOCTYPE html>', '<html lang="en">', '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">', '<style>html,body{margin:0;width:100%;height:100%;display:grid;place-items:center;background:#f4f4f1}svg{width: 1024px;height: 1024px;max-width:100%;max-height:100%}</style>', '</head><body>', svg, '</body></html>', ].join('\n');
}
export function extractArtifactCode(raw: string, domain: string = 'svg'): { code: string; kind: 'svg' | 'html' | 'code' | 'none' } {
  if (typeof raw !== 'string' || !raw.trim()) return { code: '', kind: 'none' };
  const canonical = canonicalDomainId(domain);
  const cleaned = splitThinking(raw).answer.trim();
  if (!cleaned) return { code: '', kind: 'none' };
  if (canonical === 'svg') {
    const salvaged = salvageSVG(cleaned);
    if (salvaged && /^<svg\b/i.test(salvaged) && /<\/svg>$/i.test(salvaged)) { return { code: salvaged, kind: 'svg' }; }
    const htmlSvg = cleaned.match(/<html\b([^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["'][^>]*)>([\s\S]*?)<\/(?:svg|html)>/i);
    if (htmlSvg) {
      return { code: `<svg${htmlSvg[1]}>${htmlSvg[2]}</svg>`, kind: 'svg' };
    }
  }
  const fenced = htmlBlock(cleaned);
  if (fenced && /<(?:!doctype|html|svg|canvas|div|body)/i.test(fenced.body)) {
    const body = fenced.body.trim();
    if (/^\s*<svg[\s>]/i.test(body)) return { code: body, kind: 'svg' };
    return { code: body, kind: 'html' };
  }
  if (isAlreadyWrapped(cleaned)) {
    return { code: cleaned.trim(), kind: 'html' };
  }
  const htmlStart = cleaned.search(/<!doctype\s+html|<html[\s>]/i);
  if (htmlStart >= 0) {
    const htmlEnd = cleaned.toLowerCase().lastIndexOf('</html>');
    const slice = (htmlEnd > htmlStart ? cleaned.slice(htmlStart, htmlEnd + 7) : cleaned.slice(htmlStart)).trim();
    return { code: slice, kind: 'html' };
  }
  const extracted = answerCode(cleaned, [canonical, 'html', 'svg', 'js', 'glsl']).trim();
  if (!extracted) return { code: '', kind: 'none' };
  if (/^<svg\b/i.test(extracted) && /<\/svg>$/i.test(extracted)) return { code: extracted, kind: 'svg' };
  if (isAlreadyWrapped(extracted)) return { code: extracted, kind: 'html' };
  return { code: extracted, kind: 'code' };
}
export function gateArtifact(raw: string, domain?: string, options: ArtifactGateOptions = {}): ArtifactGateResult {
  const requestedDomain = domain ? canonicalDomainId(domain) : undefined;
  const extracted = extractArtifactCode(raw, requestedDomain ?? 'html');
  const allowRepair = options.allowRepair !== false;
  const repairs: string[] = [];
  if (!extracted.code) {
    return { valid: false, domain: requestedDomain ?? 'unknown', code: '', kind: 'none', errors: ['No extractable artifact found in model output'], repairs, };
  }
  const effectiveDomain = requestedDomain ?? CodeValidator.detectDomain(extracted.code);
  let candidate = extracted.code;
  if (effectiveDomain === 'svg') {
    const initial = validateSVG(candidate, options.svgMode ? { mode: options.svgMode } : undefined);
    if (initial.valid && initial.sanitized) { return { valid: true, domain: 'svg', code: initial.sanitized, kind: 'svg', errors: [], repairs, }; }
    if (allowRepair) {
      const repaired = repairRejected(candidate, 'svg');
      if (repaired) {
        repairs.push(...repaired.repairs);
        const recheck = validateSVG(repaired.code, options.svgMode ? { mode: options.svgMode } : undefined);
        if (recheck.valid && recheck.sanitized) { return { valid: true, domain: 'svg', code: recheck.sanitized, kind: 'svg', errors: [], repairs, }; }
        return { valid: false, domain: 'svg', code: recheck.sanitized ?? sanitizeSVG(repaired.code), kind: 'svg', errors: recheck.error ? [recheck.error] : ['SVG validation failed'], repairs, };
      }
    }
    return { valid: false, domain: 'svg', code: initial.sanitized ?? '', kind: 'svg', errors: initial.error ? [initial.error] : ['SVG validation failed'], repairs, };
  }
  let validation = CodeValidator.validate(candidate, effectiveDomain, { allowRepair });
  if (validation.repairs?.length) repairs.push(...validation.repairs);
  if (!validation.valid && allowRepair) {
    const repaired = repairRejected(candidate, effectiveDomain);
    if (repaired) {
      candidate = repaired.code;
      repairs.push(...repaired.repairs);
      validation = CodeValidator.validate(candidate, effectiveDomain, { allowRepair });
      if (validation.repairs?.length) repairs.push(...validation.repairs);
    }
  }
  return {
    valid: validation.valid,
    domain: effectiveDomain,
    code: validation.cleanedCode || candidate,
    kind: isAlreadyWrapped(validation.cleanedCode || candidate) ? 'html' : extracted.kind,
    errors: [...validation.errors],
    repairs: [...new Set(repairs)],
  };
}
export function gateArtifactAsPlayableHtml(raw: string, domain: string = 'svg', options: ArtifactGateOptions = {}): ArtifactGateResult & { html: string } {
  const gated = gateArtifact(raw, domain, options);
  if (!gated.valid) { return { ...gated, html: '' }; }
  const html = gated.kind === 'svg' && gated.code ? wrapSvgAsHtml(gated.code) : gated.code;
  return { ...gated, html };
}
