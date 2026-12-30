import { SECURITY_HEADERS } from './SecurityHeaders.js';
import { VENDOR_ASSETS } from '../../utils/vendorAssets.js';
import { scriptSafe } from '../../utils/scriptEmbed.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme, type HauteAtelierPolarity, type HauteAtelierSystemId, } from '../../config/HauteAtelierThemes.js';
import { isAlreadyWrapped } from '../validators/types.js';
const THREE_CDN = VENDOR_ASSETS.threeModule;
function escapeTitleHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export interface ThreeWrapOptions { title?: string; theme?: HauteAtelierSystemId; polarity?: HauteAtelierPolarity; }
export interface ThreeEmbedOptions { containerId?: string; }
export class ThreeWrapper {
  static isContainerBound(code: string): boolean {
    const hasContainerSize = /\bcontainer\.client(?:Width|Height)\b/.test(code);
    const hasContainerMount = /\bcontainer\.appendChild\s*\(\s*renderer\.domElement\s*\)/.test(code);
    const usesGlobalViewport = /\b(?:document\.body\.appendChild|window\.inner(?:Width|Height))\b/.test(code);
    return hasContainerSize && hasContainerMount && !usesGlobalViewport;
  }
  static wrapEmbed(code: string, options: ThreeEmbedOptions = {}): string {
    const containerLookup = options.containerId
      ? `document.getElementById(${JSON.stringify(options.containerId)})`
      : 'document.currentScript && document.currentScript.parentElement';
    const adapted = code
      .replace(/\bwindow\.innerWidth\b/g, '(container.clientWidth || 1)')
      .replace(/\bwindow\.innerHeight\b/g, '(container.clientHeight || 1)')
      .replace(/\bdocument\.body\.appendChild\s*\(\s*renderer\.domElement\s*\)/g, 'container.appendChild(renderer.domElement)');
    return `<script>\n(function(container) {\n  if (!container) return;\n  ${scriptSafe(adapted)}\n})(${containerLookup});\n</script>`;
  }
  static detect(code: string): boolean {
    const hasDoctype = code.trim().startsWith('<!DOCTYPE html>');
    const hasHTMLTag = /<html[^>]*>/i.test(code);
    const hasThreeImport = /import.*\bfrom\s+['"]three['"]|from\s+['"]@three\/foundation['"]/.test(code);
    const hasImportMap = /<script\s+type="importmap">/.test(code);
    const hasTHREE = /\bTHREE\./.test(code);
    const hasThreeClasses = /\bnew\s+THREE\.(Scene|Camera|PerspectiveCamera|WebGLRenderer)\b/.test(code);
    return (hasDoctype && hasHTMLTag && (hasThreeImport || hasImportMap)) || (hasTHREE && (hasThreeClasses || code.includes('Scene'))) || hasThreeImport;
  }
  static wrap(code: string, options: ThreeWrapOptions = {}): string {
    const { title = 'Three.js Scene' } = options;
    if (isAlreadyWrapped(code)) { return code; }
    const activeTheme = resolveActiveHauteAtelierTheme({ system: options.theme, polarity: options.polarity });
    const haStyle = buildHauteAtelierWrapperStyleBlock(activeTheme.system, activeTheme.polarity);
    const hasThreeImport = /\bimport\b[\s\S]*?\bfrom\s+['"](?:three|https:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net)\/(?:npm\/)?three)/m.test(code);
    const moduleCode = hasThreeImport ? code : `import * as THREE from 'three';\n${code}`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${SECURITY_HEADERS.trim()}
    <title>${escapeTitleHtml(title)}</title>
    ${haStyle}
    <style>
        body { margin: 0; overflow: hidden; background: var(--ha-deep); }
        canvas { display: block; }
    </style>
</head>
<body data-sinter-theme="${activeTheme.system}" data-sinter-mode="${activeTheme.polarity}">
    <!-- Vendor-local three only (#924, zero CDN). Addon prefix mappings were
         dropped: examples/jsm imports are rejected by generator validation,
         and a mapping to a path we do not serve would fail silently. -->
    <script type="importmap">
    {
        "imports": {
            "three": "${THREE_CDN}"
        }
    }
    </script>
    <script type="module">
${scriptSafe(moduleCode)}
    </script>
</body>
</html>`;
  }
}
export default ThreeWrapper;
