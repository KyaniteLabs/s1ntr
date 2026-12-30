#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainModule } from '../lib/isMainModule.mjs';
export const MAX_VOLUME_CHARS = 9200;
const SECRET_NAME_RE = /(?:^|\/)\.env(?:\.|$)/i;
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tiff', '.svg', '.ico']);
export function isSecretPath(relPath) {
  return SECRET_NAME_RE.test(relPath) || /(?:id_rsa|id_ed25519|\.pem$|\.key$)/i.test(relPath);
}
export function classifyAsset(relPath) {
  const lower = relPath.toLowerCase();
  if (isSecretPath(relPath)) return 'excluded-secret-env';
  if (lower.includes('rejection.json') || lower.includes('designs-archive') || lower.includes('typo')) return 'rejection-postmortem';
  if (lower.startsWith('audit/')) return 'adversarial-audit';
  if (lower.includes('qa-report') || lower.includes('stickers-pixcut')) return 'pixcut-qa';
  if (lower.includes('verification/') || lower.includes('ocr-audit')) return 'verification-receipt';
  if (lower.includes('print-ready') || lower.includes('print-assets') || lower.includes('text-layers')) return 'print-ready-image';
  if (lower.includes('backgrounds')) return 'background-art';
  if (lower.includes('designs') || lower.includes('review-renders') || lower.includes('merch-assets')) return 'design-image';
  if (lower.includes('catalog.py') || lower.includes('printify-fulfillment-map')) return 'catalog-entry';
  if (lower.includes('assemble_stickers') || lower.includes('convert_print_ready') || lower.includes('create_batch_sheet') || lower.includes('derive_style')) return 'compositor-code';
  if (lower.includes('sticker-gen') || lower.includes('generate_') || lower.includes('ingest_backgrounds')) return 'generator-code';
  if (lower.includes('index.html') || lower.includes('app.py') || lower.includes('discovery_surface') || lower.includes('llms.txt') || lower.includes('robots.txt') || lower.includes('sitemap.xml')) return 'storefront-ui';
  if (lower.includes('tests/')) return 'unit-test';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'ops-runbook';
  if (lower.endsWith('.py') || lower.endsWith('.sh') || lower.endsWith('.mjs')) return 'pipeline-code';
  return 'supporting-file';
}
function sha256Buffer(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function readPngOrJpegDims(buf, ext) {
  if (ext === '.png' && buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) { return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] }; }
  if ((ext === '.jpg' || ext === '.jpeg') && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) { return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }; }
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
  }
  return null;
}
function redactText(text) {
  return text
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, '<REDACTED_KEY>')
    .replace(/whsec_[A-Za-z0-9_-]{10,}/g, '<REDACTED_WEBHOOK>')
    .replace(/rk_(?:live|test)_[A-Za-z0-9_-]{10,}/g, '<REDACTED_STRIPE_KEY>')
    .replace(/pk_(?:live|test)_[A-Za-z0-9_-]{10,}/g, '<REDACTED_STRIPE_PUB>')
    .replace(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<REDACTED_JWT>')
    .replace(/\/Users\/[A-Za-z0-9._-]+/g, '~')
    .replace(/\/home\/[A-Za-z0-9._-]+/g, '~');
}
function gitShowBuffer(repo, ref, relPath) {
  return execFileSync('git', ['-C', repo, 'show', `${ref}:${relPath}`], { maxBuffer: 64 * 1024 * 1024 });
}
function gitListTree(repo, ref) {
  const out = execFileSync('git', ['-C', repo, 'ls-tree', '-r', '--name-only', ref], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, });
  return out.split('\n').filter(Boolean);
}
export function chunkMarkdownSections(waveTitle, sections, maxChars = MAX_VOLUME_CHARS) {
  const volumes = [];
  let cur = `# ${waveTitle}\n`;
  for (const sec of sections) {
    const clean = redactText(sec.trim());
    if (!clean) continue;
    if (cur.length + clean.length + 2 <= maxChars) {
      cur += `\n\n${clean}`;
      continue;
    }
    if (cur.trim() !== `# ${waveTitle}`) {
      volumes.push(cur);
      cur = `# ${waveTitle} (cont.)\n`;
    }
    if (clean.length + cur.length + 2 <= maxChars) {
      cur += `\n\n${clean}`;
      continue;
    }
    const headingMatch = clean.match(/^(##[^\n]+)\n([\s\S]*)$/);
    const heading = headingMatch ? headingMatch[1] : '## Section';
    const body = headingMatch ? headingMatch[2] : clean;
    let part = 1;
    let chunk = '';
    for (const para of body.split(/\n{2,}/)) {
      const piece = para.trim();
      if (!piece) continue;
      const candidateHeader = `# ${waveTitle} (part ${part})\n\n${heading} [part ${part}]\n\n`;
      if (chunk && candidateHeader.length + chunk.length + piece.length + 2 > maxChars) {
        volumes.push(candidateHeader + chunk);
        part++;
        chunk = '';
      }
      if (piece.length > maxChars - candidateHeader.length - 100) {
        let offset = 0;
        while (offset < piece.length) {
          const hdr = `# ${waveTitle} (part ${part})\n\n${heading} [part ${part}]\n\n`;
          const take = maxChars - hdr.length - 20;
          volumes.push(hdr + piece.slice(offset, offset + take));
          offset += take;
          part++;
        }
      } else {
        chunk = chunk ? `${chunk}\n\n${piece}` : piece;
      }
    }
    if (chunk) {
      const hdr = `# ${waveTitle} (part ${part})\n\n${heading} [part ${part}]\n\n`;
      volumes.push(hdr + chunk);
    }
  }
  if (cur.trim() !== `# ${waveTitle}` && cur.trim() !== `# ${waveTitle} (cont.)`) { volumes.push(cur); }
  return volumes;
}
function walkDir(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const visit = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === '__pycache__' || entry.name === '.DS_Store') continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) results.push(full);
    }
  };
  visit(dir);
  return results.sort();
}
function extractPythonCatalogMeta(depot) {
  const py = `
import ast, json, pathlib
p = pathlib.Path(${JSON.stringify(path.join(depot, 'stickers', 'website', 'catalog.py'))})
ns = {"__file__": str(p), "__name__": "catalog"}
code = compile(p.read_text(), str(p), "exec")
exec(code, ns)
print(json.dumps({
  "STYLES": list(ns.get("STYLES", ())),
  "STYLE_LABELS": dict(ns.get("STYLE_LABELS", {})),
  "REVIEW_CANDIDATE_STYLE_GAPS": {k: list(v) for k, v in ns.get("REVIEW_CANDIDATE_STYLE_GAPS", {}).items()},
  "PACK_PRICES_CENTS": dict(ns.get("PACK_PRICES_CENTS", {})),
  "MERCH_PRODUCTS": ns.get("MERCH_PRODUCTS", {}),
  "ENGLISH_CONCEPTS": ns.get("ENGLISH_CONCEPTS", []),
  "SPANISH_CONCEPTS": ns.get("SPANISH_CONCEPTS", []),
  "BUNDLE_SLUGS": ns.get("BUNDLE_SLUGS", {}),
  "PRODUCT_COUNT": len(ns.get("PRODUCTS", {})),
  "SAMPLE_PRODUCTS": list(ns.get("PRODUCTS", {}).values())[:25],
}, default=str))
`;
  const out = execFileSync('python3', ['-c', py], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out);
}
export function buildHarvest({ depot, pixcut, stage }) {
  fs.mkdirSync(stage, { recursive: true });
  const volumesRoot = path.join(stage, 'volumes');
  fs.rmSync(volumesRoot, { recursive: true, force: true });
  fs.mkdirSync(volumesRoot, { recursive: true });
  const manifest = [];
  const counts = {};
  const bump = (cat) => { counts[cat] = (counts[cat] || 0) + 1; };
  const featFiles = new Set(gitListTree(depot, 'HEAD'));
  const featManifestRows = [];
  for (const rel of [...featFiles].sort()) {
    const cat = classifyAsset(rel);
    bump(cat);
    if (cat === 'excluded-secret-env') {
      const row = { source: 'dopamine-depot', branch: 'feat/sticker-production-system', path: rel, category: cat, bytes: null, sha256: null, dims: null, excluded: true, reason: 'secret-env-file-never-read' };
      manifest.push(row);
      featManifestRows.push(row);
      continue;
    }
    const full = path.join(depot, rel);
    const buf = fs.existsSync(full) ? fs.readFileSync(full) : gitShowBuffer(depot, 'HEAD', rel);
    const ext = path.extname(rel).toLowerCase();
    const dims = IMAGE_EXTS.has(ext) ? readPngOrJpegDims(buf, ext) : null;
    const row = { source: 'dopamine-depot', branch: 'feat/sticker-production-system', path: rel, category: cat, bytes: buf.length, sha256: sha256Buffer(buf), dims, excluded: false };
    manifest.push(row);
    featManifestRows.push(row);
  }
  const masterFiles = gitListTree(depot, 'origin/master').filter((f) => !featFiles.has(f));
  const masterUniqueRows = [];
  for (const rel of masterFiles.sort()) {
    const cat = classifyAsset(rel);
    bump(cat);
    if (cat === 'excluded-secret-env') {
      const row = { source: 'dopamine-depot', branch: 'origin/master', path: rel, category: cat, bytes: null, sha256: null, dims: null, excluded: true, reason: 'secret-env-file-never-read' };
      manifest.push(row);
      masterUniqueRows.push(row);
      continue;
    }
    const buf = gitShowBuffer(depot, 'origin/master', rel);
    const ext = path.extname(rel).toLowerCase();
    const dims = IMAGE_EXTS.has(ext) ? readPngOrJpegDims(buf, ext) : null;
    const row = { source: 'dopamine-depot', branch: 'origin/master', path: rel, category: cat, bytes: buf.length, sha256: sha256Buffer(buf), dims, excluded: false };
    manifest.push(row);
    masterUniqueRows.push(row);
  }
  const pixcutRows = [];
  for (const full of walkDir(pixcut)) {
    const rel = path.relative(pixcut, full);
    const cat = classifyAsset(`stickers-pixcut-s1/${rel}`);
    bump(cat);
    const buf = fs.readFileSync(full);
    const ext = path.extname(rel).toLowerCase();
    const dims = IMAGE_EXTS.has(ext) ? readPngOrJpegDims(buf, ext) : null;
    const row = { source: 'stickers-pixcut-s1', branch: 'local', path: rel, category: cat, bytes: buf.length, sha256: sha256Buffer(buf), dims, excluded: false };
    manifest.push(row);
    pixcutRows.push(row);
  }
  const readMasterText = (rel) => {
    if (isSecretPath(rel)) return '';
    try { return gitShowBuffer(depot, 'origin/master', rel).toString('utf8'); } catch { return ''; }
  };
  const readFeatText = (rel) => {
    if (isSecretPath(rel)) return '';
    const full = path.join(depot, rel);
    try { return fs.readFileSync(full, 'utf8'); } catch { return ''; }
  };
  const waves = [];
  const addWave = (id, title, sections) => {
    const docs = chunkMarkdownSections(title, sections);
    const waveDir = path.join(volumesRoot, id);
    fs.mkdirSync(waveDir, { recursive: true });
    const files = docs.map((content, idx) => {
      const fileName = `${id}-${String(idx + 1).padStart(2, '0')}.md`;
      const outPath = path.join(waveDir, fileName);
      fs.writeFileSync(outPath, content, 'utf8');
      return outPath;
    });
    waves.push({ id, title, files, chars: docs.reduce((s, d) => s + d.length, 0) });
  };
  const catalogMeta = extractPythonCatalogMeta(depot);
  const w1Sections = [
    `## Dopamine Depot Style System & Pack Pricing\nStyles: ${catalogMeta.STYLES.join(', ')}\nLabels: ${JSON.stringify(catalogMeta.STYLE_LABELS)}\nPack prices (cents): ${JSON.stringify(catalogMeta.PACK_PRICES_CENTS)}\nQuarantined typo-prone style gaps: ${JSON.stringify(catalogMeta.REVIEW_CANDIDATE_STYLE_GAPS)}\nTotal active products: ${catalogMeta.PRODUCT_COUNT}\nBundle slugs: ${JSON.stringify(Object.keys(catalogMeta.BUNDLE_SLUGS || {}))}`,
    `## Dopamine Depot English Concepts (Complete)\n${catalogMeta.ENGLISH_CONCEPTS.map((c) => `- ${JSON.stringify(c)}`).join('\n')}`,
    `## Dopamine Depot Spanish Concepts (Complete)\n${catalogMeta.SPANISH_CONCEPTS.map((c) => `- ${JSON.stringify(c)}`).join('\n')}`,
    `## Dopamine Depot Merch Products & Printify Blueprints\n${JSON.stringify(catalogMeta.MERCH_PRODUCTS, null, 2)}`,
    `## Printify Fulfillment Map Excerpt\n${readMasterText('printify-fulfillment-map.json').slice(0, 4500)}`,
    `## Complete Image Asset Census (${featManifestRows.filter((r) => IMAGE_EXTS.has(path.extname(r.path).toLowerCase())).length} feat + ${masterUniqueRows.filter((r) => IMAGE_EXTS.has(path.extname(r.path).toLowerCase())).length} master-unique images)\n${[...featManifestRows, ...masterUniqueRows].filter((r) => IMAGE_EXTS.has(path.extname(r.path).toLowerCase())).slice(0, 120).map((r) => `- ${r.branch}:${r.path} (${r.bytes}B${r.dims ? ` ${r.dims.width}x${r.dims.height}` : ''}) sha=${r.sha256.slice(0, 12)}`).join('\n')}`,
  ];
  addWave('wave-01-catalog', 'Dopamine Depot Catalog & Visual Taxonomy', w1Sections);
  const certJson = readMasterText('verification/launch-art-certification.json');
  const certSummary = certJson ? (() => {
    const parsed = JSON.parse(certJson);
    return `note=${parsed.approval_note}\nasset_count=${parsed.asset_count}\narchived_visual_typo_files=${JSON.stringify(parsed.archived_visual_typo_files)}`;
  })() : 'missing';
  const ocrCsv = readMasterText('verification/visual-text-ocr-audit.csv');
  const w2Sections = [
    `## Visual Rejection Circuit-Breaker (approval-candidate-full.rejection.json)\n${readFeatText('stickers/website/verification/approval-candidate-full.rejection.json')}`,
    `## Launch Art Certification Summary\n${certSummary}`,
    `## Archived Typo Remediation Postmortem\n${readMasterText('designs-archive/remediation/recursive-procrastination-20260515/README.md')}`,
    `## Visual Text OCR Audit Failures & Findings\n${ocrCsv.split('\n').slice(0, 80).join('\n')}`,
  ];
  addWave('wave-02-rejections', 'Dopamine Depot Rejections, Typo Quarantines & OCR Lessons', w2Sections);
  const w3Sections = [
    `## Adversarial Council Synthesis (2026-08-28)\n${readMasterText('AUDIT/ADVERSARIAL-AUDIT-2026-08-28.md')}`,
    `## Improvement Plan (2026-08-28)\n${readMasterText('AUDIT/IMPROVEMENT-PLAN-2026-08-28.md')}`,
    `## Agent Run Series Intel\n${readMasterText('AUDIT/INTEL-agent-run-series-2026-08-28.md')}`,
    `## Audit Dossier Highlights\n${readMasterText('AUDIT/dossier.md').slice(0, 6000)}`,
  ];
  for (const lane of ['lane-sol.md', 'lane-grok.md', 'lane-flash.md', 'lane-gpt56.md', 'lane-glm53.md']) {
    const txt = readMasterText(`AUDIT/${lane}`);
    if (txt) w3Sections.push(`## Council Lane: ${lane}\n${txt.slice(0, 4200)}`);
  }
  addWave('wave-03-adversarial-audit', 'Dopamine Depot Five-Lane Adversarial Audit Lessons', w3Sections);
  const w4Sections = [
    `## PuenteWorks & Kyanite Sticker Deep Visual Ultra QA (2026-08-28)\n${fs.existsSync(path.join(pixcut, 'QA-REPORT-2026-08-28.md')) ? fs.readFileSync(path.join(pixcut, 'QA-REPORT-2026-08-28.md'), 'utf8') : 'missing'}`,
    `## stickers-pixcut-s1 File Inventory (${pixcutRows.length} files)\n${pixcutRows.map((r) => `- ${r.path} (${r.bytes}B${r.dims ? ` ${r.dims.width}x${r.dims.height}` : ''}) sha=${r.sha256.slice(0, 12)}`).join('\n')}`,
  ];
  addWave('wave-04-pixcut-qa', 'Stickers Pixcut S1 Physical Prepress QA Lessons', w4Sections);
  const w5Sections = [
    `## Dopamine Depot README\n${readFeatText('README.md').slice(0, 6500)}`,
    `## Dopamine Depot AGENTS\n${readFeatText('AGENTS.md').slice(0, 4000)}`,
    `## Sticker Pipeline Contract (PIPELINE.md)\n${readMasterText('PIPELINE.md').slice(0, 6500)}`,
    `## Operations Runbook (OPERATIONS.md)\n${readMasterText('OPERATIONS.md').slice(0, 6000)}`,
    `## Stickers Project Summary\n${readFeatText('stickers/PROJECT_SUMMARY.md').slice(0, 4500)}`,
  ];
  for (const docFile of featManifestRows.filter((r) => r.path.startsWith('docs/') && r.path.endsWith('.md'))) {
    const t = readFeatText(docFile.path);
    if (t) w5Sections.push(`## Doc: ${docFile.path}\n${t.slice(0, 3500)}`);
  }
  addWave('wave-05-ops-docs', 'Dopamine Depot Pipeline, Operations & Governance Docs', w5Sections);
  const w6Targets = [
    ['master', 'assemble_stickers.py'],
    ['master', 'audit_print_assets.py'],
    ['master', 'validate_text.py'],
    ['master', 'validate_catalog.py'],
    ['master', 'provision_printify_products.py'],
    ['master', 'provision_printify_sheet_packs.py'],
    ['master', 'certify_launch_art.py'],
    ['master', 'create_review_packet.py'],
    ['master', 'verify_review_packet.py'],
    ['master', 'silent_failure_scan.py'],
    ['feat', 'stickers/convert_print_ready.py'],
    ['feat', 'stickers/create_batch_sheet.py'],
    ['feat', 'stickers/production/bin/sticker-gen'],
    ['feat', 'stickers/production/bin/sticker-publish'],
  ];
  const w6Sections = w6Targets.map(([br, p]) => {
    const txt = br === 'master' ? readMasterText(p) : readFeatText(p);
    return `## Code Digest (${br}): ${p}\n\`\`\`\n${txt.slice(0, 2800)}\n\`\`\``;
  }).filter((s) => s.length > 60);
  addWave('wave-06-pipeline-code', 'Dopamine Depot Compositor, Printify & Verification Code', w6Sections);
  // Wave 7: Storefront, security, discovery & legal surfaces
  const w7Sections = [
    `## Storefront App (app.py excerpt)\n\`\`\`python\n${readMasterText('app.py').slice(0, 4500)}\n\`\`\``,
    `## Storefront Discovery (llms.txt)\n${readMasterText('llms.txt').slice(0, 2500)}`,
    `## Attribution & Legal Non-Affiliation Notice\n${readMasterText('attribution.txt').slice(0, 2500)}`,
    `## Privacy Notice\n${readMasterText('privacy.txt').slice(0, 2500)}`,
    `## Terms Notice\n${readMasterText('terms.txt').slice(0, 2500)}`,
    `## Enterprise Completion Audit\n\`\`\`python\n${readMasterText('enterprise_completion_audit.py').slice(0, 3000)}\n\`\`\``,
    `## Storefront Accessibility Rules\n\`\`\`python\n${readMasterText('storefront_accessibility.py').slice(0, 2500)}\n\`\`\``,
  ];
  addWave('wave-07-storefront-legal', 'Dopamine Depot Storefront, Discovery & Legal Surfaces', w7Sections);
  const w8Sections = [
    `## Pack Margin Unit Economics Tests\n\`\`\`python\n${readMasterText('tests/test_pack_margins.py').slice(0, 3500)}\n\`\`\``,
    `## Checkout Safety Tests\n\`\`\`python\n${readMasterText('tests/test_checkout.py').slice(0, 3500)}\n\`\`\``,
    `## Webhook Verification Tests\n\`\`\`python\n${readMasterText('tests/test_webhook.py').slice(0, 3500)}\n\`\`\``,
    `## Text Layer Separation Tests\n\`\`\`python\n${readMasterText('tests/test_text_pipeline.py').slice(0, 3000)}\n\`\`\``,
    `## Merch Catalog Tests\n\`\`\`python\n${readMasterText('tests/test_merch_catalog.py').slice(0, 2500)}\n\`\`\``,
    `## Complete Legacy Master Unique Inventory (${masterUniqueRows.length} files)\n${masterUniqueRows.filter((r) => !r.excluded).slice(0, 140).map((r) => `- ${r.path} [${r.category}] ${r.bytes}B`).join('\n')}`,
  ];
  addWave('wave-08-econ-tests', 'Dopamine Depot Margin Gates, Checkout & Test Invariants', w8Sections);
  const intakeManifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sources: {
      dopamineDepotFeatCount: featManifestRows.length,
      dopamineDepotMasterUniqueCount: masterUniqueRows.length,
      stickersPixcutS1Count: pixcutRows.length,
      totalSourceFilesAccounted: manifest.length,
      excludedSecretEnvFiles: manifest.filter((r) => r.excluded).map((r) => `${r.branch}:${r.path}`),
    },
    countsByCategory: counts,
    waves: waves.map((w) => ({ id: w.id, title: w.title, fileCount: w.files.length, chars: w.chars })),
    files: manifest,
  };
  const manifestPath = path.join(stage, 'dopamine-depot-intake-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(intakeManifest, null, 2), 'utf8');
  return { intakeManifest, manifestPath, waves };
}
function createGlmClient() {
  const cfgPath = path.join(os.homedir(), '.sinter', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const glm = cfg.providers?.glm;
  if (!glm?.apiKey || !glm?.baseUrl) { throw new Error('Missing providers.glm credentials in ~/.sinter/config.json'); }
  const endpoint = `${glm.baseUrl.replace(/\/$/, '')}/v1/messages`;
  const model = glm.model || 'GLM-5v-turbo';
  let queue = Promise.resolve();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const callOnce = async (systemPrompt, userPrompt) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': glm.apiKey, 'anthropic-version': '2023-06-01', },
          body: JSON.stringify({ model, max_tokens: 512, system: systemPrompt || 'You are a concise creative-coding evaluator.', messages: [{ role: 'user', content: userPrompt }], }),
          signal: controller.signal,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          if (text.includes('1313')) {
            throw new Error(`ZAI_FAIR_USAGE_1313 status=${res.status}`);
          }
          if ((res.status === 429 || res.status >= 500) && attempt < 3) {
            await sleep(1000 * (attempt + 1));
            continue;
          }
          return { code: '', success: false };
        }
        const data = await res.json();
        const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
        await sleep(200);
        return { code: text, success: Boolean(text.trim()) };
      } catch (err) {
        if (String(err.message).includes('ZAI_FAIR_USAGE_1313')) throw err;
        if (attempt === 3) return { code: '', success: false };
        await sleep(1000 * (attempt + 1));
      } finally {
        clearTimeout(timer);
      }
    }
    return { code: '', success: false };
  };
  return { model, generate(systemPrompt, userPrompt) { const next = queue.then(() => callOnce(systemPrompt, userPrompt)); queue = next.catch(() => undefined); return next; }, };
}
async function digestWithCompostMill({ stage, distRoot, waves }) {
  const imp = (rel) => import(pathToFileURL(path.join(distRoot, rel)).href);
  const { openCompostMill } = await imp('compost/openCompostMill.js');
  const { EventStore } = await imp('compost/EventStore.js');
  const { ProjectStore } = await imp('compost/ProjectStore.js');
  const { bootstrapExecutorAuthority } = await imp('identity/executorAuthorityBootstrap.js');
  const { withHarnessTransportAuthority } = await imp('llm/LLMClient.js');
  const heapDir = path.join(stage, 'heap');
  const seedDir = path.join(stage, 'seeds');
  const digestDir = path.join(stage, 'digest');
  fs.mkdirSync(heapDir, { recursive: true });
  fs.mkdirSync(seedDir, { recursive: true });
  fs.mkdirSync(digestDir, { recursive: true });
  const llm = createGlmClient();
  console.log(`[harvest] Digesting ${waves.length} waves via S1NTR openCompostMill (model=${llm.model})`);
  const eventStore = new EventStore({ projectRoot: stage });
  eventStore.init();
  const projectStore = new ProjectStore({ projectRoot: stage });
  projectStore.init();
  const authority = bootstrapExecutorAuthority();
  const summary = [];
  await withHarnessTransportAuthority(authority, async () => {
    for (const wave of waves) {
      const mill = openCompostMill({
        llm,
        fastLLM: llm,
        projectStore,
        enableSoup: false,
        config: { heapDir, seedDir, digestDir, maxHeapSizeBytes: 512 * 1024 * 1024, maxSeedsPerDigest: 50, seedPromotionThreshold: 0.4, nuggetRetentionDays: 365, },
      });
      await mill.add(wave.files);
      const res = await mill.digest();
      summary.push({
        wave: wave.id,
        filesProcessed: res.stats.filesProcessed,
        fragments: res.stats.fragmentCount,
        collisions: res.stats.collisionCount,
        seedsPromoted: res.stats.seedsPromoted,
        durationMs: res.stats.durationMs,
        failures: (res.stats.failures || []).length,
      });
      console.log(`[harvest] ${wave.id}: files=${res.stats.filesProcessed} frags=${res.stats.fragmentCount} promoted=${res.stats.seedsPromoted} ms=${res.stats.durationMs}`);
    }
  });
  const seedsFile = path.join(seedDir, 'seeds.json');
  const seeds = fs.existsSync(seedsFile) ? JSON.parse(fs.readFileSync(seedsFile, 'utf8')) : [];
  const receipt = { schemaVersion: 1, digestedAt: new Date().toISOString(), model: llm.model, totalSeeds: seeds.length, waves: summary, };
  fs.writeFileSync(path.join(digestDir, 'dopamine-depot-harvest-summary.json'), JSON.stringify(receipt, null, 2));
  fs.writeFileSync(path.join(heapDir, 'README.md'), `# Harvested Dopamine Depot Heap Index\n\nAll ${waves.length} synthesized waves (${waves.reduce((s, w) => s + w.files.length, 0)} volumes) digested into seeds/seeds.json on ${receipt.digestedAt}.\n`);
  return receipt;
}
function parseCli(argv) {
  const opts = { buildOnly: false, digest: false, distRoot: path.resolve(process.cwd(), 'dist') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--depot') opts.depot = path.resolve(argv[++i]);
    else if (a === '--pixcut') opts.pixcut = path.resolve(argv[++i]);
    else if (a === '--stage') opts.stage = path.resolve(argv[++i]);
    else if (a === '--dist-root') opts.distRoot = path.resolve(argv[++i]);
    else if (a === '--build-only') opts.buildOnly = true;
    else if (a === '--digest') opts.digest = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.depot || !opts.pixcut || !opts.stage) { throw new Error('Required: --depot <dir> --pixcut <dir> --stage <dir>'); }
  return opts;
}
const isMain = isMainModule(import.meta.url, process.argv[1]);
if (isMain) {
  const opts = parseCli(process.argv.slice(2));
  const { intakeManifest, manifestPath, waves } = buildHarvest(opts);
  console.log(`[harvest] Manifest written: ${manifestPath}`);
  console.log(`[harvest] Source files accounted: ${intakeManifest.sources.totalSourceFilesAccounted} (excluded secret env: ${intakeManifest.sources.excludedSecretEnvFiles.length})`);
  console.log(`[harvest] Synthesized ${waves.length} waves / ${waves.reduce((s, w) => s + w.files.length, 0)} markdown volumes`);
  if (opts.digest && !opts.buildOnly) {
    const receipt = await digestWithCompostMill({ stage: opts.stage, distRoot: opts.distRoot, waves });
    console.log(`[harvest] DONE: totalSeeds=${receipt.totalSeeds}`);
    if (receipt.totalSeeds === 0) process.exit(2);
  }
}
