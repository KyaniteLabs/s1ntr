import { isAlreadyWrapped } from '../../core/validators/types.js';
import { HTMLWrapper } from '../../utils/htmlWrapper.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme } from '../../config/HauteAtelierThemes.js';
const SECURITY_HEADERS = [ '<meta name="referrer" content="strict-origin-when-cross-origin">', "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'none'; font-src 'self'; base-uri 'none'; form-action 'none';\">", ];
function escapeTitleHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export interface KineticWrapOptions { title?: string; }
export class KineticWrapper {
  static wrap(code: string, options?: KineticWrapOptions): string {
    if (this.isAlreadyWrapped(code)) { return this.withSecurityHeaders(code.trim()); }
    const title = escapeTitleHtml(options?.title ?? 'Kinetic Artwork');
    const headers = SECURITY_HEADERS.join('\n    ');
    const active = resolveActiveHauteAtelierTheme();
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    ${headers}
    ${haStyle}
    <style>
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
      html, body { width: 100%; height: 100%; overflow: hidden; background: var(--ha-deep, #14171c); color: var(--ha-text, #f1f5f7); }
      .kinetic-canvas { width: 100%; height: 100%; position: relative; overflow: hidden; }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <div class="kinetic-canvas">
${this.extractBody(code)}
    </div>
</body>
</html>`;
  }
  private static withSecurityHeaders(page: string): string {
    const headers = SECURITY_HEADERS.join('');
    if (page.includes(headers)) return page;
    return HTMLWrapper.injectIntoHead(page, headers, 'start');
  }
  private static isAlreadyWrapped(code: string): boolean {
    return isAlreadyWrapped(code);
  }
  private static extractBody(code: string): string {
    const bodyMatch = code.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) { return bodyMatch[1].trim(); }
    return code.replace(/^[\s\S]*?(?=<body)/i, '').replace(/<\/body>[\s\S]*/i, '').trim() || code.trim();
  }
}
