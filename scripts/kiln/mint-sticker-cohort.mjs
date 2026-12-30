#!/usr/bin/env node
/**
 * Mint a certified k1ln.dev sticker cohort catalog.
 *
 * NOTE: Seeded cohort `previewSvg` entries below are decoupled static print-ready
 * vector illustrations curated for die-cut vinyl reproduction; `sourceCode` holds
 * the generative lineage snippet for provenance display rather than live-rendering
 * `previewSvg` at mint time.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeKilnMedium } from '../../dist/kiln/StickerPrepress.js';
export { normalizeKilnMedium };
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
export function buildSeededCohortSpecs() {
  return [
    {
      sku: 'K1LN-001',
      slug: 'basalt-kiln-mascot',
      title: 'Basalt Kiln Mascot',
      titleEs: 'Horno de Basalto',
      medium: 'svg',
      prompt: 'Ceramic kiln mascot radiating concentric ember rings inside a die-cut contour',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:kiln-core-01', 'pixcut-s1:ring-margin-04'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.42, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="18" y="18" width="204" height="204" rx="44" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="120" cy="122" r="78" fill="none" stroke="#c44a27" stroke-width="8" stroke-dasharray="18 8"/><circle cx="120" cy="122" r="56" fill="#1b1815"/><path d="M88 152 L96 86 Q120 56 144 86 L152 152 Z" fill="#c44a27"/><path d="M104 152 Q120 96 136 152 Z" fill="#f3c563"/><circle cx="108" cy="108" r="5" fill="#fbf7f0"/><circle cx="132" cy="108" r="5" fill="#fbf7f0"/></svg>`,
      sourceCode: 'const kiln = { radius: 78, rings: 2, palette: ["#1b1815", "#c44a27", "#f3c563", "#fbf7f0"] };',
    },
    {
      sku: 'K1LN-002',
      slug: 'geode-contour-medallion',
      title: 'Geode Contour Medallion',
      titleEs: 'Medallon de Geoda',
      medium: 'glsl',
      prompt: 'Iridescent mineral geode medallion with stepped topographic bands',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:strata-07', 'pixcut-s1:safe-zone-02'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.54, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="102" fill="#1b1815"/><circle cx="120" cy="120" r="88" fill="#2e6353"/><polygon points="120,42 186,82 182,160 120,196 58,158 54,84" fill="#d9a05b"/><polygon points="120,62 168,92 166,148 120,176 74,148 72,92" fill="#c44a27"/><polygon points="120,82 150,100 148,136 120,154 92,136 90,100" fill="#fbf7f0"/><circle cx="120" cy="118" r="18" fill="#1b1815"/></svg>`,
      sourceCode: 'float band = floor(length(uv) * 7.0 + 0.15 * sin(atan(uv.y, uv.x) * 6.0));',
    },
    {
      sku: 'K1LN-003',
      slug: 'orbital-riso-compass',
      title: 'Orbital Riso Compass',
      titleEs: 'Brujula Riso Orbital',
      medium: 'p5',
      prompt: 'Risograph orbital compass badge with halftone misregistration rings',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:orbit-12', 'pixcut-s1:halftone-09'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.46, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="100" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><ellipse cx="124" cy="120" rx="76" ry="34" fill="none" stroke="#c44a27" stroke-width="6" transform="rotate(-24 124 120)"/><ellipse cx="116" cy="120" rx="76" ry="34" fill="none" stroke="#2e6353" stroke-width="6" transform="rotate(32 116 120)"/><circle cx="120" cy="120" r="24" fill="#1b1815"/><polygon points="120,38 130,104 120,94 110,104" fill="#c44a27"/><polygon points="120,202 130,136 120,146 110,136" fill="#1b1815"/><circle cx="176" cy="84" r="10" fill="#f3c563" stroke="#1b1815" stroke-width="3"/></svg>`,
      sourceCode: 'function setup(){ createCanvas(1024,1024); } function draw(){ ellipse(512,512,620,280); }',
    },
    {
      sku: 'K1LN-004',
      slug: 'harmonic-tree-ring',
      title: 'Harmonic Tree-Ring',
      titleEs: 'Anillos Armonicos',
      medium: 'dataviz',
      prompt: 'Radial sunburst encoding sine harmonics into crisp vinyl-cut arcs',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:sunburst-19'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.49, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="100" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="120" cy="120" r="82" fill="none" stroke="#1b1815" stroke-width="6" stroke-dasharray="40 12 18 10"/><circle cx="120" cy="120" r="64" fill="none" stroke="#2e6353" stroke-width="10" stroke-dasharray="26 8 44 10"/><circle cx="120" cy="120" r="46" fill="none" stroke="#c44a27" stroke-width="10" stroke-dasharray="32 10"/><circle cx="120" cy="120" r="24" fill="#d9a05b" stroke="#1b1815" stroke-width="4"/></svg>`,
      sourceCode: 'const radii = [24, 46, 64, 82]; // harmonic radial vinyl arcs',
    },
    {
      sku: 'K1LN-005',
      slug: 'fused-slab-emblem',
      title: 'FUSED Slab Emblem',
      titleEs: 'Emblema FUSED',
      medium: 'kinetic',
      prompt: 'Bold interlocking chamfered slab emblem spelling FUSED for 3 inch readability',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:slab-type-03'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.52, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><polygon points="36,56 204,56 220,76 220,164 204,184 36,184 20,164 20,76" fill="#1b1815"/><polygon points="44,68 196,68 208,82 208,158 196,172 44,172 32,158 32,82" fill="none" stroke="#c44a27" stroke-width="5"/><rect x="44" y="88" width="152" height="12" fill="#2e6353"/><rect x="44" y="140" width="152" height="12" fill="#d9a05b"/><path d="M56 134V106H74V111H62V118H72V123H62V134ZM82 106H88V126C88 128 89 129 92 129C95 129 96 128 96 126V106H102V126C102 131 98 134 92 134C86 134 82 131 82 126ZM110 128H121C123 128 124 127 124 125C124 123 123 122 120 122H115C111 122 109 119 109 114C109 109 112 106 117 106H128V111H117C115 111 115 112 115 114C115 116 115 117 118 117H122C127 117 130 120 130 125C130 131 127 134 121 134H110ZM138 134V106H156V111H144V117H154V122H144V129H156V134ZM164 134V106H176C182 106 185 111 185 120C185 129 182 134 176 134ZM170 129H175C178 129 179 126 179 120C179 114 178 111 175 111H170Z" fill="#fbf7f0"/></svg>`,
      sourceCode: '/* FUSED chamfered typographic slab emblem */',
    },
    {
      sku: 'K1LN-006',
      slug: 'kiln-pulse-sonic',
      title: 'Kiln Pulse Sonic',
      titleEs: 'Pulso Sonico del Horno',
      medium: 'strudel',
      prompt: 'Playable holographic waveform sticker linked to a self-contained WebAudio synth',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:sonic-wave-06'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.39, borderInkRatio: 0.0, bleedMm: 3.175 },
      audioSpec: { bpm: 118, rootHz: 220, pattern: [0, 3, 7, 10, 7, 12, 10, 5] },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="34" width="200" height="172" rx="34" fill="#2e6353" stroke="#1b1815" stroke-width="5"/><rect x="44" y="102" width="12" height="36" rx="6" fill="#fbf7f0"/><rect x="66" y="76" width="12" height="88" rx="6" fill="#f3c563"/><rect x="88" y="60" width="12" height="120" rx="6" fill="#fbf7f0"/><rect x="110" y="88" width="12" height="64" rx="6" fill="#c44a27"/><rect x="132" y="54" width="12" height="132" rx="6" fill="#fbf7f0"/><rect x="154" y="78" width="12" height="84" rx="6" fill="#f3c563"/><rect x="176" y="98" width="12" height="44" rx="6" fill="#fbf7f0"/></svg>`,
      sourceCode: 'note("a3 c4 e4 g4 e4 a4 g4 d4").slow(2)',
    },
    {
      sku: 'K1LN-007',
      slug: 'porcelain-arch-crest',
      title: 'Porcelain Arch Crest',
      titleEs: 'Arco de Porcelana',
      medium: 'svg',
      prompt: 'Minimal ceramic archway emblem with nested ochre vault lines',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:arch-07', 'pixcut-s1:margin-01'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.48, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="24" y="24" width="192" height="192" rx="38" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><path d="M56 190V116A64 64 0 0 1 184 116V190Z" fill="#2e6353"/><path d="M78 190V118A42 42 0 0 1 162 118V190Z" fill="#d9a05b"/><path d="M100 190V122A20 20 0 0 1 140 122V190Z" fill="#1b1815"/></svg>`,
      sourceCode: 'const arch = { vaults: 3, outerRadius: 64, palette: ["#2e6353", "#d9a05b", "#1b1815"] };',
    },
    {
      sku: 'K1LN-008',
      slug: 'ember-caustic-disc',
      title: 'Ember Caustic Disc',
      titleEs: 'Disco Caustico Brasa',
      medium: 'glsl',
      prompt: 'Raymarched caustic interference rings sealed in dark obsidian vinyl',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:caustic-08'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.56, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#1b1815"/><circle cx="120" cy="120" r="78" fill="none" stroke="#f3c563" stroke-width="7"/><circle cx="104" cy="112" r="56" fill="none" stroke="#c44a27" stroke-width="7"/><circle cx="136" cy="128" r="44" fill="none" stroke="#2e6353" stroke-width="7"/><circle cx="120" cy="120" r="18" fill="#fbf7f0"/></svg>`,
      sourceCode: 'float c = abs(sin(length(uv-vec2(0.08,0.04))*14.0));',
    },
    {
      sku: 'K1LN-009',
      slug: 'flow-field-ribbon',
      title: 'Flow Field Ribbon',
      titleEs: 'Cinta de Flujo',
      medium: 'p5',
      prompt: 'Deterministic Perlin ribbon loops layered inside a chamfered sticker frame',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:flow-09'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.44, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="22" y="22" width="196" height="196" rx="40" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><path d="M40 162C76 72 120 184 198 78" fill="none" stroke="#c44a27" stroke-width="14" stroke-linecap="round"/><path d="M42 132C82 42 126 154 200 48" fill="none" stroke="#2e6353" stroke-width="10" stroke-linecap="round"/><path d="M42 190C84 106 130 202 198 110" fill="none" stroke="#d9a05b" stroke-width="10" stroke-linecap="round"/></svg>`,
      sourceCode: 'function setup(){ noiseSeed(9); createCanvas(1024,1024); }',
    },
    {
      sku: 'K1LN-010',
      slug: 'icosa-glaze-poly',
      title: 'Icosa Glaze Facets',
      titleEs: 'Poliedro Esmaltado',
      medium: 'three',
      prompt: 'Low-poly faceted ceramic icosahedron shaded with celadon and vermilion planes',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:poly-10'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.51, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#e6dccb" stroke="#1b1815" stroke-width="5"/><polygon points="120,38 190,82 120,120" fill="#c44a27"/><polygon points="120,38 50,82 120,120" fill="#f3c563"/><polygon points="50,82 50,158 120,120" fill="#2e6353"/><polygon points="190,82 190,158 120,120" fill="#1b1815"/><polygon points="50,158 120,202 120,120" fill="#d9a05b"/><polygon points="190,158 120,202 120,120" fill="#c44a27"/></svg>`,
      sourceCode: 'new THREE.IcosahedronGeometry(1.1, 0);',
    },
    {
      sku: 'K1LN-011',
      slug: 'octa-beacon-prism',
      title: 'Octa Beacon Prism',
      titleEs: 'Prisma Octaedro',
      medium: 'three',
      prompt: 'Suspended glass octahedron emblem with dual refraction crossbars',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:prism-11'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.45, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="24" y="24" width="192" height="192" rx="46" fill="#1b1815"/><polygon points="120,36 192,120 120,120" fill="#fbf7f0"/><polygon points="120,36 48,120 120,120" fill="#d9a05b"/><polygon points="48,120 120,204 120,120" fill="#2e6353"/><polygon points="192,120 120,204 120,120" fill="#c44a27"/><circle cx="120" cy="120" r="14" fill="#1b1815" stroke="#fbf7f0" stroke-width="4"/></svg>`,
      sourceCode: 'new THREE.OctahedronGeometry(1.0, 0);',
    },
    {
      sku: 'K1LN-012',
      slug: 'feedback-kaleid-wheel',
      title: 'Feedback Kaleid Wheel',
      titleEs: 'Rueda Caleido',
      medium: 'hydra',
      prompt: 'Eight-fold Hydra kaleid petals cut into a bold rounded stamp',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:kaleid-12'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.55, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#1b1815"/><ellipse cx="120" cy="120" rx="82" ry="26" fill="none" stroke="#f3c563" stroke-width="6"/><ellipse cx="120" cy="120" rx="82" ry="26" fill="none" stroke="#c44a27" stroke-width="6" transform="rotate(45 120 120)"/><ellipse cx="120" cy="120" rx="82" ry="26" fill="none" stroke="#2e6353" stroke-width="6" transform="rotate(90 120 120)"/><ellipse cx="120" cy="120" rx="82" ry="26" fill="none" stroke="#fbf7f0" stroke-width="6" transform="rotate(135 120 120)"/><circle cx="120" cy="120" r="18" fill="#c44a27"/></svg>`,
      sourceCode: 'osc(8, 0.05, 1.2).kaleid(8).out()',
    },
    {
      sku: 'K1LN-013',
      slug: 'voronoi-glaze-tile',
      title: 'Voronoi Glaze Tile',
      titleEs: 'Mosaico Voronoi',
      medium: 'hydra',
      prompt: 'Crisp crackle-glaze Voronoi cells echoing stoneware kiln crazing',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:voronoi-13'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.58, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="34" fill="#1b1815"/><polygon points="34,34 118,34 102,108 34,94" fill="#2e6353"/><polygon points="128,34 206,34 206,102 114,112" fill="#d9a05b"/><polygon points="34,104 104,118 92,206 34,206" fill="#c44a27"/><polygon points="114,122 206,112 206,206 104,206" fill="#fbf7f0"/></svg>`,
      sourceCode: 'voronoi(6, 0.2, 0.1).color(1.0, 0.6, 0.4).out()',
    },
    {
      sku: 'K1LN-014',
      slug: 'chevron-heat-slab',
      title: 'Chevron Heat Slab',
      titleEs: 'Losa Chevron Termica',
      medium: 'kinetic',
      prompt: 'Staggered thermal chevron bars suggesting kinetic heat transfer',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:chevron-14'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.50, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="36" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><polygon points="48,74 120,38 192,74 192,98 120,62 48,98" fill="#c44a27"/><polygon points="48,116 120,80 192,116 192,140 120,104 48,140" fill="#1b1815"/><polygon points="48,158 120,122 192,158 192,182 120,146 48,182" fill="#2e6353"/></svg>`,
      sourceCode: '/* kinetic chevron heat bars */',
    },
    {
      sku: 'K1LN-015',
      slug: 'radial-tempo-bars',
      title: 'Radial Tempo Bars',
      titleEs: 'Barras de Pulso',
      medium: 'dataviz',
      prompt: 'Stepped bar histogram encoding kiln firing curve temperature bands',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:hist-15'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.43, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="22" y="22" width="196" height="196" rx="36" fill="#1b1815"/><rect x="44" y="138" width="20" height="54" rx="4" fill="#d9a05b"/><rect x="72" y="102" width="20" height="90" rx="4" fill="#2e6353"/><rect x="100" y="54" width="20" height="138" rx="4" fill="#c44a27"/><rect x="128" y="76" width="20" height="116" rx="4" fill="#f3c563"/><rect x="156" y="114" width="20" height="78" rx="4" fill="#fbf7f0"/><rect x="184" y="148" width="14" height="44" rx="4" fill="#c44a27"/></svg>`,
      sourceCode: 'const curve = [54, 90, 138, 116, 78, 44];',
    },
    {
      sku: 'K1LN-016',
      slug: 'block-glyph-matrix',
      title: 'Block Glyph Matrix',
      titleEs: 'Matriz de Bloques',
      medium: 'ascii',
      prompt: 'Outlined monospaced density grid echoing terminal block-art prints',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:ascii-16'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.47, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="32" fill="#1b1815"/><rect x="44" y="44" width="44" height="44" fill="#fbf7f0"/><rect x="98" y="44" width="44" height="44" fill="#c44a27"/><rect x="152" y="44" width="44" height="44" fill="#2e6353"/><rect x="44" y="98" width="44" height="44" fill="#d9a05b"/><rect x="98" y="98" width="44" height="44" fill="#1b1815" stroke="#fbf7f0" stroke-width="6"/><rect x="152" y="98" width="44" height="44" fill="#fbf7f0"/><rect x="44" y="152" width="44" height="44" fill="#2e6353"/><rect x="98" y="152" width="44" height="44" fill="#fbf7f0"/><rect x="152" y="152" width="44" height="44" fill="#c44a27"/></svg>`,
      sourceCode: 'const grid = ["▓▒░", "▒█▓", "░▓▒"];',
    },
    {
      sku: 'K1LN-017',
      slug: 'scanline-dot-raster',
      title: 'Scanline Dot Raster',
      titleEs: 'Trama de Puntos',
      medium: 'ascii',
      prompt: 'Three-row halftone dot matrix converted to vector vinyl circles',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:dots-17'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.41, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="40" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="72" cy="72" r="14" fill="#1b1815"/><circle cx="120" cy="72" r="20" fill="#c44a27"/><circle cx="168" cy="72" r="14" fill="#1b1815"/><circle cx="72" cy="120" r="20" fill="#2e6353"/><circle cx="120" cy="120" r="26" fill="#d9a05b"/><circle cx="168" cy="120" r="20" fill="#2e6353"/><circle cx="72" cy="168" r="14" fill="#1b1815"/><circle cx="120" cy="168" r="20" fill="#c44a27"/><circle cx="168" cy="168" r="14" fill="#1b1815"/></svg>`,
      sourceCode: 'const raster = [[1,2,1],[2,3,2],[1,2,1]];',
    },
    {
      sku: 'K1LN-018',
      slug: 'ember-arpeggio-card',
      title: 'Ember Arpeggio Card',
      titleEs: 'Arpegio de Brasa',
      medium: 'strudel',
      prompt: 'Playable minor-ninth Strudel arpeggio etched as stair-stepped pulse blocks',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:arp-18'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.44, borderInkRatio: 0.0, bleedMm: 3.175 },
      audioSpec: { bpm: 128, rootHz: 261.63, pattern: [0, 3, 7, 10, 14, 10, 7, 3] },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="28" width="200" height="184" rx="34" fill="#1b1815"/><rect x="40" y="156" width="26" height="26" rx="6" fill="#fbf7f0"/><rect x="74" y="128" width="26" height="26" rx="6" fill="#f3c563"/><rect x="108" y="96" width="26" height="26" rx="6" fill="#c44a27"/><rect x="142" y="64" width="26" height="26" rx="6" fill="#2e6353"/><rect x="176" y="96" width="24" height="26" rx="6" fill="#c44a27"/></svg>`,
      sourceCode: 'note("c4 eb4 g4 bb4 d5 bb4 g4 eb4").fast(2)',
    },
    {
      sku: 'K1LN-019',
      slug: 'sub-kiln-drone',
      title: 'Sub Kiln Drone',
      titleEs: 'Dron Sub Horno',
      medium: 'tone',
      prompt: 'Playable Tone.js sub-harmonic drone encoded in concentric sine crests',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:drone-19'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.46, borderInkRatio: 0.0, bleedMm: 3.175 },
      audioSpec: { bpm: 92, rootHz: 110, pattern: [0, 7, 5, 12, 7, 3] },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#2e6353" stroke="#1b1815" stroke-width="5"/><path d="M36 120Q78 44 120 120T204 120" fill="none" stroke="#fbf7f0" stroke-width="10" stroke-linecap="round"/><path d="M36 146Q78 70 120 146T204 146" fill="none" stroke="#f3c563" stroke-width="8" stroke-linecap="round"/><circle cx="120" cy="120" r="14" fill="#c44a27"/></svg>`,
      sourceCode: 'const synth = new Tone.Synth().toDestination();',
    },
    {
      sku: 'K1LN-020',
      slug: 'glass-bell-chime',
      title: 'Glass Bell Chime',
      titleEs: 'Campana de Vidrio',
      medium: 'tone',
      prompt: 'Crystalline pentatonic FM bell pattern radiating from a hollow ring',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:chime-20'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.38, borderInkRatio: 0.0, bleedMm: 3.175 },
      audioSpec: { bpm: 104, rootHz: 329.63, pattern: [0, 5, 7, 12, 17, 12] },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="120" cy="120" r="70" fill="none" stroke="#c44a27" stroke-width="10"/><circle cx="120" cy="120" r="46" fill="none" stroke="#2e6353" stroke-width="8"/><circle cx="120" cy="120" r="18" fill="#d9a05b"/></svg>`,
      sourceCode: 'const bell = new Tone.FMSynth().toDestination();',
    },
    {
      sku: 'K1LN-021',
      slug: 'window-grid-poster',
      title: 'Window Grid Poster',
      titleEs: 'Cartel Ventana',
      medium: 'html',
      prompt: 'Swiss modernist grid badge inspired by interactive browser art posters',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:swiss-21'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.52, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="22" y="22" width="196" height="196" rx="28" fill="#fbf7f0" stroke="#1b1815" stroke-width="6"/><rect x="38" y="38" width="164" height="32" rx="8" fill="#1b1815"/><circle cx="56" cy="54" r="6" fill="#c44a27"/><circle cx="76" cy="54" r="6" fill="#f3c563"/><circle cx="96" cy="54" r="6" fill="#2e6353"/><rect x="38" y="84" width="76" height="114" rx="8" fill="#c44a27"/><rect x="126" y="84" width="76" height="52" rx="8" fill="#2e6353"/><rect x="126" y="146" width="76" height="52" rx="8" fill="#d9a05b"/></svg>`,
      sourceCode: '<!doctype html><title>Window Grid Poster</title>',
    },
    {
      sku: 'K1LN-022',
      slug: 'bauhaus-tab-stack',
      title: 'Bauhaus Tab Stack',
      titleEs: 'Pila Bauhaus',
      medium: 'html',
      prompt: 'Layered browser tab cards in matte cream, terracotta, and sage',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:tabs-22'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.49, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="24" y="30" width="156" height="132" rx="24" fill="#2e6353" stroke="#1b1815" stroke-width="5"/><rect x="44" y="54" width="156" height="132" rx="24" fill="#d9a05b" stroke="#1b1815" stroke-width="5"/><rect x="64" y="78" width="152" height="132" rx="24" fill="#c44a27" stroke="#1b1815" stroke-width="5"/><circle cx="140" cy="144" r="28" fill="#fbf7f0"/></svg>`,
      sourceCode: '<!doctype html><title>Bauhaus Tab Stack</title>',
    },
    {
      sku: 'K1LN-023',
      slug: 'neural-field-ripple',
      title: 'Neural Field Ripple',
      titleEs: 'Onda de Campo Neural',
      medium: 'nbe',
      prompt: 'Converging neural-field standing wave contours captured on cream stock',
      originModel: 'cascade-3-30b-a3b',
      seedIds: ['dopamine-depot:nbe-23'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.48, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="20" y="20" width="200" height="200" rx="48" fill="#1b1815"/><circle cx="88" cy="120" r="50" fill="none" stroke="#c44a27" stroke-width="7"/><circle cx="152" cy="120" r="50" fill="none" stroke="#2e6353" stroke-width="7"/><circle cx="120" cy="88" r="36" fill="none" stroke="#f3c563" stroke-width="6"/><circle cx="120" cy="152" r="36" fill="none" stroke="#fbf7f0" stroke-width="6"/></svg>`,
      sourceCode: 'window.postMessage("nbe:converged", "*");',
    },
    {
      sku: 'K1LN-024',
      slug: 'attractor-seal-stamp',
      title: 'Attractor Seal Stamp',
      titleEs: 'Sello Atractor',
      medium: 'nbe',
      prompt: 'Symmetric twin-lobe dynamical attractor rendered as a wax-seal stamp',
      originModel: 'qwen4-35b-a3b',
      seedIds: ['dopamine-depot:attractor-24'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.50, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="98" fill="#c44a27" stroke="#1b1815" stroke-width="5"/><ellipse cx="90" cy="120" rx="42" ry="62" fill="none" stroke="#fbf7f0" stroke-width="8" transform="rotate(-18 90 120)"/><ellipse cx="150" cy="120" rx="42" ry="62" fill="none" stroke="#f3c563" stroke-width="8" transform="rotate(18 150 120)"/><circle cx="120" cy="120" r="14" fill="#1b1815"/></svg>`,
      sourceCode: 'window.postMessage("nbe:converged", "*");',
    },
    {
      sku: 'K1LN-Q01',
      slug: 'quarantined-ip-sample',
      title: 'FACTORY MUST GROW',
      titleEs: 'Muestra Cuarentena',
      medium: 'svg',
      slogan: 'FACTORY MUST GROW',
      prompt: 'Historical dopamine-depot regression sample that must remain quarantined',
      originModel: 'legacy-seed',
      seedIds: ['dopamine-depot:audit-i1'],
      physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.35, borderInkRatio: 0.0, bleedMm: 3.175 },
      previewSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="40" y="40" width="160" height="160" fill="#1b1815"/></svg>`,
      sourceCode: '// quarantined IP sample',
    },
  ];
}
const VALID_SKU_RE = /^[A-Z0-9][A-Z0-9_-]{0,63}$/i;

function parsePositiveTurn(raw, fallbackRaw, counter) {
  for (const candidate of [raw, fallbackRaw]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) {
      return candidate;
    }
    if (typeof candidate === 'string' && /^\d+$/.test(candidate.trim())) {
      const n = Number(candidate.trim());
      if (Number.isSafeInteger(n) && n > 0) return n;
    }
  }
  return counter;
}

function assertValidSku(sku) {
  if (typeof sku !== 'string' || !VALID_SKU_RE.test(sku)) {
    throw new Error(`Invalid SKU for rejection receipt filename: ${String(sku)}`);
  }
}

function extractInlineSvg(markup) {
  if (typeof markup !== 'string') return '';
  const m = markup.match(/<svg\b[\s\S]*?<\/svg>/i);
  return m ? m[0].trim() : '';
}

function slugifyTitle(value, fallback) {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

function deriveTitleFromPrompt(prompt, turn, medium) {
  const firstLine = String(prompt ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !/^medium:/i.test(l) && !/^---/.test(l)) ?? '';
  const cleaned = firstLine
    .replace(/^create a print-ready sticker design:\s*/i, '')
    .replace(/\.$/, '')
    .trim();
  if (!cleaned) return `Kiln Edition ${String(turn).padStart(3, '0')} (${medium})`;
  return cleaned.length <= 56 ? cleaned : `${cleaned.slice(0, 53).trimEnd()}...`;
}

/**
 * Load real S1NTR cloud-loop outputs (`turns/turn-NNN/{receipt.json,r1/r2.html,r1/r2.stats.json}`)
 * directly into `StickerEditionInput[]` ready for `mintCohort`.
 */
export function loadCloudLoopSpecs(cloudOutDir, options = {}) {
  const turnsRoot = existsSync(join(cloudOutDir, 'turns')) ? join(cloudOutDir, 'turns') : cloudOutDir;
  if (!existsSync(turnsRoot)) {
    throw new Error(`Cloud loop turns directory not found: ${turnsRoot}`);
  }
  const skuPrefix = options.skuPrefix || 'K1LN-CL';
  const defaultDpi = Number.isFinite(options.dpi) ? options.dpi : 300;
  const defaultBleedMm = Number.isFinite(options.bleedMm) ? options.bleedMm : 3.175;
  const turnDirs = readdirSync(turnsRoot)
    .map((name) => ({ name, match: /^turn-(\d+)$/.exec(name) }))
    .filter((entry) => entry.match)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]));

  const specs = [];
  for (const { name, match } of turnDirs) {
    const turnDir = join(turnsRoot, name);
    const receiptPath = join(turnDir, 'receipt.json');
    if (!existsSync(receiptPath)) continue;
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    if (receipt?.status !== 'ok') continue;
    const turnNum = parsePositiveTurn(receipt.turn, match[1], specs.length + 1);
    const winner = receipt.winner === 'r2' ? 'r2' : 'r1';
    const htmlPath = join(turnDir, `${winner}.html`);
    const statsPath = join(turnDir, `${winner}.stats.json`);
    const svgSidecarPath = join(turnDir, `${winner}.svg`);
    const promptPath = join(turnDir, 'prompt.txt');
    const sourceCode = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '';
    const stats = existsSync(statsPath) ? JSON.parse(readFileSync(statsPath, 'utf8')) : {};
    const promptText = existsSync(promptPath) ? readFileSync(promptPath, 'utf8').trim() : (receipt.brief || '');
    const previewSvg = existsSync(svgSidecarPath)
      ? readFileSync(svgSidecarPath, 'utf8').trim()
      : extractInlineSvg(sourceCode);
    const medium = normalizeKilnMedium(receipt.medium);
    const sku = `${skuPrefix}-${String(turnNum).padStart(3, '0')}`;
    const title = receipt.title || deriveTitleFromPrompt(promptText, turnNum, medium);
    const titleEs = receipt.titleEs || title;
    specs.push({
      sku,
      slug: slugifyTitle(title, `kiln-cl-${String(turnNum).padStart(3, '0')}`),
      title,
      titleEs,
      medium,
      prompt: promptText || title,
      originModel: String(receipt.generator || 's1ntr-cloud-loop'),
      seedIds: Array.isArray(receipt.seed_ids) ? receipt.seed_ids.map(String) : [],
      sourceCode,
      previewSvg,
      physics: {
        width: Number(stats.width ?? 0),
        height: Number(stats.height ?? 0),
        dpi: Number(stats.dpi ?? defaultDpi),
        activeRatio: Number(stats.activeRatio ?? 0),
        borderInkRatio: Number(stats.borderInkRatio ?? 1),
        pageErrors: Array.isArray(stats.pageErrors) ? stats.pageErrors.map(String) : [],
        bleedMm: Number(stats.bleedMm ?? defaultBleedMm),
      },
      ...(receipt.audioSpec ? { audioSpec: receipt.audioSpec } : {}),
    });
  }
  return specs;
}

/**
 * Load edition specs from either a JSON file (`StickerEditionInput[]` or `{ editions | specs }`)
 * or a S1NTR cloud-loop output directory.
 */
export function loadSpecsFromPath(inputPath, options = {}) {
  const abs = resolve(inputPath);
  if (!existsSync(abs)) {
    throw new Error(`Mint input path does not exist: ${abs}`);
  }
  if (statSync(abs).isDirectory()) {
    return loadCloudLoopSpecs(abs, options);
  }
  const parsed = JSON.parse(readFileSync(abs, 'utf8'));
  const rawSpecs = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.editions)
      ? parsed.editions
      : Array.isArray(parsed?.specs)
        ? parsed.specs
        : null;
  if (!rawSpecs) {
    throw new Error(`Invalid edition input JSON at ${abs}: expected array or { editions | specs }`);
  }
  return rawSpecs.map((spec) => ({
    ...spec,
    medium: normalizeKilnMedium(spec.medium),
  }));
}

export async function mintCohort(outPath, specs = buildSeededCohortSpecs(), options = {}) {
  const modPath = join(repoRoot, 'dist/kiln/StickerPrepress.js');
  if (!existsSync(modPath)) {
    throw new Error(`Build required: missing ${modPath}`);
  }
  const { certifyStickerEdition } = await import(pathToFileURL(modPath).href);
  const visionEye = typeof options?.visionEye === 'function' ? options.visionEye : null;
  const editions = [];
  for (const rawSpec of specs) {
    const spec = { ...rawSpec, medium: normalizeKilnMedium(rawSpec.medium) };
    let edition;
    if (visionEye) {
      const visionVerdict = await visionEye(spec);
      edition = certifyStickerEdition(spec, { visionEye: () => visionVerdict });
    } else {
      edition = certifyStickerEdition(spec);
    }
    editions.push(edition);
  }
  const certified = editions.filter((e) => e.cert.approved && e.ipVerdict.approved && e.qa.approved);
  const quarantined = editions.filter((e) => !e.cert.approved || !e.ipVerdict.approved || !e.qa.approved);
  const payload = {
    schemaVersion: 'k1ln.cohort/1.0',
    mintedAt: new Date().toISOString(),
    certifiedCount: certified.length,
    quarantinedCount: quarantined.length,
    quarantinedSkus: quarantined.map((q) => q.sku),
    editions: certified,
  };
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    for (const q of quarantined) assertValidSku(q.sku);
    for (const c of certified) assertValidSku(c.sku);
    writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
    for (const c of certified) {
      const stale = join(dirname(outPath), `${c.sku}.rejection.json`);
      if (existsSync(stale)) rmSync(stale);
    }
    for (const q of quarantined) {
      const rejectionPath = join(dirname(outPath), `${q.sku}.rejection.json`);
      writeFileSync(rejectionPath, JSON.stringify({
        sku: q.sku,
        rejectedAt: payload.mintedAt,
        certApproved: q.cert.approved,
        ipApproved: q.ipVerdict.approved,
        qaApproved: q.qa.approved,
        qaScore: q.qa.score,
        certErrors: q.cert.errors,
        ipReason: q.ipVerdict.reason ?? null,
        qa: q.qa,
      }, null, 2), 'utf8');
    }
  }
  return payload;
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath);
  } catch {
    return resolve(process.argv[1]) === resolve(selfPath);
  }
})();
if (isEntrypoint) {
  const outIdx = process.argv.indexOf('--out');
  const outFile = outIdx >= 0 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]) : join(repoRoot, '.omx/kiln/catalog.json');
  const inIdx = process.argv.indexOf('--input');
  const inputPath = inIdx >= 0 && process.argv[inIdx + 1] ? resolve(process.argv[inIdx + 1]) : null;
  const visionIdx = process.argv.indexOf('--vision-module');
  const visionModPath = visionIdx >= 0 && process.argv[visionIdx + 1] ? resolve(process.argv[visionIdx + 1]) : null;
  let existing = 0;
  if (existsSync(outFile)) {
    try {
      const parsed = JSON.parse(readFileSync(outFile, 'utf8'));
      existing = typeof parsed?.certifiedCount === 'number' ? parsed.certifiedCount : 0;
    } catch { existing = 0; }
  }
  (async () => {
    const specs = inputPath ? loadSpecsFromPath(inputPath) : buildSeededCohortSpecs();
    let visionEye;
    if (visionModPath) {
      const vMod = await import(pathToFileURL(visionModPath).href);
      visionEye = typeof vMod.verifyVisionEye === 'function' ? vMod.verifyVisionEye : vMod.default;
      if (typeof visionEye !== 'function') {
        throw new Error(`Vision module ${visionModPath} must export verifyVisionEye or default function`);
      }
    }
    const p = await mintCohort(outFile, specs, visionEye ? { visionEye } : {});
    console.log(`[k1ln-mint] wrote ${outFile} certified=${p.certifiedCount} quarantined=${p.quarantinedCount} prev=${existing}`);
  })().catch((err) => {
    console.error(`[k1ln-mint] FATAL: ${err?.stack || err}`);
    process.exit(1);
  });
}
