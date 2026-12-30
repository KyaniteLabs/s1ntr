import { createHash } from 'node:crypto';
import { P5Wrapper } from '../core/wrappers/P5Wrapper.js';
import { libraryIncludes, mergeCspTokens, parseCspPolicies, serializeCspPolicies, widenCspForLibraries } from '../core/wrappers/VendoredLibraries.js';
import { ThreeWrapper } from '../core/wrappers/ThreeWrapper.js';
import { GenericWrapper, SINTER_SHELL_MARKER } from '../core/wrappers/GenericWrapper.js';
import { vendorPathForUrl } from './browserAssetFallbacks.js';
import { withSourceOffers } from './vendorAssets.js';
import { inferLibrariesFromCode } from '../core/validators/ImportSpecifiers.js';
import type { EngineDomainString } from '../types/domains.js';
import { answerCode } from '../llm/ModelOutput.js';
import { decodeHtmlMarkupEntities, injectIntoHtmlHead, readHtmlAttributeSpans, stripLeadingHtmlComments, stripTrailingHtmlComments, walkMarkup } from '../core/validators/types.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme, type HauteAtelierPolarity, type HauteAtelierSystemId, } from '../config/HauteAtelierThemes.js';
export type Domain = Extract<EngineDomainString, 'p5' | 'shader' | 'three' | 'strudel' | 'hydra' | 'tone' | 'revideo' | 'hyperframes' | 'svg' | 'html' | 'dataviz' | 'cinema' | 'freeform' | 'custom' | 'ascii' | 'blender'>;
export interface WrapOptions {
  domain?: Domain;
  title?: string;
  includeP5Sound?: boolean;
  autoPlay?: boolean;
  showPreview?: boolean;
  asciiWidth?: number;
  hydraResolution?: { width: number; height: number };
  compositionForeground?: boolean;
  libraries?: string[];
  analytics?: boolean;
  theme?: HauteAtelierSystemId;
  polarity?: HauteAtelierPolarity;
}
export class HTMLWrapper {
  private static readonly BASE_SECURITY_HEADERS = ['<meta name="referrer" content="strict-origin-when-cross-origin">',];
  private static readonly DEFAULT_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; font-src 'self'; base-uri 'none'; form-action 'none';";
  private static readonly HYDRA_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none';";
  // stripped by injectSecurityHeaders). Strudel MUST carry 'unsafe-eval' (the
  private static readonly STRUDEL_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' 'unsafe-eval'; worker-src blob: 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://strudel.b-cdn.net https://raw.githubusercontent.com; font-src 'self'; base-uri 'none'; form-action 'none';";
  private static readonly TONE_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; font-src 'self'; media-src 'self' data: blob:; base-uri 'none'; form-action 'none';";
  private static securityHeadersFor(domain: Domain): string[] {
    const csp = domain === 'hydra' ? this.HYDRA_CSP : domain === 'strudel' ? this.STRUDEL_CSP : domain === 'tone' ? this.TONE_CSP : this.DEFAULT_CSP;
    return [
      ...this.BASE_SECURITY_HEADERS,
      `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    ];
  }
  private static injectSecurityHeaders(html: string, domain: Domain): string {
    const sanitized = this.stripInvalidMetaHeaders(html);
    const headers = this.securityHeadersFor(domain).join('\n    ');
    return this.injectIntoHead(sanitized, headers, 'end');
  }
  private static withFullPagePolicy(page: string, domain: Domain): string {
    const headers = this.securityHeadersFor(domain).join('');
    return this.injectIntoHead(page, headers, 'start');
  }
  private static vendorKnownScripts(page: string): string {
    const walk = walkMarkup(page);
    const replacements: Array<{ start: number; end: number; text: string }> = [];
    for (const tag of walk.tags) {
      if (tag.name !== 'script') continue;
      const spans = readHtmlAttributeSpans(page, tag.start + 7);
      if (!spans) continue;
      const srcAttr = spans.attributes.find((a) => a.name === 'src');
      if (!srcAttr) continue;
      const local = vendorPathForUrl(decodeHtmlMarkupEntities(srcAttr.value).text.trim());
      if (!local) continue;
      const edits: Array<{ start: number; end: number; text: string }> = [
        {
          start: srcAttr.attrStart,
          end: srcAttr.attrEnd,
          text: `${srcAttr.attrStart > tag.start + 7 && !/\s/.test(page[srcAttr.attrStart - 1]!) ? ' ' : ''}src="${local}"${srcAttr.attrEnd < page.length && !/[\s/>]/.test(page[srcAttr.attrEnd]!) ? ' ' : ''}`,
        },
      ];
      for (const integrityAttr of spans.allAttributes.filter((a) => a.name === 'integrity')) {
        let delStart = integrityAttr.attrStart;
        while (delStart > tag.start + 7 && /\s/.test(page[delStart - 1]!)) delStart -= 1;
        const needsSpace = integrityAttr.attrEnd < page.length && !/[\s/>]/.test(page[integrityAttr.attrEnd]!);
        edits.push({ start: delStart, end: integrityAttr.attrEnd, text: needsSpace ? ' ' : '' });
      }
      edits.sort((a, b) => a.start - b.start);
      let updated = '';
      let cursor = tag.start;
      for (const e of edits) {
        updated += page.slice(cursor, e.start);
        let replacement = e.text;
        if (replacement.startsWith(' ') && updated.length > 0 && /\s$/.test(updated)) {
          replacement = replacement.slice(1);
        }
        updated += replacement;
        cursor = e.end;
      }
      updated += page.slice(cursor, tag.end);
      replacements.push({ start: tag.start, end: tag.end, text: updated });
    }
    if (replacements.length === 0) return page;
    let out = page;
    for (let k = replacements.length - 1; k >= 0; k -= 1) {
      const r = replacements[k]!;
      out = `${out.slice(0, r.start)}${r.text}${out.slice(r.end)}`;
    }
    return out;
  }
  private static stripInvalidMetaHeaders(html: string): string {
    const walk = walkMarkup(html);
    const ranges: Array<[number, number]> = [];
    for (const tag of walk.tags) {
      if (tag.name !== 'meta') continue;
      const httpEquiv = decodeHtmlMarkupEntities(tag.attributes.find((a) => a.name === 'http-equiv')?.value ?? '').text.trim().toLowerCase();
      if (httpEquiv !== 'x-frame-options' && httpEquiv !== 'content-security-policy') continue;
      let start = tag.start;
      let end = tag.end;
      while (start > 0 && (html[start - 1] === ' ' || html[start - 1] === '\t')) start -= 1;
      while (end < html.length && (html[end] === ' ' || html[end] === '\t')) end += 1;
      if (html[end] === '\n') end += 1;
      else if (html[end] === '\r' && html[end + 1] === '\n') end += 2;
      ranges.push([start, end]);
    }
    if (ranges.length === 0) return html;
    let out = html;
    for (let k = ranges.length - 1; k >= 0; k -= 1) {
      const [s, e] = ranges[k]!;
      out = `${out.slice(0, s)}${out.slice(e)}`;
    }
    return out;
  }
  private static widenMetaCsp(html: string, transform: (csp: string) => string): string {
    const walk = walkMarkup(html);
    const replacements: Array<{ start: number; end: number; text: string }> = [];
    for (const tag of walk.tags) {
      if (tag.name !== 'meta') continue;
      const httpEquiv = decodeHtmlMarkupEntities(tag.attributes.find((a) => a.name === 'http-equiv')?.value ?? '').text.trim().toLowerCase();
      if (httpEquiv !== 'content-security-policy') continue;
      const spans = readHtmlAttributeSpans(html, tag.start + 5);
      const contentAttr = spans?.attributes.find((a) => a.name === 'content');
      if (!contentAttr) continue;
      const current = decodeHtmlMarkupEntities(contentAttr.value).text;
      const next = transform(current);
      if (next !== current) {
        const escaped = next.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const lead = contentAttr.attrStart > tag.start + 5 && !/\s/.test(html[contentAttr.attrStart - 1]!) ? ' ' : '';
        const trail = contentAttr.attrEnd < html.length && !/[\s/>]/.test(html[contentAttr.attrEnd]!) ? ' ' : '';
        replacements.push({ start: contentAttr.attrStart, end: contentAttr.attrEnd, text: `${lead}content="${escaped}"${trail}` });
      }
    }
    if (replacements.length === 0) return html;
    let out = html;
    for (let k = replacements.length - 1; k >= 0; k -= 1) {
      const r = replacements[k]!;
      out = `${out.slice(0, r.start)}${r.text}${out.slice(r.end)}`;
    }
    return out;
  }
  private static injectCompositionForegroundTransparency(html: string): string {
    const override = `
    <style data-sinter-composition-foreground>
      html, body { background: transparent !important; background-color: transparent !important; }
      body { box-shadow: none !important; }
      [data-ascii-preview-shell], .container, pre {
        background: transparent !important;
        background-color: transparent !important;
        box-shadow: none !important;
      }
    </style>`;
    return this.injectIntoHead(html, override, 'end');
  }
  private static escapeHTML(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  private static stripTrailingHtmlComments(code: string): string {
    return stripTrailingHtmlComments(code);
  }
  static isAlreadyWrapped(code: string): boolean {
    if (!code || typeof code !== 'string') return false;
    const cleaned = stripLeadingHtmlComments(this.stripLLMContaminants(code)).trim();
    const trimmedEnd = this.stripTrailingHtmlComments(cleaned);
    const hasDoctype = /^<!DOCTYPE\s+html\b/i.test(trimmedEnd);
    const hasHtmlTag = /^<html\b/i.test(trimmedEnd);
    const hasHtmlEnd = /<\/html>$/i.test(trimmedEnd);
    return (hasDoctype || hasHtmlTag) && hasHtmlEnd;
  }
  private static stripLLMContaminants(code: string): string {
    return answerCode(code)
      .replace(/^\uFEFF/, '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/^Here is (the|your|a) (code|HTML|sketch|shader|scene):?\s*/i, '')
      .replace(/^\*\*[^*]+\*\*\s*/g, '')
      // A meta (custom-domain) artifact carries a leading SINTER-META-DESCRIPTOR
      // comment before <!DOCTYPE html>. Strip it for wrap-detection only so the
      // doctype check below still recognizes the page as already-wrapped (the
      // pass-through branch returns the ORIGINAL code, so the descriptor survives
      // in the artifact). Without this, a descriptor-first page is mis-wrapped as
      // p5 and dumped inside a <script>, breaking the render.
      .replace(/^\s*<!--SINTER-META-DESCRIPTOR[\s\S]*?-->\s*/i, '');
  }
  static detectDomain(code: string): Domain {
    if (this.isAlreadyWrapped(code)) {
      if (code.includes('@strudel/repl') || code.includes('strudel')) return 'strudel';
      if (code.includes('hydra-synth') || code.includes('new Hydra(')) return 'hydra';
      if (/data-composition-id/i.test(code) && (/gsap\.(?:timeline|from|to)\s*\(/.test(code) || /window\.__timelines/.test(code))) return 'hyperframes';
      if (code.includes('tone@') || /\bTone\./.test(code) || /from\s+['"]tone['"]/.test(code)) return 'tone';
      if (code.includes('import * as THREE') || code.includes('from "three"') || code.includes("from 'three'") ||
          /<script\s+type="importmap"[^>]*>[\s\S]*?"three"[\s\S]*?<\/script>/i.test(code)) { return 'three'; }
      if (code.includes('makeScene') || code.includes('createSignal') || code.includes('useTime') || code.includes('@revideo/core')) return 'revideo';
      if (code.includes('font-family: monospace') && code.includes('<pre>') && !code.includes('createCanvas')) {
        const bodyMatch = code.match(/<pre[^>]*>([\s\S]*?)<\/pre>/);
        if (bodyMatch && /[█▓▒░@#%]/.test(bodyMatch[1])) return 'ascii';
      }
      if (code.includes('SinterCinema.create') || code.includes('__sinterStep') || code.includes('data-sinter-cinema-stage')) return 'cinema';
      if (code.includes('p5.js') || code.includes('p5.min.js')) return 'p5';
      return 'html';
    }
    if (/^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(code)) return 'blender';
    const genericDomain = GenericWrapper.detectDomain(code);
    if (genericDomain) return genericDomain;
    if (/^<svg\b/i.test(code.trim())) return 'svg';
    if (/data-composition-id/i.test(code) && (/gsap\.(?:timeline|from|to)\s*\(/.test(code) || /window\.__timelines/.test(code))) { return 'hyperframes'; }
    if (/\bSinterCinema\s*\.\s*create\s*\(/.test(code) || /\b__sinterStep\b/.test(code)) return 'cinema';
    if (ThreeWrapper.detect(code)) return 'three';
    if (P5Wrapper.detect(code)) return 'p5';
    if (/<!DOCTYPE html/i.test(code) || (/<html/i.test(code) && /<body/i.test(code))) { return 'html'; }
    return 'p5';
  }
  static wrap(code: string, options?: WrapOptions | Domain): string {
    return withSourceOffers(this.wrapPage(code, options));
  }
  private static wrapPage(code: string, options?: WrapOptions | Domain): string {
    let domain: Domain | undefined;
    let includeP5Sound = false;
    let title = 'Generated Output';
    let autoPlay = false;
    let showPreview = false;
    let asciiWidth = 60;
    let hydraResolution = { width: 1280, height: 800 };
    let compositionForeground = false;
    let libraries: string[] = [];
    let analytics = false;
    let theme: HauteAtelierSystemId | undefined;
    let polarity: HauteAtelierPolarity | undefined;
    if (typeof options === 'string') { domain = options; } else if (options) {
      domain = options.domain;
      includeP5Sound = options.includeP5Sound ?? false;
      title = options.title ?? 'Generated Output';
      autoPlay = options.autoPlay ?? false;
      showPreview = options.showPreview ?? false;
      asciiWidth = options.asciiWidth ?? 60;
      hydraResolution = options.hydraResolution ?? { width: 1280, height: 800 };
      compositionForeground = options.compositionForeground ?? false;
      libraries = options.libraries ?? [];
      analytics = options.analytics ?? false;
      theme = options.theme;
      polarity = options.polarity;
    }
    if ((domain as string | undefined) === 'meta' || (domain as string | undefined) === 'custom') domain = 'freeform';
    const detectedDomain = domain || this.detectDomain(code);
    if (this.isAlreadyWrapped(code)) {
      const stripped = this.stripInvalidMetaHeaders(code);
      if (compositionForeground) {
        const secured = this.withFullPagePolicy(this.vendorKnownScripts(stripped), detectedDomain as Domain);
        return this.injectCompositionForegroundTransparency(secured);
      }
      const hasPreviewShell = code.includes(SINTER_SHELL_MARKER);
      if (detectedDomain === 'tone' && !hasPreviewShell) return GenericWrapper.wrap(code, { domain: 'tone', theme, polarity });
      if (detectedDomain === 'hyperframes' && !hasPreviewShell) { return this.injectSecurityHeaders(GenericWrapper.wrap(code, { domain: 'hyperframes', title, theme, polarity }), 'hyperframes'); }
      if (detectedDomain === 'cinema') {
        const ensured = this.ensureCinemaKitScripts(stripped);
        const fullPage = this.withFullPagePolicy(this.vendorKnownScripts(ensured), 'cinema');
        return libraries.length ? this.injectVendoredLibraries(fullPage, libraries) : fullPage;
      }
      if (hasPreviewShell) return stripped;
      const fullPage = this.withFullPagePolicy(this.vendorKnownScripts(stripped), detectedDomain as Domain);
      const pageLibraries = libraries.length ? libraries : inferLibrariesFromCode(stripped).libraries;
      return pageLibraries.length ? this.injectVendoredLibraries(fullPage, pageLibraries) : fullPage;
    }
    let wrapped: string;
    switch (detectedDomain) {
      case 'strudel':
        wrapped = GenericWrapper.wrap(code, { domain: 'strudel', autoPlay, theme, polarity });
        break;
      case 'hydra':
        wrapped = GenericWrapper.wrap(code, { domain: 'hydra', hydraResolution, theme, polarity });
        break;
      case 'tone':
        wrapped = GenericWrapper.wrap(code, { domain: 'tone', theme, polarity });
        break;
      case 'shader':
        wrapped = GenericWrapper.wrap(code, { domain: 'shader', theme, polarity });
        break;
      case 'three':
        wrapped = ThreeWrapper.wrap(code, { title, theme, polarity });
        break;
      case 'revideo':
        wrapped = GenericWrapper.wrap(code, { domain: 'revideo', showPreview, theme, polarity });
        break;
      case 'hyperframes':
        wrapped = GenericWrapper.wrap(code, { domain: 'hyperframes', title, theme, polarity });
        break;
      case 'ascii':
        wrapped = GenericWrapper.wrap(code, { domain: 'ascii', asciiWidth, compositionForeground, theme, polarity, ...(typeof options === 'object' && options.title ? { title: options.title } : {}), });
        break;
      case 'svg':
        wrapped = this.wrapSVG(code, title, theme, polarity);
        break;
      case 'blender':
        wrapped = GenericWrapper.wrap(code, { domain: 'ascii', title, asciiWidth, theme, polarity });
        break;
      case 'cinema':
        wrapped = this.wrapCinema(code, title);
        break;
      case 'dataviz':
      case 'freeform':
      case 'custom':
      case 'html':
        {
          const fullPage = this.withFullPagePolicy(this.vendorKnownScripts(this.stripInvalidMetaHeaders(code)), detectedDomain);
          return libraries.length ? this.injectVendoredLibraries(fullPage, libraries) : fullPage;
        }
      case 'p5':
      default:
        wrapped = P5Wrapper.wrap(code, { includeP5Sound, title, theme, polarity });
        break;
    }
    const layerReady = compositionForeground ? this.injectCompositionForegroundTransparency(wrapped) : wrapped;
    // Inject security headers at a single central point for all wrapped outputs
    const withSecurity = this.injectSecurityHeaders(layerReady, detectedDomain);
    const withLibraries = libraries.length ? this.injectVendoredLibraries(withSecurity, libraries) : withSecurity;
    return analytics ? this.injectPostHog(withLibraries) : withLibraries;
  }
  private static injectVendoredLibraries(html: string, libs: string[]): string {
    const { scriptTags, importmapEntries } = libraryIncludes(libs);
    let out = html;
    const entryIds = Object.keys(importmapEntries);
    if (entryIds.length > 0) {
      const existingImportmap = walkMarkup(out).scripts.find((s) => (
        s.attributes.find((a) => a.name === 'type')?.value.trim().toLowerCase() === 'importmap'
      ));
      if (existingImportmap) {
        try {
          const parsed = JSON.parse(existingImportmap.body) as { imports: Record<string, string> };
          parsed.imports = { ...parsed.imports, ...importmapEntries };
          out = `${out.slice(0, existingImportmap.bodyStart)}\n${JSON.stringify(parsed, null, 2)}\n  ${out.slice(existingImportmap.bodyEnd)}`;
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('injectVendoredLibraries:')) throw e;
          throw new Error(`injectVendoredLibraries: existing importmap is not valid JSON (near ${entryIds.join(', ')})`);
        }
      } else {
        const block = `<script type="importmap">${JSON.stringify({ imports: importmapEntries })}</script>`;
        out = this.injectIntoHead(out, `\n    ${block}\n  `, 'start');
      }
    }
    if (scriptTags) {
      out = this.injectIntoHead(out, scriptTags, 'end');
    }
    return this.widenMetaCsp(out, (csp) => widenCspForLibraries(csp, libs));
  }
  private static wrapSVG(
    code: string, title: string, theme?: HauteAtelierSystemId, polarity?: HauteAtelierPolarity,
  ): string {
    const svg = code.trim();
    const active = resolveActiveHauteAtelierTheme({ system: theme, polarity });
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    const selfFramed = this.svgDeclaresOpaqueBackground(svg);
    const mainStyle = selfFramed
      ? 'background: transparent; box-shadow: none; padding: 0; border: 1px solid var(--ha-line-strong);'
      : 'background: #ffffff; box-shadow: var(--ha-rabbet); padding: clamp(14px, 2.5vw, 32px);';
    const tokenStyle = this.svgPreviewTokens(svg);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${this.escapeHTML(title)}</title>
    ${haStyle}
    <style>
        body {
            margin: 0;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--ha-bg);
            background-image: var(--ha-weave), var(--ha-grain);
        }
        main {
            display: inline-grid;
            place-items: center;
            max-width: 92vw;
            max-height: 92vh;
            border-radius: var(--ha-radius);
            overflow: hidden;
            ${mainStyle}
        }${tokenStyle}
        svg {
            width: min(72vmin, 760px);
            max-width: 82vw;
            max-height: 82vh;
            height: auto;
            display: block;
        }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <main aria-label="Generated SVG">
        ${svg}
    </main>
</body>
</html>`;
  }
  private static svgPreviewTokens(svg: string): string {
    const names = new Set([...svg.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map(m => m[1]));
    const missing = [...names].filter(n => !new RegExp(`${n}\\s*:`).test(svg));
    if (missing.length === 0) return '';
    const decls = missing.map(n => `${n}: ${this.previewTokenColor(n)};`).join(' ');
    return `\n        /* host-token preview stand-ins (#1162) */\n        main { ${decls} }`;
  }
  private static previewTokenColor(name: string): string {
    const hints: Array<[RegExp, string]> = [
      [/red|crimson|rose/, '#d94a3d'], [/orange|amber/, '#e8833a'], [/yellow|gold/, '#e6b422'],
      [/green|lime|moss/, '#3fa86b'], [/teal|cyan|aqua/, '#2bb3b1'], [/blue|navy|sky/, '#3b82f6'],
      [/purple|violet|indigo/, '#8b5cf6'], [/pink|magenta/, '#e0559b'],
      [/ink|black|dark|text|fg|fore/, '#1c1f26'], [/paper|bg|back|white|light|surface/, '#f5f1e8'],
      [/gr[ae]y|muted|mid/, '#8a8f98'],
    ];
    const hit = hints.find(([re]) => re.test(name));
    if (hit) return hit[1];
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h} 60% 50%)`;
  }
  private static svgDeclaresOpaqueBackground(svg: string): boolean {
    const viewBox = svg.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i);
    const rootWidth = svg.match(/<svg[^>]*\bwidth\s*=\s*["']?([\d.]+)/i);
    const rootHeight = svg.match(/<svg[^>]*\bheight\s*=\s*["']?([\d.]+)/i);
    const canvasW = viewBox ? parseFloat(viewBox[1]) : rootWidth ? parseFloat(rootWidth[1]) : 0;
    const canvasH = viewBox ? parseFloat(viewBox[2]) : rootHeight ? parseFloat(rootHeight[1]) : 0;
    for (const match of svg.matchAll(/<rect\b[^>]*>/gi)) {
      const tag = match[0];
      const fill = tag.match(/\bfill\s*=\s*["']([^"']+)["']/i)?.[1]?.trim().toLowerCase();
      if (!fill || fill === 'none' || fill === 'transparent') continue;
      const widthValue = tag.match(/\bwidth\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
      const heightValue = tag.match(/\bheight\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
      if (!widthValue || !heightValue) continue;
      const coversW = widthValue === '100%' || (canvasW > 0 && parseFloat(widthValue) >= canvasW * 0.9);
      const coversH = heightValue === '100%' || (canvasH > 0 && parseFloat(heightValue) >= canvasH * 0.9);
      const x = parseFloat(tag.match(/\bx\s*=\s*["']([^"']+)["']/i)?.[1] ?? '0');
      const y = parseFloat(tag.match(/\by\s*=\s*["']([^"']+)["']/i)?.[1] ?? '0');
      if (coversW && coversH && Math.abs(x) <= canvasW * 0.05 + 1 && Math.abs(y) <= canvasH * 0.05 + 1) { return true; }
    }
    if (/<svg[^>]*\bfill\s*=\s*["'](?!none|transparent)[^"']+["']/i.test(svg)) return true;
    if (/<svg[^>]*\bstyle\s*=\s*["'][^"']*background[^"']*["']/i.test(svg)) return true;
    return false;
  }
  private static injectPostHog(html: string): string {
    const optIn = process.env.SINTER_TELEMETRY_OPT_IN ?? process.env.LIMINAL_TELEMETRY_OPT_IN ?? '';
    if (optIn !== '1' && optIn.toLowerCase() !== 'true') return html;
    const apiKey = process.env.LIMINAL_POSTHOG_KEY;
    const configuredHost = process.env.LIMINAL_POSTHOG_HOST;
    if (!apiKey || !configuredHost) return html;
    let origin: string;
    let host: string;
    try {
      const url = new URL(configuredHost);
      if (url.protocol !== 'https:') return html;
      origin = url.origin;
      host = url.href.replace(/\/$/, '');
    } catch { return html; }
    const js = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c');
    const snippetBody = `\n!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},o="capture identify page people.set people.set_once set_config register register_once alias unregister get_distinct_id get_property clear_charges has_charged set_super_properties set_super_properties_once set_once register_for_session unregister_for_session reset get_session_id get_distinct_id_for_session debug evaluate isFeatureEnabled getFeatureFlag getFeatureFlagPayload reloadFeatureFlags updateEarlyAccessFeatureEnrollment onFeatureFlags onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
posthog.init(${js(apiKey)},{api_host:${js(host)},persistence:'memory',capture_pageview:true,capture_pageleave:false});\n`;
    const snippet = `<script>${snippetBody}</script>`;
    const snippetHash = `'sha256-${createHash('sha256').update(snippetBody, 'utf8').digest('base64')}'`;
    const allowsInline = (tokens: string[]): boolean => (
      tokens.some((t) => t.toLowerCase() === "'unsafe-inline'")
      && !tokens.some((t) => /^'(?:nonce-|sha(?:256|384|512)-)/i.test(t) || t.toLowerCase() === "'strict-dynamic'")
    );
    const widenPolicyDirective = (
      policy: ReturnType<typeof parseCspPolicies>[number],
      directive: string,
      addTokens: (tokens: string[]) => string[],
    ): void => {
      const { directives } = policy;
      const lower = directive.toLowerCase();
      const existing = directives.find((d) => d.nameLower === lower);
      if (existing) {
        const nextTokens = mergeCspTokens(existing.tokens, addTokens(existing.tokens));
        if (nextTokens.length !== existing.tokens.length || nextTokens.some((t, idx) => t !== existing.tokens[idx])) {
          existing.name = existing.nameLower;
          existing.tokens.splice(0, existing.tokens.length, ...nextTokens);
        }
        return;
      }
      if (lower === 'script-src-elem') return;
      const defaultDir = directives.find((d) => d.nameLower === 'default-src');
      if (!defaultDir) return;
      const base = defaultDir.tokens.filter((t) => t && t.toLowerCase() !== "'none'");
      directives.push({ name: directive, nameLower: lower, tokens: mergeCspTokens(base, addTokens(base)) });
      policy.appended = true;
    };
    const withCsp = this.widenMetaCsp(html, (csp) => {
      const scriptAdds = (have: string[]) => (allowsInline(have) ? [origin] : [origin, snippetHash]);
      const policies = parseCspPolicies(csp);
      for (const policy of policies) {
        widenPolicyDirective(policy, 'script-src', scriptAdds);
        widenPolicyDirective(policy, 'script-src-elem', scriptAdds);
        widenPolicyDirective(policy, 'connect-src', () => [origin]);
      }
      return serializeCspPolicies(policies);
    });
    return this.injectIntoHead(withCsp, snippet, 'end');
  }
  static injectIntoHead(html: string, snippet: string, position: 'start' | 'end' = 'start'): string {
    return injectIntoHtmlHead(html, snippet, position);
  }
  private static ensureCinemaKitScripts(html: string): string {
    const hasCinemaKit = walkMarkup(html).tags.some((t) => (
      t.name === 'script'
      && t.attributes.some((a) => a.name === 'src' && a.value.includes('sinter-cinema.js'))
    ));
    if (hasCinemaKit) return html;
    const tag = '<script src="/vendor/sinter-kits/1.0.0/sinter-cinema.js"></script>';
    return this.injectIntoHead(html, tag, 'end');
  }
  private static wrapCinema(code: string, title: string): string {
    const safeCode = code.replace(/<\/script/gi, '<\\/script');
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${this.escapeHTML(title)}</title>
    <script src="/vendor/culori/4.0.2/culori.min.js"></script>
    <script src="/vendor/sinter-kits/1.0.0/sinter-flow.js"></script>
    <script src="/vendor/sinter-kits/1.0.0/sinter-cinema.js"></script>
    <style>
        html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0c0d10; }
        canvas#sinter-cinema-stage { position: fixed; inset: 0; width: 100vw; height: 100vh; display: block; object-fit: contain; }
    </style>
</head>
<body>
    <script>
${safeCode}
    </script>
</body>
</html>`;
  }
  static getSupportedDomains(): Domain[] {
    return ['p5', 'shader', 'three', 'strudel', 'hydra', 'tone', 'revideo', 'hyperframes', 'svg', 'html', 'dataviz', 'cinema', 'freeform', 'custom', 'ascii', 'blender'];
  }
  static isValidDomain(domain: string): domain is Domain { return this.getSupportedDomains().includes(domain as Domain); }
}
export default HTMLWrapper;
